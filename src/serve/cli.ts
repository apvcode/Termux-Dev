import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import pc from 'picocolors';
import { plainLine } from '../core/plain-text.js';
import { ControlClient } from '../remote/control.js';
import { CoreClient } from './client.js';
import { defaultDevxDir, isPidAlive, probeServe, readServeInfo, removeServeInfo, writeServeInfo } from './discovery.js';
import { CoreServer } from './server.js';
import { killProcessTree } from '../core/win-proc.js';
import { renameSyncRetry } from '../core/atomic-file.js';

const HELP = `
${pc.bold('devx serve')}: local core server shared by terminal devx, DevX Desktop and Devx Remote

  devx serve                 run the core server in the foreground
  devx serve start           start the core server in the background
  devx serve stop            stop the running core server
  devx serve status          show running server status, clients and sessions
  devx serve logs            show the end of ~/.devx/serve.log

Options for foreground / start:
  --port <port>              loopback port (default: 47820)
  --managed                  auto-stop when all clients disconnect and no remote is active
  --with-remote              also start direct WS and MQTT relay listeners for phones
  --dev-origin <origin>      allow an extra WebSocket Origin (for Vite dev server)
`;

function dur(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m}m` : `${Math.round(m / 60)}h`;
}

function makeFileLogger(devxDir: string): (line: string) => void {
  const logFile = path.join(devxDir, 'serve.log');
  return (line: string) => {
    try {
      fs.mkdirSync(devxDir, { recursive: true, mode: 0o700 });
      if (fs.existsSync(logFile) && fs.statSync(logFile).size > 512 * 1024) {
        try { renameSyncRetry(logFile, `${logFile}.1`); } catch {}
      }
      fs.appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`);
    } catch {}
  };
}

function parseServeFlags(args: string[]) {
  let port: number | undefined;
  let managedBy: 'daemon' | 'managed' = 'daemon';
  let withRemote = false;
  let devOrigin: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--port' && args[i + 1]) {
      const n = Number(args[++i]);
      if (Number.isInteger(n) && n >= 0 && n <= 65535) port = n;
    } else if (a === '--managed') {
      managedBy = 'managed';
    } else if (a === '--with-remote') {
      withRemote = true;
    } else if (a === '--dev-origin' && args[i + 1]) {
      devOrigin = args[++i];
    }
  }
  return { port, managedBy, withRemote, devOrigin };
}

