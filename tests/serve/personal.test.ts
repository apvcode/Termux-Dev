import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { LLMProvider, LLMRequest } from '../../src/core/types.js';

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-personal-test-'));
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

describe('CoreServer Stage 5c Persona, Memory, Skills & Library', () => {
  it('injects persona traits, non-expired memory notes, and active/slash skills into chat system prompt', async () => {
    const captured: LLMRequest[] = [];
    const mockProvider: LLMProvider = {
      id: 'personal-mock',
      async chat(req) {
        captured.push(req);
        return { content: 'ok' };
      },
    };

    const devxDir = makeDevxDir();
    const server = new CoreServer({
      devxDir,
      store: new RemoteStore(path.join(devxDir, 'remote')),
      port: 0,
      withControl: false,
      chatProviderFactory: () => mockProvider,
    });
    const info = await server.start();
    closers.push(() => server.stop());

    const events: any[] = [];
    const client = await CoreClient.connect({ info, clientType: 'desktop' });
    client.onGlobal = (ev) => events.push(ev);
    closers.push(() => client.close());

    // 1. Persona update
    const p0 = await client.call<{ persona: any }>('persona.get');
    expect(p0.persona.assistantName).toBe('DevX');
    expect(Object.keys(p0.persona.traits)).toHaveLength(13);

    await client.call('persona.update', {
      assistantName: 'Ada',
      stylePreset: 'mentor',
      traits: { length: 0, emoji: 0, humor: 2 },
      customInstructions: 'PREFER_TYPESCRIPT_EXAMPLES',
    });

    // 2. Memory create (valid + expired)
    const activeMem = await client.call<{ note: any }>('memory.create', {
      text: 'USER_LIVES_IN_TBILISI',
      scope: 'person',
    });
    expect(activeMem.note.shortId).toMatch(/^[a-z0-9]{5}$/);

    await client.call('memory.create', {
      text: 'EXPIRED_MEMORY_SHOULD_NOT_APPEAR',
      scope: 'person',
      expiresAt: Date.now() - 5000,
    });

    const memList = await client.call<{ notes: any[] }>('memory.list', {});
    expect(memList.notes).toHaveLength(1);
    expect(memList.notes[0].text).toBe('USER_LIVES_IN_TBILISI');

    // 3. Skills: built-in present, disable one, create custom disabled by default + trigger via /slash
    const skillsRes = await client.call<{ skills: any[] }>('skills.list', {});
    expect(skillsRes.skills.some((s) => s.slug === 'learn' && s.builtin)).toBe(true);

    const customSkill = await client.call<{ skill: any }>('skills.create', {
      name: 'Rust Helper',
      description: 'Checks borrow checker patterns',
      slashCommand: '/rustcheck',
      instructionsMarkdown: 'INSPECT_LIFETIMES_CAREFULLY',
      enabled: false,
    });
    expect(customSkill.skill.slashCommand).toBe('/rustcheck');

    // Send message triggering /rustcheck
    const { chat } = await client.call<{ chat: any }>('chat.create', {});
    await client.call('chat.send', {
      chatId: chat.id,
      text: '/rustcheck please check this fn',
    });
    await until(() =>
      events.some((e) => e.e === 'chat.stream' && e.chatId === chat.id && e.kind === 'done'),
    );

    const chatReqs = captured.filter((r) => r.messages.some((m) => m.role === 'system'));
    expect(chatReqs).toHaveLength(1);
    const sys = chatReqs[0].messages.find((m) => m.role === 'system')?.content || '';
    expect(sys).toContain('In this app the person calls you "Ada".');
    expect(sys).toContain('PREFER_TYPESCRIPT_EXAMPLES');
    expect(sys).toContain('Never use emoji.');
    expect(sys).toContain('USER_LIVES_IN_TBILISI');
    expect(sys).not.toContain('EXPIRED_MEMORY_SHOULD_NOT_APPEAR');
    expect(sys).toContain('INSPECT_LIFETIMES_CAREFULLY');
  });

  it('keeps skills compact with tools enabled, caps memory to 4000 chars by relevance, and passes light:true for title generation', async () => {
    const captured: Array<{ req: LLMRequest; light?: boolean }> = [];
    const server = new CoreServer({
      devxDir: makeDevxDir(),
      store: new RemoteStore(path.join(work, 'remote-compact')),
      port: 0,
      withControl: false,
      chatProviderFactory: (_cfg, opts) => ({
        id: 'compact-mock',
        async chat(req) {
          captured.push({ req, light: opts?.light });
          return { content: 'Short Title' };
        },
      }),
    });
    const info = await server.start();
    closers.push(() => server.stop());

    const events: any[] = [];
    const client = await CoreClient.connect({ info, clientType: 'desktop' });
    client.onGlobal = (ev) => events.push(ev);
    closers.push(() => client.close());

    await client.call('skills.create', {
      name: 'Verbose Guide',
      description: 'Short summary for compact catalog',
      slashCommand: '/verbose',
      instructionsMarkdown: 'SECRET_VERBOSE_INSTRUCTIONS_' + 'X'.repeat(4000),
      enabled: true,
    });

    for (let i = 0; i < 30; i++) {
      await client.call('memory.create', {
        text: `Filler memory note #${i} ` + 'a'.repeat(220),
        scope: 'person',
      });
    }
    await client.call('memory.create', {
      text: 'RELEVANT_KUBERNETES_NOTE: user deploys clusters with helm',
      scope: 'person',
    });

    const { chat } = await client.call<{ chat: any }>('chat.create', {});
    await client.call('chat.send', {
      chatId: chat.id,
      text: 'How should I configure kubernetes helm charts?',
      tools: true,
    });
    await until(() =>
      events.some((e) => e.e === 'chat.stream' && e.chatId === chat.id && e.kind === 'done') &&
      captured.length >= 2,
    );

    const chatCalls = captured.filter((c) => c.req.messages.some((m) => m.role === 'system'));
    const titleCalls = captured.filter((c) => !c.req.messages.some((m) => m.role === 'system'));

    expect(chatCalls).toHaveLength(1);
    expect(titleCalls.length).toBeGreaterThanOrEqual(1);
    expect(titleCalls.every((c) => c.light === true)).toBe(true);

    const sys = chatCalls[0].req.messages.find((m) => m.role === 'system')!.content || '';
    // Built-in & enabled skills stay as compact summaries, not full instructions
    expect(sys).toContain('**Verbose Guide** (/verbose): Short summary for compact catalog');
    expect(sys).not.toContain('SECRET_VERBOSE_INSTRUCTIONS_');
    expect(sys).toContain('skill_read');
    expect(sys.length).toBeLessThan(20_000);

    // Memory is capped around 4000 chars and prioritizes relevant kubernetes note
    expect(sys).toContain('RELEVANT_KUBERNETES_NOTE');
    expect(sys).toContain('other notes are not shown here: memory_list shows all of them.');
  });

  it('aggregates and deduplicates library files across standalone uploads, chats, and notebooks', async () => {
    const provider: LLMProvider = {
      id: 'lib-mock',
      async chat() {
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

    const client = await CoreClient.connect({ info, clientType: 'desktop' });
    closers.push(() => client.close());

    const sharedBytes = Buffer.from('SHARED_CONTENT_ABC').toString('base64');
    const uniqueBytes = Buffer.from('ONLY_NOTEBOOK_XYZ').toString('base64');

    // 1. Standalone upload
    const up = await client.call<{ file: any }>('library.upload', {
      name: 'readme.txt',
      mime: 'text/plain',
      dataBase64: sharedBytes,
    });
    expect(up.file.origin).toBe('made');

    // 2. Chat attachment with identical bytes -> deduplicates into same library entry with uses
    const { chat } = await client.call<{ chat: any }>('chat.create', { title: 'Doc Chat' });
    await client.call('chat.send', {
      chatId: chat.id,
      text: 'See file',
      attachments: [{ name: 'readme-copy.txt', mime: 'text/plain', dataBase64: sharedBytes }],
    });

    // 3. Notebook source with unique bytes -> appears in library as source
    const { notebook } = await client.call<{ notebook: any }>('notebook.create', {
      name: 'Study Lib',
      kind: 'study',
    });
    await client.call('notebook.source.add', {
      notebookId: notebook.id,
      kind: 'file',
      title: 'notes.md',
      mime: 'text/markdown',
      dataBase64: uniqueBytes,
    });

    const lib = await client.call<{ files: any[] }>('library.list', {});
    expect(lib.files).toHaveLength(2);

    const sharedEntry = lib.files.find((f) => f.blobHash === up.file.blobHash);
    expect(sharedEntry).toBeTruthy();
    expect(sharedEntry.uses.length).toBe(1);
    expect(sharedEntry.uses[0].chatId).toBe(chat.id);

    const readRes = await client.call<{ kind: string; text: string }>('library.read', {
      id: up.file.id,
    });
    expect(readRes.kind).toBe('text');
    expect(readRes.text).toBe('SHARED_CONTENT_ABC');

    await client.call('library.delete', { id: up.file.id });
    const afterDel = await client.call<{ files: any[] }>('library.list', {});
    // Note: standalone upload deleted, chat attachment copy remains as 'sent' + notebook source = 2 entries
    expect(afterDel.files.some((f) => f.origin === 'made')).toBe(false);

    // 4. Deleting chat attachment ('sent') and notebook source ('source') directly by id works
    const sentEntry = afterDel.files.find((f) => f.origin === 'sent');
    const sourceEntry = afterDel.files.find((f) => f.origin === 'source');
    expect(sentEntry).toBeTruthy();
    expect(sourceEntry).toBeTruthy();

    const delSent = await client.call<{ deleted: boolean }>('library.delete', { id: sentEntry.id });
    expect(delSent.deleted).toBe(true);
    const delSrc = await client.call<{ deleted: boolean }>('library.delete', { id: sourceEntry.id });
    expect(delSrc.deleted).toBe(true);

    const afterAllDel = await client.call<{ files: any[] }>('library.list', {});
    expect(afterAllDel.files).toHaveLength(0);

    // 5. Deleting a deduplicated upload+chat entry with everywhere:true removes both copies at once
    const up2 = await client.call<{ file: any }>('library.upload', {
      name: 'shared2.txt',
      mime: 'text/plain',
      dataBase64: sharedBytes,
    });
    await client.call('chat.send', {
      chatId: chat.id,
      text: 'See file 2',
      attachments: [{ name: 'shared2-copy.txt', mime: 'text/plain', dataBase64: sharedBytes }],
    });
    const mergedList = await client.call<{ files: any[] }>('library.list', {});
    expect(mergedList.files).toHaveLength(1);
    const delEverywhere = await client.call<{ deleted: boolean }>('library.delete', {
      id: up2.file.id,
      blobHash: mergedList.files[0].blobHash,
      everywhere: true,
    });
    expect(delEverywhere.deleted).toBe(true);
    const finalLib = await client.call<{ files: any[] }>('library.list', {});
    expect(finalLib.files).toHaveLength(0);

    // 6. Deleting from library must never delete chats, messages, message attachments, or notebook sources
    const chatAfter = await client.call<{ chat: any; messages: any[]; attachments: any[] }>('chat.get', {
      chatId: chat.id,
    });
    expect(chatAfter.chat.id).toBe(chat.id);
    expect(chatAfter.messages.length).toBeGreaterThanOrEqual(4);
    expect(chatAfter.attachments.length).toBe(2);
    const nbAfter = await client.call<{ sources: any[] }>('notebook.get', { notebookId: notebook.id });
    expect(nbAfter.sources).toHaveLength(1);
  });

  it('matches Android library parity: excludes quotes & locked chats, classifies URL sources as site, and avoids Invalid Date', async () => {
    const provider: LLMProvider = {
      id: 'lib-parity-mock',
      async chat() {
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

    const client = await CoreClient.connect({ info, clientType: 'desktop' });
    closers.push(() => client.close());

    // Quote attachment & synced PDF without timestamps in normal chat
    const { chat: openChat } = await client.call<{ chat: any }>('chat.create', { title: 'Open Chat' });
    const pdfBlob = server.chatStore.saveBlob(Buffer.from('%PDF-1.4\n%mock\n'));
    const quoteBlob = server.chatStore.saveBlob(Buffer.from('quoted snippet'));
    server.chatStore.importMessage(
      {
        schemaVersion: 1,
        type: 'Message',
        id: 'msg-sync-1',
        chatId: openChat.id,
        parentId: null,
        role: 'user',
        content: 'Check book',
        attachmentIds: ['att-pdf-1', 'att-quote-1'],
        reasoning: null,
        status: 'complete',
        model: null,
        createdAt: 1750000000000,
        updatedAt: 1750000000000,
        deletedAt: null,
      },
      [
        {
          id: 'att-pdf-1',
          kind: 'pdf',
          name: 'TextBook.pdf',
          mime: 'application/pdf',
          size: pdfBlob.size,
          blobHash: pdfBlob.hash,
          ownerKind: 'message',
          ownerId: 'msg-sync-1',
        } as any,
        {
          id: 'att-quote-1',
          kind: 'text',
          name: 'Quote 1',
          mime: 'text/x-devx-quote',
          size: quoteBlob.size,
          blobHash: quoteBlob.hash,
          ownerKind: 'message',
          ownerId: 'msg-sync-1',
        } as any,
      ],
    );

    // Locked chat attachment must be excluded
    const { chat: lockedChat } = await client.call<{ chat: any }>('chat.create', { title: 'Locked Chat' });
    await client.call('chat.update', { chatId: lockedChat.id, locked: true });
    await client.call('chat.send', {
      chatId: lockedChat.id,
      text: 'Secret file',
      attachments: [{ name: 'secret.txt', mime: 'text/plain', dataBase64: Buffer.from('top-secret').toString('base64') }],
    });

    // Notebook web source with text/plain mime + url must classify as 'site' and have valid timestamps
    const { notebook } = await client.call<{ notebook: any }>('notebook.create', { name: 'Web NB', kind: 'study' });
    const webBlob = server.chatStore.saveBlob(Buffer.from('Extracted webpage body'));
    server.notebookStore.importSource({
      schemaVersion: 1,
      type: 'Source',
      id: 'src-web-1',
      spaceKind: 'study',
      spaceId: notebook.id,
      kind: 'web',
      title: 'TypeScript Docs.txt',
      mime: 'text/plain',
      size: webBlob.size,
      url: 'https://www.typescriptlang.org/docs/',
      blobHash: webBlob.hash,
      text: '',
      summary: '',
      enabled: true,
    } as any);

    const lib = await client.call<{ files: any[] }>('library.list', {});
    expect(lib.files.some((f) => f.mime === 'text/x-devx-quote')).toBe(false);
    expect(lib.files.some((f) => f.name === 'secret.txt')).toBe(false);

    const pdfEntry = lib.files.find((f) => f.id === 'att-pdf-1');
    expect(pdfEntry).toBeTruthy();
    expect(pdfEntry.updatedAt).toBe(1750000000000);
    expect(Number.isFinite(pdfEntry.firstSeenAt) && pdfEntry.firstSeenAt > 0).toBe(true);

    const siteEntry = lib.files.find((f) => f.id === 'src-web-1');
    expect(siteEntry).toBeTruthy();
    expect(siteEntry.kind).toBe('site');
    expect(Number.isFinite(siteEntry.updatedAt) && siteEntry.updatedAt > 0).toBe(true);
  });
});
