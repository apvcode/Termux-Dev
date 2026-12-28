import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { LLMProvider, LLMRequest } from '../../src/core/types.js';

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-chat-test-'));
process.env.DEVX_SESSIONS_DIR = path.join(work, 'sessions');
process.env.DEVX_CONFIG_PATH = path.join(work, 'config.json');
process.env.DEVX_MCP_PATH = path.join(work, 'mcp.json');

import { RemoteStore } from '../../src/remote/store.js';
import { CoreClient } from '../../src/serve/client.js';
import { CoreServer } from '../../src/serve/server.js';

const closers: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of closers.splice(0).reverse()) await c();
});

beforeAll(() => {
  fs.writeFileSync(
    process.env.DEVX_CONFIG_PATH!,
    JSON.stringify({
      provider: 'fake',
      model: 'm1',
      baseUrl: 'http://127.0.0.1:1/v1',
      apiKey: 'k',
      maxContextTokens: 50000,
    }),
  );
});

const until = async (check: () => boolean, ms = 3000) => {
  for (let i = 0; i < ms / 20 && !check(); i++) await new Promise((r) => setTimeout(r, 20));
};

function makeDevxDir() {
  const dir = fs.mkdtempSync(path.join(work, 'devx-'));
  fs.chmodSync(dir, 0o700);
  return dir;
}

const isTitleGenRequest = (req: LLMRequest) =>
  req.messages.length === 1 &&
  typeof req.messages[0]?.content === 'string' &&
  req.messages[0].content.startsWith('Write a very short title');