function printStatus(s: any): void {
  console.log(
    `\n  ${pc.bold('devx serve')} ${pc.green('running')}  ${pc.dim(`pid ${s.pid} · port ${s.port} · ${s.managedBy} · up ${dur(s.uptime)} · devx ${s.version}`)}`,
  );
  const clients = Array.isArray(s.clients) ? s.clients : [];
  console.log(
    `  ${pc.dim('clients')}    ${clients.length === 0 ? pc.dim('none') : clients.map((c: any) => `${plainLine(c.name, 40)} (${c.type})`).join(', ')}`,
  );
  const r = s.remote;
  if (r?.running) {
    const relay = Array.isArray(r.relay) ? r.relay : [];
    console.log(
      `  ${pc.dim('remote')}     ${pc.green('on')}  port ${r.port || 'off'}  relay ${relay.length === 0 ? 'off' : relay.map((x: any) => `${x.connected ? pc.green('●') : pc.red('○')} ${String(x.url).replace(/^wss?:\/\//, '')}`).join(' ')}`,
    );
  } else {
    console.log(`  ${pc.dim('remote')}     ${pc.dim('off')}`);
  }
  const sessions = Array.isArray(s.sessions) ? s.sessions : [];
  if (sessions.length > 0) {
    console.log(`  ${pc.dim('sessions')}`);
    for (const x of sessions) {
      console.log(`    ${x.running ? pc.green('●') : pc.dim('○')} ${plainLine(x.title || x.id, 120)}  ${pc.dim(x.cwd)}`);
    }
  }
  console.log();
}

export async function runForegroundServe(args: string[], opts: { forceWithRemote?: boolean } = {}): Promise<number> {
  const devxDir = defaultDevxDir();
  const existing = await probeServe(devxDir);
  if (existing) {
    console.error(`devx serve is already running (pid ${existing.pid}, port ${existing.port}).`);
    return 0;
  }
  const flags = parseServeFlags(args);
  const log = makeFileLogger(devxDir);

  let allowControl = true;
  const ctrl = await ControlClient.connect(path.join(devxDir, 'remote')).catch(() => null);
  if (ctrl) {
    try {
      const info = await ctrl.call('serve-info').catch(() => null);
      if (info && typeof info.port === 'number' && info.port > 0 && info.token) {
        writeServeInfo(info, devxDir);
        const live = await probeServe(devxDir, 800);
        if (live) {
          console.error(`devx serve is already running via daemon (pid ${live.pid}, port ${live.port}).`);
          return 0;
        }
      }
      const status = await ctrl.call('status').catch(() => null);
      if (status && typeof status.pid === 'number' && status.pid !== process.pid && isPidAlive(status.pid)) {
        allowControl = false;
        log(`remote daemon pid ${status.pid} owns control.sock; starting without overriding control.sock`);
      }
    } finally {
      ctrl.close();
    }
  }

  let resolveDone!: () => void;
  const done = new Promise<void>((r) => { resolveDone = r; });

  const server = new CoreServer({
    devxDir,
    port: flags.port,
    managedBy: flags.managedBy,
    withRemote: opts.forceWithRemote || flags.withRemote ? true : undefined,
    withControl: allowControl,
    devOrigin: flags.devOrigin,
    log,
    onStop: () => resolveDone(),
  });

  await server.start();
  const stop = () => void server.stop();
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  process.on('SIGHUP', () => {});
  process.on('uncaughtException', (err: any) => {
    if (err?.code === 'EPIPE' || err?.code === 'EIO') return;
    log(`uncaught: ${err?.stack ?? err}`);
  });
  process.on('unhandledRejection', (err: any) => log(`unhandled: ${err?.stack ?? err}`));

  await done;
  return 0;
}

export async function runServeCli(args: string[]): Promise<number> {
  const [sub, ...rest] = args;
  const devxDir = defaultDevxDir();

  try {
    if (!sub || sub.startsWith('--')) {
      return await runForegroundServe(args);
    }

    switch (sub) {
      case 'start': {
        const existing = await probeServe(devxDir);
        if (existing) {
          const client = await CoreClient.connect({ devxDir, info: existing, clientType: 'cli' });
          if (client) {
            if (rest.includes('--with-remote')) await client.call('remote.enable');
            printStatus(await client.call('serve.status'));
            client.close();
            return 0;
          }
        }
        const entry = fileURLToPath(new URL('../../bin/devx.js', import.meta.url));
        const child = spawn(process.execPath, [entry, 'serve', ...rest], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
          env: process.env,
        });
        child.unref();
        for (let i = 0; i < 60; i++) {
          await new Promise((r) => setTimeout(r, 150));
          const info = await probeServe(devxDir);
          if (info) {
            const client = await CoreClient.connect({ devxDir, info, clientType: 'cli' });
            if (client) {
              printStatus(await client.call('serve.status'));
              client.close();
              return 0;
            }
          }
        }
        console.error(`devx serve did not start. See ${path.join(devxDir, 'serve.log')}`);
        return 1;
      }

      case 'stop': {
        const info = await probeServe(devxDir);
        if (!info) {
          const raw = readServeInfo(devxDir);
          if (raw && !isPidAlive(raw.pid)) removeServeInfo(devxDir, raw.pid);
          console.log('\n  devx serve is not running.\n');
          return 0;
        }
        const client = await CoreClient.connect({ devxDir, info, clientType: 'cli' }).catch(() => null);
        if (client) {
          await client.call('serve.shutdown').catch(() => {});
          client.close();
        } else {
          if (process.platform === 'win32') {
            killProcessTree(info.pid, null, true);
          } else {
            try { process.kill(info.pid, 'SIGTERM'); } catch {}
          }
        }
        for (let i = 0; i < 30; i++) {
          if (!(await probeServe(devxDir, 200))) break;
          await new Promise((r) => setTimeout(r, 100));
        }
        console.log(`\n  ${pc.green('✓')} devx serve stopped.\n`);
        return 0;
      }

      case 'status': {
        const client = await CoreClient.connect({ devxDir, clientType: 'cli' }).catch(() => null);
        if (!client) {
          console.log(`\n  devx serve is ${pc.yellow('not running')}. Start it with: devx serve start\n`);
          return 1;
        }
        printStatus(await client.call('serve.status'));
        client.close();
        return 0;
      }

      case 'logs': {
        const file = path.join(devxDir, 'serve.log');
        if (!fs.existsSync(file)) {
          console.log('\n  No log yet.\n');
          return 0;
        }
        const lines = fs.readFileSync(file, 'utf8').trimEnd().split('\n');
        console.log(lines.slice(-40).join('\n'));
        return 0;
      }

      case 'help':
      case '-h':
      case '--help':
        console.log(HELP);
        return 0;

      default:
        console.log(HELP);
        return 1;
    }
  } catch (err: any) {
    console.error(pc.red(`devx serve: ${err?.message ?? err}`));
    return 1;
  }
}
