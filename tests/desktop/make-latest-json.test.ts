import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';

const tmpDirs: string[] = [];
afterEach(() => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop()!;
    try { fs.rmSync(d, { recursive: true, force: true }); } catch {}
  }
});

describe('desktop make-latest-json.mjs', () => {
  it('prefers updater archive bundles, routes arm64/x86_64, and rewrites spaces to dots', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-latest-json-'));
    tmpDirs.push(dir);
    const artifacts = path.join(dir, 'artifacts');
    fs.mkdirSync(artifacts, { recursive: true });

    const writePair = (name: string, sig: string) => {
      fs.writeFileSync(path.join(artifacts, name), 'dummy');
      fs.writeFileSync(path.join(artifacts, `${name}.sig`), sig);
    };

    writePair('DevX Desktop_3.0.0_amd64.AppImage', 'sig-linux-bare');
    writePair('DevX Desktop_3.0.0_amd64.AppImage.tar.gz', 'sig-linux-targz');
    writePair('DevX Desktop_3.0.0_arm64.AppImage.tar.gz', 'sig-linux-arm64');
    writePair('DevX Desktop_3.0.0_x64.msi', 'sig-win-msi');
    writePair('DevX Desktop_3.0.0_x64-setup.exe', 'sig-win-exe');
    writePair('DevX Desktop_3.0.0_x64-setup.nsis.zip', 'sig-win-nsis-zip');

    const out = path.join(dir, 'latest.json');
    const script = path.resolve(process.cwd(), 'desktop/scripts/make-latest-json.mjs');
    execFileSync(process.execPath, [
      script,
      '--version', '3.0.0',
      '--tag', 'desktop-v3.0.0',
      '--artifacts', artifacts,
      '--out', out,
    ]);

    const manifest = JSON.parse(fs.readFileSync(out, 'utf8'));
    expect(manifest.version).toBe('3.0.0');
    expect(manifest.platforms['linux-x86_64']).toEqual({
      url: 'https://github.com/apvcode/Termux-Dev/releases/download/desktop-v3.0.0/DevX.Desktop_3.0.0_amd64.AppImage.tar.gz',
      signature: 'sig-linux-targz',
    });
    expect(manifest.platforms['linux-aarch64']).toEqual({
      url: 'https://github.com/apvcode/Termux-Dev/releases/download/desktop-v3.0.0/DevX.Desktop_3.0.0_arm64.AppImage.tar.gz',
      signature: 'sig-linux-arm64',
    });
    expect(manifest.platforms['windows-x86_64']).toEqual({
      url: 'https://github.com/apvcode/Termux-Dev/releases/download/desktop-v3.0.0/DevX.Desktop_3.0.0_x64-setup.nsis.zip',
      signature: 'sig-win-nsis-zip',
    });
  });
});
