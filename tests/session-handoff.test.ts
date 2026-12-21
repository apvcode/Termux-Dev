import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { RemoteHost } from '../src/remote/host.js';
import { RemoteStore } from '../src/remote/store.js';
import { TerminalWorker } from '../src/remote/terminal-worker.js';

function makeTempHost(running = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-handoff-'));
  const store = new RemoteStore(dir);
  let killed = false;
  const fakeWorker = {
    onEvent: (_e: any) => {},
    onRpc: async () => ({}),
    onExit: () => {},
    call: vi.fn(async (m: string) => {
      if (m === 'init') return { id: 'sess_live_1' };
      if (m === 'snapshot') {
        return {
          e: 'snapshot',
          state: { e: 'state', id: 'sess_live_1', cwd: dir, running, title: 'Live Test' },
          items: [],
          more: 0,
          live: null,
        };
      }
      if (m === 'busy') return { running, background: false, planWaiting: false, subagents: false };
      return { ok: true };
    }),
    kill: vi.fn(() => { killed = true; }),
  };
  const host = new RemoteHost(store, {
    remote: false,
    workerFactory: async () => fakeWorker as any,
  });
  return { dir, host, fakeWorker, isKilled: () => killed, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

describe('RemoteHost CLI <-> Desktop session handoff', () => {
  it('mirrors an actively running host session without killing the worker or sending gone', async () => {
    const ctx = makeTempHost(true);
    try {
      const sentToPeer: any[] = [];
      const peer = { send: (m: any) => sentToPeer.push(m), close: () => {} };
      const peerCtx = {
        peer,
        did: 'desk_1',
        name: 'Desktop',
        clientType: 'desktop' as const,
        trusted: true,
        connectedAt: Date.now(),
        profile: {},
        attached: new Set<any>(),
        rpcWaiting: new Map<string, any>(),
      };

      // Open session on host (running = true)
      const s = await (ctx.host as any).spawn(ctx.dir, 'sess_live_1', false, 'desktop');
      s.state = { e: 'state', id: 'sess_live_1', cwd: ctx.dir, running: true };
      s.peers.add(peerCtx);
      peerCtx.attached.add(s);

      // CLI attaches while session is running
      const mirrorMessages: any[] = [];
      const term = new TerminalWorker((m) => mirrorMessages.push(m), { id: 'sess_live_1', cwd: ctx.dir, title: 'Live Test' });
      const res = ctx.host.attachTerminal(term);

      expect(res.mode).toBe('mirror');
      expect(res.running).toBe(true);
      expect(ctx.isKilled()).toBe(false);

      // Events from the running worker flow to BOTH Desktop peer AND mirror terminal
      (ctx.host as any).send(s, { e: 'tool_start', id: 't1', name: 'read_file', desc: 'a.ts', args: '' });
      expect(mirrorMessages.some((m) => m.t === 'mirror_ev' && m.e?.e === 'tool_start')).toBe(true);
      expect(sentToPeer.some((m) => m.k === 'ev' && m.e?.e === 'tool_start')).toBe(true);

      // Detaching mirror CLI must NOT stop worker or send 'gone' to Desktop
      ctx.host.detachTerminal(term);
      expect(ctx.isKilled()).toBe(false);
      expect(sentToPeer.some((m) => m.e?.e === 'gone')).toBe(false);
    } finally {
      ctx.cleanup();
    }
  });

  it('silently reloads (not undone) on idle takeover and hands off to background worker when terminal exits', async () => {
    const ctx = makeTempHost(false);
    try {
      const sentToPeer: any[] = [];
      const peer = { send: (m: any) => sentToPeer.push(m), close: () => {} };
      const peerCtx = {
        peer,
        did: 'desk_1',
        name: 'Desktop',
        clientType: 'desktop' as const,
        trusted: true,
        connectedAt: Date.now(),
        profile: {},
        attached: new Set<any>(),
        rpcWaiting: new Map<string, any>(),
      };

      const s = await (ctx.host as any).spawn(ctx.dir, 'sess_live_1', false, 'desktop');
      s.state = { e: 'state', id: 'sess_live_1', cwd: ctx.dir, running: false };
      s.peers.add(peerCtx);
      peerCtx.attached.add(s);

      const term = new TerminalWorker(() => {}, { id: 'sess_live_1', cwd: ctx.dir, title: 'Idle Test' });
      const res = ctx.host.attachTerminal(term);

      expect(res.mode).toBe('takeover');
      expect(sentToPeer.some((m) => m.e?.e === 'undone')).toBe(false);
      expect(sentToPeer.some((m) => m.e?.e === 'reload')).toBe(true);

      // Terminal exits while Desktop peer is still attached -> hand off to background worker, no 'gone'
      sentToPeer.length = 0;
      ctx.host.detachTerminal(term);
      await new Promise((r) => setTimeout(r, 30));

      expect(sentToPeer.some((m) => m.e?.e === 'gone')).toBe(false);
      expect(sentToPeer.some((m) => m.e?.e === 'reload')).toBe(true);
    } finally {
      ctx.cleanup();
    }
  });
});