describe('CoreServer Stage 5a Chat Engine & RPC', () => {
  it('streams reasoning + delta into project chat and passes project instructions', async () => {
    const capturedRequests: LLMRequest[] = [];
    const streamingProvider: LLMProvider = {
      id: 'mock-stream',
      async chat(req) {
        if (isTitleGenRequest(req)) return { content: '' };
        capturedRequests.push(req);
        return { content: 'fallback' };
      },
      async *chatStream(req) {
        capturedRequests.push(req);
        yield { type: 'reasoning_delta', delta: 'Thinking ' };
        yield { type: 'reasoning_delta', delta: 'hard.' };
        yield { type: 'content_delta', delta: 'Hello ' };
        yield { type: 'content_delta', delta: 'world!' };
        return {
          content: 'Hello world!',
          usage: { promptTokens: 12, completionTokens: 6, totalTokens: 18, cost: 0.001 },
        };
      },
    };

    const devxDir = makeDevxDir();
    const server = new CoreServer({
      devxDir,
      store: new RemoteStore(path.join(devxDir, 'remote')),
      port: 0,
      withControl: false,
      chatProviderFactory: () => streamingProvider,
    });
    const info = await server.start();
    closers.push(() => server.stop());

    expect(info.capabilities).toContain('chat');

    const events: any[] = [];
    const client = await CoreClient.connect({ info, clientType: 'desktop', name: 'TestUI' });
    client.onGlobal = (ev) => events.push(ev);
    closers.push(() => client.close());

    const projRes = await client.call<{ project: any }>('project.create', {
      name: 'Research Project',
      description: 'Test notes',
      instructions: 'ALWAYS REPLY LIKE A PIRATE CAPTAIN.',
      look: { color: '#10b981' },
    });
    expect(projRes.project.name).toBe('Research Project');

    const chatRes = await client.call<{ chat: any }>('chat.create', {
      projectId: projRes.project.id,
    });
    const chatId = chatRes.chat.id;

    await client.call('chat.send', {
      chatId,
      text: 'Ahoy, test stream please!',
    });

    await until(() => events.some((e) => e.e === 'chat.stream' && e.chatId === chatId && e.kind === 'done'));

    const streamEvents = events.filter((e) => e.e === 'chat.stream' && e.chatId === chatId);
    expect(streamEvents.some((e) => e.kind === 'reasoning' && e.delta === 'Thinking ')).toBe(true);
    expect(streamEvents.some((e) => e.kind === 'delta' && e.delta === 'Hello ')).toBe(true);
    expect(streamEvents.some((e) => e.kind === 'done')).toBe(true);

    expect(capturedRequests.length).toBe(1);
    const sysMsg = capturedRequests[0].messages.find((m) => m.role === 'system');
    expect(sysMsg?.content).toContain('ALWAYS REPLY LIKE A PIRATE CAPTAIN.');

    const full = await client.call<any>('chat.get', { chatId });
    expect(full.chat.title).toContain('Ahoy, test stream please!');
    expect(full.activePath).toHaveLength(2);
    expect(full.activePath[1].content).toBe('Hello world!');
    expect(full.activePath[1].reasoning?.text).toBe('Thinking hard.');
  });

  it('supports branching via chat.edit, chat.regenerate, and chat.branch.select', async () => {
    let counter = 0;
    const provider: LLMProvider = {
      id: 'branch-mock',
      async chat(req) {
        if (isTitleGenRequest(req)) return { content: '' };
        counter += 1;
        const last = [...req.messages].reverse().find((m) => m.role === 'user');
        return {
          content: `reply-${counter}: ${last?.content}`,
          usage: { promptTokens: 5, completionTokens: 5, totalTokens: 10 },
        };
      },
    };

    const devxDir = makeDevxDir();
    const server = new CoreServer({
      devxDir,
      store: new RemoteStore(path.join(devxDir, 'remote')),
      port: 0,
      withControl: false,
      chatProviderFactory: () => provider,
    });
    const info = await server.start();
    closers.push(() => server.stop());

    const events: any[] = [];
    const client = await CoreClient.connect({ info, clientType: 'desktop' });
    client.onGlobal = (ev) => events.push(ev);
    closers.push(() => client.close());

    const { chat } = await client.call<{ chat: any }>('chat.create', {});
    const chatId = chat.id;

    // First turn
    const s1 = await client.call<any>('chat.send', { chatId, text: 'Prompt A' });
    await until(() => events.filter((e) => e.e === 'chat.stream' && e.kind === 'done').length === 1);

    // Regenerate assistant -> 2 sibling assistant branches under Prompt A
    await client.call<any>('chat.regenerate', { chatId, messageId: s1.assistantMessage.id });
    await until(() => events.filter((e) => e.e === 'chat.stream' && e.kind === 'done').length === 2);

    let full = await client.call<any>('chat.get', { chatId });
    expect(full.siblingsMap[s1.userMessage.id]).toHaveLength(2);
    expect(full.activePath[1].content).toContain('reply-2: Prompt A');

    // Switch back to first assistant branch
    const branch1Id = full.siblingsMap[s1.userMessage.id][0];
    full = await client.call<any>('chat.branch.select', {
      chatId,
      parentId: s1.userMessage.id,
      childId: branch1Id,
    });
    expect(full.activePath[1].id).toBe(branch1Id);
    expect(full.activePath[1].content).toContain('reply-1: Prompt A');

    // Edit user message -> new root sibling branch
    await client.call<any>('chat.edit', {
      chatId,
      messageId: s1.userMessage.id,
      text: 'Prompt B',
    });
    await until(() => events.filter((e) => e.e === 'chat.stream' && e.kind === 'done').length === 3);

    full = await client.call<any>('chat.get', { chatId });
    expect(full.siblingsMap.root).toHaveLength(2);
    expect(full.activePath[0].content).toBe('Prompt B');
    expect(full.activePath[1].content).toContain('reply-3: Prompt B');

    // Switch root back to Prompt A
    full = await client.call<any>('chat.branch.select', {
      chatId,
      parentId: null,
      childId: s1.userMessage.id,
    });
    expect(full.activePath[0].content).toBe('Prompt A');
    expect(full.activePath[1].id).toBe(branch1Id);
  });

  it('stores deduplicated blobs for image/text attachments, retrieves via blob.get, and isolates tools', async () => {
    const seenTools: string[][] = [];
    const seenMessages: LLMRequest['messages'][] = [];

    const provider: LLMProvider = {
      id: 'tools-att-mock',
      async chat(req) {
        if (isTitleGenRequest(req)) return { content: '' };
        seenTools.push((req.tools || []).map((t) => t.name));
        seenMessages.push(req.messages);
        return { content: 'ok' };
      },
    };

    const devxDir = makeDevxDir();
    const server = new CoreServer({
      devxDir,
      store: new RemoteStore(path.join(devxDir, 'remote')),
      port: 0,
      withControl: false,
      chatProviderFactory: () => provider,
    });
    const info = await server.start();
    closers.push(() => server.stop());

    const events: any[] = [];
    const client = await CoreClient.connect({ info, clientType: 'desktop' });
    client.onGlobal = (ev) => events.push(ev);
    closers.push(() => client.close());

    const { chat } = await client.call<{ chat: any }>('chat.create', {});
    const chatId = chat.id;

    const pngB64 = Buffer.from('fake-png-bytes').toString('base64');
    const txtB64 = Buffer.from('hello from note.txt').toString('base64');

    // Turn 1: webSearch = false + image & text attachments
    await client.call('chat.send', {
      chatId,
      text: 'Inspect attachments',
      webSearch: false,
      attachments: [
        { name: 'pic.png', mime: 'image/png', dataBase64: pngB64 },
        { name: 'note.txt', mime: 'text/plain', dataBase64: txtB64 },
      ],
    });
    await until(() => events.filter((e) => e.e === 'chat.stream' && e.kind === 'done').length === 1);

    // Turn 2: webSearch = true
    await client.call('chat.send', {
      chatId,
      text: 'Now search web',
      webSearch: true,
    });
    await until(() => events.filter((e) => e.e === 'chat.stream' && e.kind === 'done').length === 2);

    // Tool isolation checks
    expect(seenTools[0]).toEqual([]);
    expect(seenTools[1]).toEqual(['web_search', 'shop_search', 'image_search', 'fetch_url']);
    for (const list of seenTools) {
      expect(list).not.toContain('bash');
      expect(list).not.toContain('read_file');
      expect(list).not.toContain('write_file');
    }

    // Attachments passed into LLM request + stored as blobs
    const userMsgTurn1 = seenMessages[0].find((m) => m.role === 'user');
    expect(userMsgTurn1?.content).toContain('--- File: note.txt ---');
    expect(userMsgTurn1?.content).toContain('hello from note.txt');
    expect(userMsgTurn1?.images).toHaveLength(1);
    expect(userMsgTurn1?.images?.[0].dataUrl).toBe(`data:image/png;base64,${pngB64}`);

    const full = await client.call<any>('chat.get', { chatId });
    const imgAtt = full.attachments.find((a: any) => a.kind === 'image');
    expect(imgAtt).toBeTruthy();

    const fetched = await client.call<{ base64: string; dataUrl: string }>('blob.get', {
      hash: imgAtt.blobHash,
      mime: 'image/png',
    });
    expect(fetched.base64).toBe(pngB64);

    // Deduplication check: sending same image again creates only 2 blobs total (1 img + 1 txt)
    await client.call('chat.send', {
      chatId,
      text: 'Same pic again',
      attachments: [{ name: 'pic2.png', mime: 'image/png', dataBase64: pngB64 }],
    });
    await until(() => events.filter((e) => e.e === 'chat.stream' && e.kind === 'done').length === 3);

    const blobFiles = fs.readdirSync(path.join(devxDir, 'blobs'));
    expect(blobFiles).toHaveLength(2);
  });

  it('emits start event, preserves fallback non-streaming content, and enriches chat steps with kind/at', async () => {
    let callCount = 0;
    const provider: LLMProvider = {
      id: 'fallback-and-tools-mock',
      async chat() {
        return { content: 'unused' };
      },
      async *chatStream() {
        callCount += 1;
        if (callCount === 1) {
          yield { type: 'reasoning_delta', delta: 'Проверю прошлые чаты.' };
          return {
            content: null,
            toolCalls: [{ id: 'tc1', name: 'search_chats', arguments: { query: 'hello' } }],
          };
        }
        // Emulates chatStream non-streaming fallback yielding only final response without content_delta
        return {
          content: 'Ответ без content_delta сохранён!',
        };
      },
    };

    const devxDir = makeDevxDir();
    const server = new CoreServer({
      devxDir,
      store: new RemoteStore(path.join(devxDir, 'remote')),
      port: 0,
      withControl: false,
      chatProviderFactory: () => provider,
    });
    const info = await server.start();
    closers.push(() => server.stop());

    const events: any[] = [];
    const client = await CoreClient.connect({ info, clientType: 'desktop', name: 'TestUI' });
    client.onGlobal = (ev) => events.push(ev);
    closers.push(() => client.close());

    const { chat } = await client.call<{ chat: any }>('chat.create', {});
    const sent = await client.call<any>('chat.send', {
      chatId: chat.id,
      text: 'Найди в чатах hello',
      tools: true,
    });
    expect(sent.assistantMessage?.id).toBeTruthy();

    await until(() => events.some((e) => e.e === 'chat.stream' && e.chatId === chat.id && e.kind === 'done'));

    const stream = events.filter((e) => e.e === 'chat.stream' && e.chatId === chat.id);
    expect(stream.some((e) => e.kind === 'start')).toBe(true);
    const stepEv = stream.find((e) => e.kind === 'step' && e.step?.status === 'done');
    expect(stepEv?.step?.kind).toBe('history');
    expect(stepEv?.step?.detail).toBe('hello');
    expect(typeof stepEv?.step?.at).toBe('number');

    const full = await client.call<any>('chat.get', { chatId: chat.id });
    expect(full.activePath[1]?.content).toBe('Ответ без content_delta сохранён!');
    expect(full.activePath[1]?.steps?.[0]?.kind).toBe('history');
  });
});
