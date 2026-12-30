/**
 * The process of one session. The host starts it in the folder of the chat, so everything devx does there
 * (tools, memory, permissions) sees the right working directory, and one chat cannot disturb another.
 * It talks to the host over the IPC channel of child_process.fork.
 */
import { createWorkerApi } from './worker-api.js';
import { installCapabilities } from '../core/capabilities.js';
import { registerWorkspaceStudioProxy } from '../tools/workspace-studio.js';
import { registerComputerUseProxy } from '../tools/computer-use.js';
import { registerBrowserProxy } from '../tools/browser.js';

// What each model offers (reasoning levels, wire formats): the stored answers of the endpoints and the catalogue, as in the terminal.
installCapabilities();

type Call = { id: number; m: string; p: any };

let rpcCounter = 0;
const rpcWaiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
const send = (msg: object) => { try { process.send?.(msg); } catch {} };

const callHostRpc = (method: string, params?: any, timeoutMs = 20_000): Promise<any> =>
  new Promise((resolve, reject) => {
    const id = ++rpcCounter;
    const timer = setTimeout(() => {
      rpcWaiting.delete(id);
      reject(new Error('no answer'));
    }, timeoutMs);
    rpcWaiting.set(id, {
      resolve: (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      reject: (e) => {
        clearTimeout(timer);
        reject(e);
      },
    });
    send({ rpc: id, m: method, p: params });
  });

let workspaceStudioEnabled = process.env.DEVX_UI_CUSTOMIZE !== '0';
registerWorkspaceStudioProxy({
  isEnabled: () => workspaceStudioEnabled,
  execute: async (tool, args) => {
    const res = await callHostRpc('workspace.studio.exec', { tool, args }, 180_000);
    if (res && typeof res.result === 'string') return res.result;
    return JSON.stringify(res ?? { ok: true });
  },
});

let computerUseState = { connected: false, enabled: false, chatVisionEnabled: true };
registerComputerUseProxy({
  isVisionAvailable: () => computerUseState.connected && computerUseState.chatVisionEnabled,
  isControlAvailable: () => computerUseState.connected && computerUseState.enabled,
  execute: async (tool, args) => {
    const res = await callHostRpc('computer.use.exec', { tool, args }, 95_000);
    return {
      text: typeof res?.text === 'string' ? res.text : JSON.stringify(res ?? { ok: true }),
      images: Array.isArray(res?.images) ? res.images : undefined,
    };
  },
});

registerBrowserProxy({
  execute: async (tool, args) => {
    const res = await callHostRpc('browser.exec', { tool, args }, 90_000);
    return {
      text: typeof res?.text === 'string' ? res.text : JSON.stringify(res ?? { ok: true }),
      images: Array.isArray(res?.images) ? res.images : undefined,
    };
  },
});

const rpcTimeoutFor = (method: string, params?: any): number => {
  if (method === 'phone_call') return 240_000;
  if (method === 'phone_message') {
    const rawWait = Number(params?.waitForReplySec);
    const waitSec = Number.isFinite(rawWait) ? Math.max(0, Math.min(180, rawWait)) : 0;
    return Math.max(45_000, waitSec * 1000 + 45_000);
  }
  return 20_000;
};

const api = createWorkerApi({
  emit: (e) => send({ ev: e }),
  rpc: (method, params) => callHostRpc(method, params, rpcTimeoutFor(method, params)),
});

process.on('message', async (msg: any) => {
  if (msg && typeof msg.studioEnabled === 'boolean') {
    workspaceStudioEnabled = msg.studioEnabled;
    return;
  }
  if (msg && msg.computerUseState && typeof msg.computerUseState === 'object') {
    computerUseState = {
      connected: Boolean(msg.computerUseState.connected),
      enabled: Boolean(msg.computerUseState.enabled),
      chatVisionEnabled: msg.computerUseState.chatVisionEnabled !== false,
    };
    return;
  }
  if (msg && msg.councilConfig && typeof msg.councilConfig === 'object') {
    void api.call('councilConfig', { council: msg.councilConfig }).catch(() => null);
    return;
  }
  if (msg && typeof msg.rpcRes === 'number') {
    const w = rpcWaiting.get(msg.rpcRes);
    rpcWaiting.delete(msg.rpcRes);
    if (w) (msg.ok ? w.resolve(msg.r) : w.reject(new Error(msg.err || 'failed')));
    return;
  }
  const call = msg as Call;
  if (!call || typeof call.id !== 'number') return;
  try {
    const r = await api.call(call.m, call.p);
    send({ id: call.id, ok: true, r });
    if (call.m === 'close') setTimeout(() => process.exit(0), 50);
  } catch (err: any) {
    send({ id: call.id, ok: false, err: err?.message ?? String(err) });
  }
});

process.on('SIGHUP', () => {});
process.on('uncaughtException', (err: any) => {
  send({ ev: { e: 'error', text: `internal error: ${err?.message ?? err}`, fatal: true } });
  setTimeout(() => process.exit(1), 50).unref();
});
process.on('unhandledRejection', (err: any) => send({ ev: { e: 'error', text: `internal error: ${err?.message ?? err}`, fatal: false } }));
process.on('disconnect', () => {
  void import('../mcp/manager.js')
    .then(({ MCPManager }) => MCPManager.getInstance().stopAll(true))
    .catch(() => {})
    .finally(() => process.exit(0));
});
send({ ready: true });
