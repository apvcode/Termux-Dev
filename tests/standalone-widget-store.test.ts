import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { StandaloneWidgetStore } from '../src/serve/standalone-widget-store.js';

const tempDirs: string[] = [];

function makeStore(): StandaloneWidgetStore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-sw-test-'));
  tempDirs.push(dir);
  return new StandaloneWidgetStore(dir);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    try { fs.rmSync(d, { recursive: true, force: true }); } catch {}
  }
});

describe('StandaloneWidgetStore', () => {
  it('creates, updates transform, toggles visibility, exports and imports SVG widget', () => {
    const store = makeStore();
    const created = store.create({
      name: 'Снег на панели',
      kind: 'svg',
      anchor: 'composer',
      svg: '<svg viewBox="0 0 100 20" xmlns="http://www.w3.org/2000/svg"><path d="M0 10 H100" stroke="white"/></svg>',
      transform: { x: 0, y: -12, height: 24, opacity: 0.9, zLayer: 'front' },
    });

    expect(created.enabled).toBe(true);
    expect(created.asset).toBeTruthy();

    const moved = store.update(created.id, { transform: { x: 14, width: 520, height: 36 } });
    expect(moved.transform.x).toBe(14);
    expect(moved.transform.y).toBe(-12);
    expect(moved.transform.width).toBe(520);
    expect(moved.transform.height).toBe(36);

    const hidden = store.toggle(created.id, false);
    expect(hidden.enabled).toBe(false);
    expect(store.getById(created.id)?.enabled).toBe(false);

    const pkg = store.exportPackage(created.id);
    expect(pkg.format).toBe('devx-widget-v1');
    expect(pkg.asset?.mime).toBe('image/svg+xml');
    expect(pkg.asset?.base64).toBeTruthy();

    const imported = store.importPackage(pkg);
    expect(imported.id).not.toBe(created.id);
    expect(imported.name).toBe('Снег на панели');
    expect(imported.transform.width).toBe(520);
    expect(imported.asset).toBeTruthy();

    const payload = store.getPayload();
    expect(payload.widgets.length).toBe(2);
    expect(Object.keys(payload.resolvedAssets).length).toBe(2);

    const oldAssetPath = path.join(store.assetsDir, created.asset!);
    expect(fs.existsSync(oldAssetPath)).toBe(true);
    store.remove(created.id);
    expect(fs.existsSync(oldAssetPath)).toBe(false);
    expect(store.getPayload().widgets.length).toBe(1);
  });

  it('rejects script tags in SVG widgets', () => {
    const store = makeStore();
    expect(() =>
      store.create({
        name: 'Bad',
        kind: 'svg',
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      }),
    ).toThrow();
  });

  it('supports particles and badge widgets', () => {
    const store = makeStore();
    const p = store.create({
      name: 'Снегопад',
      kind: 'particles',
      anchor: 'composer',
      fx: 'pixel-snowfall',
      tint: '#e0f2fe',
    });
    expect(p.fx).toBe('pixel-snowfall');

    const b = store.create({
      name: 'Зима',
      kind: 'badge',
      anchor: 'viewport',
      text: 'Winter Mode',
      icon: '*',
    });
    expect(b.kind).toBe('badge');
    expect(b.text).toBe('Winter Mode');
  });

  it('supports workspace anchor, visibility rules, lock, alignment, color filters, and duplicate', () => {
    const store = makeStore();
    const w = store.create({
      name: 'Облако',
      kind: 'svg',
      anchor: 'workspace',
      locked: true,
      visibility: { home: true, chat: false, agent: false, settings: false },
      svg: '<svg viewBox="0 0 100 40" xmlns="http://www.w3.org/2000/svg"><circle cx="50" cy="20" r="15" fill="white"/></svg>',
      transform: { x: 0, y: 80, width: 220, height: 100, align: 'center', hueRotate: 120, brightness: 1.1, saturate: 1.4, blur: 1 },
    });

    expect(w.anchor).toBe('workspace');
    expect(w.locked).toBe(true);
    expect(w.visibility).toEqual({ home: true, chat: false, agent: false, settings: false });
    expect(w.transform.align).toBe('center');
    expect(w.transform.hueRotate).toBe(120);
    expect(w.transform.brightness).toBe(1.1);
    expect(w.transform.saturate).toBe(1.4);
    expect(w.transform.blur).toBe(1);

    const copy = store.duplicate(w.id);
    expect(copy.id).not.toBe(w.id);
    expect(Boolean(copy.locked)).toBe(false);
    expect(copy.visibility).toEqual(w.visibility);
    expect(copy.transform.x).toBe(20);
    expect(copy.transform.y).toBe(100);
  });

  it('reads and patches existing SVG widget code without rewriting from scratch', () => {
    const store = makeStore();
    const w = store.create({
      name: 'Аксолотль',
      kind: 'svg',
      anchor: 'workspace',
      svg: '<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg"><circle class="pupil" cx="40" cy="50" r="4" fill="#111"/></svg>',
    });

    const raw = store.getSvg(w.id);
    expect(raw).toContain('fill="#111"');

    const patched = store.patchSvg(w.id, [{ target: 'fill="#111"', replacement: 'fill="#ff66aa"' }]);
    expect(patched.applied).toBe(1);
    expect(store.getSvg(w.id)).toContain('fill="#ff66aa"');
    expect(() => store.patchSvg(w.id, [{ target: 'does-not-exist', replacement: 'x' }])).toThrow();
  });
});
