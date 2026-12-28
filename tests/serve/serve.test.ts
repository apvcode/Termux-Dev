import fs from 'fs';
import http from 'http';
import net from 'net';
import os from 'os';
import path from 'path';
import WebSocket from 'ws';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { LLMProvider } from '../../src/core/types.js';

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-serve-test-'));
process.env.DEVX_SESSIONS_DIR = path.join(work, 'sessions');
process.env.DEVX_CONFIG_PATH = path.join(work, 'config.json');
process.env.DEVX_MCP_PATH = path.join(work, 'mcp.json');

import { inProcessWorkerFactory } from '../../src/remote/host.js';
import { ControlClient, controlPath } from '../../src/remote/control.js';
import { RemoteStore } from '../../src/remote/store.js';
import { CoreClient } from '../../src/serve/client.js';
import {
  acquireServeLock,
  probeServe,
  readServeInfo,
  releaseServeLock,
  serveInfoPath,
  serveLockPath,
  writeServeInfo,
} from '../../src/serve/discovery.js';
import { extractBearerToken, isAllowedLocalHost, isAllowedOrigin, verifyToken } from '../../src/serve/security.js';
import { CoreServer } from '../../src/serve/server.js';

const usage = { promptTokens: 10, completionTokens: 5, totalTokens: 15, cost: 0 };

function echoProvider(): LLMProvider {
  return {
    id: 'echo',
    async chat(req) {
      const last = [...req.messages].reverse().find((m) => m.role === 'user');
      return { content: `echo: ${last?.content.split('\n\n--- Attached')[0]}`, usage };
    },
  };
}

const closers: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of closers.splice(0).reverse()) await c();
});

beforeAll(() => {
  fs.writeFileSync(
    process.env.DEVX_CONFIG_PATH!,
    JSON.stringify({ provider: 'fake', model: 'm1', baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'k', maxContextTokens: 50000 }),
  );
});

const until = async (check: () => boolean, ms = 3000) => {
  for (let i = 0; i < ms / 20 && !check(); i++) await new Promise((r) => setTimeout(r, 20));
};

function makeDevxDir() {
  const dir = fs.mkdtempSync(path.join(work, 'devx-'));
  return dir;
}

function httpRequest(urlStr: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.get(urlStr, { headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on('error', reject);
  });
}

describe('devx serve security', () => {
  it('verifies tokens in constant time', () => {
    expect(verifyToken('abcdef1234', 'abcdef1234')).toBe(true);
    expect(verifyToken('abcdef1234', 'abcdef1235')).toBe(false);
    expect(verifyToken('abcdef1234', 'short')).toBe(false);
    expect(verifyToken('', '')).toBe(false);
    expect(verifyToken('abc', 123)).toBe(false);
  });

  it('validates Host header strictly to loopback and bound port', () => {
    expect(isAllowedLocalHost('127.0.0.1:47820', 47820)).toBe(true);
    expect(isAllowedLocalHost('localhost:47820', 47820)).toBe(true);
    expect(isAllowedLocalHost('LOCALHOST:47820', 47820)).toBe(true);
    expect(isAllowedLocalHost('[::1]:47820', 47820)).toBe(true);
    expect(isAllowedLocalHost('127.0.0.1:47821', 47820)).toBe(false);
    expect(isAllowedLocalHost('evil.com:47820', 47820)).toBe(false);
    expect(isAllowedLocalHost(undefined, 47820)).toBe(false);
  });

  it('validates WebSocket Origin header', () => {
    expect(isAllowedOrigin(undefined)).toBe(true);
    expect(isAllowedOrigin('')).toBe(true);
    expect(isAllowedOrigin('tauri://localhost')).toBe(true);
    expect(isAllowedOrigin('http://tauri.localhost')).toBe(true);
    expect(isAllowedOrigin('https://tauri.localhost')).toBe(true);
    expect(isAllowedOrigin('http://localhost:5173', 'http://localhost:5173')).toBe(true);
    expect(isAllowedOrigin('https://evil.example')).toBe(false);
    expect(isAllowedOrigin('null')).toBe(false);
    expect(isAllowedOrigin('file://')).toBe(false);
  });

  it('extracts bearer token', () => {
    expect(extractBearerToken('Bearer tok_123')).toBe('tok_123');
    expect(extractBearerToken('bearer abc')).toBe('abc');
    expect(extractBearerToken('Basic xyz')).toBeNull();
    expect(extractBearerToken(undefined)).toBeNull();
  });
});

