import { describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { findBrowserBinary } from '../../src/browser/cdp-client.js';
import { BrowserManager, formatAxTreeSnapshot, type AxNode } from '../../src/browser/manager.js';

describe('Browser engine', () => {
  it('formats accessibility tree nodes with interactive refs', () => {
    const nodes: AxNode[] = [
      { nodeId: '1', role: { value: 'RootWebArea' }, name: { value: 'Demo' } },
      { nodeId: '2', role: { value: 'none' }, ignored: true },
      { nodeId: '3', role: { value: 'heading' }, name: { value: 'Welcome' }, backendDOMNodeId: 10 },
      { nodeId: '4', role: { value: 'textbox' }, name: { value: 'Email' }, value: { value: 'a@b.com' }, backendDOMNodeId: 11 },
      { nodeId: '5', role: { value: 'button' }, name: { value: 'Sign in' }, backendDOMNodeId: 12 },
      { nodeId: '6', role: { value: 'StaticText' }, name: { value: 'Helpful caption' } },
    ];

    const out = formatAxTreeSnapshot(nodes);
    expect(out.refs.size).toBe(3);
    expect(out.treeText).toContain('[e1] heading "Welcome"');
    expect(out.treeText).toContain('[e2] textbox "Email" value="a@b.com"');
    expect(out.treeText).toContain('[e3] button "Sign in"');
    expect(out.treeText).toContain('text: Helpful caption');
  });

  const binary = findBrowserBinary();
  it.skipIf(!binary)('launches headless Chromium, snapshots, clicks, screenshots, and closes', async () => {
    const prevHome = process.env.DEVX_HOME;
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-browser-test-'));
    process.env.DEVX_HOME = tmpHome;
    const mgr = BrowserManager.getInstance();
    try {
      await mgr.navigate('data:text/html,<button id="btn" onclick="this.textContent=\'Clicked\'">Hello</button>');
      const snap = await mgr.snapshot();
      expect(snap.treeText).toContain('Hello');
      const btnRef = snap.treeText.match(/\[(e\d+)\]\s+button\s+"Hello"/)?.[1];
      expect(btnRef).toBeTruthy();

      await mgr.click({ ref: btnRef });
      const after = await mgr.snapshot();
      expect(after.treeText).toContain('Clicked');

      const shot = await mgr.screenshot();
      expect(shot.dataUrl.startsWith('data:image/jpeg;base64,')).toBe(true);
      expect(shot.dataUrl.length).toBeGreaterThan(200);
    } finally {
      await mgr.close();
      if (prevHome === undefined) delete process.env.DEVX_HOME;
      else process.env.DEVX_HOME = prevHome;
      try { fs.rmSync(tmpHome, { recursive: true, force: true }); } catch {}
    }
  }, 20_000);
});
