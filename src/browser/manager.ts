import { execFileSync, spawn, type ChildProcess } from 'child_process';
import { EventEmitter } from 'events';
import fsSync from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { killProcessTree } from '../core/win-proc.js';
import {
  CdpSession,
  closeCdpTarget,
  createCdpTarget,
  findBrowserBinary,
  listCdpTargets,
} from './cdp-client.js';

export interface BrowserTabInfo {
  id: string;
  title: string;
  url: string;
  active: boolean;
}

export interface BrowserState {
  running: boolean;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  userControl: boolean;
  handoverReason: string | null;
  muted: boolean;
  activeTabId: string | null;
  tabs: BrowserTabInfo[];
  viewport: { width: number; height: number };
  binary: string | null;
}

export interface BrowserActionEvent {
  kind: 'move' | 'click' | 'type' | 'key' | 'scroll';
  x: number;
  y: number;
  box?: { x: number; y: number; width: number; height: number };
  label?: string;
  timestamp: number;
}

export interface BrowserFrameEvent {
  data: string; // base64 jpeg
  width: number;
  height: number;
  deviceWidth: number;
  deviceHeight: number;
  timestamp: number;
}

export interface BrowserConsoleEntry {
  level: string;
  text: string;
  timestamp: number;
  url?: string;
}

export interface BrowserNetworkEntry {
  requestId: string;
  url: string;
  method: string;
  status?: number;
  type?: string;
  error?: string;
  timestamp: number;
}

export interface BrowserUserInputEvent {
  type: 'mousePressed' | 'mouseReleased' | 'mouseMoved' | 'mouseWheel' | 'keyDown' | 'keyUp' | 'char';
  x?: number;
  y?: number;
  button?: 'left' | 'right' | 'middle' | 'none';
  clickCount?: number;
  deltaX?: number;
  deltaY?: number;
  key?: string;
  code?: string;
  text?: string;
  modifiers?: number;
}

interface RefEntry {
  backendNodeId: number;
  role: string;
  name: string;
}

export interface AxNode {
  nodeId?: string;
  parentId?: string;
  backendDOMNodeId?: number;
  ignored?: boolean;
  role?: { type?: string; value?: string };
  name?: { type?: string; value?: string };
  value?: { type?: string; value?: string };
  properties?: Array<{ name: string; value?: { value?: any } }>;
  childIds?: string[];
}

const INTERACTIVE_ROLES = new Set([
  'link',
  'button',
  'textbox',
  'searchbox',
  'combobox',
  'listbox',
  'option',
  'checkbox',
  'radio',
  'switch',
  'tab',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'slider',
  'spinbutton',
  'treeitem',
  'heading',
]);

const SKIP_ROLES = new Set([
  'none',
  'generic',
  'InlineTextBox',
  'LineBreak',
  'StaticText',
  'paragraph',
  'section',
  'LayoutTable',
  'LayoutTableRow',
  'LayoutTableCell',
]);

const MAX_SNAPSHOT_CHARS = 12_000;
const MAX_RING = 100;

function pickFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => (port ? resolve(port) : reject(new Error('Failed to pick free port'))));
    });
  });
}

function devxRootDir(): string {
  return process.env.DEVX_HOME ? path.resolve(process.env.DEVX_HOME) : path.join(os.homedir(), '.devx');
}

export function formatAxTreeSnapshot(
  nodes: AxNode[],
): { treeText: string; refs: Map<string, RefEntry> } {
  const refs = new Map<string, RefEntry>();
  const lines: string[] = [];
  let totalChars = 0;
  let refCounter = 1;

  for (const node of nodes) {
    if (node.ignored) continue;
    const role = String(node.role?.value ?? '').trim();
    const name = String(node.name?.value ?? '').replace(/\s+/g, ' ').trim();
    const val = node.value?.value !== undefined ? String(node.value.value).replace(/\s+/g, ' ').trim() : '';

    if (role === 'StaticText') {
      if (!name || name.length < 2) continue;
      const line = `  text: ${name.length > 160 ? name.slice(0, 157) + '…' : name}`;
      if (totalChars + line.length + 1 > MAX_SNAPSHOT_CHARS) break;
      lines.push(line);
      totalChars += line.length + 1;
      continue;
    }

    if (SKIP_ROLES.has(role) || !role) continue;
    const isInteractive = INTERACTIVE_ROLES.has(role);
    if (!isInteractive && !name && !val) continue;

    let prefix = '  ';
    if (isInteractive && typeof node.backendDOMNodeId === 'number') {
      const refId = `e${refCounter++}`;
      refs.set(refId, { backendNodeId: node.backendDOMNodeId, role, name });
      prefix = `[${refId}] `;
    }

    const parts: string[] = [role];
    if (name) parts.push(`"${name.length > 120 ? name.slice(0, 117) + '…' : name}"`);
    if (val && val !== name) parts.push(`value="${val.length > 80 ? val.slice(0, 77) + '…' : val}"`);

    const props = node.properties ?? [];
    for (const p of props) {
      if (p.name === 'checked' && p.value?.value === 'true') parts.push('(checked)');
      if (p.name === 'disabled' && p.value?.value === true) parts.push('(disabled)');
      if (p.name === 'expanded' && p.value?.value === true) parts.push('(expanded)');
      if (p.name === 'selected' && p.value?.value === true) parts.push('(selected)');
    }

    const line = prefix + parts.join(' ');
    if (totalChars + line.length + 1 > MAX_SNAPSHOT_CHARS) {
      lines.push('… (snapshot truncated)');
      break;
    }
    lines.push(line);
    totalChars += line.length + 1;
  }

  return { treeText: lines.join('\n') || '(empty page)', refs };
}

