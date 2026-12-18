import React, { useEffect, useRef, useState } from 'react';
import {
  IconCloudDownload,
  IconDownload,
  IconMaximize,
  IconRefresh,
  IconAlertTriangle,
} from '@tabler/icons-react';
import { tr, useAppLang } from '../i18n';

const GLOBAL_HALFTONE_EPOCH = typeof performance !== 'undefined' ? performance.now() : 0;

export type HalftoneCardStatus =
  | 'generating'
  | 'loading'
  | 'revealing'
  | 'done'
  | 'pending_download'
  | 'error';

export interface HalftoneImageCardProps {
  src?: string | null;
  status: HalftoneCardStatus;
  width?: number;
  height?: number;
  aspectRatioHint?: string;
  caption?: string;
  model?: string;
  error?: string;
  playReveal?: boolean;
  retrying?: boolean;
  onRetry?: () => void;
  onZoom?: (src: string) => void;
  onDownload?: (src: string, name?: string) => void;
  fileName?: string;
}

const TL = 12.0;
const TAU = Math.PI * 2;
const FW = 160;
const DEF_HUES: [number, number, number] = [0.96, 0.55, 0.19];
const CFG = { dotAmp: 0.25, haze: 0.058, exposure: 1.0, bloom1: 0.18, bloom2: 0.22 };

function makePre(hdr: boolean): string {
  return `#version 300 es
precision highp float;
precision highp sampler2D;
#define HDR ${hdr ? 1 : 0}
#if HDR
  #define ENC(x) (x)
  #define DEC(x) (x)
#else
  #define ENC(x) sqrt(clamp((x) * 0.5, 0.0, 1.0))
  #define DEC(x) ((x) * (x) * 2.0)
#endif
const float PI2 = 6.28318530718;
const float S_   = 1.0;
const float CARD = 1.0;
const float DOM  = 1.06;
const float PITCH = 0.0252;
out vec4 outColor;

float h21(vec2 p){
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vn(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f*f*(3.0-2.0*f);
  return mix(mix(h21(i), h21(i+vec2(1,0)), u.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), u.x), u.y);
}
float fbm(vec2 p){ return 0.6*vn(p) + 0.3*vn(p*2.03+7.1) + 0.1*vn(p*4.1+19.3); }
mat2 rot(float a){ float c=cos(a), s=sin(a); return mat2(c,-s,s,c); }
float tmap(float x){ return (1.0-exp(-1.05*x)) / (1.0-exp(-1.05)); }
vec3 tmap3(vec3 x){ return (1.0-exp(-1.05*x)) / (1.0-exp(-1.05)); }
`;
}

const VERT_SRC = `#version 300 es
layout(location=0) in vec2 aPos;
void main(){ gl_Position = vec4(aPos, 0.0, 1.0); }`;