describe('devx serve discovery & lock', () => {
  it('writes/reads serve.json with 0600 on POSIX and cleans stale dead-pid files', async () => {
    const dir = makeDevxDir();
    const info = {
      version: 1 as const,
      pid: 9999999,
      port: 47820,
      wsUrl: 'ws://127.0.0.1:47820/ws',
      httpUrl: 'http://127.0.0.1:47820',
      token: 'a'.repeat(64),
      startedAt: Date.now(),
      managedBy: 'daemon' as const,
      devxVersion: '2.1.5',
      hostId: 'host123',
      capabilities: ['agent'],
    };
    writeServeInfo(info, dir);
    expect(readServeInfo(dir)?.token).toBe(info.token);

    if (process.platform !== 'win32') {
      fs.chmodSync(serveInfoPath(dir), 0o644);
      expect(readServeInfo(dir)).toBeNull();
      fs.chmodSync(serveInfoPath(dir), 0o600);
    }

    expect(await probeServe(dir, 200)).toBeNull();
    expect(fs.existsSync(serveInfoPath(dir))).toBe(false);
  });

  it('prevents concurrent live locks and reclaims stale dead-pid locks', () => {
    const dir = makeDevxDir();
    acquireServeLock(dir);
    expect(() => acquireServeLock(dir)).toThrow(/in progress/);
    releaseServeLock(dir);
    expect(fs.existsSync(serveLockPath(dir))).toBe(false);

    fs.writeFileSync(
      serveLockPath(dir),
      JSON.stringify({ pid: 9999999, startedAt: Date.now() - 20_000 }),
      { mode: 0o600 },
    );
    acquireServeLock(dir);
    expect(JSON.parse(fs.readFileSync(serveLockPath(dir), 'utf8')).pid).toBe(process.pid);
    releaseServeLock(dir);
  });
});

