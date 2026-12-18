import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { RemoteStore } from '../../src/remote/store.js';
import { ChatStore } from '../../src/serve/chat-store.js';
import { CoreClient } from '../../src/serve/client.js';
import { NotebookStore } from '../../src/serve/notebook-store.js';
import { PersonalStore } from '../../src/serve/personal-store.js';
import { CoreServer } from '../../src/serve/server.js';

const tmpDirs: string[] = [];
const closers: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const c of closers.splice(0).reverse()) await c();
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('clearAll() for chat data preserves agent sessions', () => {
  it('clears chats, projects, blobs, notebooks, memory, skills, persona, and library while leaving sessions intact', () => {
    const devxDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-clear-chats-'));
    tmpDirs.push(devxDir);

    const sessionsDir = path.join(devxDir, 'sessions');
    fs.mkdirSync(sessionsDir, { recursive: true });
    const agentSessionFile = path.join(sessionsDir, 'sess_keep.json');
    fs.writeFileSync(agentSessionFile, JSON.stringify({ id: 'sess_keep', messages: ['keep me'] }));

    const chatStore = new ChatStore(devxDir);
    const notebookStore = new NotebookStore(devxDir, chatStore);
    const personalStore = new PersonalStore(devxDir, chatStore, notebookStore);

    const project = chatStore.createProject({ name: 'Test Project' });
    const chat = chatStore.createChat({ title: 'Test Chat', projectId: project.id });
    chatStore.saveBlob(Buffer.from('hello blob'));
    const nb = notebookStore.createNotebook({ kind: 'study', name: 'Test Notebook' });
    notebookStore.addSource(nb.id, { kind: 'text', title: 'Src', text: 'Source body' });
    notebookStore.createCard(nb.id, { front: 'Q', back: 'A' });
    personalStore.updatePersona({ style: 'friendly' });
    personalStore.createMemory({ text: 'Remember this fact', scope: 'global' });
    personalStore.createSkill({ name: 'Custom Skill', instructionsMarkdown: 'Be concise' });
    personalStore.uploadLibraryFile({ name: 'notes.txt', text: 'Standalone library doc' });

    expect(chatStore.listProjects(true)).toHaveLength(1);
    expect(chatStore.listChats({ archived: false })).toHaveLength(1);
    expect(notebookStore.listNotebooks(true)).toHaveLength(1);
    expect(personalStore.listMemory()).toHaveLength(1);

    const chatRes = chatStore.clearAll();
    const nbRes = notebookStore.clearAll();
    const persRes = personalStore.clearAll();

    expect(chatRes).toEqual({ chats: 1, projects: 1, blobs: 3 });
    expect(nbRes).toEqual({ notebooks: 1 });
    expect(persRes).toEqual({ memory: 1, skills: 1, library: 1 });

    expect(chatStore.listProjects(true)).toEqual([]);
    expect(chatStore.listChats({ archived: false })).toEqual([]);
    expect(fs.readdirSync(chatStore.chatsDir)).toEqual([]);
    expect(fs.readdirSync(chatStore.blobsDir)).toEqual([]);
    expect(notebookStore.listNotebooks(true)).toEqual([]);
    expect(fs.readdirSync(notebookStore.notebooksDir)).toEqual([]);
    expect(personalStore.listMemory()).toEqual([]);
    expect(personalStore.listStandaloneLibrary()).toEqual([]);
    expect(fs.existsSync(personalStore.personaFile)).toBe(false);
    expect(fs.existsSync(personalStore.skillsFile)).toBe(false);

    // Agent sessions directory and file must remain completely untouched
    expect(fs.existsSync(agentSessionFile)).toBe(true);
    expect(JSON.parse(fs.readFileSync(agentSessionFile, 'utf8')).id).toBe('sess_keep');

    // Suppress unused variable lint if needed
    expect(chat.id).toBeTruthy();
    expect(nb.id).toBeTruthy();
  });

  it('data.clearAll RPC wipes chats, memory, devices, and sync state while preserving CLI config, MCP, providers, and agent sessions', async () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-wipe-all-'));
    tmpDirs.push(work);
    const devxDir = path.join(work, '.devx');
    const sessionsDir = path.join(work, 'sessions');
    const configFile = path.join(work, 'devxrc.json');
    const mcpFile = path.join(work, 'mcp.json');
    fs.mkdirSync(devxDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(sessionsDir, { recursive: true, mode: 0o700 });

    const prevSessions = process.env.DEVX_SESSIONS_DIR;
    const prevConfig = process.env.DEVX_CONFIG_PATH;
    const prevMcp = process.env.DEVX_MCP_PATH;
    const prevRemote = process.env.DEVX_REMOTE_DIR;
    process.env.DEVX_SESSIONS_DIR = sessionsDir;
    process.env.DEVX_CONFIG_PATH = configFile;
    process.env.DEVX_MCP_PATH = mcpFile;
    process.env.DEVX_REMOTE_DIR = path.join(devxDir, 'remote');
    closers.push(() => {
      if (prevSessions === undefined) delete process.env.DEVX_SESSIONS_DIR;
      else process.env.DEVX_SESSIONS_DIR = prevSessions;
      if (prevConfig === undefined) delete process.env.DEVX_CONFIG_PATH;
      else process.env.DEVX_CONFIG_PATH = prevConfig;
      if (prevMcp === undefined) delete process.env.DEVX_MCP_PATH;
      else process.env.DEVX_MCP_PATH = prevMcp;
      if (prevRemote === undefined) delete process.env.DEVX_REMOTE_DIR;
      else process.env.DEVX_REMOTE_DIR = prevRemote;
    });

    fs.writeFileSync(
      configFile,
      JSON.stringify({
        provider: 'openai',
        model: 'gpt-4o',
        apiKeys: { openai: 'sk-test-secret' },
        customProviders: { 'custom-gw': { name: 'GW', baseUrl: 'https://gw.example/v1' } },
      }),
    );
    fs.writeFileSync(`${configFile}.bak`, '{"provider":"openai"}');
    fs.writeFileSync(mcpFile, JSON.stringify({ mcpServers: { demo: { command: 'echo' } } }));
    fs.writeFileSync(path.join(sessionsDir, 'sess_wipe.json'), JSON.stringify({ id: 'sess_wipe' }));
    fs.mkdirSync(path.join(devxDir, 'sync-vault'), { recursive: true });
    fs.writeFileSync(path.join(devxDir, 'sync-config.json'), JSON.stringify({ deviceId: 'pc1' }));

    const server = new CoreServer({
      devxDir,
      configPath: configFile,
      store: new RemoteStore(path.join(devxDir, 'remote')),
      port: 0,
      withControl: false,
      withRemote: false,
    });
    const info = await server.start();
    closers.push(() => server.stop());

    const client = await CoreClient.connect({ devxDir, info, clientType: 'desktop', name: 'TestUI' });
    closers.push(() => client.close());

    await client.call('chat.create', { title: 'Bye Chat' });
    await client.call('memory.create', { text: 'Bye Fact', scope: 'person' });
    await client.call('providers.overrides.set', {
      providerId: 'openai',
      customModels: [{ id: 'custom-m', name: 'Custom M' }],
      overrides: {},
    });

    const res = await client.call<{ ok: boolean }>('data.clearAll', { confirm: true });
    expect(res.ok).toBe(true);

    expect(fs.existsSync(configFile)).toBe(true);
    expect(fs.existsSync(`${configFile}.bak`)).toBe(true);
    expect(fs.existsSync(mcpFile)).toBe(true);
    expect(fs.existsSync(path.join(sessionsDir, 'sess_wipe.json'))).toBe(true);
    expect(fs.existsSync(path.join(devxDir, 'sync-config.json'))).toBe(false);
    expect(fs.existsSync(path.join(devxDir, 'sync-vault'))).toBe(false);
    expect(fs.existsSync(path.join(devxDir, 'model-overrides.json'))).toBe(false);
    expect(server.chatStore.listChats({ archived: true })).toEqual([]);
    expect(server.personalStore.listMemory()).toEqual([]);

    const provAfter = await client.call<{ providers: any[] }>('providers.list');
    expect(provAfter.providers.length).toBeGreaterThan(0);
  });

  it('data.clearChats clears only chat files while preserving projects, notebooks, blobs, memory, skills, and persona', async () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-clear-chats-only-'));
    tmpDirs.push(work);
    const devxDir = path.join(work, '.devx');
    const configFile = path.join(work, 'devxrc.json');
    fs.mkdirSync(devxDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(configFile, JSON.stringify({ provider: 'openai', model: 'gpt-4o' }));

    const server = new CoreServer({
      devxDir,
      configPath: configFile,
      store: new RemoteStore(path.join(devxDir, 'remote')),
      port: 0,
      withControl: false,
      withRemote: false,
    });
    const info = await server.start();
    closers.push(() => server.stop());

    const client = await CoreClient.connect({ devxDir, info, clientType: 'desktop', name: 'TestUI' });
    closers.push(() => client.close());

    const proj = await client.call<{ project: any }>('project.create', { name: 'Keep Project' });
    const nb = await client.call<{ notebook: any }>('notebook.create', { name: 'Keep Notebook', kind: 'study' });
    await client.call('notebook.source.add', {
      notebookId: nb.notebook.id,
      kind: 'text',
      title: 'Keep Source',
      text: 'Important source body',
    });
    await client.call('chat.create', { title: 'Delete Chat 1', projectId: proj.project.id });
    await client.call('memory.create', { text: 'Keep Fact', scope: 'person' });
    const libUp = await client.call<{ file: any }>('library.upload', { name: 'keep.txt', text: 'Keep Lib' });

    const res = await client.call<{ ok: boolean }>('data.clearChats', { confirm: true });
    expect(res.ok).toBe(true);

    expect(server.chatStore.listChats({ archived: true })).toEqual([]);
    expect(server.chatStore.listProjects(true)).toHaveLength(1);
    expect(server.notebookStore.listNotebooks(true)).toHaveLength(1);
    expect(server.notebookStore.listSources(nb.notebook.id)).toHaveLength(1);
    expect(server.personalStore.listMemory()).toHaveLength(1);
    expect(server.personalStore.listLibrary().some((f) => f.id === libUp.file.id)).toBe(true);
  });
});