function makeFsField(pre: string): string {
  return (
    pre +
    `
uniform float uTheta;
uniform vec2  uFRes;
uniform vec3  uHue;
uniform float uErr;
uniform float uFlash;

vec3 hueCol(float h, float C){
  float a = C * cos(h * PI2), b = C * sin(h * PI2), L = 0.82;
  float l_ = L + 0.3963377774*a + 0.2158037573*b;
  float m_ = L - 0.1055613458*a - 0.0638541728*b;
  float s_ = L - 0.0894841775*a - 1.2914855480*b;
  float l = l_*l_*l_, m = m_*m_*m_, s = s_*s_*s_;
  vec3 c = vec3( 4.0767416621*l - 3.3077115913*m + 0.2309699292*s,
                -1.2684380046*l + 2.6097574011*m - 0.3413193965*s,
                -0.0041960863*l - 0.7034186147*m + 1.7076147010*s);
  c = max(c, 0.0);
  return c / max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-3);
}
float sheet(vec2 p, float ang, float c, float w){
  vec2 n = vec2(cos(ang), sin(ang));
  float x = abs(dot(p, n) - c) / w;
  return exp(-pow(x, 1.12));
}

vec3 field(vec2 p){
  float th = uTheta;
  vec2 cir = vec2(cos(th), sin(th));

  vec2 wv = vec2(fbm(p + cir*1.1 + vec2(0.0, 3.0)),
                 fbm(p + vec2(-cir.y, cir.x)*1.1 + vec2(5.2, 1.7)));
  vec2 pw = p + (wv - 0.5) * 0.34;
  pw += 0.06 * vec2(sin(p.y*2.3 + 2.0*th), cos(p.x*2.1 + 3.0*th));

  float aA =  0.785 + 0.30 * sin(3.0*th + 0.5);
  float aB = -0.785 + 0.30 * sin(2.0*th + 2.0);
  float aC =  1.450 + 0.35 * sin(3.0*th + 4.0);
  float cA = 1.05 * sin(4.0*th + 0.30 + 0.8*sin(th + 1.0));
  float cB = 1.05 * sin(3.0*th + 2.55 + 0.8*sin(2.0*th + 0.4));
  float cC = 0.95 + 0.95 * sin(5.0*th + 1.10 + 0.6*sin(th));
  float wA = 0.30 + 0.07 * sin(5.0*th + 1.0);
  float wB = 0.32 + 0.07 * sin(4.0*th + 3.0);
  float wC = 0.22 + 0.05 * sin(6.0*th);

  float sa = sheet(pw, aA, cA, wA);
  float sb = sheet(pw, aB, cB, wB) * 0.92;
  float sc = sheet(pw, aC, cC, wC) * 0.20;

  vec2 bp = 1.02 * vec2(cos(2.0*th + 0.6), sin(2.0*th + 0.6));
  vec2 db = p - bp;
  float blobOn = pow(0.5 + 0.5 * sin(3.0*th + 2.0), 1.5);
  float sBlob = exp(-dot(db, db) / 0.32) * 0.40 * blobOn;

  float kA = smoothstep(0.52, 0.93, 0.5 + 0.5*sin(2.0*th + 0.5));
  float kB = smoothstep(0.52, 0.93, 0.5 + 0.5*sin(2.0*th + 3.6));
  float kC = smoothstep(0.52, 0.93, 0.5 + 0.5*sin(1.0*th + 4.0));
  vec3 colA = hueCol(uHue.x + 0.07*sin(th + 1.0),     0.17 * kA);
  vec3 colB = hueCol(uHue.y + 0.07*sin(2.0*th + 0.4), 0.15 * kB);
  vec3 colC = hueCol(uHue.z + 0.06*sin(th + 2.0),     0.16 * kC);
  vec3 colE = hueCol(fract(th / PI2),                 0.09);

  vec3 red = hueCol(0.03, 0.20);
  colA = mix(colA, red, uErr); colB = mix(colB, red, uErr); colC = mix(colC, red, uErr);

  vec3 rad = sa*colA + sb*colB + sc*colC + sBlob*colE;

  float rim = smoothstep(0.45, 1.05, max(abs(p.x), abs(p.y)));
  rad *= 0.80 + 0.40 * rim;

  float pulse = 0.5 + 0.5 * sin(8.0*th + 1.2);
  rad += exp(-(1.0 - p.y) * 2.2) * 0.26 * pulse * pulse;

  float n = fbm(p * 2.4 + cir * 0.9 + vec2(2.0, 7.0));
  rad *= 0.90 + 0.20 * n;
  float k = clamp(0.5 + 0.5*(p.x*0.6 - p.y*0.6) + 0.4*(n - 0.5), 0.0, 1.0);
  rad *= mix(vec3(0.97, 0.99, 1.03), vec3(1.03, 0.99, 0.96), k);
  rad *= 1.0 - 0.45 * uErr;
  rad = rad * (1.0 + 0.5 * uFlash) + uFlash * 0.55 * exp(-dot(p, p) * 0.9);
  return max(rad - 0.14, 0.0) * 1.18;
}

void main(){
  vec2 uv = gl_FragCoord.xy / uFRes;
  vec2 p = (uv * 2.0 - 1.0) * DOM;
  outColor = vec4(ENC(field(p)), 1.0);
}`
  );
}

