import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { ThemeStore, mergeThemeConfig, sanitizeCustomCss, validateSvgContent } from '../src/serve/theme-store.js';
import { BUILTIN_SKILLS_DATA } from '../src/serve/builtin-skills.js';

const tmpDirs: string[] = [];

function makeTempStore(): { dir: string; store: ThemeStore } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-theme-test-'));
  tmpDirs.push(dir);
  return { dir, store: new ThemeStore(dir) };
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop()!;
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('validateSvgContent', () => {
  it('allows safe animated SVG and ensures xmlns', () => {
    const svg = `<svg viewBox="0 0 100 100"><style>@keyframes pulse { from { opacity: 0.2; } to { opacity: 1; } } circle { animation: pulse 2s infinite; }</style><circle cx="50" cy="50" r="20" fill="#8ab4ff"/></svg>`;
    const res = validateSvgContent(svg);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    }
  });

  it('rejects scripts, event handlers, doctypes, and foreignObject', () => {
    expect(validateSvgContent('<svg><script>alert(1)</script></svg>').ok).toBe(false);
    expect(validateSvgContent('<svg onload="alert(1)"></svg>').ok).toBe(false);
    expect(validateSvgContent('<!DOCTYPE svg><svg></svg>').ok).toBe(false);
    expect(validateSvgContent('<svg><foreignObject><div>hi</div></foreignObject></svg>').ok).toBe(false);
    expect(validateSvgContent('<svg><a href="javascript:alert(1)"></a></svg>').ok).toBe(false);
  });
});

