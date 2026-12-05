import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { LLMProvider } from '../../src/core/types.js';

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-sync-test-'));
process.env.DEVX_SESSIONS_DIR = path.join(work, 'sessions');
process.env.DEVX_CONFIG_PATH = path.join(work, 'config.json');
process.env.DEVX_MCP_PATH = path.join(work, 'mcp.json');

import { RemoteStore } from '../../src/remote/store.js';
import { CoreClient } from '../../src/serve/client.js';
import { CoreServer } from '../../src/serve/server.js';
import { WebDavSyncBackend } from '../../src/sync/backend.js';
import {
  computeSas,
  deriveVaultKeys,
  generateSrk,
  openFile,
  sealFile,
  unwrapSrkWithPassphrase,
  wrapSrkWithPassphrase,
} from '../../src/sync/crypto.js';
import { HlcClock, SyncEnvelope, formatHlc, mergeEnvelope } from '../../src/sync/hlc.js';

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

function makeDir(prefix: string) {
  const dir = fs.mkdtempSync(path.join(work, prefix));
  fs.chmodSync(dir, 0o700);
  return dir;
}

describe('Stage 6 HLC, Merge & DXS1 Crypto', () => {
  it('enforces HLC monotonicity, drift clamp, and per-field/per-key LWW merge', () => {
    const devA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const devB = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

    const clk = new HlcClock(devA);
    const h1 = clk.tick(1000);
    const h2 = clk.tick(1000);
    expect(h1 < h2).toBe(true);

    const drift = clk.recv(formatHlc(5_000_000, 0, devB), 2000);
    expect(drift.driftClamped).toBe(true);

    const local: SyncEnvelope = {
      id: 'chat-1',
      type: 'Chat',
      hlc: formatHlc(2000, 0, devA),
      deviceId: devA,
      deleted: false,
      schemaVersion: 1,
      payload: {
        title: 'Local New Title',
        pinned: false,
        selectedChildren: { root: 'm1', m1: 'a1' },
        _fh: {
          title: formatHlc(3000, 0, devA),
          pinned: formatHlc(1000, 0, devA),
          'selectedChildren.root': formatHlc(1000, 0, devA),
          'selectedChildren.m1': formatHlc(3000, 0, devA),
        },
      },
    };

    const remote: SyncEnvelope = {
      id: 'chat-1',
      type: 'Chat',
      hlc: formatHlc(2500, 0, devB),
      deviceId: devB,
      deleted: false,
      schemaVersion: 1,
      payload: {
        title: 'Remote Old Title',
        pinned: true,
        selectedChildren: { root: 'm1', m2: 'b2' },
        _fh: {
          title: formatHlc(1500, 0, devB),
          pinned: formatHlc(2500, 0, devB),
          'selectedChildren.root': formatHlc(1000, 0, devB),
          'selectedChildren.m2': formatHlc(2500, 0, devB),
        },
      },
    };

    const merged = mergeEnvelope(local, remote);
    expect(merged.payload?.title).toBe('Local New Title');
    expect(merged.payload?.pinned).toBe(true);
    expect(merged.payload?.selectedChildren).toEqual({ root: 'm1', m1: 'a1', m2: 'b2' });
  });

  it('seals/opens DXS1 files with AAD path binding and PBKDF2 recovery wrap', () => {
    const srk = generateSrk();
    const keys = deriveVaultKeys(srk, 1);
    const sas = computeSas(keys.vaultId, srk);
    expect(sas).toMatch(/^\d{3} \d{3}$/);

    const sealed = sealFile({
      key: keys.kData,
      epoch: 1,
      domainTag: 'rec:Chat',
      targetPath: 'records/Chat/ab/abcdef.enc',
      plaintext: Buffer.from('{"secret":"hello"}', 'utf8'),
    });

    const opened = openFile({
      key: keys.kData,
      domainTag: 'rec:Chat',
      targetPath: 'records/Chat/ab/abcdef.enc',
      data: sealed,
    });
    expect(opened.plaintext.toString('utf8')).toBe('{"secret":"hello"}');

    // Moving encrypted file to another path fails AAD verification
    expect(() =>
      openFile({
        key: keys.kData,
        domainTag: 'rec:Chat',
        targetPath: 'records/Chat/cd/other.enc',
        data: sealed,
      }),
    ).toThrow();

    // Fast PBKDF2 test rounds (1000 instead of 600_000 for speed)
    const wrap = wrapSrkWithPassphrase(srk, 'my-secret-pass', 1000);
    expect(unwrapSrkWithPassphrase(wrap, 'my-secret-pass').equals(srk)).toBe(true);
    expect(() => unwrapSrkWithPassphrase(wrap, 'wrong-pass')).toThrow();
  });
});

