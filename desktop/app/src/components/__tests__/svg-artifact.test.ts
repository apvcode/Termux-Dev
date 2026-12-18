import { describe, expect, it } from 'vitest';
import { normalizeSvgForPreview } from '../blocks/SvgArtifactBlock';

describe('normalizeSvgForPreview', () => {
  it('injects xmlns, viewBox, and preserveAspectRatio when missing', () => {
    const res = normalizeSvgForPreview('<svg width="800" height="450"><rect width="10" height="10"/></svg>');
    expect(res.width).toBe(800);
    expect(res.height).toBe(450);
    expect(res.hasScript).toBe(false);
    expect(res.svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(res.svg).toContain('viewBox="0 0 800 450"');
    expect(res.svg).toContain('preserveAspectRatio="xMidYMid meet"');
  });

  it('replaces percentage width/height with viewBox intrinsic dimensions', () => {
    const res = normalizeSvgForPreview(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" width="100%" height="100%"><circle cx="50" cy="50" r="20"/></svg>',
    );
    expect(res.width).toBe(1600);
    expect(res.height).toBe(900);
    expect(res.svg).toContain('width="1600"');
    expect(res.svg).toContain('height="900"');
    expect(res.svg).not.toContain('100%');
  });

  it('handles px units on width and height', () => {
    const res = normalizeSvgForPreview('<svg width="640px" height="360px"><path d="M0 0"/></svg>');
    expect(res.width).toBe(640);
    expect(res.height).toBe(360);
    expect(res.svg).toContain('viewBox="0 0 640 360"');
    expect(res.svg).toContain('width="640"');
    expect(res.svg).toContain('height="360"');
  });

  it('extracts SVG from surrounding XML declaration or prose', () => {
    const res = normalizeSvgForPreview(
      '<?xml version="1.0" encoding="UTF-8"?>\n<svg viewBox="0 0 120 80"><text>Hi</text></svg>\n',
    );
    expect(res.svg.startsWith('<svg')).toBe(true);
    expect(res.svg.endsWith('</svg>')).toBe(true);
    expect(res.width).toBe(120);
    expect(res.height).toBe(80);
  });

  it('detects inline script tags for sandboxed iframe fallback', () => {
    const res = normalizeSvgForPreview(
      '<svg viewBox="0 0 100 100"><script>console.log(1)</script></svg>',
    );
    expect(res.hasScript).toBe(true);
  });
});