describe('ThemeStore', () => {
  it('deep-merges user and AI edits without clobbering unrelated fields', () => {
    const { store } = makeTempStore();
    store.patchConfig({ colors: { bg: '#0b1020', accent: '#8ab4ff' }, typography: { fontSizePx: 16 } }, 'User tweak');
    store.patchConfig({ colors: { userBubbleBg: '#1b2644' }, effects: { ambientFx: 'bubbles' } }, 'AI tweak');

    const { state } = store.getState();
    expect(state.config.colors?.bg).toBe('#0b1020');
    expect(state.config.colors?.accent).toBe('#8ab4ff');
    expect(state.config.colors?.userBubbleBg).toBe('#1b2644');
    expect(state.config.typography?.fontSizePx).toBe(16);
    expect(state.config.effects?.ambientFx).toBe('bubbles');
    expect(state.history.length).toBe(2);
  });

  it('supports undo, revertTo, and reset', () => {
    const { store } = makeTempStore();
    const first = store.patchConfig({ colors: { accent: '#ff0000' } }, 'Step 1');
    const second = store.patchConfig({ colors: { accent: '#00ff00' } }, 'Step 2');
    expect(store.getState().state.config.colors?.accent).toBe('#00ff00');

    store.undo();
    expect(store.getState().state.config.colors?.accent).toBe('#ff0000');

    store.patchConfig({ colors: { accent: '#0000ff' } }, 'Step 3');
    store.revertTo(first.historyId);
    expect(store.getState().state.config.colors?.accent).toBeUndefined();
    expect(second.historyId).toBeTruthy();

    store.patchConfig({ colors: { bg: '#111111' } }, 'Before reset');
    store.reset('midnight');
    expect(store.getState().state.config.baseTheme).toBe('midnight');
    expect(store.getState().state.config.colors).toBeUndefined();
  });

  it('rejects path traversal on asset tokens', () => {
    const { store } = makeTempStore();
    expect(store.resolveAssetPath('../../etc/passwd')).toBeNull();
    expect(store.resolveAssetPath('active/../../secret.png')).toBeNull();
    expect(store.resolveAssetPath('custom/../state.json')).toBeNull();
    expect(store.readAssetDataUrl('../../etc/passwd')).toBeNull();
  });

  it('saves, exports, imports, and backs up custom themes with SVG assets', () => {
    const { store } = makeTempStore();
    const asset = store.saveSvgAsset('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#123"/></svg>', 'sky');
    store.patchConfig({
      baseTheme: 'ocean',
      colors: { accent: '#5ce1e6' },
      wallpapers: { chat: { asset, opacity: 0.7, dim: 0.25 } },
      widgets: [{ id: 'w1', kind: 'context-meter', slot: 'above-composer', scope: 'all', style: 'bar' }],
    }, 'Ocean sky');

    const saved = store.saveCurrentAsTheme('Ocean Sky', 'Calm blue theme');
    expect(store.listCustomThemes().length).toBe(1);
    const pkg = store.exportThemePackage(saved.id);
    expect(pkg.format).toBe('devx-theme-v1');
    expect(Object.keys(pkg.assets).length).toBe(1);

    const backup = store.exportAllForBackup();

    const { store: store2 } = makeTempStore();
    const imported = store2.importThemePackage(pkg);
    expect(imported.name).toBe('Ocean Sky');
    const applied = store2.applyCustomTheme(imported.id).payload;
    expect(applied.state.config.colors?.accent).toBe('#5ce1e6');
    const wpAsset = applied.state.config.wallpapers?.chat?.asset;
    expect(wpAsset).toBeTruthy();
    expect(applied.resolvedAssets[wpAsset!]).toContain('data:image/svg+xml;base64,');

    const { store: store3 } = makeTempStore();
    store3.importAllFromBackup(backup);
    expect(store3.listCustomThemes().length).toBe(1);
    expect(store3.getState().state.config.widgets?.length).toBe(1);
  });

  it('registers builtin workspace-studio skill with valid metadata', () => {
    const skill = BUILTIN_SKILLS_DATA.find((s) => s.id === 'builtin-workspace-studio');
    expect(skill).toBeTruthy();
    expect(skill!.id.startsWith('builtin-')).toBe(true);
    expect(skill!.name).toBe('workspace-studio');
    expect(skill!.description.length).toBeLessThanOrEqual(240);
    expect(skill!.instructionsMarkdown.length).toBeGreaterThan(2000);
    expect(skill!.instructionsMarkdown).toContain('workspace_theme');
    expect(skill!.instructionsMarkdown).toContain('workspace_wallpaper');
    expect(skill!.instructionsMarkdown).toContain('workspace_widgets');
  });

  it('protects built-in themes from deletion and clamps extended layout sizes', () => {
    const { store } = makeTempStore();
    expect(() => store.deleteCustomTheme('ocean')).toThrow();
    expect(() => store.deleteCustomTheme('black')).toThrow();

    store.patchConfig({
      layout: {
        greetingSizePx: 120,
        greetingStyle: 'pill',
        composerMaxWidthPx: 200,
        composerMinHeightPx: 999,
        sidebarWidthPx: 100,
      },
    }, 'Sizing test');
    const l = store.getState().state.config.layout!;
    expect(l.greetingSizePx).toBe(64);
    expect(l.greetingStyle).toBe('pill');
    expect(l.composerMaxWidthPx).toBe(460);
    expect(l.composerMinHeightPx).toBe(150);
    expect(l.sidebarWidthPx).toBe(200);
  });

  it('disambiguates builtin ID collisions, resolves presets by display name, and restores activeCustomId on undo', () => {
    const { store } = makeTempStore();
    store.patchConfig({ colors: { accent: '#abcdef' } }, 'Custom Midnight');
    const saved = store.saveCurrentAsTheme('Midnight');
    expect(saved.id).toBe('custom-midnight');
    expect(store.getState().state.activeCustomId).toBe('custom-midnight');

    const resolvedBuiltin = store.resolvePresetId('Полночь');
    expect(resolvedBuiltin?.kind).toBe('builtin');
    expect(resolvedBuiltin?.id).toBe('midnight');

    const resolvedCustom = store.resolvePresetId('custom-midnight');
    expect(resolvedCustom?.kind).toBe('custom');
    expect(resolvedCustom?.id).toBe('custom-midnight');

    store.reset('black');
    expect(store.getState().state.activeCustomId).toBeNull();
    store.undo();
    expect(store.getState().state.activeCustomId).toBe('custom-midnight');

    expect(store.deleteCustomTheme(saved.id)).toBe(true);
    expect(store.getState().state.activeCustomId).toBeNull();
  });

  it('prunes unreferenced files from active-assets when history rolls past limit', () => {
    const { store } = makeTempStore();
    const asset1 = store.saveSvgAsset('<svg xmlns="http://www.w3.org/2000/svg"><rect width="2" height="2"/></svg>', 'first');
    const abs1 = store.resolveAssetPath(asset1)!;
    expect(fs.existsSync(abs1)).toBe(true);
    store.patchConfig({ wallpapers: { chat: { asset: asset1 } } }, 'Set first');
    for (let i = 0; i < 18; i++) {
      store.patchConfig({ wallpapers: { chat: null }, colors: { accent: `#0000${String(i).padStart(2, '0')}` } }, `Step ${i}`);
    }
    expect(fs.existsSync(abs1)).toBe(false);
  });

  it('selectively reverts an earlier AI change without undoing later unrelated user edits', () => {
    const { store } = makeTempStore();
    store.patchConfig({ colors: { accent: '#111111' } }, 'Base');
    const aiStep = store.patchConfig({ colors: { bg: '#050510' } }, 'AI bg');
    store.patchConfig({ typography: { fontSizePx: 17 } }, 'User font');

    const res = store.revertTo(aiStep.historyId, { selective: true });
    expect(res.state.config.colors?.bg).toBeUndefined();
    expect(res.state.config.colors?.accent).toBe('#111111');
    expect(res.state.config.typography?.fontSizePx).toBe(17);
  });

  it('preserves history wallpaper assets when overwriting or deleting a custom theme', () => {
    const { store } = makeTempStore();
    const asset1 = store.saveSvgAsset('<svg xmlns="http://www.w3.org/2000/svg"><rect width="4" height="4" fill="#111"/></svg>', 'wall1');
    store.patchConfig({ wallpapers: { chat: { asset: asset1 } } }, 'Use wall1');
    const saved = store.saveCurrentAsTheme('My Theme');
    store.applyCustomTheme(saved.id);
    const savedAsset1 = store.getState().state.config.wallpapers?.chat?.asset!;
    expect(savedAsset1).toMatch(/^custom\/my-theme\//);

    // Replace wallpaper and overwrite the same custom theme
    const asset2 = store.saveSvgAsset('<svg xmlns="http://www.w3.org/2000/svg"><rect width="4" height="4" fill="#222"/></svg>', 'wall2');
    const histToWall1 = store.patchConfig({ wallpapers: { chat: { asset: asset2 } } }, 'Switch to wall2');
    store.saveCurrentAsTheme('My Theme', undefined, saved.id);
    // wall1 must still exist because history references it
    expect(store.readAssetDataUrl(savedAsset1)).toContain('data:image/svg+xml;base64,');

    // Now delete the custom theme; history references must be migrated to active-assets
    expect(store.deleteCustomTheme(saved.id)).toBe(true);
    const reverted = store.revertTo(histToWall1.historyId);
    const restoredAsset = reverted.state.config.wallpapers?.chat?.asset;
    expect(restoredAsset).toMatch(/^active\//);
    expect(reverted.resolvedAssets[restoredAsset!]).toContain('data:image/svg+xml;base64,');
  });

  it('supports composerDecor, googleFonts, greeting customization, ambientFx, and composer wallpaper layers', () => {
    const { store } = makeTempStore();
    const capAsset = store.saveSvgAsset(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 20"><rect width="800" height="20" fill="#fff"/></svg>',
      'cap',
    );
    const surfaceAsset = store.saveSvgAsset(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100"><rect width="400" height="100" fill="#eef"/></svg>',
      'surface',
    );

    const { payload } = store.patchConfig({
      composerDecor: { preset: 'snow-and-frost', opacity: 0.9, tint: '#e8f6ff' },
      typography: {
        googleFonts: ['Pixelify Sans', 'bad;font{}', 'Outfit'],
        greetingFont: "'Pixelify Sans', monospace",
      },
      layout: {
        greetingText: 'Доброе утро, {name}!',
        greetingSubtext: 'Не спится?',
        greetingStyle: 'pixel-box',
        greetingBg: 'rgba(10, 15, 28, 0.85)',
        greetingColor: '#ffffff',
        greetingBorder: '#ff6b9d',
        greetingRadiusPx: 8,
        homeBackdropFade: 'none',
      },
      effects: {
        ambientFx: 'snow',
        ambientOpacity: 0.8,
        ambientColor: '#dff4ff',
      },
      wallpapers: {
        composerCap: { asset: capAsset, opacity: 1 },
        composerSurface: { asset: surfaceAsset, opacity: 0.5 },
      },
    });

    const cfg = payload.state.config;
    expect(cfg.composerDecor).toEqual({ preset: 'snow-and-frost', opacity: 0.9, tint: '#e8f6ff' });
    expect(cfg.typography?.googleFonts).toEqual(['Pixelify Sans', 'Outfit']);
    expect(cfg.typography?.greetingFont).toBe("'Pixelify Sans', monospace");
    expect(cfg.layout?.greetingStyle).toBe('pixel-box');
    expect(cfg.layout?.homeBackdropFade).toBe('none');
    expect(cfg.effects?.ambientFx).toBe('snow');
    expect(cfg.effects?.ambientColor).toBe('#dff4ff');
    expect(payload.resolvedAssets[capAsset]).toContain('data:image/svg+xml;base64,');
    expect(payload.resolvedAssets[surfaceAsset]).toContain('data:image/svg+xml;base64,');

    const saved = store.saveCurrentAsTheme('Winter Pixel');
    expect(saved.config.wallpapers?.composerCap?.asset).toMatch(/^custom\/winter-pixel\//);
    expect(saved.config.wallpapers?.composerSurface?.asset).toMatch(/^custom\/winter-pixel\//);
  });

  it('sanitizes customCss safely', () => {
    const { store } = makeTempStore();
    const valid = '.devx-pill-composer { box-shadow: 0 0 24px rgba(120, 200, 255, 0.4); }';
    const { payload } = store.patchConfig({ customCss: valid });
    expect(payload.state.config.customCss).toBe(valid);

    const dangerous = [
      '@import url(https://evil.test/x.css);',
      'body { background: url(https://evil.test/a.png); }',
      'div { width: expression(alert(1)); }',
      'a { color: javascript:alert(1); }',
      '</style><script>alert(1)</script>',
    ];
    for (const bad of dangerous) {
      const res = store.patchConfig({ customCss: bad });
      expect(res.payload.state.config.customCss).toBe(valid);
    }

    const cleared = store.patchConfig({ customCss: '' });
    expect(cleared.payload.state.config.customCss).toBeUndefined();
  });

  it('preserves active and history assets when importThemePackage overwrites an existing custom theme ID', () => {
    const { store } = makeTempStore();
    const asset1 = store.saveSvgAsset('<svg xmlns="http://www.w3.org/2000/svg"><rect width="4" height="4" fill="#111"/></svg>', 'orig');
    store.patchConfig({ wallpapers: { chat: { asset: asset1 } } }, 'Use orig');
    const saved = store.saveCurrentAsTheme('Overwrite Target');
    store.applyCustomTheme(saved.id);
    const activeToken = store.getState().state.config.wallpapers?.chat?.asset!;
    expect(activeToken).toMatch(/^custom\/overwrite-target\//);

    const pkg = store.exportThemePackage(saved.id);
    // Change the package wallpaper so importing creates a new asset file under the same ID
    pkg.config.wallpapers = { chat: { asset: 'replacement.svg' } };
    pkg.assets = {
      'replacement.svg': {
        mime: 'image/svg+xml',
        base64: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="4" height="4" fill="#999"/></svg>').toString('base64'),
      },
    };

    store.importThemePackage(pkg);
    // Active asset referenced by state.config / history must still be readable
    expect(store.readAssetDataUrl(activeToken)).toContain('data:image/svg+xml;base64,');
  });

  it('clears activeCustomId when patchConfig sets baseTheme to a built-in theme ID', () => {
    const { store } = makeTempStore();
    store.patchConfig({ colors: { accent: '#123456' } }, 'Custom');
    const saved = store.saveCurrentAsTheme('My Custom');
    expect(store.getState().state.activeCustomId).toBe(saved.id);

    const res = store.patchConfig({ baseTheme: 'midnight' }, 'Switch to builtin');
    expect(res.payload.state.activePresetId).toBe('midnight');
    expect(res.payload.state.activeCustomId).toBeNull();
  });

  it('rejects malicious SVG directly in saveAssetBuffer', () => {
    const { store } = makeTempStore();
    const badSvg = Buffer.from('<svg><script>alert(1)</script></svg>', 'utf8');
    expect(() => store.saveAssetBuffer(badSvg, 'image/svg+xml; charset=utf-8', undefined, 'evil.svg')).toThrow();
    expect(() => store.saveAssetBuffer(badSvg, '.svg', undefined, 'evil.svg')).toThrow();

    const okSvg = Buffer.from('<svg viewBox="0 0 4 4"><rect width="4" height="4" fill="#0f0"/></svg>', 'utf8');
    const token = store.saveAssetBuffer(okSvg, 'image/svg+xml; charset=utf-8', undefined, 'good.svg');
    expect(store.readAssetDataUrl(token)).toContain('data:image/svg+xml;base64,');
  });

  it('surfaces sanitization warnings and allows comment-safe customCss, url(#id), oklch, and transparent', () => {
    const warnings: string[] = [];
    const merged = mergeThemeConfig(
      {},
      {
        colors: {
          accent: 'oklch(0.75 0.15 240)',
          bg: 'Transparent',
          card: 'black',
          text: 'white',
          outline: 'color-mix(in srgb, white 20%, transparent)',
          danger: 'url(https://evil.test/x)',
        },
        typography: {
          uiFont: 'Inter; color: red',
          googleFonts: ['Outfit', 'bad;font{}'],
        },
        customCss: '/* mention url(https://example.com) safely in comment */ .devx-pill-composer { filter: url(#soft-glow); }',
      },
      warnings,
    );

    expect(merged.colors?.accent).toBe('oklch(0.75 0.15 240)');
    expect(merged.colors?.bg).toBe('Transparent');
    expect(merged.colors?.card).toBe('black');
    expect(merged.colors?.text).toBe('white');
    expect(merged.colors?.outline).toBe('color-mix(in srgb, white 20%, transparent)');
    expect(merged.colors?.danger).toBeUndefined();
    expect(merged.typography?.googleFonts).toEqual(['Outfit']);
    expect(merged.customCss).toContain('filter: url(#soft-glow);');
    expect(warnings.some((w) => w.includes('danger'))).toBe(true);
    expect(warnings.some((w) => w.includes('uiFont'))).toBe(true);
    expect(warnings.some((w) => w.includes('googleFonts'))).toBe(true);

    const cssWarnings: string[] = [];
    mergeThemeConfig({}, { customCss: 'body { background: url(https://evil.test/a.png); }' }, cssWarnings);
    expect(cssWarnings.some((w) => w.includes('customCss'))).toBe(true);

    const enumWarnings: string[] = [];
    mergeThemeConfig(
      {},
      {
        composerDecor: { preset: 'bad-preset' as any, fx: 'bad-fx' as any },
        effects: { ambientFx: 'bad-ambient' as any },
        layout: {
          greetingStyle: 'bad-greeting' as any,
          homeBackdropFade: 'bad-fade' as any,
          messageStyle: 'bad-msg' as any,
        },
      },
      enumWarnings,
    );
    expect(enumWarnings.some((w) => w.includes('composerDecor.preset'))).toBe(true);
    expect(enumWarnings.some((w) => w.includes('composerDecor.fx'))).toBe(true);
    expect(enumWarnings.some((w) => w.includes('effects.ambientFx'))).toBe(true);
    expect(enumWarnings.some((w) => w.includes('layout.greetingStyle'))).toBe(true);
    expect(enumWarnings.some((w) => w.includes('layout.homeBackdropFade'))).toBe(true);
    expect(enumWarnings.some((w) => w.includes('layout.messageStyle'))).toBe(true);
  });

  it('clears individual wallpaper layer properties when explicitly passed null', () => {
    const { store } = makeTempStore();
    store.patchConfig({
      wallpapers: {
        chat: {
          gradient: 'linear-gradient(135deg, #111, #333)',
          blur: 18,
          dim: 0.4,
          rendering: 'pixelated',
          heightPx: 60,
          offsetYPx: -16,
          fit: 'contain',
        },
      },
    }, 'Initial layer');

    const { payload } = store.patchConfig({
      wallpapers: {
        chat: {
          blur: null as any,
          dim: null as any,
          rendering: null as any,
          heightPx: null as any,
          offsetYPx: null as any,
          fit: null as any,
        },
      },
    }, 'Clear props');

    const chat = payload.state.config.wallpapers?.chat!;
    expect(chat.gradient).toBe('linear-gradient(135deg, #111, #333)');
    expect(chat.blur).toBeUndefined();
    expect(chat.dim).toBeUndefined();
    expect(chat.rendering).toBeUndefined();
    expect(chat.heightPx).toBeUndefined();
    expect(chat.offsetYPx).toBeUndefined();
    expect(chat.fit).toBeUndefined();
  });

  it('warns on unknown baseTheme ID and accepts valid built-in IDs case-insensitively', () => {
    const { store } = makeTempStore();
    const bad = store.patchConfig({ baseTheme: 'nonexistent-palette' }, 'Bad base');
    expect(bad.warnings?.some((w) => w.includes('Unknown baseTheme'))).toBe(true);
    expect(bad.payload.state.config.baseTheme).toBeUndefined();

    const good = store.patchConfig({ baseTheme: 'Midnight' }, 'Good base');
    expect(good.warnings).toBeUndefined();
    expect(good.payload.state.config.baseTheme).toBe('midnight');
  });

  it('renames custom themes and refuses renaming built-in themes', () => {
    const { store } = makeTempStore();
    store.patchConfig({ baseTheme: 'ocean' }, 'Ocean');
    const saved = store.saveCurrentAsTheme('My Theme', 'First desc');
    const renamed = store.renameCustomTheme(saved.id, 'Ocean Renamed', 'Updated desc');
    expect(renamed.id).toBe(saved.id);
    expect(renamed.name).toBe('Ocean Renamed');
    expect(renamed.description).toBe('Updated desc');

    const listed = store.listCustomThemes({ includePreviewAssets: false });
    expect(listed.find((p) => p.id === saved.id)?.name).toBe('Ocean Renamed');

    expect(() => store.renameCustomTheme('black', 'Nope')).toThrow();
  });

  it('accepts CSS comments and in-document url(#id) fragments in sanitizeCustomCss', () => {
    const css = '/* avoid @import and url() */ .devx-pill-composer { clip-path: url(#myClip); }';
    expect(sanitizeCustomCss(css)).toBe(css);
    expect(sanitizeCustomCss('.x { background: url(https://evil.test/a.png); }')).toBeUndefined();
  });

  it('supports independent homeComposerMaxWidthPx, emits warnings for invalid fields, and keeps updatedAt monotonic', () => {
    const { store } = makeTempStore();
    const first = store.patchConfig({
      mode: 'sepia' as any,
      colors: { bogusKey: '#fff' } as any,
      effects: { glassMode: 'shiny' as any },
      layout: { composerMaxWidthPx: 1000, homeComposerMaxWidthPx: 860 },
    }, 'Independent widths');
    expect(first.payload.state.config.layout?.composerMaxWidthPx).toBe(1000);
    expect(first.payload.state.config.layout?.homeComposerMaxWidthPx).toBe(860);
    expect(first.warnings?.some((w) => w.includes('mode'))).toBe(true);
    expect(first.warnings?.some((w) => w.includes('bogusKey'))).toBe(true);
    expect(first.warnings?.some((w) => w.includes('glassMode'))).toBe(true);

    const second = store.patchConfig({ layout: { homeComposerMaxWidthPx: null as any } }, 'Clear home width');
    expect(second.payload.state.config.layout?.homeComposerMaxWidthPx).toBeUndefined();
    expect(second.payload.state.updatedAt).toBeGreaterThan(first.payload.state.updatedAt);
  });
});
