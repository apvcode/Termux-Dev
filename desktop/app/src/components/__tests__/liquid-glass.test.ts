import { describe, expect, it } from 'vitest';
import { buildLiquidLensMap, normalizeGlassMode } from '../FrostedGlassCanvas';

describe('Liquid Glass lens & preference helpers', () => {
  it('normalizes glass mode preferences with backward compatibility', () => {
    expect(normalizeGlassMode('0')).toBe('off');
    expect(normalizeGlassMode('off')).toBe('off');
    expect(normalizeGlassMode('liquid')).toBe('liquid');
    expect(normalizeGlassMode('1')).toBe('blur');
    expect(normalizeGlassMode(null)).toBe('blur');
    expect(normalizeGlassMode(undefined)).toBe('blur');
  });

  it('keeps capsule center clear and refracts pixels inward along the beveled rim', () => {
    const w = 120;
    const h = 48;
    const map = buildLiquidLensMap(w, h, 24, 10, 8);

    expect(map.w).toBe(w);
    expect(map.h).toBe(h);
    expect(map.activeIndices.length).toBeGreaterThan(0);
    expect(map.activeIndices.length).toBeLessThan(w * h);

    // Center pixel must remain completely undistorted
    const centerIdx = Math.floor(h / 2) * w + Math.floor(w / 2);
    expect(map.dx[centerIdx]).toBe(0);
    expect(map.dy[centerIdx]).toBe(0);
    expect(map.spec[centerIdx]).toBe(0);

    // Top rim bends inward (+y) and catches subtle key specular light
    const topRimIdx = 0 * w + Math.floor(w / 2);
    expect(map.dy[topRimIdx]).toBeGreaterThan(1);
    expect(map.spec[topRimIdx]).toBeGreaterThan(20);
    expect(map.spec[topRimIdx]).toBeLessThan(160);

    // Bottom rim bends inward (-y)
    const bottomRimIdx = (h - 1) * w + Math.floor(w / 2);
    expect(map.dy[bottomRimIdx]).toBeLessThan(-1);

    // Left rim bends inward (+x), right rim bends inward (-x)
    const leftRimIdx = Math.floor(h / 2) * w + 0;
    const rightRimIdx = Math.floor(h / 2) * w + (w - 1);
    expect(map.dx[leftRimIdx]).toBeGreaterThan(1);
    expect(map.dx[rightRimIdx]).toBeLessThan(-1);
  });
});