function makeFsDots(pre: string): string {
  return (
    pre +
    `
uniform sampler2D uField;
uniform sampler2D uImg;
uniform vec2  uRes;
uniform vec2  uImgScale;
uniform float uImgLod;
uniform float uTheta;
uniform float uReveal;
uniform float uHasImg;
uniform float uAppear;
uniform float uDotAmp;
uniform float uHaze;

vec3 fieldAt(vec2 pc){ return DEC(texture(uField, pc / DOM * 0.5 + 0.5).rgb); }

float revealLocal(vec2 pc){
  if (uHasImg < 0.5) return 0.0;
  float d01 = clamp(dot(pc, vec2(0.7071, -0.7071)) * 0.40 + 0.5, 0.0, 1.0);
  d01 += (vn(pc * 3.0) - 0.5) * 0.14;
  float front = uReveal * 1.66 - 0.32;
  float l = clamp((front - d01) / 0.32, 0.0, 1.0);
  return l * l * (3.0 - 2.0 * l);
}

void main(){
  vec2 frag = gl_FragCoord.xy;
  vec2 hr = 0.5 * uRes;
  float maxHalf = max(hr.x, hr.y);
  vec2 halfExt = CARD * (hr / maxHalf);
  vec2 pc = ((frag - hr) / maxHalf) / S_;
  float edgeSD = max(abs(pc.x) - halfExt.x, abs(pc.y) - halfExt.y);

  float th = uTheta;
  vec2 pcl = pc + 0.0035 * vec2(sin(pc.y*3.1 + 2.0*th), cos(pc.x*2.7 + 3.0*th))
                + 0.008 * pc * dot(pc, pc);

  mat2 R = rot(-0.19), Ri = rot(0.19);
  vec2 off[3];
  off[0] = vec2( 0.27,  0.06);
  off[1] = vec2( 0.00,  0.00);
  off[2] = vec2(-0.14, -0.20);

  float pxCell = 0.0112 * (maxHalf * 2.0);
  float aa = max(0.16, 0.65 / max(1.0, pxCell));

  vec3 dots = vec3(0.0);
  for (int c = 0; c < 3; c++){
    vec2 gc = R * pcl / PITCH - off[c];
    vec2 id = floor(gc);
    vec2 f  = fract(gc) - 0.5;
    f += (vec2(h21(id + 3.1), h21(id + 9.7)) - 0.5) * 0.03;
    float d = length(f);

    vec2 cpc = Ri * ((id + 0.5 + off[c]) * PITCH);
    vec3 fr = fieldAt(cpc);
    float x = (c == 0) ? fr.r : ((c == 1) ? fr.g : fr.b);
    float e = smoothstep(0.03, 1.0, tmap(x));

    float loc = revealLocal(cpc);
    float spark = 4.0 * loc * (1.0 - loc);
    if (uHasImg > 0.5 && loc > 0.0){
      vec2 iuv = cpc / (2.0 * halfExt) * uImgScale + 0.5;
      float v = textureLod(uImg, clamp(iuv, 0.0, 1.0), uImgLod)[c];
      e = mix(e * (1.0 - 0.72 * loc), clamp(v + 0.25 * spark, 0.0, 1.0), loc);
    }

    float hb = h21(id * 1.37 + float(c) * 11.0);
    float rad = mix(0.04, mix(0.30, 0.45, loc) + 0.14 * spark, pow(e, 0.95)) * (0.95 + 0.10 * hb) * (0.45 + 0.55 * uAppear);
    float m = 1.0 - smoothstep(rad - aa, rad + aa, d);
    m *= smoothstep(0.015, 0.16, e);
    dots[c] = m * uDotAmp * pow(e, 1.15) * mix(1.0, 1.65, loc) * (1.0 + 0.95 * spark);
  }

  vec3 eh = tmap3(fieldAt(pcl));
  float hloc = revealLocal(pcl);
  float hSpark = 4.0 * hloc * (1.0 - hloc);
  vec3 haze = uHaze * pow(eh, vec3(1.3)) * (1.0 - 0.82 * hloc + 0.7 * hSpark);

  float rimBoost = 1.0 + 0.26 * exp(min(edgeSD, 0.0) / 0.14);
  vec3 light = (haze + dots) * rimBoost * uAppear;
  outColor = vec4(ENC(light), 1.0);
}`
  );
}

function makeFsBlur(pre: string): string {
  return (
    pre +
    `
uniform sampler2D uTex;
uniform vec2  uSize;
uniform vec2  uDir;
uniform float uLod;
void main(){
  vec2 uv = gl_FragCoord.xy / uSize;
  vec3 s = DEC(textureLod(uTex, uv, uLod).rgb) * 0.2270270270;
  float w[4] = float[4](0.1945945946, 0.1216216216, 0.0540540541, 0.0162162162);
  for (int i = 1; i <= 4; i++){
    vec2 o = uDir * float(i);
    s += (DEC(textureLod(uTex, uv + o, uLod).rgb) + DEC(textureLod(uTex, uv - o, uLod).rgb)) * w[i-1];
  }
  outColor = vec4(ENC(s), 1.0);
}`
  );
}

function makeFsComp(pre: string): string {
  return (
    pre +
    `
uniform sampler2D uScene;
uniform sampler2D uB1;
uniform sampler2D uB2;
uniform sampler2D uImg;
uniform vec2  uRes;
uniform vec2  uImgScale;
uniform float uHasImg;
uniform float uReveal;
uniform float uFinal;
uniform float uAppear;
uniform float uTime;
uniform float uExposure;
uniform float uBloom1;
uniform float uBloom2;

vec3 s2l(vec3 c){ return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 l2s(vec3 c){ c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0/2.4)) - 0.055, step(0.0031308, c)); }

float revealLocal(vec2 pc){
  if (uHasImg < 0.5) return 0.0;
  float d01 = clamp(dot(pc, vec2(0.7071, -0.7071)) * 0.40 + 0.5, 0.0, 1.0);
  d01 += (vn(pc * 3.0) - 0.5) * 0.14;
  float front = uReveal * 1.66 - 0.32;
  float l = clamp((front - d01) / 0.32, 0.0, 1.0);
  return l * l * (3.0 - 2.0 * l);
}

void main(){
  vec2 frag = gl_FragCoord.xy;
  vec2 uv = frag / uRes;
  vec2 hr = 0.5 * uRes;
  float maxHalf = max(hr.x, hr.y);
  vec2 pc = ((frag - hr) / maxHalf) / S_;

  vec3 cardLin = vec3(0.0115);

  vec3 sc = DEC(texture(uScene, uv).rgb);
  vec3 b1 = DEC(texture(uB1, uv).rgb);
  vec3 b2 = DEC(texture(uB2, uv).rgb);
  vec3 light = (sc + b1 * uBloom1 + b2 * uBloom2) * uAppear;

  float loc = revealLocal(pc);
  float behindWave = smoothstep(0.32, 1.0, loc);
  float spark = 4.0 * loc * (1.0 - loc);
  float imgBlend = (uHasImg > 0.5) ? max(behindWave * 0.96, uFinal) : 0.0;

  vec3 baseCol = cardLin + light * (1.0 - imgBlend * 0.88) * (1.0 - uFinal);

  if (uHasImg > 0.5 && imgBlend > 0.0){
    vec2 iuv = clamp((uv - 0.5) * uImgScale + 0.5, 0.0, 1.0);
    vec3 im = s2l(texture(uImg, iuv).rgb);
    baseCol = mix(baseCol, im, imgBlend);
    baseCol += light * spark * 0.55 * (1.0 - uFinal);
  }

  baseCol *= mix(uExposure, 1.0, imgBlend);
  vec3 toned = mix(baseCol * (1.0 + baseCol / 2.25) / (1.0 + baseCol), baseCol, imgBlend);
  vec3 o = l2s(toned);
  o += (h21(frag * 0.73 + fract(uTime) * 57.0) - 0.5) * (1.2 / 255.0) * (1.0 - uFinal);
  outColor = vec4(o, 1.0);
}`
  );
}