function keySpec(key: string, code?: string): { key: string; code: string; windowsVirtualKeyCode: number; text?: string } {
  const map: Record<string, { code: string; vk: number; text?: string }> = {
    Enter: { code: 'Enter', vk: 13, text: '\r' },
    Tab: { code: 'Tab', vk: 9 },
    Escape: { code: 'Escape', vk: 27 },
    Backspace: { code: 'Backspace', vk: 8 },
    Delete: { code: 'Delete', vk: 46 },
    ArrowUp: { code: 'ArrowUp', vk: 38 },
    ArrowDown: { code: 'ArrowDown', vk: 40 },
    ArrowLeft: { code: 'ArrowLeft', vk: 37 },
    ArrowRight: { code: 'ArrowRight', vk: 39 },
    Home: { code: 'Home', vk: 36 },
    End: { code: 'End', vk: 35 },
    PageUp: { code: 'PageUp', vk: 33 },
    PageDown: { code: 'PageDown', vk: 34 },
    Space: { code: 'Space', vk: 32, text: ' ' },
    ' ': { code: 'Space', vk: 32, text: ' ' },
    Control: { code: 'ControlLeft', vk: 17 },
    Shift: { code: 'ShiftLeft', vk: 16 },
    Alt: { code: 'AltLeft', vk: 18 },
    Meta: { code: 'MetaLeft', vk: 91 },
  };
  const found = map[key];
  if (found) {
    return {
      key: key === 'Space' ? ' ' : key,
      code: code || found.code,
      windowsVirtualKeyCode: found.vk,
      text: found.text,
    };
  }
  // Derive VK from physical `code` so Ctrl+C/V/A/Z work on Russian/non-Latin layouts
  if (code) {
    const keyMatch = code.match(/^Key([A-Z])$/);
    if (keyMatch) {
      return {
        key,
        code,
        windowsVirtualKeyCode: keyMatch[1].charCodeAt(0),
        text: key.length === 1 ? key : undefined,
      };
    }
    const digitMatch = code.match(/^Digit([0-9])$/);
    if (digitMatch) {
      return {
        key,
        code,
        windowsVirtualKeyCode: digitMatch[1].charCodeAt(0),
        text: key.length === 1 ? key : undefined,
      };
    }
    const fnMatch = code.match(/^F([1-9]|1[0-2])$/);
    if (fnMatch) {
      return {
        key,
        code,
        windowsVirtualKeyCode: 111 + Number(fnMatch[1]),
      };
    }
  }
  const ch = key.length === 1 ? key : '';
  return {
    key,
    code: code || (ch ? `Key${ch.toUpperCase()}` : key),
    windowsVirtualKeyCode: ch ? ch.toUpperCase().charCodeAt(0) : 0,
    text: ch || undefined,
  };
}

export class BrowserManager extends EventEmitter {
  private static instance: BrowserManager;
  private proc: ChildProcess | null = null;
  private port: number | null = null;
  private session: CdpSession | null = null;
  private activeTargetId: string | null = null;
  private tabs: BrowserTabInfo[] = [];
  private url = '';
  private title = '';
  private loading = false;
  private canGoBack = false;
  private canGoForward = false;
  private userControl = false;
  private handoverReason: string | null = null;
  private muted = false;
  private lastActionPos = { x: 640, y: 400 };
  private viewport = { width: 1280, height: 800 };
  private refs = new Map<string, RefEntry>();
  private consoleLogs: BrowserConsoleEntry[] = [];
  private networkLogs: BrowserNetworkEntry[] = [];
  private networkMap = new Map<string, BrowserNetworkEntry>();
  private screencastActive = false;
  private lastFrameEmit = 0;
  private startPromise: Promise<void> | null = null;
  private cleanupRegistered = false;

  private constructor() {
    super();
  }

  static getInstance(): BrowserManager {
    if (!BrowserManager.instance) {
      BrowserManager.instance = new BrowserManager();
    }
    return BrowserManager.instance;
  }

  private registerExitHooks(): void {
    if (this.cleanupRegistered) return;
    this.cleanupRegistered = true;
    process.once('exit', () => {
      try {
        this.killProcess(true);
      } catch {}
    });
  }

