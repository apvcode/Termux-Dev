import { memo, useEffect, useRef } from 'react';
import { OrbKind, resolveActiveOrbKind, useOrbPrefs } from '../lib/orbPrefs';

interface SpringPool {
  ox: Float32Array;
  oy: Float32Array;
  vx: Float32Array;
  vy: Float32Array;
}

function makeSpringPool(count: number): SpringPool {
  return {
    ox: new Float32Array(count),
    oy: new Float32Array(count),
    vx: new Float32Array(count),
    vy: new Float32Array(count),
  };
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function rotY(x: number, y: number, z: number, a: number): [number, number, number] {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [x * c + z * s, y, -x * s + z * c];
}

function rotX(x: number, y: number, z: number, a: number): [number, number, number] {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [x, y * c - z * s, y * s + z * c];
}

function rotZ(x: number, y: number, z: number, a: number): [number, number, number] {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [x * c - y * s, x * s + y * c, z];
}

// Shared global pointer state for Cursor Gravity (zero per-orb listeners)
const globalPointer = { x: -9999, y: -9999, active: false };
let pointerRefs = 0;

function onGlobalPointerMove(e: PointerEvent) {
  globalPointer.x = e.clientX;
  globalPointer.y = e.clientY;
  globalPointer.active = true;
}

function onGlobalPointerLeave() {
  globalPointer.active = false;
}

function acquirePointer() {
  if (pointerRefs++ === 0) {
    window.addEventListener('pointermove', onGlobalPointerMove, { passive: true });
    window.addEventListener('pointerdown', onGlobalPointerMove, { passive: true });
    document.addEventListener('mouseleave', onGlobalPointerLeave);
  }
}

function releasePointer() {
  pointerRefs = Math.max(0, pointerRefs - 1);
  if (pointerRefs === 0) {
    window.removeEventListener('pointermove', onGlobalPointerMove);
    window.removeEventListener('pointerdown', onGlobalPointerMove);
    document.removeEventListener('mouseleave', onGlobalPointerLeave);
  }
}

function parseRgb(colorStr: string): string {
  const m = colorStr.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (m) return `${m[1]}, ${m[2]}, ${m[3]}`;
  const hex = colorStr.trim();
  if (hex.startsWith('#')) {
    const h = hex.slice(1);
    if (h.length === 3) {
      return `${parseInt(h[0] + h[0], 16)}, ${parseInt(h[1] + h[1], 16)}, ${parseInt(h[2] + h[2], 16)}`;
    }
    if (h.length >= 6) {
      return `${parseInt(h.slice(0, 2), 16)}, ${parseInt(h.slice(2, 4), 16)}, ${parseInt(h.slice(4, 6), 16)}`;
    }
  }
  return '238, 238, 242';
}

function applySpringGravity(
  pool: SpringPool,
  idx: number,
  baseX: number,
  baseY: number,
  localPx: number,
  localPy: number,
  radius: number,
  dtScale: number,
  gravityEnabled: boolean,
): [number, number] {
  let ox = pool.ox[idx];
  let oy = pool.oy[idx];
  let vx = pool.vx[idx];
  let vy = pool.vy[idx];

  let tx = 0;
  let ty = 0;
  if (gravityEnabled && globalPointer.active) {
    const dx = localPx - baseX;
    const dy = localPy - baseY;
    const dist = Math.hypot(dx, dy);
    const gRad = radius * 2.7;
    if (dist < gRad && dist > 0.001) {
      const norm = 1 - dist / gRad;
      const falloff = Math.exp(-Math.pow(dist / (radius * 1.45), 2)) * (0.45 + 0.55 * norm);
      const pull = radius * 0.44 * falloff;
      tx = (dx / dist) * pull;
      ty = (dy / dist) * pull;
      const maxDisp = radius * 0.46;
      const mag = Math.hypot(tx, ty);
      if (mag > maxDisp) {
        const s = maxDisp / mag;
        tx *= s;
        ty *= s;
      }
    }
  }

  const k = 0.095 * dtScale;
  const damp = Math.pow(0.79, dtScale);
  vx = (vx + (tx - ox) * k) * damp;
  vy = (vy + (ty - oy) * k) * damp;
  ox += vx * dtScale;
  oy += vy * dtScale;

  pool.ox[idx] = ox;
  pool.oy[idx] = oy;
  pool.vx[idx] = vx;
  pool.vy[idx] = vy;

  return [baseX + ox, baseY + oy];
}

function createOrbState(kind: OrbKind): any {
  if (kind === 'working') {
    const rng = mulberry32(101);
    const count = 48;
    const particles = [];
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < count; i++) {
      const y = 1 - (i / (count - 1)) * 2;
      const rr = Math.sqrt(Math.max(0, 1 - y * y));
      const th = golden * i;
      const ux = Math.cos(th) * rr;
      const uy = y;
      const uz = Math.sin(th) * rr;
      const axT = rng() * Math.PI * 2;
      const axZ = rng() * 2 - 1;
      const axR = Math.sqrt(Math.max(0, 1 - axZ * axZ));
      particles.push({
        ux, uy, uz,
        axisX: Math.cos(axT) * axR,
        axisY: axZ,
        axisZ: Math.sin(axT) * axR,
        speed: (0.45 + rng() * 0.75) * (rng() < 0.5 ? 1 : -1),
        r: 0.88 + rng() * 0.12,
        wobblePhase: rng() * Math.PI * 2,
        size: 0.7 + rng() * 0.72,
        twinkle: rng() * Math.PI * 2,
      });
    }
    return { particles, pool: makeSpringPool(count) };
  }

  if (kind === 'composing') {
    const ribbons = 22;
    const dotsPerRibbon = 22;
    return { ribbons, dotsPerRibbon, pool: makeSpringPool(ribbons * dotsPerRibbon) };
  }

  if (kind === 'planning') {
    const meridians = 10;
    const lats = 12;
    return { meridians, lats, pool: makeSpringPool(meridians * lats) };
  }

  if (kind === 'connecting') {
    const rng = mulberry32(404);
    const count = 26;
    const nodes = [];
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < count; i++) {
      const y = 1 - (i / (count - 1)) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = golden * i;
      nodes.push({
        bx: Math.cos(theta) * r,
        by: y,
        bz: Math.sin(theta) * r,
        px: rng() * Math.PI * 2,
        py: rng() * Math.PI * 2,
        pz: rng() * Math.PI * 2,
        sp: 0.65 + rng() * 0.75,
        pulsePhase: rng() * Math.PI * 2,
        isHub: i % 5 === 0,
      });
    }
    const adj: number[][] = Array.from({ length: count }, () => []);
    const edges: Array<[number, number]> = [];
    for (let i = 0; i < count; i++) {
      for (let j = i + 1; j < count; j++) {
        const d = Math.hypot(nodes[i].bx - nodes[j].bx, nodes[i].by - nodes[j].by, nodes[i].bz - nodes[j].bz);
        if (d < 0.86) {
          adj[i].push(j);
          adj[j].push(i);
          edges.push([i, j]);
        }
      }
    }
    const packets = [];
    for (let k = 0; k < 10 && edges.length > 0; k++) {
      const e = edges[Math.floor(rng() * edges.length)];
      const rev = rng() < 0.5;
      packets.push({ from: rev ? e[1] : e[0], to: rev ? e[0] : e[1], progress: rng(), speed: 1.8 + rng() * 0.85 });
    }
    return { nodes, adj, packets, rng, pool: makeSpringPool(count) };
  }

  if (kind === 'listening') {
    const rings = 9;
    const pts = [];
    for (let r = 0; r < rings; r++) {
      const phi = -Math.PI * 0.43 + (r / (rings - 1)) * Math.PI * 0.86;
      const ringRad = Math.cos(phi);
      const ringY = Math.sin(phi);
      const n = Math.max(8, Math.round(20 * ringRad));
      for (let j = 0; j < n; j++) {
        pts.push({ phi, theta: (j / n) * Math.PI * 2, ringRad, ringY });
      }
    }
    return { pts, pool: makeSpringPool(pts.length) };
  }

  if (kind === 'solving') {
    const cells = [];
    for (let gx = -2; gx <= 2; gx++) {
      for (let gy = -2; gy <= 2; gy++) {
        for (let gz = -2; gz <= 2; gz++) {
          if (Math.max(Math.abs(gx), Math.abs(gy), Math.abs(gz)) === 2) {
            cells.push({ gx, gy, gz });
          }
        }
      }
    }
    const rng = mulberry32(707);
    const axes: Array<'x' | 'y' | 'z'> = ['x', 'y', 'z'];
    const pickMove = (prevAxis: string | null) => {
      const candidates = axes.filter((a) => a !== prevAxis);
      const axis = candidates[Math.floor(rng() * candidates.length)];
      const mode = rng();
      const layers = mode < 0.25 ? [1, 2] : mode < 0.5 ? [-1, -2] : [Math.floor(rng() * 5) - 2];
      const dir = rng() < 0.5 ? 1 : -1;
      return { axis, layers, dir, elapsed: 0, turnDur: 0.4, pauseDur: 0.12 };
    };
    return { cells, pickMove, move: pickMove(null), pool: makeSpringPool(cells.length) };
  }

  if (kind === 'thinking') {
    const count = 56;
    return { count, pool: makeSpringPool(count) };
  }

  const count = 140;
  const pts = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / (count - 1)) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = golden * i;
    pts.push({ x: Math.cos(theta) * r, y, z: Math.sin(theta) * r });
  }
  return { pts, pool: makeSpringPool(count) };
}