interface RT {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  w: number;
  h: number;
  ok: boolean;
}

interface Prog {
  p: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

const easeQuint = (x: number) => x * x * x * (x * (x * 6 - 15) + 10);
const easeWave = (x: number) => {
  const c = Math.max(0, Math.min(1, x));
  const cubic = 1 - Math.pow(1 - c, 2.4);
  return cubic * 0.45 + easeQuint(c) * 0.55;
};

function HalftoneShaderCanvas({
  stageRef,
  src,
  shouldReveal,
  hasError,
  fadingOut,
  onNaturalSize,
  onRevealComplete,
}: {
  stageRef: React.RefObject<HTMLDivElement | null>;
  src?: string | null;
  shouldReveal: boolean;
  hasError: boolean;
  fadingOut: boolean;
  onNaturalSize: (w: number, h: number) => void;
  onRevealComplete: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [glFailed, setGlFailed] = useState(false);

  const revealTriggeredRef = useRef(false);
  const loadedSrcRef = useRef<string | null>(null);
  const revealCompleteRef = useRef(onRevealComplete);
  revealCompleteRef.current = onRevealComplete;
  const onNatRef = useRef(onNaturalSize);
  onNatRef.current = onNaturalSize;

  const glCtrlRef = useRef<{
    loadSrc: (imageSrc: string) => void;
    triggerError: () => void;
  } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;

    const gl = canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    if (!gl) {
      setGlFailed(true);
      return;
    }

    gl.getExtension('EXT_color_buffer_float');
    gl.getExtension('EXT_color_buffer_half_float');
    gl.getExtension('OES_texture_float_linear');

    const rtsToFree: RT[] = [];
    const makeRT = (w: number, h: number, hdr: boolean, mip: boolean): RT => {
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      if (hdr) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(
        gl.TEXTURE_2D,
        gl.TEXTURE_MIN_FILTER,
        mip ? gl.LINEAR_MIPMAP_NEAREST : gl.LINEAR,
      );
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fbo = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      return { tex, fbo, w, h, ok };
    };
    const freeRT = (rt: RT | null | undefined) => {
      if (!rt) return;
      gl.deleteTexture(rt.tex);
      gl.deleteFramebuffer(rt.fbo);
    };

    const probe = makeRT(4, 4, true, false);
    const HDR = probe.ok;
    freeRT(probe);
    const PRE = makePre(HDR);

    const compile = (type: number, srcStr: string): WebGLShader => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, srcStr);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(s) || 'shader compile error');
      }
      return s;
    };
    const buildProgram = (fsSrc: string): Prog => {
      const p = gl.createProgram()!;
      const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
      const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
      gl.attachShader(p, vs);
      gl.attachShader(p, fs);
      gl.linkProgram(p);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(p) || 'program link error');
      }
      const u: Record<string, WebGLUniformLocation | null> = {};
      const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) {
        const info = gl.getActiveUniform(p, i);
        if (info) u[info.name] = gl.getUniformLocation(p, info.name);
      }
      return { p, u };
    };

    let P: { field: Prog; dots: Prog; blur: Prog; comp: Prog };
    try {
      P = {
        field: buildProgram(makeFsField(PRE)),
        dots: buildProgram(makeFsDots(PRE)),
        blur: buildProgram(makeFsBlur(PRE)),
        comp: buildProgram(makeFsComp(PRE)),
      };
    } catch {
      setGlFailed(true);
      return;
    }

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const target = (rt: RT | null, w: number, h: number) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, rt ? rt.fbo : null);
      gl.viewport(0, 0, w, h);
    };
    const bindTex = (unit: number, tex: WebGLTexture) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
    };
    const draw = () => gl.drawArrays(gl.TRIANGLES, 0, 3);

    const fieldRT = makeRT(FW, FW, HDR, false);
    rtsToFree.push(fieldRT);
    const LEVELS = [1, 0.75, 0.6];
    let lvl = 0;
    let W = 8;
    let H = 8;
    let scene: RT | null = null;
    let Q1: RT | null = null;
    let Q2: RT | null = null;
    let E1: RT | null = null;
    let E2: RT | null = null;

    const buildTargets = () => {
      [scene, Q1, Q2, E1, E2].forEach(freeRT);
      scene = makeRT(W, H, HDR, true);
      const qw = Math.max(2, W >> 2);
      const qh = Math.max(2, H >> 2);
      const ew = Math.max(2, W >> 3);
      const eh = Math.max(2, H >> 3);
      Q1 = makeRT(qw, qh, HDR, false);
      Q2 = makeRT(qw, qh, HDR, false);
      E1 = makeRT(ew, eh, HDR, false);
      E2 = makeRT(ew, eh, HDR, false);
    };

    let pendingResize = true;
    let lastResizeAt = 0;
    let settleResizeTimer: number | null = null;
    const syncSizeIfNeeded = (nowMs: number, force = false) => {
      if (!pendingResize && !force) return;
      const r = stage.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2) * LEVELS[lvl];
      const nw = Math.max(8, Math.round(r.width * dpr));
      const nh = Math.max(8, Math.round(r.height * dpr));
      const diffW = Math.abs(nw - W);
      const diffH = Math.abs(nh - H);
      if (scene === null) {
        pendingResize = false;
        W = nw;
        H = nh;
        canvas.width = W;
        canvas.height = H;
        lastResizeAt = nowMs;
        buildTargets();
        return;
      }
      if (!force && diffW < 4 && diffH < 4) {
        pendingResize = false;
        return;
      }
      if (!force && nowMs - lastResizeAt < 65) {
        return;
      }
      pendingResize = false;
      if (diffW >= 2 || diffH >= 2) {
        W = nw;
        H = nh;
        canvas.width = W;
        canvas.height = H;
        lastResizeAt = nowMs;
        buildTargets();
      }
    };

    syncSizeIfNeeded(performance.now(), true);
    const ro = new ResizeObserver(() => {
      pendingResize = true;
      if (settleResizeTimer !== null) window.clearTimeout(settleResizeTimer);
      settleResizeTimer = window.setTimeout(() => {
        settleResizeTimer = null;
        pendingResize = true;
        if (!disposed) syncSizeIfNeeded(performance.now(), true);
      }, 120);
    });
    ro.observe(stage);

    const blank = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, blank);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([0, 0, 0, 255]),
    );
    let imgTex: WebGLTexture = blank;
    let hasImg = 0;
    let imgNatW = 1;
    let imgNatH = 1;
    let imgLod = 0;

    const appearT0 = performance.now();
    const rev: { v: number; final: number; anim: { t0: number; msWave: number; finalDelay: number; msFinal: number } | null } = {
      v: 0,
      final: 0,
      anim: null,
    };
    const fx: {
      err: number;
      flash: number;
      errAnim: { t0: number; hold: number } | null;
      flashAnim: { t0: number } | null;
    } = { err: 0, flash: 0, errAnim: null, flashAnim: null };

    let disposed = false;

    const startRevealAnim = () => {
      if (disposed || revealTriggeredRef.current) return;
      revealTriggeredRef.current = true;
      const now = performance.now();
      fx.flashAnim = { t0: now };
      rev.v = 0;
      rev.final = 0;
      const nonSquare = Math.abs(imgNatW / Math.max(1, imgNatH) - 1) > 0.12;
      rev.anim = { t0: now + (nonSquare ? 180 : 70), msWave: 2200, finalDelay: 1120, msFinal: 1150 };
    };

    const loadSrc = (imageSrc: string) => {
      if (disposed || loadedSrcRef.current === imageSrc) return;
      loadedSrcRef.current = imageSrc;
      const im = new Image();
      im.crossOrigin = 'anonymous';
      im.onload = () => {
        if (disposed) return;
        const tex = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        if (imgTex !== blank) gl.deleteTexture(imgTex);
        imgTex = tex;
        hasImg = 1;
        imgNatW = Math.max(1, im.naturalWidth);
        imgNatH = Math.max(1, im.naturalHeight);
        onNatRef.current(imgNatW, imgNatH);
        const texelsPerCell = 0.0149 * Math.min(imgNatW, imgNatH);
        imgLod = Math.max(0, Math.log2(Math.max(1, texelsPerCell)));
        startRevealAnim();
      };
      im.onerror = () => {
        if (!disposed) {
          fx.errAnim = { t0: performance.now(), hold: 1600 };
        }
      };
      im.src = imageSrc;
    };

    glCtrlRef.current = {
      loadSrc,
      triggerError: () => {
        fx.errAnim = { t0: performance.now(), hold: 1600 };
      },
    };

    if (shouldReveal && src) {
      loadSrc(src);
    }

    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    let rafId = 0;
    let last = performance.now();
    let ema = 16.7;
    let slow = 0;
    let warm = 0;
    let completedNotified = false;

    const frame = (now: number) => {
      if (disposed) return;
      rafId = window.requestAnimationFrame(frame);
      if (document.hidden) {
        last = now;
        return;
      }
      const raw = now - last;
      last = now;

      if (raw < 3000) {
        if (warm < 20) warm++;
        else {
          ema = ema * 0.9 + raw * 0.1;
          slow = ema > 28 ? slow + 1 : 0;
          if (slow > 20 && lvl < LEVELS.length - 1) {
            lvl++;
            slow = 0;
            warm = 0;
            ema = 16.7;
            pendingResize = true;
          }
        }
      }

      syncSizeIfNeeded(now);

      const ea = fx.errAnim;
      if (ea) {
        const t = now - ea.t0;
        if (t < 250) fx.err = easeQuint(t / 250);
        else if (t < 250 + ea.hold) fx.err = 1;
        else if (t < 250 + ea.hold + 900) fx.err = 1 - easeQuint((t - 250 - ea.hold) / 900);
        else {
          fx.err = 0;
          fx.errAnim = null;
        }
      }
      const fa = fx.flashAnim;
      if (fa) {
        const t = now - fa.t0;
        if (t < 220) fx.flash = easeQuint(t / 220) * 0.48;
        else if (t < 220 + 950) fx.flash = (1 - easeQuint((t - 220) / 950)) * 0.48;
        else {
          fx.flash = 0;
          fx.flashAnim = null;
        }
      }

      const appear = easeQuint(Math.min(1, Math.max(0, (now - appearT0) / 700)));

      if (rev.anim) {
        const a = rev.anim;
        if (now >= a.t0) {
          const elapsed = now - a.t0;
          const eWave = Math.min(1, elapsed / a.msWave);
          rev.v = easeWave(eWave);
          if (elapsed >= a.finalDelay) {
            const eFinal = Math.min(1, (elapsed - a.finalDelay) / a.msFinal);
            rev.final = easeQuint(eFinal);
            if (eWave >= 1 && eFinal >= 1) {
              rev.anim = null;
              if (!completedNotified) {
                completedNotified = true;
                revealCompleteRef.current();
              }
            }
          }
        }
      }

      const time = ((now - GLOBAL_HALFTONE_EPOCH) / 1000) * (reduced ? 0.35 : 1);
      const theta = (TAU * (((time % TL) + TL) % TL)) / TL;

      const canvasAspect = W / Math.max(1, H);
      const imgAspect = imgNatW / Math.max(1, imgNatH);
      const coverScale: [number, number] =
        hasImg > 0.5
          ? canvasAspect < imgAspect
            ? [canvasAspect / imgAspect, 1.0]
            : [1.0, imgAspect / canvasAspect]
          : [1.0, 1.0];

      if (!scene || !Q1 || !Q2 || !E1 || !E2) return;

      gl.useProgram(P.field.p);
      target(fieldRT, FW, FW);
      gl.uniform1f(P.field.u.uTheta, theta);
      gl.uniform2f(P.field.u.uFRes, FW, FW);
      gl.uniform3f(P.field.u.uHue, DEF_HUES[0], DEF_HUES[1], DEF_HUES[2]);
      gl.uniform1f(P.field.u.uErr, fx.err);
      gl.uniform1f(P.field.u.uFlash, fx.flash);
      draw();

      gl.useProgram(P.dots.p);
      target(scene, W, H);
      bindTex(0, fieldRT.tex);
      gl.uniform1i(P.dots.u.uField, 0);
      bindTex(1, imgTex);
      gl.uniform1i(P.dots.u.uImg, 1);
      gl.uniform2f(P.dots.u.uRes, W, H);
      gl.uniform2f(P.dots.u.uImgScale, coverScale[0], coverScale[1]);
      gl.uniform1f(P.dots.u.uImgLod, imgLod);
      gl.uniform1f(P.dots.u.uTheta, theta);
      gl.uniform1f(P.dots.u.uReveal, rev.v);
      gl.uniform1f(P.dots.u.uHasImg, hasImg);
      gl.uniform1f(P.dots.u.uAppear, appear);
      gl.uniform1f(P.dots.u.uDotAmp, CFG.dotAmp);
      gl.uniform1f(P.dots.u.uHaze, CFG.haze);
      draw();
      bindTex(0, scene.tex);
      gl.generateMipmap(gl.TEXTURE_2D);

      gl.useProgram(P.blur.p);
      const blur = (srcRt: RT, dstRt: RT, lod: number, dx: number, dy: number) => {
        target(dstRt, dstRt.w, dstRt.h);
        bindTex(0, srcRt.tex);
        gl.uniform1i(P.blur.u.uTex, 0);
        gl.uniform2f(P.blur.u.uSize, dstRt.w, dstRt.h);
        gl.uniform2f(P.blur.u.uDir, dx, dy);
        gl.uniform1f(P.blur.u.uLod, lod);
        draw();
      };
      const sq = 1.7 * 4;
      blur(scene, Q1, 2, sq / W, 0);
      blur(Q1, Q2, 0, 0, 1.7 / Q1.h);
      blur(Q2, E1, 0, 2.2 / Q2.w, 0);
      blur(E1, E2, 0, 0, 2.2 / E1.h);
      blur(E2, E1, 0, 2.2 / E2.w, 0);
      blur(E1, E2, 0, 0, 2.2 / E1.h);

      gl.useProgram(P.comp.p);
      target(null, W, H);
      bindTex(0, scene.tex);
      gl.uniform1i(P.comp.u.uScene, 0);
      bindTex(1, Q2.tex);
      gl.uniform1i(P.comp.u.uB1, 1);
      bindTex(2, E2.tex);
      gl.uniform1i(P.comp.u.uB2, 2);
      bindTex(3, imgTex);
      gl.uniform1i(P.comp.u.uImg, 3);
      gl.uniform2f(P.comp.u.uRes, W, H);
      gl.uniform2f(P.comp.u.uImgScale, coverScale[0], coverScale[1]);
      gl.uniform1f(P.comp.u.uHasImg, hasImg);
      gl.uniform1f(P.comp.u.uReveal, rev.v);
      gl.uniform1f(P.comp.u.uFinal, rev.final);
      gl.uniform1f(P.comp.u.uAppear, appear);
      gl.uniform1f(P.comp.u.uTime, time);
      gl.uniform1f(P.comp.u.uExposure, CFG.exposure);
      gl.uniform1f(P.comp.u.uBloom1, CFG.bloom1);
      gl.uniform1f(P.comp.u.uBloom2, CFG.bloom2);
      draw();
    };

    rafId = window.requestAnimationFrame(frame);

    return () => {
      disposed = true;
      glCtrlRef.current = null;
      window.cancelAnimationFrame(rafId);
      if (settleResizeTimer !== null) window.clearTimeout(settleResizeTimer);
      ro.disconnect();
      [scene, Q1, Q2, E1, E2, ...rtsToFree].forEach(freeRT);
      if (imgTex !== blank) gl.deleteTexture(imgTex);
      gl.deleteTexture(blank);
      gl.deleteBuffer(vbo);
      gl.deleteVertexArray(vao);
      Object.values(P).forEach((pr) => gl.deleteProgram(pr.p));
      try {
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {}
    };
  }, [stageRef]);

  useEffect(() => {
    if (shouldReveal && src) {
      glCtrlRef.current?.loadSrc(src);
    }
  }, [shouldReveal, src]);

  useEffect(() => {
    if (hasError) {
      glCtrlRef.current?.triggerError();
    }
  }, [hasError]);

  if (glFailed) {
    return <div className="devx-halftone-fallback" />;
  }

  return <canvas ref={canvasRef} className={`devx-halftone-canvas${fadingOut ? ' is-fading' : ''}`} />;
}