describe('Stage 6 E2E 2-Device Sync (Folder & WebDAV)', () => {
  it('syncs chats, attachments, notebooks, cards, memory, persona across 2 servers and resolves offline conflicts', async () => {
    const mockProvider: LLMProvider = {
      id: 'sync-mock',
      async chat(req) {
        const last = [...req.messages].reverse().find((m) => m.role === 'user');
        return { content: `Echo: ${last?.content}` };
      },
    };

    const vaultFolder = makeDir('vault-');
    const dirA = makeDir('devA-');
    const dirB = makeDir('devB-');
    const cfgA = path.join(dirA, 'devxrc.json');
    const cfgB = path.join(dirB, 'devxrc.json');
    fs.writeFileSync(
      cfgA,
      JSON.stringify({
        language: 'ru',
        theme: 'midnight',
        provider: 'openai',
        model: 'gpt-4o',
        baseUrls: { openai: 'https://api.openai.com/v1' },
        apiKeys: { openai: 'sk-super-secret-api-key-999' },
        customProviders: {
          'custom-local': { name: 'LocalGW', baseUrl: 'http://127.0.0.1:8080/v1' },
        },
      }),
    );
    fs.writeFileSync(cfgB, JSON.stringify({ language: 'en', theme: 'black' }));

    const serverA = new CoreServer({
      devxDir: dirA,
      configPath: cfgA,
      store: new RemoteStore(path.join(dirA, 'remote')),
      port: 0,
      withControl: false,
      chatProviderFactory: () => mockProvider,
    });
    const serverB = new CoreServer({
      devxDir: dirB,
      configPath: cfgB,
      store: new RemoteStore(path.join(dirB, 'remote')),
      port: 0,
      withControl: false,
      chatProviderFactory: () => mockProvider,
    });

    const infoA = await serverA.start();
    const infoB = await serverB.start();
    closers.push(() => serverA.stop(), () => serverB.stop());

    const eventsA: any[] = [];
    const clientA = await CoreClient.connect({ info: infoA, clientType: 'desktop', name: 'PC-A' });
    clientA.onGlobal = (e) => eventsA.push(e);
    const clientB = await CoreClient.connect({ info: infoB, clientType: 'desktop', name: 'PC-B' });
    closers.push(() => clientA.close(), () => clientB.close());

    expect(infoA.capabilities).toContain('sync');

    // Create entities on Device A
    const proj = await clientA.call<{ project: any }>('project.create', {
      name: 'Synced Project',
      instructions: 'SYNCED_PROJECT_INST',
    });
    const chat = await clientA.call<{ chat: any }>('chat.create', {
      title: 'Original Chat',
      projectId: proj.project.id,
    });
    const archChat = await clientA.call<{ chat: any }>('chat.create', { title: 'Archived Chat' });
    await clientA.call('chat.update', { chatId: archChat.chat.id, archived: true });
    const imgB64 = Buffer.from('SECRET_PNG_DATA_123').toString('base64');
    await clientA.call('chat.send', {
      chatId: chat.chat.id,
      text: 'Hello across devices',
      attachments: [{ name: 'photo.png', mime: 'image/png', dataBase64: imgB64 }],
    });
    await until(() => eventsA.some((e) => e.e === 'chat.stream' && e.kind === 'done'));

    const nb = await clientA.call<{ notebook: any }>('notebook.create', {
      name: 'Biology',
      kind: 'study',
    });
    await clientA.call('notebook.cards.create', {
      notebookId: nb.notebook.id,
      front: 'ATP?',
      back: 'Cellular energy currency',
    });
    await clientA.call('memory.create', { text: 'SECRET_MEMORY_FACT_XYZ' });
    await clientA.call('persona.update', { assistantName: 'Atlas', customInstructions: 'Be crisp.' });

    // Configure sync on A and push
    await clientA.call('sync.configure', {
      backend: { type: 'folder', path: vaultFolder },
      deviceName: 'PC-A',
    });
    const pushStats = await clientA.call<{ stats: any }>('sync.now');
    expect(pushStats.stats.pushed).toBeGreaterThanOrEqual(6);
    expect(pushStats.stats.blobsUp).toBe(1);

    // Zero-knowledge check: no plaintext strings inside encrypted vault records
    const recRoot = path.join(vaultFolder, 'devx-sync', 'v1', 'records');
    const chatFiles = fs.readdirSync(path.join(recRoot, 'Chat'), { recursive: true }) as string[];
    const encSample = fs.readFileSync(
      path.join(recRoot, 'Chat', chatFiles.find((f) => f.endsWith('.enc'))!),
    );
    expect(encSample.toString('utf8')).not.toContain('Original Chat');

    const secDir = path.join(vaultFolder, 'devx-sync', 'v1', 'secrets');
    const secFiles = fs.readdirSync(secDir);
    expect(secFiles.length).toBeGreaterThanOrEqual(1);
    const encSecretSample = fs.readFileSync(path.join(secDir, secFiles[0]));
    expect(encSecretSample.toString('utf8')).not.toContain('sk-super-secret-api-key-999');

    // Pair Device B via export/import
    const pair = await clientA.call<{ code: string; sas: string }>('sync.pair.export', {});
    expect(pair.code.startsWith('devx-sync1:')).toBe(true);
    expect(pair.sas).toMatch(/^\d{3} \d{3}$/);

    const importRes = await clientB.call<{ stats: any }>('sync.pair.import', {
      code: pair.code,
      folderPath: vaultFolder,
      deviceName: 'PC-B',
    });
    expect(importRes.stats.pulled).toBeGreaterThanOrEqual(6);
    expect(importRes.stats.blobsDown).toBe(1);

    // Verify all data + blob arrived on B
    const bChat = await clientB.call<any>('chat.get', { chatId: chat.chat.id });
    expect(bChat.chat.title).toBe('Original Chat');
    expect(bChat.activePath).toHaveLength(2);
    expect(bChat.attachments).toHaveLength(1);
    const bBlob = await clientB.call<{ base64: string }>('blob.get', {
      hash: bChat.attachments[0].blobHash,
      mime: 'image/png',
    });
    expect(bBlob.base64).toBe(imgB64);

    const bNbs = await clientB.call<{ notebooks: any[] }>('notebook.list');
    expect(bNbs.notebooks).toHaveLength(1);
    expect(bNbs.notebooks[0].cardCount).toBe(1);

    const bMem = await clientB.call<{ notes: any[] }>('memory.list', {});
    expect(bMem.notes[0].text).toBe('SECRET_MEMORY_FACT_XYZ');

    const bPersona = await clientB.call<{ persona: any }>('persona.get');
    expect(bPersona.persona.assistantName).toBe('Atlas');

    const bArchived = await clientB.call<{ chats: any[] }>('chat.list', { archived: true });
    expect(bArchived.chats.some((c) => c.id === archChat.chat.id && c.archived)).toBe(true);

    const parsedCfgB = JSON.parse(fs.readFileSync(cfgB, 'utf8'));
    expect(parsedCfgB.apiKeys?.openai).toBe('sk-super-secret-api-key-999');
    expect(parsedCfgB.customProviders?.['custom-local']?.baseUrl).toBe('http://127.0.0.1:8080/v1');
    expect(parsedCfgB.theme).toBe('midnight');
    expect(parsedCfgB.language).toBe('ru');

    // Offline conflict on same Chat: A changes title, B pins chat + 50ms later
    await clientA.call('chat.update', { chatId: chat.chat.id, title: 'Renamed On A' });
    await new Promise((r) => setTimeout(r, 15));
    await clientB.call('chat.update', { chatId: chat.chat.id, pinned: true });

    await clientA.call('sync.now');
    await clientB.call('sync.now');
    await clientA.call('sync.now');

    const finalA = await clientA.call<any>('chat.get', { chatId: chat.chat.id });
    const finalB = await clientB.call<any>('chat.get', { chatId: chat.chat.id });
    expect(finalA.chat.title).toBe('Renamed On A');
    expect(finalA.chat.pinned).toBe(true);
    expect(finalB.chat.title).toBe('Renamed On A');
    expect(finalB.chat.pinned).toBe(true);
  });

  it('supports WebDavSyncBackend MKCOL, PUT, MOVE, PROPFIND, GET, DELETE', async () => {
    const store = new Map<string, Buffer>();
    const dirs = new Set<string>(['/']);

    const server = http.createServer(async (req, res) => {
      const urlPath = decodeURIComponent(new URL(req.url || '/', 'http://127.0.0.1').pathname);
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const body = Buffer.concat(chunks);

      if (req.method === 'MKCOL') {
        dirs.add(urlPath.replace(/\/+$/, '') || '/');
        res.statusCode = 201;
        res.end();
        return;
      }
      if (req.method === 'PUT') {
        store.set(urlPath, body);
        res.statusCode = 201;
        res.end();
        return;
      }
      if (req.method === 'MOVE') {
        const dest = req.headers.destination as string;
        const destPath = decodeURIComponent(new URL(dest).pathname);
        const data = store.get(urlPath);
        if (!data) {
          res.statusCode = 404;
          res.end();
          return;
        }
        store.set(destPath, data);
        store.delete(urlPath);
        res.statusCode = 204;
        res.end();
        return;
      }
      if (req.method === 'GET') {
        const data = store.get(urlPath);
        if (!data) {
          res.statusCode = 404;
          res.end();
          return;
        }
        res.statusCode = 200;
        res.end(data);
        return;
      }
      if (req.method === 'DELETE') {
        store.delete(urlPath);
        res.statusCode = 204;
        res.end();
        return;
      }
      if (req.method === 'PROPFIND') {
        const cleanDir = urlPath.replace(/\/+$/, '');
        const items = new Set<string>();
        items.add(cleanDir);
        for (const k of store.keys()) {
          if (k.startsWith(cleanDir + '/')) {
            const rest = k.slice(cleanDir.length + 1);
            if (!rest.includes('/')) items.add(k);
          }
        }
        const xml =
          '<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">' +
          Array.from(items)
            .map((p) => `<D:response><D:href>${p}</D:href></D:response>`)
            .join('') +
          '</D:multistatus>';
        res.statusCode = 207;
        res.setHeader('Content-Type', 'application/xml');
        res.end(xml);
        return;
      }
      res.statusCode = 405;
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as any).port;
    closers.push(
      () => new Promise<void>((resolve) => server.close(() => resolve())),
    );

    const dav = new WebDavSyncBackend({
      url: `http://127.0.0.1:${port}/dav`,
      user: 'u',
      password: 'p',
      deviceId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    });

    const probe = await dav.test();
    expect(probe.ok).toBe(true);

    await dav.put('indices/abc/head.enc', Buffer.from('hello-dav'));
    expect((await dav.get('indices/abc/head.enc'))?.toString('utf8')).toBe('hello-dav');
    expect(await dav.list('indices/abc')).toEqual(['head.enc']);

    await dav.delete('indices/abc/head.enc');
    expect(await dav.get('indices/abc/head.enc')).toBeNull();
  });

  it('supports direct peer sync (sync.peer.*) and remote.pair QR generation', async () => {
    const devxDir = path.join(work, 'peer-sync-devx');
    const cfgPath = path.join(work, 'peer-sync-cfg.json');
    fs.writeFileSync(cfgPath, JSON.stringify({ provider: 'openai', model: 'gpt-5' }));
    const remoteStore = new RemoteStore(path.join(devxDir, 'remote'));
    remoteStore.settings.relay = false;
    remoteStore.settings.port = 0;

    const srv = new CoreServer({
      devxDir,
      configPath: cfgPath,
      store: remoteStore,
      port: 0,
      withControl: false,
      withRemote: false,
    });
    const info = await srv.start();
    closers.push(() => srv.stop());

    const client = await CoreClient.connect({ info, clientType: 'desktop', name: 'PC-Peer' });
    closers.push(() => client.close());

    const pairRes = await client.call<{ uri: string; qrModules: boolean[][] }>('remote.pair');
    expect(pairRes.uri.startsWith('devx1:')).toBe(true);
    expect(pairRes.qrModules.length).toBeGreaterThan(15);
    expect(pairRes.qrModules[0].length).toBe(pairRes.qrModules.length);

    const statusRes = await client.call<{ running: boolean; port: number; devices: any[] }>('remote.status');
    expect(statusRes.running).toBe(true);
    expect(statusRes.port).toBeGreaterThan(0);

    const peerInfo = await client.call<{ vaultId: string; srk: string; epoch: number }>('sync.peer.info');
    expect(peerInfo.vaultId).toHaveLength(32);
    expect(Buffer.from(peerInfo.srk, 'base64')).toHaveLength(32);

    // Chunked put + list + chunked get + delete + pull
    const big = Buffer.alloc(600_000, 0xab);
    const half = 300_000;
    await client.call('sync.peer.put', {
      path: 'blobs/aa/test.0.enc',
      uploadId: 'u1',
      chunkIndex: 0,
      totalChunks: 2,
      dataBase64: big.subarray(0, half).toString('base64'),
    });
    await client.call('sync.peer.put', {
      path: 'blobs/aa/test.0.enc',
      uploadId: 'u1',
      chunkIndex: 1,
      totalChunks: 2,
      dataBase64: big.subarray(half).toString('base64'),
    });

    const listRes = await client.call<{ entries: string[] }>('sync.peer.list', { dir: 'blobs/aa' });
    expect(listRes.entries).toContain('test.0.enc');

    const g1 = await client.call<{ found: boolean; total: number; dataBase64: string }>('sync.peer.get', {
      path: 'blobs/aa/test.0.enc',
      offset: 0,
      len: 384 * 1024,
    });
    const g2 = await client.call<{ found: boolean; total: number; dataBase64: string }>('sync.peer.get', {
      path: 'blobs/aa/test.0.enc',
      offset: 384 * 1024,
      len: 384 * 1024,
    });
    const joined = Buffer.concat([Buffer.from(g1.dataBase64, 'base64'), Buffer.from(g2.dataBase64, 'base64')]);
    expect(joined.equals(big)).toBe(true);

    await client.call('sync.peer.delete', { path: 'blobs/aa/test.0.enc' });
    const gMissing = await client.call<{ found: boolean }>('sync.peer.get', { path: 'blobs/aa/test.0.enc' });
    expect(gMissing.found).toBe(false);

    const pullRes = await client.call<{ ok: boolean }>('sync.peer.pull');
    expect(pullRes.ok).toBe(true);

    // Batch put & batch get
    await client.call('sync.peer.putBatch', {
      files: [
        { path: 'records/Chat/b1/one.enc', dataBase64: Buffer.from('one').toString('base64') },
        { path: 'records/Chat/b2/two.enc', dataBase64: Buffer.from('two').toString('base64') },
      ],
    });
    const batchGot = await client.call<{ files: Array<{ path: string; found: boolean; dataBase64?: string }> }>('sync.peer.getBatch', {
      paths: ['records/Chat/b1/one.enc', 'records/Chat/b2/two.enc', 'records/Chat/missing.enc'],
    });
    expect(batchGot.files).toHaveLength(3);
    expect(Buffer.from(batchGot.files[0].dataBase64!, 'base64').toString()).toBe('one');
    expect(batchGot.files[2].found).toBe(false);

    // Device removal RPC
    remoteStore.addDevice({
      did: 'deadbeef00112233',
      name: 'OldPhone',
      pub: Buffer.alloc(32, 1),
      addedAt: 1,
      lastSeen: 1,
    });
    const rmRes = await client.call<{ ok: boolean; devices: Array<{ did: string }> }>('remote.device.remove', {
      did: 'deadbeef00112233',
    });
    expect(rmRes.ok).toBe(true);
    expect(rmRes.devices.some((d) => d.did === 'deadbeef00112233')).toBe(false);
  });

  it('merges empty PC with populated peer cleanly (union of chats, projects, notebooks, library, keys — zero deletions)', async () => {
    const emptyPcDir = makeDir('union-pc-');
    const populatedPeerDir = makeDir('union-peer-');
    const emptyPcCfg = path.join(emptyPcDir, 'cfg.json');
    const peerCfg = path.join(populatedPeerDir, 'cfg.json');
    fs.writeFileSync(emptyPcCfg, '{}');
    fs.writeFileSync(
      peerCfg,
      JSON.stringify({
        language: 'ru',
        theme: 'oled',
        provider: 'openai',
        model: 'gpt-5',
        apiKeys: { openai: 'sk-peer-key-union' },
      }),
    );

    const pcSrv = new CoreServer({
      devxDir: emptyPcDir,
      configPath: emptyPcCfg,
      store: new RemoteStore(path.join(emptyPcDir, 'remote')),
      port: 0,
      withControl: false,
    });
    const peerSrv = new CoreServer({
      devxDir: populatedPeerDir,
      configPath: peerCfg,
      store: new RemoteStore(path.join(populatedPeerDir, 'remote')),
      port: 0,
      withControl: false,
    });

    const pcInfo = await pcSrv.start();
    const peerInfo = await peerSrv.start();
    closers.push(() => pcSrv.stop(), () => peerSrv.stop());

    const pcClient = await CoreClient.connect({ info: pcInfo, clientType: 'desktop', name: 'EmptyPC' });
    const peerClient = await CoreClient.connect({ info: peerInfo, clientType: 'desktop', name: 'Phone' });
    closers.push(() => pcClient.close(), () => peerClient.close());

    // Peer already has a chat, project, notebook, and library file before syncing with empty PC
    await peerClient.call('project.create', { name: 'PhoneProject' });
    await peerClient.call('chat.create', { title: 'Phone Only Chat' });
    await peerClient.call('notebook.create', { name: 'PhoneNotebook', kind: 'study' });

    const vaultPath = makeDir('union-vault-');
    await pcClient.call('sync.configure', { backend: { type: 'folder', path: vaultPath }, deviceName: 'PC' });
    await pcClient.call('sync.now');
    const pair = await pcClient.call<{ code: string }>('sync.pair.export');

    await peerClient.call('sync.pair.import', { code: pair.code, folderPath: vaultPath, deviceName: 'Phone' });
    await pcClient.call('sync.now');

    const pcChats = await pcClient.call<{ chats: any[] }>('chat.list');
    const pcProjs = await pcClient.call<{ projects: any[] }>('project.list');
    const pcNbs = await pcClient.call<{ notebooks: any[] }>('notebook.list');
    expect(pcChats.chats.some((c) => c.title === 'Phone Only Chat')).toBe(true);
    expect(pcProjs.projects.some((p) => p.name === 'PhoneProject')).toBe(true);
    expect(pcNbs.notebooks.some((n) => n.name === 'PhoneNotebook')).toBe(true);

    // Configured peer settings + API key must not be wiped by empty PC
    const parsedPcCfg = JSON.parse(fs.readFileSync(emptyPcCfg, 'utf8'));
    expect(parsedPcCfg.apiKeys?.openai).toBe('sk-peer-key-union');
    expect(parsedPcCfg.theme).toBe('oled');
  });
});