function renderOrb(
  ctx: CanvasRenderingContext2D,
  kind: OrbKind,
  st: any,
  cx: number,
  cy: number,
  R: number,
  t: number,
  localPx: number,
  localPy: number,
  dtScale: number,
  dt: number,
  rgb: string,
  gravityEnabled: boolean,
) {
  const sc = R / 21;
  const minDot = R < 14 ? 0.65 : 0.45;
  const fov = 3.2;

  if (kind === 'working') {
    const drawList = [];
    for (let i = 0; i < st.particles.length; i++) {
      const p = st.particles[i];
      const ang = t * p.speed + p.wobblePhase * 0.25;
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      const kDotV = p.axisX * p.ux + p.axisY * p.uy + p.axisZ * p.uz;
      const cxv = p.axisY * p.uz - p.axisZ * p.uy;
      const cyv = p.axisZ * p.ux - p.axisX * p.uz;
      const czv = p.axisX * p.uy - p.axisY * p.ux;
      let x = p.ux * c + cxv * s + p.axisX * kDotV * (1 - c);
      let y = p.uy * c + cyv * s + p.axisY * kDotV * (1 - c);
      let z = p.uz * c + czv * s + p.axisZ * kDotV * (1 - c);
      const rr = clamp(p.r + 0.04 * Math.sin(t * 2.1 + p.wobblePhase), 0.88, 1.0);
      const len = Math.hypot(x, y, z) || 1;
      x = (x / len) * rr; y = (y / len) * rr; z = (z / len) * rr;
      const persp = fov / (fov - z * 0.72);
      const [px, py] = applySpringGravity(st.pool, i, cx + x * R * persp, cy + y * R * persp, localPx, localPy, R, dtScale, gravityEnabled);
      const depth = (z + 1) * 0.5;
      const twinkle = 0.74 + 0.26 * Math.sin(t * 3.2 + p.twinkle);
      drawList.push({ px, py, r: Math.max(minDot, (0.64 + depth * 0.8) * p.size * sc), a: clamp((0.18 + Math.pow(depth, 1.15) * 0.78) * twinkle, 0.14, 0.98), z });
    }
    drawList.sort((a, b) => a.z - b.z);
    for (const d of drawList) {
      ctx.fillStyle = `rgba(${rgb},${d.a.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(d.px, d.py, d.r, 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }

  if (kind === 'composing') {
    const { ribbons, dotsPerRibbon, pool } = st;
    const drawList = [];
    let idx = 0;
    for (let ri = 0; ri < ribbons; ri++) {
      const lonBase = (ri / ribbons) * Math.PI * 2;
      for (let di = 0; di < dotsPerRibbon; di++) {
        const phi = -Math.PI * 0.48 + ((di + 0.5) / dotsPerRibbon) * Math.PI * 0.96;
        const wave = 0.52 * Math.sin(phi * 2.1 + t * 1.15) + 0.24 * Math.cos(lonBase * 2.0 - t * 0.85);
        const lon = lonBase + wave * 0.82;
        const pinch = 0.88 + 0.16 * Math.sin(phi * 2.0 - lonBase + t * 0.9);
        let x = Math.cos(phi) * Math.cos(lon) * pinch;
        let y = Math.sin(phi) * pinch;
        let z = Math.cos(phi) * Math.sin(lon) * pinch;
        [x, y, z] = rotY(x, y, z, t * 0.55);
        [x, y, z] = rotX(x, y, z, 0.36 + 0.14 * Math.sin(t * 0.4));
        [x, y, z] = rotZ(x, y, z, -0.32);
        const pocket = Math.sin(phi * 1.65 - Math.atan2(y, x) * 0.8 + t * 0.7);
        const mask = smoothstep(-0.55, 0.22, pocket + z * 0.45);
        const depth = (z + 1) * 0.5;
        const a = clamp((0.08 + depth * 0.86) * (0.28 + 0.72 * mask), 0.05, 0.96);
        const persp = fov / (fov - z * 0.75);
        const [px, py] = applySpringGravity(pool, idx++, cx + x * R * 0.98 * persp, cy + y * R * 0.98 * persp, localPx, localPy, R, dtScale, gravityEnabled);
        drawList.push({ px, py, r: Math.max(minDot * 0.85, (0.48 + depth * 0.42) * sc), a, z });
      }
    }
    for (let pass = 0; pass < 2; pass++) {
      for (const d of drawList) {
        if (pass === 0 ? d.z >= 0 : d.z < 0) continue;
        if (d.a < 0.06) continue;
        ctx.fillStyle = `rgba(${rgb},${d.a.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(d.px, d.py, d.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    return;
  }

  if (kind === 'planning') {
    const { meridians, lats, pool } = st;
    const rotAngle = t * 0.55;
    let idx = 0;
    for (let m = 0; m < meridians; m++) {
      const lon = (m / meridians) * Math.PI * 2 + rotAngle;
      for (let li = 0; li < lats; li++) {
        const phi = -Math.PI * 0.46 + ((li + 0.55) / (lats + 0.1)) * Math.PI * 0.92;
        let [x, y, z] = rotX(Math.cos(phi) * Math.cos(lon), Math.sin(phi), Math.cos(phi) * Math.sin(lon), 0.16);
        const depth = (z + 1) * 0.5;
        const persp = fov / (fov - z * 0.65);
        const [px, py] = applySpringGravity(pool, idx++, cx + x * R * persp, cy + y * R * persp, localPx, localPy, R, dtScale, gravityEnabled);
        const wave = 0.8 + 0.2 * Math.sin(phi * 2.5 - t * 2.6 + m * 0.5);
        ctx.fillStyle = `rgba(${rgb},${clamp((0.15 + Math.pow(depth, 1.35) * 0.82) * wave, 0.12, 0.96).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(px, py, Math.max(minDot, (0.62 + depth * 0.5) * sc), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    return;
  }

  if (kind === 'connecting') {
    const { nodes, adj, packets, rng, pool } = st;
    const projected = [];
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      let x = n.bx + Math.sin(t * n.sp + n.px) * 0.1;
      let y = n.by + Math.cos(t * n.sp * 0.9 + n.py) * 0.1;
      let z = n.bz + Math.sin(t * n.sp * 0.8 + n.pz) * 0.1;
      const len = Math.hypot(x, y, z) || 1;
      const rad = 0.92 + 0.06 * Math.sin(t * 1.2 + n.pulsePhase);
      x = (x / len) * rad; y = (y / len) * rad; z = (z / len) * rad;
      [x, y, z] = rotY(x, y, z, t * 0.42);
      [x, y, z] = rotX(x, y, z, 0.28 * Math.sin(t * 0.28));
      const persp = fov / (fov - z * 0.72);
      const [px, py] = applySpringGravity(pool, i, cx + x * R * persp, cy + y * R * persp, localPx, localPy, R, dtScale, gravityEnabled);
      projected.push({ x, y, z, px, py, n });
    }
    const activeEdges = new Set<string>();
    for (const pk of packets) {
      pk.progress += pk.speed * dt;
      if (pk.progress >= 1) {
        pk.progress -= Math.floor(pk.progress);
        const nb: number[] = adj[pk.to];
        if (nb && nb.length > 0) {
          const prev = pk.from;
          pk.from = pk.to;
          const others = nb.length > 1 && rng() > 0.22 ? nb.filter((j) => j !== prev) : nb;
          pk.to = others[Math.floor(rng() * others.length)];
        }
      }
      activeEdges.add(`${Math.min(pk.from, pk.to)}-${Math.max(pk.from, pk.to)}`);
    }
    for (let i = 0; i < projected.length; i++) {
      const a = projected[i];
      for (let j = i + 1; j < projected.length; j++) {
        const b = projected[j];
        const d3 = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
        const isActive = activeEdges.has(`${i}-${j}`);
        if (d3 < 0.88 || isActive) {
          const avgDepth = ((a.z + b.z) * 0.5 + 1) * 0.5;
          const alpha = clamp(clamp(1 - d3 / 0.92, 0.2, 1) * (0.08 + avgDepth * 0.22) + (isActive ? 0.14 : 0), 0.05, 0.44);
          ctx.lineWidth = Math.max(0.5, (isActive ? 0.82 : 0.58) * sc);
          ctx.strokeStyle = `rgba(${rgb},${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.moveTo(a.px, a.py);
          ctx.lineTo(b.px, b.py);
          ctx.stroke();
        }
      }
    }
    for (const p of [...projected].sort((a, b) => a.z - b.z)) {
      const depth = (p.z + 1) * 0.5;
      const pulse = p.n.isHub ? 0.5 + 0.5 * Math.sin(t * 2.8 + p.n.pulsePhase) : 0;
      ctx.fillStyle = `rgba(${rgb},${clamp(0.22 + depth * 0.58 + pulse * 0.22, 0.18, 0.96).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(p.px, p.py, Math.max(minDot, (0.72 + depth * 0.55 + pulse * 0.35) * sc), 0, Math.PI * 2);
      ctx.fill();
    }
    for (const pk of packets) {
      const u = nodes[pk.from];
      const v = nodes[pk.to];
      const fx = u.bx + Math.sin(t * u.sp + u.px) * 0.1, fy = u.by + Math.cos(t * u.sp * 0.9 + u.py) * 0.1, fz = u.bz + Math.sin(t * u.sp * 0.8 + u.pz) * 0.1;
      const tx = v.bx + Math.sin(t * v.sp + v.px) * 0.1, ty = v.by + Math.cos(t * v.sp * 0.9 + v.py) * 0.1, tz = v.bz + Math.sin(t * v.sp * 0.8 + v.pz) * 0.1;
      const ep = easeInOutCubic(clamp(pk.progress, 0, 1));
      let ix = fx + (tx - fx) * ep, iy = fy + (ty - fy) * ep, iz = fz + (tz - fz) * ep;
      const ilen = Math.hypot(ix, iy, iz) || 1;
      ix = (ix / ilen) * 0.96; iy = (iy / ilen) * 0.96; iz = (iz / ilen) * 0.96;
      [ix, iy, iz] = rotY(ix, iy, iz, t * 0.42);
      [ix, iy, iz] = rotX(ix, iy, iz, 0.28 * Math.sin(t * 0.28));
      const persp = fov / (fov - iz * 0.72);
      const depth = (iz + 1) * 0.5;
      ctx.fillStyle = `rgba(${rgb},${clamp(0.45 + depth * 0.55, 0.35, 1).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(cx + ix * R * persp, cy + iy * R * persp, Math.max(minDot * 1.35, (1.15 + depth * 0.45) * sc), 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }

  if (kind === 'listening') {
    const { pts, pool } = st;
    const breath = Math.sin(t * 4.9);
    const scaleX = 1 + 0.17 * breath;
    const scaleY = 1 - 0.15 * breath;
    const rot = t * 1.1;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const lon = p.theta + rot;
      let [x, y, z] = rotX(p.ringRad * Math.cos(lon) * scaleX, p.ringY * scaleY, p.ringRad * Math.sin(lon) * scaleX, 0.34);
      const depth = (z + 1) * 0.5;
      const persp = fov / (fov - z * 0.65);
      const [px, py] = applySpringGravity(pool, i, cx + x * R * 0.93 * persp, cy + y * R * 0.93 * persp, localPx, localPy, R, dtScale, gravityEnabled);
      const latWave = 0.7 + 0.3 * Math.sin(p.phi * 3.2 - t * 6.5);
      const eqGlow = 0.8 + 0.2 * p.ringRad * (0.5 + 0.5 * breath);
      ctx.fillStyle = `rgba(${rgb},${clamp((0.18 + Math.pow(depth, 1.2) * 0.78) * latWave * eqGlow, 0.14, 0.98).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(px, py, Math.max(minDot, (0.58 + depth * 0.55) * sc), 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }

  if (kind === 'solving') {
    const { cells, pool, move, pickMove } = st;
    move.elapsed += dt;
    if (move.elapsed >= move.turnDur + move.pauseDur) {
      for (const c of cells) {
        const coord = move.axis === 'x' ? c.gx : move.axis === 'y' ? c.gy : c.gz;
        if (!move.layers.includes(coord)) continue;
        const d = move.dir;
        if (move.axis === 'x') { const ny = -d * c.gz; const nz = d * c.gy; c.gy = ny; c.gz = nz; }
        else if (move.axis === 'y') { const nx = d * c.gz; const nz = -d * c.gx; c.gx = nx; c.gz = nz; }
        else { const nx = -d * c.gy; const ny = d * c.gx; c.gx = nx; c.gy = ny; }
      }
      st.move = pickMove(move.axis);
    }
    const cur = st.move;
    const turnFrac = clamp(cur.elapsed / cur.turnDur, 0, 1);
    const angle = easeInOutCubic(turnFrac) * cur.dir * (Math.PI / 2);
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      let x = c.gx, y = c.gy, z = c.gz;
      const coord = cur.axis === 'x' ? c.gx : cur.axis === 'y' ? c.gy : c.gz;
      const inSlice = cur.layers.includes(coord);
      if (inSlice) {
        if (cur.axis === 'x') [x, y, z] = rotX(x, y, z, angle);
        else if (cur.axis === 'y') [x, y, z] = rotY(x, y, z, angle);
        else [x, y, z] = rotZ(x, y, z, angle);
      }
      const len = Math.hypot(x, y, z) || 1;
      x /= len; y /= len; z /= len;
      [x, y, z] = rotY(x, y, z, t * 0.35);
      [x, y, z] = rotX(x, y, z, 0.32);
      const depth = (z + 1) * 0.5;
      const persp = fov / (fov - z * 0.65);
      const [px, py] = applySpringGravity(pool, i, cx + x * R * 0.96 * persp, cy + y * R * 0.96 * persp, localPx, localPy, R, dtScale, gravityEnabled);
      const sliceGlow = inSlice && turnFrac > 0 && turnFrac < 1 ? 0.14 : 0;
      ctx.fillStyle = `rgba(${rgb},${clamp(0.18 + Math.pow(depth, 1.15) * 0.76 + sliceGlow, 0.14, 0.98).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(px, py, Math.max(minDot, (0.64 + depth * 0.54 + sliceGlow * 0.5) * sc), 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }

  if (kind === 'thinking') {
    const { count, pool } = st;
    const baseR = R * 0.82;
    const halfTick = Math.max(1.0, 1.65 * sc);
    ctx.lineWidth = Math.max(0.85, 1.05 * sc);
    ctx.lineCap = 'round';
    for (let i = 0; i < count; i++) {
      const theta = (i / count) * Math.PI * 2;
      const morph = 0.13 * Math.sin(2 * theta + 3.2 * t) + 0.095 * Math.sin(3 * theta - 4.1 * t) + 0.055 * Math.sin(4 * theta + 2.5 * t);
      const rad = baseR * (1 + morph);
      const ux = Math.cos(theta), uy = Math.sin(theta);
      const [px, py] = applySpringGravity(pool, i, cx + ux * rad, cy + uy * rad, localPx, localPy, R, dtScale, gravityEnabled);
      const alpha = 0.44 + clamp((morph + 0.24) / 0.48, 0, 1) * 0.52;
      ctx.strokeStyle = `rgba(${rgb},${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(px - ux * halfTick, py - uy * halfTick);
      ctx.lineTo(px + ux * halfTick, py + uy * halfTick);
      ctx.stroke();
    }
    return;
  }

  // searching
  const { pts, pool } = st;
  const beamTheta = t * 3.15;
  const beamPhi = 0.55 * Math.sin(t * 2.25);
  const lx = Math.cos(beamPhi) * Math.cos(beamTheta);
  const ly = Math.sin(beamPhi);
  const lz = Math.cos(beamPhi) * Math.sin(beamTheta) * 0.72 + 0.42;
  const lLen = Math.hypot(lx, ly, lz) || 1;
  const sx = lx / lLen, sy = ly / lLen, sz = lz / lLen;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    let [x, y, z] = rotY(p.x, p.y, p.z, t * 0.65);
    [x, y, z] = rotX(x, y, z, 0.24);
    const spot = smoothstep(0.42, 0.94, x * sx + y * sy + z * sz);
    const depth = (z + 1) * 0.5;
    const persp = fov / (fov - z * 0.6);
    const [px, py] = applySpringGravity(pool, i, cx + x * R * 0.98 * persp, cy + y * R * 0.98 * persp, localPx, localPy, R, dtScale, gravityEnabled);
    ctx.fillStyle = `rgba(${rgb},${clamp(0.14 + depth * 0.14 + spot * 0.74, 0.12, 0.98).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(px, py, Math.max(minDot, (0.58 + depth * 0.18 + spot * 0.62) * sc), 0, Math.PI * 2);
    ctx.fill();
  }
}

export interface ThinkingOrbProps {
  kind: OrbKind;
  size?: number;
  gravity?: boolean;
  respectPrefs?: boolean;
  color?: string;
  className?: string;
}

export const ThinkingOrb = memo(function ThinkingOrb({
  kind,
  size = 26,
  gravity,
  respectPrefs = false,
  color,
  className,
}: ThinkingOrbProps) {
  const prefs = useOrbPrefs();
  const effectiveKind = respectPrefs ? resolveActiveOrbKind(kind, prefs) : kind;
  const useGravity = gravity !== undefined ? gravity : prefs.cursorGravity;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const slotRef = useRef<HTMLSpanElement | null>(null);

  const kindRef = useRef<OrbKind | null>(effectiveKind);
  const gravityRef = useRef<boolean>(useGravity);
  const colorRef = useRef<string | undefined>(color);
  kindRef.current = effectiveKind;
  gravityRef.current = useGravity;
  colorRef.current = color;

  useEffect(() => {
    if (!effectiveKind || !useGravity) return;
    acquirePointer();
    return () => {
      releasePointer();
    };
  }, [Boolean(effectiveKind), useGravity]);

  useEffect(() => {
    if (!effectiveKind) return;
    const canvas = canvasRef.current;
    const slot = slotRef.current;
    if (!canvas || !slot) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const canvasCss = Math.round(size * 1.7);
    const R = size * 0.47;
    const center = canvasCss * 0.5;
    let rgb = colorRef.current ? parseRgb(colorRef.current) : parseRgb(getComputedStyle(slot).color || '#eeeef2');

    const updateRgb = () => {
      const next = colorRef.current ? parseRgb(colorRef.current) : parseRgb(getComputedStyle(slot).color || '#eeeef2');
      if (next !== rgb) rgb = next;
    };
    const obs = !colorRef.current
      ? new MutationObserver(updateRgb)
      : null;
    obs?.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });

    const morph = {
      curKind: kindRef.current as OrbKind,
      curState: createOrbState(kindRef.current as OrbKind),
      prevKind: null as OrbKind | null,
      prevState: null as any,
      morphStartT: -10,
      morphDur: 0.56,
    };

    let raf = 0;
    let lastTs = performance.now();
    const startTs = lastTs;
    let lastDpr = 0;
    let lastDraw = 0;
    let cachedRect: DOMRect | null = null;
    let cachedRectAt = 0;

    const draw = (now: number) => {
      if (document.hidden) {
        raf = requestAnimationFrame(draw);
        return;
      }
      if (!reduced && lastDraw > 0 && now - lastDraw < 32) {
        raf = requestAnimationFrame(draw);
        return;
      }
      lastDraw = now;
      const dt = Math.min(50, Math.max(4, now - lastTs)) * 0.001;
      lastTs = now;
      const dpr = window.devicePixelRatio || 1;
      if (lastDpr !== dpr) {
        canvas.width = Math.round(canvasCss * dpr);
        canvas.height = Math.round(canvasCss * dpr);
        canvas.style.width = `${canvasCss}px`;
        canvas.style.height = `${canvasCss}px`;
        lastDpr = dpr;
        cachedRect = null;
      }
      if (colorRef.current) {
        rgb = parseRgb(colorRef.current);
      }
      let localPx = -9999;
      let localPy = -9999;
      const gOn = gravityRef.current && !reduced;
      if (gOn && globalPointer.active) {
        if (!cachedRect || now - cachedRectAt > 250) {
          cachedRect = canvas.getBoundingClientRect();
          cachedRectAt = now;
        }
        localPx = globalPointer.x - cachedRect.left;
        localPy = globalPointer.y - cachedRect.top;
      }

      const t = reduced ? 0.6 : (now - startTs) * 0.001;
      const targetKind = kindRef.current;
      if (targetKind && targetKind !== morph.curKind) {
        if (reduced) {
          morph.curKind = targetKind;
          morph.curState = createOrbState(targetKind);
          morph.prevKind = null;
          morph.prevState = null;
        } else {
          morph.prevKind = morph.curKind;
          morph.prevState = morph.curState;
          morph.curKind = targetKind;
          morph.curState = createOrbState(targetKind);
          morph.morphStartT = t;
        }
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, canvasCss, canvasCss);

      const dtScale = dt / 0.016667;
      const effDt = reduced ? 0 : dt;

      if (morph.prevKind && morph.prevState) {
        const p = clamp((t - morph.morphStartT) / morph.morphDur, 0, 1);
        if (p >= 1) {
          morph.prevKind = null;
          morph.prevState = null;
          renderOrb(ctx, morph.curKind, morph.curState, center, center, R, t, localPx, localPy, dtScale, effDt, rgb, gOn);
        } else {
          const e = easeInOutCubic(p);
          const pulse = Math.sin(p * Math.PI);

          // Outgoing orb: gentle shrink, forward spin & fade
          ctx.save();
          ctx.translate(center, center);
          ctx.rotate(0.62 * e);
          const outScale = 1 - 0.16 * e;
          ctx.scale(outScale, outScale);
          ctx.globalAlpha = 1 - smoothstep(0.12, 0.84, p);
          ctx.translate(-center, -center);
          renderOrb(ctx, morph.prevKind, morph.prevState, center, center, R, t, localPx, localPy, dtScale, effDt, rgb, gOn);
          ctx.restore();

          // Incoming orb: grow with subtle overshoot pulse, counter-spin & fade in
          ctx.save();
          ctx.translate(center, center);
          ctx.rotate(-0.52 * (1 - e));
          const inScale = 0.84 + 0.16 * e + 0.06 * pulse;
          ctx.scale(inScale, inScale);
          ctx.globalAlpha = smoothstep(0.08, 0.80, p);
          ctx.translate(-center, -center);
          renderOrb(ctx, morph.curKind, morph.curState, center, center, R, t, localPx, localPy, dtScale, effDt, rgb, gOn);
          ctx.restore();

          // Converging particle ring linking the two states
          const ringAlpha = 0.30 * pulse;
          if (ringAlpha > 0.01) {
            ctx.save();
            ctx.fillStyle = `rgba(${rgb},${ringAlpha.toFixed(3)})`;
            const ringR = R * (1.16 - 0.24 * e);
            const dotR = Math.max(0.75, R * 0.062 * (0.65 + 0.55 * pulse));
            for (let i = 0; i < 10; i++) {
              const ang = (i / 10) * Math.PI * 2 + e * 2.1 + t * 1.4;
              const rr = ringR * (0.94 + 0.08 * Math.sin(ang * 3 + t * 4));
              ctx.beginPath();
              ctx.arc(center + Math.cos(ang) * rr, center + Math.sin(ang) * rr, dotR, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.restore();
          }
        }
      } else {
        renderOrb(ctx, morph.curKind, morph.curState, center, center, R, t, localPx, localPy, dtScale, effDt, rgb, gOn);
      }

      if (!reduced) raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      obs?.disconnect();
    };
  }, [Boolean(effectiveKind), size]);

  if (!effectiveKind) return null;

  return (
    <span
      ref={slotRef}
      className={className ? `devx-orb-slot ${className}` : 'devx-orb-slot'}
      style={{ width: size, height: size, flex: `0 0 ${size}px` }}
      aria-hidden="true"
    >
      <canvas ref={canvasRef} />
    </span>
  );
});