export function HalftoneImageCard({
  src,
  status,
  width,
  height,
  aspectRatioHint,
  caption,
  model,
  error,
  playReveal = false,
  retrying = false,
  onRetry,
  onZoom,
  onDownload,
  onRevealSettled,
  fileName,
}: HalftoneImageCardProps & { onRevealSettled?: () => void }) {
  const lang = useAppLang();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [wrapWidth, setWrapWidth] = useState<number>(520);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      if (w > 0) setWrapWidth(w);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [natSize, setNatSize] = useState<{ w: number; h: number } | null>(
    width && height && width > 0 && height > 0 ? { w: width, h: height } : null,
  );
  const [shaderDone, setShaderDone] = useState<boolean>(!playReveal && status === 'done');
  const [imgLoaded, setImgLoaded] = useState<boolean>(false);
  const [canvasFading, setCanvasFading] = useState<boolean>(false);
  const [revealFinished, setRevealFinished] = useState<boolean>(!playReveal && status === 'done');
  const [entered, setEntered] = useState<boolean>(!playReveal && status === 'done');
  const settledRef = useRef(onRevealSettled);
  settledRef.current = onRevealSettled;

  useEffect(() => {
    if (entered) return;
    let raf1 = 0;
    let raf2 = 0;
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => setEntered(true));
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
    };
  }, [entered]);

  useEffect(() => {
    if (status === 'done' && !playReveal) {
      setShaderDone(true);
      setCanvasFading(false);
      setRevealFinished(true);
      setEntered(true);
    } else if ((status === 'generating' || status === 'loading') && playReveal) {
      setShaderDone(false);
      setCanvasFading(false);
      setRevealFinished(false);
    }
  }, [status, playReveal]);

  useEffect(() => {
    if (!shaderDone || !imgLoaded || revealFinished) return;
    setCanvasFading(true);
    const t = window.setTimeout(() => {
      setRevealFinished(true);
      settledRef.current?.();
    }, 360);
    return () => window.clearTimeout(t);
  }, [shaderDone, imgLoaded, revealFinished]);

  const parsedRatio = React.useMemo(() => {
    if (natSize && natSize.w > 0 && natSize.h > 0) {
      return natSize.w / natSize.h;
    }
    if (aspectRatioHint && /^\d+:\d+$/.test(aspectRatioHint.trim())) {
      const [rw, rh] = aspectRatioHint.split(':').map(Number);
      if (rw > 0 && rh > 0) return rw / rh;
    }
    return 1;
  }, [natSize, aspectRatioHint]);

  const showShader =
    !revealFinished &&
    (status === 'generating' || status === 'loading' || status === 'revealing' || playReveal);

  const stageAspect =
    status === 'generating' || status === 'loading' ? 1 : Math.max(0.45, Math.min(2.2, parsedRatio));

  const stageWidthPx =
    stageAspect >= 1
      ? Math.min(520, Math.round(410 * Math.sqrt(stageAspect)))
      : Math.max(300, Math.round(400 * Math.sqrt(stageAspect)));

  const targetW = Math.max(220, Math.min(wrapWidth, stageWidthPx));
  const targetH = Math.max(160, Math.min(580, Math.round(targetW / stageAspect)));

  const handleDownloadClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!src) return;
    if (onDownload) {
      onDownload(src, fileName);
      return;
    }
    const a = document.createElement('a');
    a.href = src;
    a.download = fileName || `generated-image-${Date.now()}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  if (status === 'pending_download') {
    return (
      <div className="devx-halftone-wrap">
        <div className="devx-halftone-status-row">
          <IconCloudDownload size={15} stroke={1.8} />
          <span>{tr(lang, 'Изображение готово — ожидание загрузки')}</span>
        </div>
        <div className="devx-halftone-pending-box">
          <div className="devx-halftone-pending-title">
            {tr(lang, 'Соединение прервалось после генерации изображения')}
          </div>
          <div className="devx-halftone-pending-sub">
            {error ||
              tr(
                lang,
                'Картинка уже создана провайдером и сохранена для повторной загрузки без повторного списания.',
              )}
          </div>
          {onRetry && (
            <button
              type="button"
              className="devx-pill-btn devx-halftone-retry-btn"
              onClick={onRetry}
              disabled={retrying}
            >
              <IconRefresh size={14} stroke={1.8} className={retrying ? 'devx-spin' : ''} />
              <span>{retrying ? tr(lang, 'Загружаю…') : tr(lang, 'Повторить загрузку')}</span>
            </button>
          )}
        </div>
        {model && <div className="devx-session-meta">{model}</div>}
      </div>
    );
  }

  if (status === 'error' && !src) {
    return (
      <div className="devx-halftone-wrap">
        <div className="devx-halftone-pending-box is-error">
          <div className="devx-halftone-pending-title">
            <IconAlertTriangle size={15} stroke={1.8} />
            <span>{tr(lang, 'Не удалось создать изображение')}</span>
          </div>
          {error && <div className="devx-halftone-pending-sub">{error}</div>}
          {onRetry && (
            <button
              type="button"
              className="devx-pill-btn devx-halftone-retry-btn"
              onClick={onRetry}
              disabled={retrying}
            >
              <IconRefresh size={14} stroke={1.8} className={retrying ? 'devx-spin' : ''} />
              <span>{tr(lang, 'Повторить')}</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div ref={wrapRef} className="devx-halftone-wrap">
      <div className={`devx-halftone-entrance${entered ? ' is-open' : ''}`}>
        <div className="devx-halftone-entrance-inner">
          <div
            ref={stageRef}
            className={`devx-halftone-stage ${revealFinished && src ? 'is-ready' : ''}`}
            style={{
              width: `${targetW}px`,
              height: `${targetH}px`,
            }}
            onClick={() => {
              if (revealFinished && src && onZoom) onZoom(src);
            }}
          >
            {src && (
              <img
                src={src}
                alt={caption || model || tr(lang, 'Сгенерированное изображение')}
                className={`devx-halftone-img ${imgLoaded || revealFinished || !showShader ? 'is-visible' : ''}`}
                onLoad={(e) => {
                  const el = e.currentTarget;
                  if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                    setNatSize((prev) =>
                      prev && prev.w === el.naturalWidth && prev.h === el.naturalHeight
                        ? prev
                        : { w: el.naturalWidth, h: el.naturalHeight },
                    );
                  }
                  setImgLoaded(true);
                }}
              />
            )}

            {showShader && (
              <HalftoneShaderCanvas
                stageRef={stageRef}
                src={src}
                shouldReveal={Boolean(playReveal && src)}
                hasError={status === 'error'}
                fadingOut={canvasFading}
                onNaturalSize={(w, h) => setNatSize({ w, h })}
                onRevealComplete={() => setShaderDone(true)}
              />
            )}

            {revealFinished && src && (
              <div className="devx-halftone-actions">
                {onZoom && (
                  <button
                    type="button"
                    className="devx-halftone-action-btn"
                    title={tr(lang, 'Открыть')}
                    onClick={(e) => {
                      e.stopPropagation();
                      onZoom(src);
                    }}
                  >
                    <IconMaximize size={15} stroke={1.8} />
                  </button>
                )}
                <button
                  type="button"
                  className="devx-halftone-action-btn"
                  title={tr(lang, 'Скачать')}
                  onClick={handleDownloadClick}
                >
                  <IconDownload size={15} stroke={1.8} />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {(caption || model) && revealFinished && (
        <div className="devx-session-meta devx-halftone-meta" style={{ marginTop: 6 }}>
          {caption || model}
        </div>
      )}
    </div>
  );
}