  private async cleanupStaleProfileLock(profileDir: string): Promise<void> {
    if (process.platform === 'win32') {
      const pidFile = path.join(profileDir, 'devx-browser.pid');
      try {
        const rawPid = fsSync.readFileSync(pidFile, 'utf8').trim();
        const pid = Number(rawPid);
        if (pid && pid !== process.pid && Number.isInteger(pid)) {
          try {
            const info = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], {
              encoding: 'utf8',
              windowsHide: true,
              stdio: ['ignore', 'pipe', 'ignore'],
              timeout: 2000,
            }).toLowerCase();
            if (info.includes('chrome') || info.includes('msedge') || info.includes('brave') || info.includes('chromium')) {
              killProcessTree(pid, undefined, true);
              await new Promise((r) => setTimeout(r, 250));
            }
          } catch {}
        }
      } catch {}
      for (const file of ['devx-browser.pid', 'lockfile', 'SingletonLock', 'SingletonSocket', 'SingletonCookie']) {
        try {
          fsSync.unlinkSync(path.join(profileDir, file));
        } catch {}
      }
      return;
    }

    const lockPath = path.join(profileDir, 'SingletonLock');
    try {
      const target = fsSync.readlinkSync(lockPath);
      const m = target.match(/-(\d+)$/);
      const pid = m ? Number(m[1]) : 0;
      if (pid && pid !== process.pid && Number.isInteger(pid)) {
        let isOurChromium = false;
        if (process.platform === 'linux') {
          try {
            const cmdline = fsSync.readFileSync(`/proc/${pid}/cmdline`, 'utf8');
            if (cmdline.includes('browser-profile') || cmdline.includes('chromium') || cmdline.includes('chrome')) {
              isOurChromium = cmdline.includes('browser-profile');
            }
          } catch {}
        }
        if (isOurChromium) {
          try {
            process.kill(pid, 'SIGTERM');
          } catch {}
          const deadline = Date.now() + 500;
          while (Date.now() < deadline) {
            try {
              process.kill(pid, 0);
            } catch {
              break;
            }
            await new Promise((r) => setTimeout(r, 50));
          }
          try {
            process.kill(pid, 0);
            process.kill(pid, 'SIGKILL');
          } catch {}
        }
      }
    } catch {}
    for (const file of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) {
      try {
        fsSync.unlinkSync(path.join(profileDir, file));
      } catch {}
    }
  }

  private killProcess(sync = false): void {
    const p = this.proc;
    this.proc = null;
    this.port = null;
    this.screencastActive = false;
    try {
      this.session?.close();
    } catch {}
    this.session = null;
    this.activeTargetId = null;
    this.tabs = [];
    this.loading = false;
    try {
      fsSync.unlinkSync(path.join(devxRootDir(), 'browser-profile', 'devx-browser.pid'));
    } catch {}
    if (p && !p.killed) {
      if (process.platform === 'win32') {
        killProcessTree(p.pid, p, sync);
      } else {
        try {
          p.kill(sync ? 'SIGKILL' : 'SIGTERM');
        } catch {}
      }
    }
  }

  getState(extra?: { autoOpen?: boolean }): BrowserState & { autoOpen?: boolean } {
    return {
      running: Boolean(this.proc && !this.proc.killed && this.session?.isOpen()),
      url: this.url,
      title: this.title,
      loading: this.loading,
      canGoBack: this.canGoBack,
      canGoForward: this.canGoForward,
      userControl: this.userControl,
      handoverReason: this.handoverReason,
      muted: this.muted,
      activeTabId: this.activeTargetId,
      tabs: this.tabs,
      viewport: this.viewport,
      binary: findBrowserBinary(),
      ...(extra?.autoOpen ? { autoOpen: true } : {}),
    };
  }

  private emitState(extra?: { autoOpen?: boolean }): void {
    this.emit('state', this.getState(extra));
  }

  async ensureStarted(): Promise<void> {
    if (this.proc && !this.proc.killed && this.session?.isOpen()) return;
    if (this.startPromise) return this.startPromise;
    this.startPromise = this.doStart().finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  private async doStart(): Promise<void> {
    const binary = findBrowserBinary();
    if (!binary) {
      throw new Error(
        'No Chromium/Chrome binary found. Install chromium or set DEVX_BROWSER_BIN.',
      );
    }
    this.registerExitHooks();
    const port = await pickFreePort();
    const profileDir = path.join(devxRootDir(), 'browser-profile');
    fsSync.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
    await this.cleanupStaleProfileLock(profileDir);

    const args = [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      '--remote-debugging-address=127.0.0.1',
      `--user-data-dir=${profileDir}`,
      `--window-size=${this.viewport.width},${this.viewport.height}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu-sandbox',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-dev-shm-usage',
      '--autoplay-policy=no-user-gesture-required',
      '--disable-blink-features=AutomationControlled',
      ...(process.platform === 'linux' &&
        (process.env.CI || process.env.DEVX_BROWSER_NO_SANDBOX === '1' || (typeof process.getuid === 'function' && process.getuid() === 0))
        ? ['--no-sandbox', '--disable-setuid-sandbox']
        : []),
      ...(process.platform === 'win32'
        ? []
        : ['--user-agent=Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36']),
      'about:blank',
    ];

    let spawnError: Error | null = null;
    let stderrTail = '';
    const proc = spawn(binary, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      detached: false,
      windowsHide: true,
    });
    this.proc = proc;
    this.port = port;
    if (proc.pid) {
      try {
        fsSync.writeFileSync(path.join(profileDir, 'devx-browser.pid'), String(proc.pid), 'utf8');
      } catch {}
    }

    proc.once('error', (err) => {
      spawnError = err;
    });
    proc.stderr?.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-2048);
    });

    proc.once('exit', () => {
      if (this.proc === proc) {
        this.proc = null;
        this.port = null;
        this.session = null;
        this.activeTargetId = null;
        this.tabs = [];
        this.loading = false;
        this.screencastActive = false;
        try {
          fsSync.unlinkSync(path.join(profileDir, 'devx-browser.pid'));
        } catch {}
        this.emitState();
      }
    });

    // Wait for CDP endpoint to respond
    let targets = [] as Awaited<ReturnType<typeof listCdpTargets>>;
    const deadline = Date.now() + (process.env.CI ? 30_000 : 12_000);
    let lastErr: unknown;
    while (Date.now() < deadline) {
      if (spawnError) {
        throw new Error(`Failed to launch Chromium: ${(spawnError as Error).message}`);
      }
      if (!this.proc || this.proc.exitCode !== null) {
        const tail = stderrTail.trim();
        throw new Error(
          `Chromium exited unexpectedly during startup.${tail ? ` (${tail.split(/\r?\n/).slice(-3).join(' | ').slice(0, 300)})` : ''}`,
        );
      }
      try {
        targets = await listCdpTargets(port);
        if (targets.some((t) => t.type === 'page' && t.webSocketDebuggerUrl)) break;
      } catch (err) {
        lastErr = err;
      }
      await new Promise((r) => setTimeout(r, 150));
    }

    let page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    if (!page) {
      try {
        page = await createCdpTarget(port, 'about:blank');
      } catch (err) {
        this.killProcess();
        throw new Error(`Failed to connect to Chromium CDP: ${err || lastErr}`);
      }
    }
    await this.attachToTarget(page.id, page.webSocketDebuggerUrl!);
    await this.refreshTabs();
    this.emitState();
  }

  private async attachToTarget(targetId: string, wsUrl: string): Promise<void> {
    if (this.session) {
      this.session.close();
      this.session = null;
    }
    const wasCasting = this.screencastActive;
    this.screencastActive = false;

    const session = await CdpSession.connect(wsUrl);
    this.session = session;
    this.activeTargetId = targetId;
    this.refs.clear();

    session.on('Page.loadEventFired', () => {
      this.loading = false;
      void this.syncMeta();
    });
    session.on('Page.frameNavigated', (p) => {
      if (!p?.frame?.parentId) {
        this.url = String(p?.frame?.url ?? this.url);
        this.loading = true;
        this.emitState();
      }
    });
    session.on('Runtime.consoleAPICalled', (p) => {
      const text = Array.isArray(p?.args)
        ? p.args.map((a: any) => a.value ?? a.description ?? '').join(' ')
        : '';
      this.pushConsole({
        level: String(p?.type ?? 'log'),
        text: text.slice(0, 600),
        timestamp: Date.now(),
      });
    });
    session.on('Log.entryAdded', (p) => {
      const e = p?.entry;
      if (!e) return;
      this.pushConsole({
        level: String(e.level ?? 'info'),
        text: String(e.text ?? '').slice(0, 600),
        url: e.url,
        timestamp: Date.now(),
      });
    });
    session.on('Network.requestWillBeSent', (p) => {
      const entry: BrowserNetworkEntry = {
        requestId: String(p.requestId),
        url: String(p.request?.url ?? ''),
        method: String(p.request?.method ?? 'GET'),
        type: p.type,
        timestamp: Date.now(),
      };
      this.networkMap.set(entry.requestId, entry);
      this.networkLogs.push(entry);
      if (this.networkLogs.length > MAX_RING) {
        const old = this.networkLogs.shift();
        if (old) this.networkMap.delete(old.requestId);
      }
    });
    session.on('Network.responseReceived', (p) => {
      const entry = this.networkMap.get(String(p.requestId));
      if (entry) entry.status = p.response?.status;
    });
    session.on('Network.loadingFailed', (p) => {
      const entry = this.networkMap.get(String(p.requestId));
      if (entry) entry.error = String(p.errorText ?? 'failed');
    });
    session.on('Page.screencastFrame', (p) => {
      if (!p?.data || !p?.sessionId) return;
      void session.send('Page.screencastFrameAck', { sessionId: p.sessionId }).catch(() => {});
      const now = Date.now();
      if (now - this.lastFrameEmit < 60) return; // ~16 FPS cap
      this.lastFrameEmit = now;
      const meta = p.metadata ?? {};
      const frame: BrowserFrameEvent = {
        data: p.data,
        width: this.viewport.width,
        height: this.viewport.height,
        deviceWidth: Number(meta.deviceWidth) || this.viewport.width,
        deviceHeight: Number(meta.deviceHeight) || this.viewport.height,
        timestamp: now,
      };
      this.emit('frame', frame);
    });

    await Promise.allSettled([
      session.send('Page.enable'),
      session.send('Runtime.enable'),
      session.send('DOM.enable'),
      session.send('Accessibility.enable'),
      session.send('Log.enable'),
      session.send('Network.enable'),
      session.send('Emulation.setDeviceMetricsOverride', {
        width: this.viewport.width,
        height: this.viewport.height,
        deviceScaleFactor: 1,
        mobile: false,
      }),
    ]);

    await this.syncMeta();
    if (wasCasting) {
      await this.startScreencast().catch(() => {});
    }
  }

  private pushConsole(entry: BrowserConsoleEntry): void {
    this.consoleLogs.push(entry);
    if (this.consoleLogs.length > MAX_RING) this.consoleLogs.shift();
  }

  private async syncMeta(): Promise<void> {
    if (!this.session?.isOpen()) return;
    try {
      const hist = await this.session.send<{ currentIndex: number; entries: Array<{ url: string; title: string }> }>(
        'Page.getNavigationHistory',
      );
      if (hist?.entries && typeof hist.currentIndex === 'number') {
        const cur = hist.entries[hist.currentIndex];
        if (cur) {
          this.url = cur.url || this.url;
          this.title = cur.title || this.title;
        }
        this.canGoBack = hist.currentIndex > 0;
        this.canGoForward = hist.currentIndex < hist.entries.length - 1;
      }
    } catch {}
    await this.refreshTabs();
    this.emitState();
  }

  async refreshTabs(): Promise<BrowserTabInfo[]> {
    if (!this.port) return [];
    try {
      const targets = await listCdpTargets(this.port);
      this.tabs = targets
        .filter((t) => t.type === 'page')
        .map((t) => ({
          id: t.id,
          title: t.title || t.url || 'New tab',
          url: t.url || 'about:blank',
          active: t.id === this.activeTargetId,
        }));
    } catch {}
    return this.tabs;
  }

  async navigate(rawUrl: string, opts?: { autoOpen?: boolean }): Promise<BrowserState> {
    await this.ensureStarted();
    let target = rawUrl.trim();
    if (!target) target = 'about:blank';
    else if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target)) {
      if (/^localhost(:\d+)?(\/|$)/i.test(target) || /^127\.0\.0\.1(:\d+)?(\/|$)/.test(target)) {
        target = `http://${target}`;
      } else {
        target = `https://${target}`;
      }
    }
    this.loading = true;
    this.url = target;
    this.emitState({ autoOpen: opts?.autoOpen });
    await this.session!.send('Page.navigate', { url: target });
    // Give the page a brief chance to fire load
    await this.waitForLoad(4500);
    await this.syncMeta();
    return this.getState();
  }

  private async waitForLoad(timeoutMs: number): Promise<void> {
    if (!this.loading) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.loading = false;
        resolve();
      }, timeoutMs);
      const onLoad = () => {
        clearTimeout(timer);
        resolve();
      };
      this.session?.on('Page.loadEventFired', onLoad);
      setTimeout(() => this.session?.off('Page.loadEventFired', onLoad), timeoutMs + 50);
    });
  }

  async back(): Promise<BrowserState> {
    await this.ensureStarted();
    const hist = await this.session!.send<{ currentIndex: number; entries: Array<{ id: number }> }>(
      'Page.getNavigationHistory',
    );
    if (hist.currentIndex > 0) {
      await this.session!.send('Page.navigateToHistoryEntry', {
        entryId: hist.entries[hist.currentIndex - 1].id,
      });
      await new Promise((r) => setTimeout(r, 350));
      await this.syncMeta();
    }
    return this.getState();
  }

  async forward(): Promise<BrowserState> {
    await this.ensureStarted();
    const hist = await this.session!.send<{ currentIndex: number; entries: Array<{ id: number }> }>(
      'Page.getNavigationHistory',
    );
    if (hist.currentIndex < hist.entries.length - 1) {
      await this.session!.send('Page.navigateToHistoryEntry', {
        entryId: hist.entries[hist.currentIndex + 1].id,
      });
      await new Promise((r) => setTimeout(r, 350));
      await this.syncMeta();
    }
    return this.getState();
  }

  async reload(): Promise<BrowserState> {
    await this.ensureStarted();
    this.loading = true;
    this.emitState();
    await this.session!.send('Page.reload', { ignoreCache: false });
    await this.waitForLoad(4500);
    await this.syncMeta();
    return this.getState();
  }

  async newTab(url = 'about:blank'): Promise<BrowserState> {
    await this.ensureStarted();
    const target = await createCdpTarget(this.port!, url);
    if (target.webSocketDebuggerUrl) {
      await this.attachToTarget(target.id, target.webSocketDebuggerUrl);
    }
    await this.refreshTabs();
    this.emitState();
    return this.getState();
  }

  async selectTab(targetId: string): Promise<BrowserState> {
    await this.ensureStarted();
    const targets = await listCdpTargets(this.port!);
    const target = targets.find((t) => t.id === targetId && t.webSocketDebuggerUrl);
    if (!target) throw new Error(`Tab not found: ${targetId}`);
    await this.attachToTarget(target.id, target.webSocketDebuggerUrl!);
    await this.session?.send('Page.bringToFront').catch(() => {});
    await this.refreshTabs();
    this.emitState();
    return this.getState();
  }

  async closeTab(targetId: string): Promise<BrowserState> {
    await this.ensureStarted();
    await this.session?.send('Target.closeTarget', { targetId }).catch(() => {});
    await closeCdpTarget(this.port!, targetId);
    let tabs = await this.refreshTabs();
    const deadline = Date.now() + 600;
    while (tabs.some((t) => t.id === targetId) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 60));
      tabs = await this.refreshTabs();
    }
    this.tabs = tabs.filter((t) => t.id !== targetId);
    if (targetId === this.activeTargetId) {
      if (this.tabs.length > 0) {
        await this.selectTab(this.tabs[0].id);
      } else {
        await this.newTab('about:blank');
      }
    }
    this.emitState();
    return this.getState();
  }

  async setMuted(muted: boolean): Promise<BrowserState> {
    this.muted = muted;
    if (this.session?.isOpen()) {
      await this.session
        .send('Runtime.evaluate', {
          expression: `document.querySelectorAll('video,audio').forEach((el) => { el.muted = ${muted ? 'true' : 'false'}; });`,
        })
        .catch(() => {});
    }
    this.emitState();
    return this.getState();
  }

  private emitAction(ev: Omit<BrowserActionEvent, 'timestamp'>): void {
    this.lastActionPos = { x: ev.x, y: ev.y };
    this.emit('action', { ...ev, timestamp: Date.now() } satisfies BrowserActionEvent);
  }

  async snapshot(): Promise<{ url: string; title: string; treeText: string; refCount: number }> {
    await this.ensureStarted();
    const res = await this.session!.send<{ nodes?: AxNode[] }>('Accessibility.getFullAXTree');
    const formatted = formatAxTreeSnapshot(res.nodes ?? []);
    this.refs = formatted.refs;
    return {
      url: this.url,
      title: this.title,
      treeText: formatted.treeText,
      refCount: this.refs.size,
    };
  }

  private async resolveTarget(opts: { ref?: string; selector?: string; x?: number; y?: number }): Promise<{ x: number; y: number; box?: { x: number; y: number; width: number; height: number } }> {
    if (typeof opts.x === 'number' && typeof opts.y === 'number') {
      return { x: opts.x, y: opts.y };
    }
    let backendNodeId: number | undefined;
    if (opts.ref) {
      const refEntry = this.refs.get(opts.ref);
      if (!refEntry) {
        throw new Error(`Unknown element ref "${opts.ref}". Call browser_snapshot first.`);
      }
      backendNodeId = refEntry.backendNodeId;
    } else if (opts.selector) {
      const doc = await this.session!.send<{ root: { nodeId: number } }>('DOM.getDocument');
      const found = await this.session!.send<{ nodeId: number }>('DOM.querySelector', {
        nodeId: doc.root.nodeId,
        selector: opts.selector,
      });
      if (!found.nodeId) throw new Error(`Element not found for selector: ${opts.selector}`);
      const desc = await this.session!.send<{ node: { backendNodeId: number } }>('DOM.describeNode', {
        nodeId: found.nodeId,
      });
      backendNodeId = desc.node.backendNodeId;
    }
    if (backendNodeId === undefined) {
      throw new Error('Provide ref, selector, or x/y coordinates.');
    }
    try {
      await this.session!.send('DOM.scrollIntoViewIfNeeded', { backendNodeId });
    } catch {}
    const box = await this.session!.send<{ model?: { content?: number[] } }>('DOM.getBoxModel', {
      backendNodeId,
    });
    const quad = box.model?.content;
    if (!quad || quad.length < 8) {
      throw new Error('Element has no visible bounding box.');
    }
    const xs = [quad[0], quad[2], quad[4], quad[6]];
    const ys = [quad[1], quad[3], quad[5], quad[7]];
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const x = (minX + maxX) / 2;
    const y = (minY + maxY) / 2;
    return {
      x,
      y,
      box: { x: minX, y: minY, width: Math.max(4, maxX - minX), height: Math.max(4, maxY - minY) },
    };
  }

  async click(opts: {
    ref?: string;
    selector?: string;
    x?: number;
    y?: number;
    button?: 'left' | 'right' | 'middle';
    clickCount?: number;
  }): Promise<{ x: number; y: number }> {
    await this.ensureStarted();
    const { x, y, box } = await this.resolveTarget(opts);
    const button = opts.button ?? 'left';
    const clickCount = opts.clickCount ?? 1;
    this.emitAction({ kind: 'move', x, y, box });
    await new Promise((r) => setTimeout(r, 120));
    this.emitAction({ kind: 'click', x, y, box });
    await this.session!.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await this.session!.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x,
      y,
      button,
      clickCount,
    });
    await this.session!.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x,
      y,
      button,
      clickCount,
    });
    await new Promise((r) => setTimeout(r, 200));
    await this.syncMeta();
    return { x: Math.round(x), y: Math.round(y) };
  }

  async type(opts: {
    ref?: string;
    selector?: string;
    text: string;
    clear?: boolean;
    submit?: boolean;
  }): Promise<void> {
    await this.ensureStarted();
    let targetPos = this.lastActionPos;
    let targetBox: { x: number; y: number; width: number; height: number } | undefined;
    if (opts.ref || opts.selector) {
      const target = await this.resolveTarget({ ref: opts.ref, selector: opts.selector });
      targetPos = { x: target.x, y: target.y };
      targetBox = target.box;
      await this.click({ ref: opts.ref, selector: opts.selector });
    }
    if (opts.clear) {
      await this.session!.send('Input.dispatchKeyEvent', {
        type: 'rawKeyDown',
        key: 'a',
        code: 'KeyA',
        modifiers: 2,
        windowsVirtualKeyCode: 65,
      });
      await this.session!.send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: 'a',
        code: 'KeyA',
        modifiers: 2,
        windowsVirtualKeyCode: 65,
      });
      await this.pressKey('Backspace');
    }
    if (opts.text) {
      this.emitAction({
        kind: 'type',
        x: targetPos.x,
        y: targetPos.y,
        box: targetBox,
        label: opts.text.slice(0, 32),
      });
      await this.session!.send('Input.insertText', { text: opts.text });
    }
    if (opts.submit) {
      await this.pressKey('Enter');
      await new Promise((r) => setTimeout(r, 300));
      await this.syncMeta();
    }
  }

  async pressKey(key: string): Promise<void> {
    await this.ensureStarted();
    this.emitAction({
      kind: 'key',
      x: this.lastActionPos.x,
      y: this.lastActionPos.y,
      label: key,
    });
    const spec = keySpec(key);
    await this.session!.send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown',
      key: spec.key,
      code: spec.code,
      windowsVirtualKeyCode: spec.windowsVirtualKeyCode,
      ...(spec.text ? { text: spec.text } : {}),
    });
    await this.session!.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: spec.key,
      code: spec.code,
      windowsVirtualKeyCode: spec.windowsVirtualKeyCode,
    });
  }

  async scroll(opts: {
    direction?: 'up' | 'down' | 'left' | 'right';
    amount?: number;
    x?: number;
    y?: number;
  }): Promise<void> {
    await this.ensureStarted();
    const amt = Math.max(50, Math.min(3000, opts.amount ?? 500));
    const dir = opts.direction ?? 'down';
    const x = opts.x ?? this.viewport.width / 2;
    const y = opts.y ?? this.viewport.height / 2;
    const deltaX = dir === 'right' ? amt : dir === 'left' ? -amt : 0;
    const deltaY = dir === 'down' ? amt : dir === 'up' ? -amt : 0;
    this.emitAction({ kind: 'scroll', x, y, label: dir });
    await this.session!.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x,
      y,
      deltaX,
      deltaY,
    });
  }

  async screenshot(opts?: { fullPage?: boolean }): Promise<{
    dataUrl: string;
    path: string;
    width: number;
    height: number;
  }> {
    await this.ensureStarted();
    const res = await this.session!.send<{ data: string }>('Page.captureScreenshot', {
      format: 'jpeg',
      quality: 80,
      captureBeyondViewport: Boolean(opts?.fullPage),
    });
    const outDir = path.join(os.tmpdir(), 'devx-browser');
    fsSync.mkdirSync(outDir, { recursive: true });
    const filePath = path.join(outDir, `shot-${Date.now()}.jpg`);
    fsSync.writeFileSync(filePath, Buffer.from(res.data, 'base64'));
    return {
      dataUrl: `data:image/jpeg;base64,${res.data}`,
      path: filePath,
      width: this.viewport.width,
      height: this.viewport.height,
    };
  }

  async evaluate(expression: string): Promise<string> {
    await this.ensureStarted();
    const res = await this.session!.send<any>('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res?.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || 'Evaluation error');
    }
    const val = res?.result?.value;
    const out = typeof val === 'string' ? val : JSON.stringify(val ?? null, null, 2);
    return out.length > 8000 ? out.slice(0, 8000) + '\n… (truncated)' : out;
  }

  getConsole(limit = 50): BrowserConsoleEntry[] {
    return this.consoleLogs.slice(-limit);
  }

  getNetwork(limit = 50): BrowserNetworkEntry[] {
    return this.networkLogs.slice(-limit);
  }

  setUserControl(userControl: boolean): BrowserState {
    this.userControl = userControl;
    if (!userControl) {
      this.handoverReason = null;
    }
    this.emitState();
    return this.getState();
  }

  requestHandover(reason: string): BrowserState {
    this.handoverReason = reason.trim() || 'User action required in the browser panel.';
    this.userControl = true;
    this.emit('handover', { reason: this.handoverReason });
    this.emitState({ autoOpen: true });
    return this.getState();
  }

  async dispatchUserInput(ev: BrowserUserInputEvent): Promise<void> {
    if (!this.session?.isOpen()) return;
    if (ev.type === 'mousePressed' || ev.type === 'mouseReleased' || ev.type === 'mouseMoved') {
      await this.session.send('Input.dispatchMouseEvent', {
        type: ev.type,
        x: Math.round(ev.x ?? 0),
        y: Math.round(ev.y ?? 0),
        button: ev.button ?? (ev.type === 'mouseMoved' ? 'none' : 'left'),
        clickCount: ev.clickCount ?? (ev.type === 'mouseMoved' ? 0 : 1),
        modifiers: ev.modifiers ?? 0,
      });
    } else if (ev.type === 'mouseWheel') {
      await this.session.send('Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        x: Math.round(ev.x ?? this.viewport.width / 2),
        y: Math.round(ev.y ?? this.viewport.height / 2),
        deltaX: ev.deltaX ?? 0,
        deltaY: ev.deltaY ?? 0,
      });
    } else if (ev.type === 'keyDown' || ev.type === 'keyUp') {
      const modifiers = ev.modifiers ?? 0;
      const hasChord = (modifiers & (1 | 2 | 4)) !== 0; // Alt | Ctrl | Meta
      const spec = keySpec(ev.key || '', ev.code);
      await this.session.send('Input.dispatchKeyEvent', {
        type: ev.type === 'keyDown' ? 'rawKeyDown' : 'keyUp',
        key: spec.key,
        code: ev.code || spec.code,
        windowsVirtualKeyCode: spec.windowsVirtualKeyCode,
        modifiers,
        ...(ev.type === 'keyDown' && !hasChord && (ev.text || spec.text) ? { text: ev.text || spec.text } : {}),
      });
    } else if (ev.type === 'char' && ev.text) {
      await this.session.send('Input.insertText', { text: ev.text });
    }
  }

  async setViewport(width: number, height: number): Promise<BrowserState> {
    const w = Math.max(320, Math.min(2560, Math.round(width)));
    const h = Math.max(320, Math.min(1800, Math.round(height)));
    if (Math.abs(w - this.viewport.width) < 4 && Math.abs(h - this.viewport.height) < 4) {
      return this.getState();
    }
    this.viewport = { width: w, height: h };
    if (this.session?.isOpen()) {
      await this.session
        .send('Emulation.setDeviceMetricsOverride', {
          width: w,
          height: h,
          deviceScaleFactor: 1,
          mobile: false,
        })
        .catch(() => {});
      if (this.screencastActive) {
        await this.session.send('Page.stopScreencast').catch(() => {});
        await this.session
          .send('Page.startScreencast', {
            format: 'jpeg',
            quality: 82,
            maxWidth: w,
            maxHeight: h,
            everyNthFrame: 1,
          })
          .catch(() => {});
      }
    }
    this.emitState();
    return this.getState();
  }

  async startScreencast(): Promise<void> {
    if (!this.session?.isOpen() || this.screencastActive) return;
    this.screencastActive = true;
    await this.session.send('Page.startScreencast', {
      format: 'jpeg',
      quality: 82,
      maxWidth: this.viewport.width,
      maxHeight: this.viewport.height,
      everyNthFrame: 1,
    });
  }

  async stopScreencast(): Promise<void> {
    if (!this.screencastActive) return;
    this.screencastActive = false;
    if (this.session?.isOpen()) {
      await this.session.send('Page.stopScreencast').catch(() => {});
    }
  }

  async close(): Promise<void> {
    await this.stopScreencast().catch(() => {});
    this.killProcess();
    this.url = '';
    this.title = '';
    this.handoverReason = null;
    this.userControl = false;
    this.consoleLogs = [];
    this.networkLogs = [];
    this.networkMap.clear();
    this.refs.clear();
    this.emitState();
  }
}
