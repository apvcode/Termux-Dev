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
    expect(skillsRes.skills.some((s) => s.slug === 'summarize' && s.builtin)).toBe(true);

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

    expect(captured).toHaveLength(1);
    const sys = captured[0].messages.find((m) => m.role === 'system')?.content || '';
    expect(sys).toContain('Your name is Ada.');
    expect(sys).toContain('PREFER_TYPESCRIPT_EXAMPLES');
    expect(sys).toContain('Do not use emojis.');
    expect(sys).toContain('USER_LIVES_IN_TBILISI');
    expect(sys).not.toContain('EXPIRED_MEMORY_SHOULD_NOT_APPEAR');
    expect(sys).toContain('INSPECT_LIFETIMES_CAREFULLY');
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
  });
});
