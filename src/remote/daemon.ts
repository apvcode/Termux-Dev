import fs from 'fs';
import path from 'path';
import { RemoteStore } from './store.js';
import { ControlClient } from './control.js';
import { DEVX_VERSION } from '../core/types.js';
import { CoreServer } from '../serve/server.js';
import { renameSyncRetry } from '../core/atomic-file.js';

/** The host as a program: runs until it is told to stop. `devx remote start` and `devx serve` share this single core server. */
export async function runDaemon(): Promise<void> {
  // One host per user: a second one would fight over the port and the sockets.
  const existing = await ControlClient.connect();
  if (existing) {
    const st = await existing.call('status').catch(() => null);
    existing.close();
    if (st?.version && st.version !== DEVX_VERSION) {
      console.error(`devx remote is already running (host version ${st.version}, CLI version ${DEVX_VERSION}). Restart it to update.`);
    } else {
      console.error('devx remote is already running.');
    }
    process.exit(0);
  }

  const store = new RemoteStore();
  const logFile = path.join(store.dir, 'host.log');
  const log = (line: string) => {
    try {
      if (fs.existsSync(logFile) && fs.statSync(logFile).size > 512 * 1024) {
        try { renameSyncRetry(logFile, `${logFile}.1`); } catch {}
      }
      fs.appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`);
    } catch {}
  };

  let stopping = false;
  const server = new CoreServer({
    store,
    withRemote: true,
    withControl: true,
    managedBy: 'daemon',
    log,
    onStop: () => {
      if (stopping) process.exit(0);
    },
  });

  const info = await server.start();
  log(`devx ${DEVX_VERSION} serve/remote host started, local port ${info.port}, direct ${server.host.directPort()}, relay ${store.settings.relay ? 'on' : 'off'}`);
  fs.writeFileSync(path.join(store.dir, 'host.pid'), String(process.pid), { mode: 0o600 });

  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await server.stop().catch(() => null);
    process.exit(0);
  };

  process.on('SIGTERM', () => void stop());
  process.on('SIGINT', () => void stop());
  process.on('SIGHUP', () => {});
  process.on('uncaughtException', (err: any) => { if (err?.code === 'EPIPE' || err?.code === 'EIO') return; log(`uncaught: ${err?.stack ?? err}`); });
  process.on('unhandledRejection', (err: any) => log(`unhandled: ${err?.stack ?? err}`));
}
