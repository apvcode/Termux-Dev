import { execFileSync, spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import pc from 'picocolors';
import { defaultDevxDir, probeServe } from '../serve/discovery.js';
import { isNewerVersion } from './updater.js';

const HELP = `
${pc.bold('devx app')}: install, launch and manage DevX Desktop

  devx app status            show installation status and connection to devx serve
  devx app open [path]       open DevX Desktop (optionally focused on folder [path])
  devx app install           download and install the latest DevX Desktop release
  devx app update            update DevX Desktop to the latest release
  devx app uninstall         uninstall user-installed DevX Desktop (keeps ~/.devx)

Options for open:
  --software-render          disable WebKitGTK GPU compositing on Linux
`;

export type DesktopInstallKind = 'appimage' | 'deb' | 'aur' | 'nsis' | 'msi' | 'system';

export interface DesktopInstallInfo {
  binPath: string;
  kind: DesktopInstallKind;
  version?: string;
}

export interface PlatformAsset {
  platformKey: 'linux-x86_64' | 'linux-aarch64' | 'windows-x86_64';
  version: string;
  url: string;
  signature?: string;
}

export const desktopLatestUrl = () =>
  process.env.DEVX_DESKTOP_LATEST_URL ||
  'https://github.com/apvcode/Termux-Dev/releases/download/desktop-latest/latest.json';

export function platformKey(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): PlatformAsset['platformKey'] | null {
  if (platform === 'linux' && arch === 'x64') return 'linux-x86_64';
  if (platform === 'linux' && arch === 'arm64') return 'linux-aarch64';
  if (platform === 'win32' && arch === 'x64') return 'windows-x86_64';
  return null;
}

export function selectPlatformAsset(
  manifest: any,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): PlatformAsset | null {
  const key = platformKey(platform, arch);
  if (!key || !manifest || typeof manifest !== 'object') return null;
  const entry = manifest.platforms?.[key];
  if (!entry || typeof entry.url !== 'string' || !entry.url) return null;
  return {
    platformKey: key,
    version: String(manifest.version || '').replace(/^v/, ''),
    url: entry.url,
    signature: typeof entry.signature === 'string' ? entry.signature : undefined,
  };
}

export function buildOpenArgs(targetPath?: string, extraFlags: string[] = []): string[] {
  const abs = path.resolve(targetPath || '.');
  return ['--open-cwd', abs, ...extraFlags];
}

function defaultWhich(bin: string): string | null {
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const out = execFileSync(cmd, [bin], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return out.split(/\r?\n/)[0] || null;
  } catch {
    return null;
  }
}

export interface DetectInstallDeps {
  platform?: NodeJS.Platform;
  home?: string;
  devxDir?: string;
  localAppData?: string;
  programFiles?: string;
  existsSync?: (p: string) => boolean;
  readFileSync?: (p: string, enc: BufferEncoding) => string;
  which?: (bin: string) => string | null;
}

export function detectDesktopInstall(deps: DetectInstallDeps = {}): DesktopInstallInfo | null {
  const platform = deps.platform ?? process.platform;
  const home = deps.home ?? os.homedir();
  const devxDir = deps.devxDir ?? defaultDevxDir();
  const exists = deps.existsSync ?? fs.existsSync;
  const read = deps.readFileSync ?? fs.readFileSync;
  const which = deps.which ?? defaultWhich;

  let cachedMeta: { version?: string; kind?: DesktopInstallKind } = {};
  try {
    const metaPath = path.join(devxDir, 'desktop-install.json');
    if (exists(metaPath)) cachedMeta = JSON.parse(read(metaPath, 'utf8'));
  } catch {}

  if (platform === 'win32') {
    const localAppData = deps.localAppData ?? process.env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local');
    const programFiles = deps.programFiles ?? process.env.ProgramFiles ?? 'C:\\Program Files';
    const nsisExe = path.join(localAppData, 'DevX Desktop', 'devx-desktop.exe');
    if (exists(nsisExe)) return { binPath: nsisExe, kind: 'nsis', version: cachedMeta.version };
    const msiExe = path.join(programFiles, 'DevX Desktop', 'devx-desktop.exe');
    if (exists(msiExe)) return { binPath: msiExe, kind: 'msi', version: cachedMeta.version };
    const onPath = which('devx-desktop.exe');
    if (onPath && exists(onPath)) return { binPath: onPath, kind: cachedMeta.kind ?? 'system', version: cachedMeta.version };
    return null;
  }

  const appImagePath = path.join(home, '.local', 'opt', 'devx-desktop', 'DevX-Desktop.AppImage');
  const localWrapper = path.join(home, '.local', 'bin', 'devx-desktop');
  const systemBin = '/usr/bin/devx-desktop';

  if (exists(systemBin)) {
    const kind: DesktopInstallKind = exists('/etc/arch-release') ? 'aur' : 'deb';
    return { binPath: systemBin, kind, version: cachedMeta.version };
  }
  if (exists(appImagePath)) {
    return {
      binPath: exists(localWrapper) ? localWrapper : appImagePath,
      kind: 'appimage',
      version: cachedMeta.version,
    };
  }
  const onPath = which('devx-desktop');
  if (onPath && exists(onPath)) {
    return { binPath: onPath, kind: cachedMeta.kind ?? 'system', version: cachedMeta.version };
  }
  return null;
}

async function fetchManifest(): Promise<any> {
  const url = desktopLatestUrl();
  const res = await fetch(url, {
    headers: { 'User-Agent': 'devx-app-cli' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
  return res.json();
}

async function installUserRelease(asset: PlatformAsset): Promise<void> {
  const home = os.homedir();
  const devxDir = defaultDevxDir();
  fs.mkdirSync(devxDir, { recursive: true, mode: 0o700 });

  console.log(`  Downloading DevX Desktop ${asset.version} (${asset.platformKey})...`);
  const res = await fetch(asset.url, {
    headers: { 'User-Agent': 'devx-app-cli' },
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());

  if (process.platform === 'win32') {
    const installer = path.join(os.tmpdir(), `DevX-Desktop-${asset.version}-setup.exe`);
    fs.writeFileSync(installer, bytes);
    console.log(`  Running installer ${installer}...`);
    execFileSync(installer, ['/S'], { stdio: 'inherit' });
    fs.writeFileSync(
      path.join(devxDir, 'desktop-install.json'),
      JSON.stringify({ version: asset.version, kind: 'nsis', installedAt: Date.now() }, null, 2),
      { mode: 0o600 },
    );
    return;
  }

  const optDir = path.join(home, '.local', 'opt', 'devx-desktop');
  const binDir = path.join(home, '.local', 'bin');
  const appsDir = path.join(home, '.local', 'share', 'applications');
  fs.mkdirSync(optDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  fs.mkdirSync(appsDir, { recursive: true });

  const appImage = path.join(optDir, 'DevX-Desktop.AppImage');
  fs.writeFileSync(appImage, bytes, { mode: 0o755 });
  try { fs.chmodSync(appImage, 0o755); } catch {}

  const wrapper = path.join(binDir, 'devx-desktop');
  fs.writeFileSync(wrapper, `#!/bin/sh\nexec "${appImage}" "$@"\n`, { mode: 0o755 });
  try { fs.chmodSync(wrapper, 0o755); } catch {}

  const desktopEntry = [
    '[Desktop Entry]',
    'Name=DevX Desktop',
    'Comment=DevX AI coding assistant and chat workspace',
    `Exec="${wrapper}" %u`,
    'Terminal=false',
    'Type=Application',
    'Categories=Development;Utility;',
    'MimeType=x-scheme-handler/devx;',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(appsDir, 'devx-desktop.desktop'), desktopEntry);

  try { execFileSync('update-desktop-database', [appsDir], { stdio: 'ignore' }); } catch {}
  try { execFileSync('xdg-mime', ['default', 'devx-desktop.desktop', 'x-scheme-handler/devx'], { stdio: 'ignore' }); } catch {}

  fs.writeFileSync(
    path.join(devxDir, 'desktop-install.json'),
    JSON.stringify({ version: asset.version, kind: 'appimage', binPath: wrapper, installedAt: Date.now() }, null, 2),
    { mode: 0o600 },
  );
}

export async function runAppCli(args: string[]): Promise<number> {
  const [sub = 'help', ...rest] = args;

  try {
    switch (sub) {
      case 'status': {
        const inst = detectDesktopInstall();
        const serve = await probeServe().catch(() => null);
        console.log();
        if (!inst) {
          console.log(`  ${pc.bold('DevX Desktop')}: ${pc.yellow('not installed')}`);
          console.log(`  Install with: ${pc.cyan('devx app install')}`);
        } else {
          console.log(
            `  ${pc.bold('DevX Desktop')}: ${pc.green('installed')} (${inst.kind}${inst.version ? ` · v${inst.version}` : ''})`,
          );
          console.log(`  ${pc.dim('binary')}        ${inst.binPath}`);
        }
        console.log(
          `  ${pc.dim('devx serve')}    ${serve ? `${pc.green('running')} (pid ${serve.pid}, port ${serve.port})` : pc.dim('not running')}`,
        );
        console.log();
        return 0;
      }

      case 'open': {
        const inst = detectDesktopInstall();
        if (!inst) {
          console.log(`\n  DevX Desktop is not installed. Run ${pc.cyan('devx app install')} first.\n`);
          return 1;
        }
        const softwareRender = rest.includes('--software-render');
        const target = rest.find((a) => !a.startsWith('-'));
        const openArgs = buildOpenArgs(target, softwareRender ? ['--software-render'] : []);
        const child = spawn(inst.binPath, openArgs, { detached: true, stdio: 'ignore' });
        child.unref();
        console.log(`\n  ${pc.green('✓')} Opened DevX Desktop (${path.resolve(target || '.')})\n`);
        return 0;
      }

      case 'install': {
        const manifest = await fetchManifest();
        const asset = selectPlatformAsset(manifest);
        if (!asset) {
          console.error(`No DevX Desktop binary is available for ${process.platform}/${process.arch} in latest.json.`);
          return 1;
        }
        await installUserRelease(asset);
        console.log(`\n  ${pc.green('✓')} DevX Desktop ${asset.version} installed.\n`);
        return 0;
      }

      case 'update': {
        const inst = detectDesktopInstall();
        if (!inst) {
          console.log(`\n  DevX Desktop is not installed yet. Run: ${pc.cyan('devx app install')}\n`);
          return 1;
        }
        if (inst.kind === 'aur') {
          console.log('\n  Installed via AUR. Update with your AUR helper, e.g.: paru -Syu devx-desktop-bin\n');
          return 0;
        }
        if (inst.kind === 'deb') {
          console.log('\n  Installed as a system .deb package. Download the latest .deb from GitHub Releases and run sudo dpkg -i.\n');
          return 0;
        }
        const manifest = await fetchManifest();
        const asset = selectPlatformAsset(manifest);
        if (!asset) {
          console.error(`No DevX Desktop release found for ${process.platform}/${process.arch}.`);
          return 1;
        }
        if (inst.version && !isNewerVersion(asset.version, inst.version)) {
          console.log(`\n  ${pc.green('✓')} DevX Desktop is already up to date (v${inst.version}).\n`);
          return 0;
        }
        await installUserRelease(asset);
        console.log(`\n  ${pc.green('✓')} DevX Desktop updated to ${asset.version}.\n`);
        return 0;
      }

      case 'uninstall': {
        const inst = detectDesktopInstall();
        if (!inst) {
          console.log('\n  DevX Desktop is not installed.\n');
          return 0;
        }
        if (inst.kind === 'deb' || inst.kind === 'aur') {
          console.log(
            `\n  Installed system-wide (${inst.kind}). Remove with: ${
              inst.kind === 'aur' ? 'sudo pacman -R devx-desktop-bin' : 'sudo apt remove devx-desktop'
            }\n`,
          );
          return 0;
        }
        const home = os.homedir();
        const devxDir = defaultDevxDir();
        if (process.platform !== 'win32') {
          fs.rmSync(path.join(home, '.local', 'opt', 'devx-desktop'), { recursive: true, force: true });
          fs.rmSync(path.join(home, '.local', 'bin', 'devx-desktop'), { force: true });
          fs.rmSync(path.join(home, '.local', 'share', 'applications', 'devx-desktop.desktop'), { force: true });
        } else {
          const uninstaller = path.join(path.dirname(inst.binPath), 'uninstall.exe');
          if (fs.existsSync(uninstaller)) {
            execFileSync(uninstaller, ['/S'], { stdio: 'inherit' });
          } else {
            console.log(`\n  Run Windows Apps & Features to uninstall DevX Desktop (${inst.binPath}).\n`);
            return 0;
          }
        }
        fs.rmSync(path.join(devxDir, 'desktop-install.json'), { force: true });
        console.log(`\n  ${pc.green('✓')} DevX Desktop removed (~/.devx data preserved).\n`);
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
    console.error(pc.red(`devx app: ${err?.message ?? err}`));
    return 1;
  }
}
