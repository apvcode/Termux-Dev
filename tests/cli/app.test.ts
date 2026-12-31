import path from 'path';
import { describe, expect, it, vi } from 'vitest';
import { buildOpenArgs, detectDesktopInstall, runAppCli, selectPlatformAsset } from '../../src/cli/app.js';

describe('devx app CLI helpers', () => {
  it('selects platform asset from latest.json manifest', () => {
    const manifest = {
      version: '0.2.0',
      platforms: {
        'linux-x86_64': { url: 'https://example.invalid/DevX-Desktop_0.2.0_amd64.AppImage', signature: 'sig1' },
        'linux-aarch64': { url: 'https://example.invalid/DevX-Desktop_0.2.0_arm64.AppImage', signature: 'sig2' },
        'windows-x86_64': { url: 'https://example.invalid/DevX-Desktop_0.2.0_x64-setup.exe', signature: 'sig3' },
      },
    };

    expect(selectPlatformAsset(manifest, 'linux', 'x64')).toEqual({
      platformKey: 'linux-x86_64',
      version: '0.2.0',
      url: 'https://example.invalid/DevX-Desktop_0.2.0_amd64.AppImage',
      signature: 'sig1',
    });
    expect(selectPlatformAsset(manifest, 'linux', 'arm64')?.platformKey).toBe('linux-aarch64');
    expect(selectPlatformAsset(manifest, 'win32', 'x64')?.platformKey).toBe('windows-x86_64');
    expect(selectPlatformAsset(manifest, 'darwin', 'x64')).toBeNull();
  });

  it('builds open args with resolved cwd and optional flags', () => {
    const args = buildOpenArgs('./my-proj', ['--software-render']);
    expect(args).toEqual(['--open-cwd', path.resolve('./my-proj'), '--software-render']);
  });

  it('detects AppImage, system Linux, and Windows NSIS installs', () => {
    const home = '/home/u';
    const devxDir = path.join(home, '.devx');
    const appImg = path.join(home, '.local', 'opt', 'devx-desktop', 'DevX-Desktop.AppImage');
    const wrapper = path.join(home, '.local', 'bin', 'devx-desktop');
    const meta = path.join(devxDir, 'desktop-install.json');

    const linuxUser = detectDesktopInstall({
      platform: 'linux',
      home,
      devxDir,
      existsSync: (p) => p === appImg || p === wrapper || p === meta,
      readFileSync: () => JSON.stringify({ version: '0.1.0', kind: 'appimage' }),
      which: () => null,
    });
    expect(linuxUser).toEqual({ binPath: wrapper, kind: 'appimage', version: '0.1.0' });

    const winNsis = detectDesktopInstall({
      platform: 'win32',
      home: 'C:\\Users\\u',
      devxDir: 'C:\\Users\\u\\.devx',
      localAppData: 'C:\\Users\\u\\AppData\\Local',
      existsSync: (p) => p === path.join('C:\\Users\\u\\AppData\\Local', 'DevX Desktop', 'devx-desktop.exe'),
      readFileSync: () => '{}',
      which: () => null,
    });
    expect(winNsis?.kind).toBe('nsis');
  });

  it('runs status and help subcommands cleanly', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      expect(await runAppCli(['help'])).toBe(0);
      expect(await runAppCli(['status'])).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });
});