describe('CoreServer HTTP/WS auth, multi-client RPC, replay and lifecycle', () => {
  it('enforces Host, Origin, bearer token and hello auth', async () => {
    const devxDir = makeDevxDir();
    const server = new CoreServer({
      devxDir,
      port: 0,
      withRemote: false,
      withControl: false,
      workerFactory: inProcessWorkerFactory(() => echoProvider()),
    });
    const info = await server.start();
    closers.push(() => server.stop());

    expect((await probeServe(devxDir))?.port).toBe(info.port);

    const noAuth = await httpRequest(`${info.httpUrl}/healthz`);
    expect(noAuth.status).toBe(401);

    const badHost = await httpRequest(`${info.httpUrl}/healthz`, {
      Host: `evil.com:${info.port}`,
      Authorization: `Bearer ${info.token}`,
    });
    expect(badHost.status).toBe(403);

    const okHealth = await httpRequest(`${info.httpUrl}/healthz`, {
      Authorization: `Bearer ${info.token}`,
    });
    expect(okHealth.status).toBe(200);
    expect(JSON.parse(okHealth.body)).toMatchObject({ ok: true, pid: process.pid, hostId: info.hostId });

    // Bad Origin rejected at HTTP upgrade (403)
    const badOriginCode = await new Promise<number>((resolve) => {
      const ws = new WebSocket(info.wsUrl, { headers: { Origin: 'https://evil.example' } });
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      ws.on('error', () => {});
    });
    expect(badOriginCode).toBe(403);

    // Wrong token in hello closes with 4001
    const wrongTokClose = await new Promise<number>((resolve) => {
      const ws = new WebSocket(info.wsUrl);
      ws.on('open', () => {
        ws.send(JSON.stringify({ k: 'req', id: 1, m: 'hello', p: { token: 'wrong', clientType: 'desktop' } }));
      });
      ws.on('close', (code) => resolve(code));
    });
    expect(wrongTokClose).toBe(4001);

    // Request other than hello before auth closes with 4001
    const nonHelloClose = await new Promise<number>((resolve) => {
      const ws = new WebSocket(info.wsUrl);
      ws.on('open', () => {
        ws.send(JSON.stringify({ k: 'req', id: 1, m: 'serve.status', p: {} }));
      });
      ws.on('close', (code) => resolve(code));
    });
    expect(nonHelloClose).toBe(4001);
  });

  it('shares sessions, seq events, replay buffer, and trusts local provider.add across desktop and cli clients', async () => {
    const devxDir = makeDevxDir();
    const server = new CoreServer({
      devxDir,
      port: 0,
      withRemote: false,
      withControl: false,
      workerFactory: inProcessWorkerFactory(() => echoProvider()),
    });
    const info = await server.start();
    closers.push(() => server.stop());

    const desktop = await CoreClient.connect({ info, clientType: 'desktop', name: 'Desktop UI' });
    const cli = await CoreClient.connect({ info, clientType: 'cli', name: 'Terminal CLI' });
    expect(desktop).not.toBeNull();
    expect(cli).not.toBeNull();
    closers.push(() => desktop!.close());
    closers.push(() => cli!.close());

    const st = await desktop!.call('serve.status');
    expect(st.clients).toHaveLength(2);
    expect(st.clients.map((c: any) => c.type).sort()).toEqual(['cli', 'desktop']);

    const desktopEvents: Array<{ n: number; e: any }> = [];
    const cliEvents: Array<{ n: number; e: any }> = [];
    desktop!.onEvent = (_s, n, e) => desktopEvents.push({ n, e });
    cli!.onEvent = (_s, n, e) => cliEvents.push({ n, e });

    const openedDesktop = await desktop!.call('session.open', { cwd: work });
    const sid = openedDesktop.s;
    const openedCli = await cli!.call('session.open', { id: sid });
    expect(openedCli.s).toBe(sid);

    await cli!.call('session.send', { s: sid, text: 'hello shared world' });
    await until(() => desktopEvents.some((x) => x.e.e === 'turn_end') && cliEvents.some((x) => x.e.e === 'turn_end'));

    expect(desktopEvents.map((x) => x.n)).toEqual(cliEvents.map((x) => x.n));
    expect(desktopEvents.map((x) => x.e.e)).toEqual(cliEvents.map((x) => x.e.e));

    // Replay from a mid-stream seq
    const firstSeq = desktopEvents[0].n;
    const replay = await desktop!.call('session.replay', { s: sid, fromSeq: firstSeq });
    expect(replay.resetRequired).toBe(false);
    expect(replay.events.map((x: any) => x.n)).toEqual(desktopEvents.slice(1).map((x) => x.n));

    // Trusted local client can add a provider without phone confirmation guard
    const added = await desktop!.call('provider.add', {
      name: 'Local Test GW',
      baseUrl: 'https://example.invalid/v1',
      apiKey: 'local-test-val',
    });
    expect(added.id).toBeTruthy();
    const cfg = JSON.parse(fs.readFileSync(process.env.DEVX_CONFIG_PATH!, 'utf8'));
    expect(cfg.customProviders[added.id].name).toBe('Local Test GW');
  });

  it('auto-stops in managed mode after idleGraceMs when last client disconnects', async () => {
    const devxDir = makeDevxDir();
    let stopped = false;
    const server = new CoreServer({
      devxDir,
      port: 0,
      managedBy: 'managed',
      idleGraceMs: 120,
      withRemote: false,
      withControl: false,
      workerFactory: inProcessWorkerFactory(() => echoProvider()),
      onStop: () => { stopped = true; },
    });
    const info = await server.start();
    closers.push(() => server.stop());

    const client = await CoreClient.connect({ info, clientType: 'desktop' });
    expect(client).not.toBeNull();
    expect(fs.existsSync(serveInfoPath(devxDir))).toBe(true);

    client!.close();
    await until(() => stopped, 3000);
    expect(stopped).toBe(true);
    expect(fs.existsSync(serveInfoPath(devxDir))).toBe(false);
  });

  it('exposes terminal sessions connected via control.sock to WS clients', async () => {
    const devxDir = makeDevxDir();
    const store = new RemoteStore(path.join(devxDir, 'remote'));
    const server = new CoreServer({
      devxDir,
      store,
      port: 0,
      withRemote: false,
      withControl: true,
      workerFactory: inProcessWorkerFactory(() => echoProvider()),
    });
    const info = await server.start();
    closers.push(() => server.stop());

    const sock = net.connect(controlPath(store.dir));
    closers.push(() => sock.destroy());
    await new Promise<void>((r) => sock.once('connect', r));
    sock.write(JSON.stringify({ t: 'hello', id: 'term_sess_1', cwd: work, title: 'Terminal Session' }) + '\n');

    await until(() => server.host.openSessions().length === 1);

    const desktop = await CoreClient.connect({ info, clientType: 'desktop' });
    closers.push(() => desktop!.close());
    const list = await desktop!.call('sessions.list', {});
    const found = list.sessions.find((s: any) => s.id === 'term_sess_1');
    expect(found).toBeDefined();
    expect(found.terminal).toBe(true);
    expect(found.open).toBe(true);
  });

  it('handles settings.* and mcp.* RPCs safely', async () => {
    const devxDir = makeDevxDir();
    const server = new CoreServer({
      devxDir,
      port: 0,
      withRemote: false,
      withControl: false,
      workerFactory: inProcessWorkerFactory(() => echoProvider()),
    });
    const info = await server.start();
    closers.push(() => server.stop());

    const desktop = await CoreClient.connect({ info, clientType: 'desktop' });
    closers.push(() => desktop!.close());

    const initial = await desktop!.call('settings.get');
    expect(initial.settings).toBeDefined();
    expect((initial.settings as any).apiKey).toBeUndefined();

    const patched = await desktop!.call('settings.patch', {
      patch: { language: 'ru', theme: 'midnight', maxIterations: 75, remote: { name: 'My PC' } },
    });
    expect(patched.settings.language).toBe('ru');
    expect(patched.settings.theme).toBe('midnight');
    expect(patched.settings.maxIterations).toBe(75);
    expect(patched.settings.remote.name).toBe('My PC');

    await desktop!.call('mcp.add', { name: 'local-fs', command: 'npx', args: ['-y', '@example/fs'] });
    await desktop!.call('mcp.add', { name: 'remote-docs', url: 'https://docs.example.invalid/mcp' });

    const listed = await desktop!.call('mcp.list');
    const names = listed.servers.map((s: any) => s.name);
    expect(names).toContain('local-fs');
    expect(names).toContain('remote-docs');

    const rem = await desktop!.call('mcp.remove', { name: 'local-fs' });
    expect(rem.removed).toBe(true);
    const listedAfter = await desktop!.call('mcp.list');
    const namesAfter = listedAfter.servers.map((s: any) => s.name);
    expect(namesAfter).not.toContain('local-fs');
    expect(namesAfter).toContain('remote-docs');
  });

  it('exposes live serve-info over control.sock to prevent duplicate split-brain CoreServer spawns', async () => {
    const devxDir = makeDevxDir();
    const server = new CoreServer({
      devxDir,
      port: 0,
      withRemote: false,
      withControl: true,
      workerFactory: inProcessWorkerFactory(() => echoProvider()),
    });
    const info = await server.start();
    closers.push(() => server.stop());

    const ctrl = await ControlClient.connect(path.join(devxDir, 'remote'));
    expect(ctrl).not.toBeNull();
    closers.push(() => ctrl!.close());

    const fetched = await ctrl!.call('serve-info');
    expect(fetched.port).toBe(info.port);
    expect(fetched.token).toBe(info.token);
    expect(fetched.hostId).toBe(info.hostId);
  });

  it('keeps managed CoreServer alive while an agent turn runs after client disconnect, allows reconnecting mid-turn, and shuts down after completion', async () => {
    const devxDir = makeDevxDir();
    let stopped = false;
    let enteredTurn!: () => void;
    const turnStarted = new Promise<void>((r) => { enteredTurn = r; });
    let releaseTurn!: () => void;
    const turnGate = new Promise<void>((r) => { releaseTurn = r; });

    const slowProvider: LLMProvider = {
      id: 'slow',
      async chat() {
        enteredTurn();
        await turnGate;
        return { content: 'finished in background', usage };
      },
    };

    const server = new CoreServer({
      devxDir,
      port: 0,
      managedBy: 'managed',
      idleGraceMs: 120,
      withRemote: false,
      withControl: false,
      workerFactory: inProcessWorkerFactory(() => slowProvider),
      onStop: () => { stopped = true; },
    });
    const info = await server.start();
    closers.push(() => server.stop());

    const desktop1 = await CoreClient.connect({ info, clientType: 'desktop' });
    expect(desktop1).not.toBeNull();
    const opened = await desktop1!.call('session.open', { cwd: work, yolo: true, extra: true });
    const sid = String(opened.s);
    expect(opened.state.yolo).toBe(true);
    expect(opened.state.extra).toBe(true);

    await desktop1!.call('session.send', { s: sid, text: 'run in background' });
    await turnStarted;

    // Close the Desktop client before the turn completes: CoreServer must stay running.
    desktop1!.close();
    await new Promise((r) => setTimeout(r, 260));
    expect(stopped).toBe(false);
    expect(fs.existsSync(serveInfoPath(devxDir))).toBe(true);

    // Reconnect mid-turn and verify live running state + persisted execMode flags.
    const desktop2 = await CoreClient.connect({ info, clientType: 'desktop' });
    expect(desktop2).not.toBeNull();
    const reopened = await desktop2!.call('session.open', { id: sid });
    expect(reopened.state.running).toBe(true);
    expect(reopened.state.yolo).toBe(true);
    expect(reopened.state.extra).toBe(true);

    desktop2!.close();
    releaseTurn();

    await until(() => stopped, 3000);
    expect(stopped).toBe(true);

    const { SessionManager } = await import('../../src/core/session.js');
    const saved = await SessionManager.loadSession(sid);
    expect(saved?.execMode).toBe('extra');
    expect(saved?.messages.some((m) => m.role === 'assistant' && m.content === 'finished in background')).toBe(true);
  });
});
