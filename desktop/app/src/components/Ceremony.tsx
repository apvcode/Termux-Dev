import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { IconArrowRight } from '@tabler/icons-react';
import { LangId } from '../i18n';
import { OrbKind, resolveActiveOrbKind, useOrbPrefs } from '../lib/orbPrefs';
import { ThinkingOrb } from './ThinkingOrb';

export interface CeremonyStrings {
  welcomeQuestion: string;
  welcomeSub: string;
  welcomeHint: string;
  welcomeContinue: string;
  welcomeGreeting: string;
  greetMorning: (name: string) => string;
  greetDay: (name: string) => string;
  greetEvening: (name: string) => string;
  greetNight: (name: string) => string;
  greetings: Array<(name: string) => string>;
  agentTitle: (name: string) => string;
}

const CEREMONY_TEXT: Record<LangId, CeremonyStrings> = {
  ru: {
    welcomeQuestion: 'Как вас зовут?',
    welcomeSub: 'Просто имя. Я запомню его, чтобы общаться по-человечески.',
    welcomeHint: 'Ваше имя',
    welcomeContinue: 'Продолжить',
    welcomeGreeting: 'Приятно познакомиться,',
    greetMorning: (n) => (n ? `Доброе утро, ${n}` : 'Доброе утро'),
    greetDay: (n) => (n ? `Добрый день, ${n}` : 'Добрый день'),
    greetEvening: (n) => (n ? `Добрый вечер, ${n}` : 'Добрый вечер'),
    greetNight: (n) => (n ? `Не спится, ${n}?` : 'Не спится?'),
    greetings: [
      (n) => (n ? `Привет, ${n}` : 'Привет'),
      () => 'Что на уме?',
      (n) => (n ? `Чем помочь, ${n}?` : 'Чем помочь?'),
      () => 'С чего начнём?',
      (n) => (n ? `Слушаю тебя, ${n}` : 'Слушаю тебя'),
      () => 'Спроси что угодно',
      () => 'Что сегодня делаем?',
      (n) => (n ? `Есть идея, ${n}?` : 'Есть идея?'),
      () => 'Давай подумаем вместе',
      () => 'Чем займёмся сегодня?',
    ],
    agentTitle: (n) => (n ? `С чего начнём, ${n}?` : 'С чего начнём?'),
  },
  en: {
    welcomeQuestion: 'What should I call you?',
    welcomeSub: "Just a name. I'll remember it so we can talk like people.",
    welcomeHint: 'Your name',
    welcomeContinue: 'Continue',
    welcomeGreeting: 'Nice to meet you,',
    greetMorning: (n) => (n ? `Good morning, ${n}` : 'Good morning'),
    greetDay: (n) => (n ? `Good afternoon, ${n}` : 'Good afternoon'),
    greetEvening: (n) => (n ? `Good evening, ${n}` : 'Good evening'),
    greetNight: (n) => (n ? `Still up, ${n}?` : 'Still up?'),
    greetings: [
      (n) => (n ? `Hello, ${n}` : 'Hello'),
      () => 'What is on your mind?',
      (n) => (n ? `How can I help, ${n}?` : 'How can I help?'),
      () => 'Where shall we begin?',
      (n) => (n ? `I am listening, ${n}` : 'I am listening'),
      () => 'Ask me anything',
      () => 'What shall we make today?',
      (n) => (n ? `Got an idea, ${n}?` : 'Got an idea?'),
      () => 'Let us think it through',
      () => 'What needs doing?',
    ],
    agentTitle: (n) => (n ? `Where shall we start, ${n}?` : 'Where shall we start?'),
  },
  uk: {
    welcomeQuestion: 'Як мені вас називати?',
    welcomeSub: "Просто ім'я. Я його запам'ятаю, щоб ми спілкувалися по-людськи.",
    welcomeHint: "Ваше ім'я",
    welcomeContinue: 'Продовжити',
    welcomeGreeting: 'Приємно познайомитися,',
    greetMorning: (n) => (n ? `Доброго ранку, ${n}` : 'Доброго ранку'),
    greetDay: (n) => (n ? `Добрий день, ${n}` : 'Добрий день'),
    greetEvening: (n) => (n ? `Добрий вечір, ${n}` : 'Добрий вечір'),
    greetNight: (n) => (n ? `Не спиться, ${n}?` : 'Не спиться?'),
    greetings: [
      (n) => (n ? `Привіт, ${n}` : 'Привіт'),
      () => 'Що на думці?',
      (n) => (n ? `Чим допомогти, ${n}?` : 'Чим допомогти?'),
      () => 'З чого почнемо?',
      () => 'Запитай про що завгодно',
    ],
    agentTitle: (n) => (n ? `З чого почнемо, ${n}?` : 'З чого почнемо?'),
  },
  de: {
    welcomeQuestion: 'Wie soll ich dich nennen?',
    welcomeSub: 'Nur ein Name. Ich merke ihn mir, damit wir wie Menschen reden können.',
    welcomeHint: 'Dein Name',
    welcomeContinue: 'Weiter',
    welcomeGreeting: 'Schön, dich kennenzulernen,',
    greetMorning: (n) => (n ? `Guten Morgen, ${n}` : 'Guten Morgen'),
    greetDay: (n) => (n ? `Guten Tag, ${n}` : 'Guten Tag'),
    greetEvening: (n) => (n ? `Guten Abend, ${n}` : 'Guten Abend'),
    greetNight: (n) => (n ? `Noch wach, ${n}?` : 'Noch wach?'),
    greetings: [
      (n) => (n ? `Hallo, ${n}` : 'Hallo'),
      () => 'Was beschäftigt dich?',
      (n) => (n ? `Wie kann ich helfen, ${n}?` : 'Wie kann ich helfen?'),
      () => 'Wo fangen wir an?',
    ],
    agentTitle: (n) => (n ? `Wo fangen wir an, ${n}?` : 'Wo fangen wir an?'),
  },
  es: {
    welcomeQuestion: '¿Cómo debo llamarte?',
    welcomeSub: 'Solo un nombre. Lo recordaré para que hablemos como personas.',
    welcomeHint: 'Tu nombre',
    welcomeContinue: 'Continuar',
    welcomeGreeting: 'Encantado de conocerte,',
    greetMorning: (n) => (n ? `Buenos días, ${n}` : 'Buenos días'),
    greetDay: (n) => (n ? `Buenas tardes, ${n}` : 'Buenas tardes'),
    greetEvening: (n) => (n ? `Buenas noches, ${n}` : 'Buenas noches'),
    greetNight: (n) => (n ? `¿Sigues despierto, ${n}?` : '¿Sigues despierto?'),
    greetings: [
      (n) => (n ? `Hola, ${n}` : 'Hola'),
      () => '¿Qué tienes en mente?',
      (n) => (n ? `¿En qué puedo ayudarte, ${n}?` : '¿En qué puedo ayudarte?'),
      () => '¿Por dónde empezamos?',
    ],
    agentTitle: (n) => (n ? `¿Por dónde empezamos, ${n}?` : '¿Por dónde empezamos?'),
  },
  fr: {
    welcomeQuestion: 'Comment dois-je vous appeler ?',
    welcomeSub: "Juste un nom. Je m'en souviendrai pour que nous puissions parler comme des gens.",
    welcomeHint: 'Votre nom',
    welcomeContinue: 'Continuer',
    welcomeGreeting: 'Ravi de vous rencontrer,',
    greetMorning: (n) => (n ? `Bonjour, ${n}` : 'Bonjour'),
    greetDay: (n) => (n ? `Bon après-midi, ${n}` : 'Bon après-midi'),
    greetEvening: (n) => (n ? `Bonsoir, ${n}` : 'Bonsoir'),
    greetNight: (n) => (n ? `Toujours éveillé, ${n} ?` : 'Toujours éveillé ?'),
    greetings: [
      (n) => (n ? `Salut, ${n}` : 'Salut'),
      () => "Qu'avez-vous en tête ?",
      (n) => (n ? `Comment puis-je aider, ${n} ?` : 'Comment puis-je aider ?'),
      () => 'Par où commençons-nous ?',
    ],
    agentTitle: (n) => (n ? `Par où commençons-nous, ${n} ?` : 'Par où commençons-nous ?'),
  },
  pt: {
    welcomeQuestion: 'Como devo chamar você?',
    welcomeSub: 'Só um nome. Vou lembrar dele para conversarmos como pessoas.',
    welcomeHint: 'Seu nome',
    welcomeContinue: 'Continuar',
    welcomeGreeting: 'Prazer em conhecer você,',
    greetMorning: (n) => (n ? `Bom dia, ${n}` : 'Bom dia'),
    greetDay: (n) => (n ? `Boa tarde, ${n}` : 'Boa tarde'),
    greetEvening: (n) => (n ? `Boa noite, ${n}` : 'Boa noite'),
    greetNight: (n) => (n ? `Ainda acordado, ${n}?` : 'Ainda acordado?'),
    greetings: [
      (n) => (n ? `Olá, ${n}` : 'Olá'),
      () => 'O que está pensando?',
      (n) => (n ? `Como posso ajudar, ${n}?` : 'Como posso ajudar?'),
      () => 'Por onde começamos?',
    ],
    agentTitle: (n) => (n ? `Por onde começamos, ${n}?` : 'Por onde começamos?'),
  },
  zh: {
    welcomeQuestion: '我该怎么称呼你？',
    welcomeSub: '只需一个名字。我会记住它，这样我们就能像人一样交谈。',
    welcomeHint: '你的名字',
    welcomeContinue: '继续',
    welcomeGreeting: '很高兴认识你，',
    greetMorning: (n) => (n ? `早上好，${n}` : '早上好'),
    greetDay: (n) => (n ? `下午好，${n}` : '下午好'),
    greetEvening: (n) => (n ? `晚上好，${n}` : '晚上好'),
    greetNight: (n) => (n ? `还没睡吗，${n}？` : '还没睡吗？'),
    greetings: [
      (n) => (n ? `你好，${n}` : '你好'),
      () => '在想些什么？',
      (n) => (n ? `有什么可以帮你的，${n}？` : '有什么可以帮你的？'),
      () => '我们从哪里开始？',
    ],
    agentTitle: (n) => (n ? `从哪里开始，${n}？` : '从哪里开始？'),
  },
  ja: {
    welcomeQuestion: '何とお呼びしましょうか?',
    welcomeSub: '名前だけで大丈夫です。覚えておくので、人どうしのように話せます。',
    welcomeHint: 'お名前',
    welcomeContinue: '続ける',
    welcomeGreeting: 'はじめまして、',
    greetMorning: (n) => (n ? `おはようございます、${n}` : 'おはようございます'),
    greetDay: (n) => (n ? `こんにちは、${n}` : 'こんにちは'),
    greetEvening: (n) => (n ? `こんばんは、${n}` : 'こんばんは'),
    greetNight: (n) => (n ? `まだ起きていますか、${n}？` : 'まだ起きていますか？'),
    greetings: [
      (n) => (n ? `こんにちは、${n}` : 'こんにちは'),
      () => '何を考えていますか？',
      (n) => (n ? `何かお手伝いできますか、${n}？` : '何かお手伝いできますか？'),
      () => 'どこから始めましょうか？',
    ],
    agentTitle: (n) => (n ? `どこから始めましょう、${n}？` : 'どこから始めましょう？'),
  },
};

export function ceremonyStringsFor(lang: LangId): CeremonyStrings {
  return CEREMONY_TEXT[lang] ?? CEREMONY_TEXT.ru;
}

const SPLASH_LETTERS = ['d', 'e', 'v', 'x'] as const;
const GOLDEN_ANGLE = 2.399963229728653;

function parseCssRgb(raw: string): [number, number, number] {
  const s = raw.trim();
  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (hexMatch) {
    const h = hexMatch[1];
    if (h.length === 3) {
      return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
    }
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const rgbMatch = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(s);
  if (rgbMatch) {
    return [Math.round(Number(rgbMatch[1])), Math.round(Number(rgbMatch[2])), Math.round(Number(rgbMatch[3]))];
  }
  return [236, 236, 236];
}

function easeOutExpo(x: number): number {
  return x >= 1 ? 1 : 1 - Math.pow(2, -10 * x);
}

/**
 * Wake-up Splash: generative HiDPI particle constellation + 3D kinetic typography.
 */
export function SplashOverlay({ leaving }: { leaving: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const leavingRef = useRef(leaving);
  leavingRef.current = leaving;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rawText = getComputedStyle(document.documentElement).getPropertyValue('--devx-text');
    const [pr, pg, pb] = parseCssRgb(rawText);
    const lum = 0.299 * pr + 0.587 * pg + 0.114 * pb;
    const [sr, sg, sb]: [number, number, number] = lum > 140 ? [186, 174, 156] : [110, 102, 92];

    const fract = (n: number) => {
      const v = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
      return v - Math.floor(v);
    };

    const particles = Array.from({ length: 56 }, (_, i) => {
      const f1 = fract(i + 1);
      const f2 = fract(i * 3.17 + 9.4);
      const f3 = fract(i * 7.13 + 2.1);
      return {
        baseAngle: i * GOLDEN_ANGLE,
        startUnit: 0.5 + 0.5 * f1, // maps to 170..340 normalized to 340
        targetR: 58 + f2 * 74, // 58..132px
        angVel: (0.14 + f3 * 0.24) * (i % 2 === 0 ? 1 : -1),
        spiralDir: i % 2 === 0 ? 1 : -1,
        size: 1.0 + f3 * 1.4, // 1.0..2.4px
        accent: i % 3 === 0,
        alphaBias: 0.58 + f1 * 0.42,
      };
    });

    const arcSpecs = [
      { r: 86, start: -0.7, dir: 1, span: 1.35, accent: false },
      { r: 114, start: 1.9, dir: -1, span: 1.05, accent: true },
      { r: 146, start: 3.8, dir: 1, span: 0.82, accent: false },
    ];

    let rafId = 0;
    const startAt = performance.now();
    let leaveStart: number | null = null;
    let w = 0;
    let h = 0;

    const syncSize = () => {
      const rect = canvas.getBoundingClientRect();
      const nextW = rect.width || window.innerWidth;
      const nextH = rect.height || window.innerHeight;
      if (nextW === w && nextH === h) return;
      w = nextW;
      h = nextH;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    syncSize();
    window.addEventListener('resize', syncSize);

    const frame = (now: number) => {
      syncSize();
      const t = now - startAt;
      if (leavingRef.current && leaveStart === null) {
        leaveStart = now;
      }

      ctx.clearRect(0, 0, w, h);

      const cx = w * 0.5;
      const cy = h * 0.5;
      const outerScale = Math.min(w, h) * 0.42;

      const fadeIn = Math.min(1, t / 180);
      const naturalFade = t > 1150 ? Math.max(0, 1 - (t - 1150) / 350) : 1;
      const leaveFade = leaveStart !== null ? Math.max(0, 1 - (now - leaveStart) / 360) : 1;
      const phaseAlpha = fadeIn * Math.min(naturalFade, leaveFade);

      if (phaseAlpha <= 0.002 && t > 300) {
        return;
      }

      // 0-720ms: Spiral Convergence + 650-1500ms: Weightless Breath & Dissolve
      const convP = Math.min(1, t / 720);
      const easedConv = easeOutExpo(convP);
      const breathP = t > 650 ? Math.min(1, (t - 650) / 850) : 0;
      const breathOffset = 24 * (1 - Math.pow(1 - breathP, 2));
      const tSec = t / 1000;

      const coords: Array<{ x: number; y: number; size: number; accent: boolean; alphaBias: number }> = [];
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        const startR = p.startUnit * outerScale;
        const r = startR + (p.targetR - startR) * easedConv + breathOffset;
        const angle = p.baseAngle + (1 - easedConv) * 1.15 * p.spiralDir + p.angVel * tSec;
        coords.push({
          x: cx + Math.cos(angle) * r,
          y: cy + Math.sin(angle) * r,
          size: p.size,
          accent: p.accent,
          alphaBias: p.alphaBias,
        });
      }

      // 0-950ms: Calligraphic Sweeping Arcs
      if (t < 950) {
        const arcP = t / 950;
        const arcEase = easeOutExpo(arcP);
        const arcFade = Math.min(1, t / 140) * Math.pow(Math.max(0, 1 - arcP), 1.45) * fadeIn * leaveFade;
        ctx.lineWidth = 0.85;
        ctx.lineCap = 'round';
        for (const arc of arcSpecs) {
          const sweep = arc.span * (1 - arcP * 0.45);
          const head = arc.start + arc.dir * arcEase * 2.1;
          const tail = head - arc.dir * sweep;
          const a0 = arc.dir > 0 ? tail : head;
          const a1 = arc.dir > 0 ? head : tail;
          const [ar, ag, ab] = arc.accent ? [sr, sg, sb] : [pr, pg, pb];
          ctx.strokeStyle = `rgba(${ar},${ag},${ab},${(arcFade * 0.34).toFixed(4)})`;
          ctx.beginPath();
          ctx.arc(cx, cy, arc.r, a0, a1);
          ctx.stroke();
        }
      }

      // Constellation hairline edges (dist < 82px)
      ctx.lineWidth = 0.7;
      for (let i = 0; i < coords.length; i++) {
        const a = coords[i];
        for (let j = i + 1; j < coords.length; j++) {
          const b = coords[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const distSq = dx * dx + dy * dy;
          if (distSq < 82 * 82) {
            const dist = Math.sqrt(distSq);
            const alpha = (1 - dist / 82) * phaseAlpha * 0.22;
            if (alpha > 0.004) {
              const [lr, lg, lb] = a.accent || b.accent ? [sr, sg, sb] : [pr, pg, pb];
              ctx.strokeStyle = `rgba(${lr},${lg},${lb},${alpha.toFixed(4)})`;
              ctx.beginPath();
              ctx.moveTo(a.x, a.y);
              ctx.lineTo(b.x, b.y);
              ctx.stroke();
            }
          }
        }
      }

      // Constellation nodes
      for (let i = 0; i < coords.length; i++) {
        const pt = coords[i];
        const [dr, dg, db] = pt.accent ? [sr, sg, sb] : [pr, pg, pb];
        const alpha = phaseAlpha * pt.alphaBias * 0.72;
        if (alpha > 0.004) {
          ctx.fillStyle = `rgba(${dr},${dg},${db},${alpha.toFixed(4)})`;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);

    return () => {
      window.removeEventListener('resize', syncSize);
      window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <div className={`devx-splash-screen ${leaving ? 'leaving' : ''}`} aria-hidden={leaving}>
      <canvas ref={canvasRef} className="devx-splash-canvas" aria-hidden="true" />
      <div className="devx-splash-center">
        <div className="devx-splash-word" aria-label="devx">
          {SPLASH_LETTERS.map((ch, i) => (
            <span
              key={ch}
              className="devx-splash-letter"
              style={{ animationDelay: `${0.26 + i * 0.06}s` }}
            >
              {ch}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Top aurora curtain matching Android's GenerationGlow:
 * Pure static multi-stop radial CSS gradients whose opacity transitions smoothly (0 redraws/frame
 * behind text, zero Wayland DMABUF tile flicker!).
 */
export const ChatAuroraGlow = memo(function ChatAuroraGlow({
  active,
  ambient = false,
  mode = 'chat',
}: {
  active: boolean;
  ambient?: boolean;
  mode?: 'chat' | 'agent';
}) {
  const level = active ? 'intense' : ambient ? 'ambient' : 'off';
  return (
    <div className={`devx-aurora-layer ${level} ${mode}`} aria-hidden="true">
      <div className="devx-aurora-bg devx-aurora-bg-chat" />
      <div className="devx-aurora-bg devx-aurora-bg-agent" />
    </div>
  );
});

/**
 * Three-dot morphing sparkle (Gemini / Android ThinkingSparkle), or Kinetic Orb when enabled.
 */
export function ThinkingSparkle({ size = 26, orbKind = 'thinking' }: { size?: number; orbKind?: OrbKind }) {
  const orbPrefs = useOrbPrefs();
  const activeOrb = resolveActiveOrbKind(orbKind, orbPrefs);
  if (activeOrb) {
    return <ThinkingOrb kind={activeOrb} size={Math.max(22, size)} gravity={orbPrefs.cursorGravity} />;
  }
  return (
    <svg
      className="devx-sparkle-svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      <g className="devx-sparkle-spin">
        <circle className="devx-sparkle-dot d1" cx="6" cy="12" r="2.1" fill="currentColor" />
        <circle className="devx-sparkle-dot d2" cx="12" cy="12" r="2.1" fill="currentColor" />
        <circle className="devx-sparkle-dot d3" cx="18" cy="12" r="2.1" fill="currentColor" />
      </g>
    </svg>
  );
}

/**
 * First-start Welcome ceremony matching Android WelcomeScreen.kt:
 * Static CSS background & glows while typing (zero continuous canvas repaints behind text),
 * single-element question fade/lift (no per-character layer churn),
 * and canvas iris hole runs ONLY after the text has faded cleanly.
 */
export function WelcomeCeremonyOverlay({
  lang,
  active,
  initialName = '',
  onBeginIris,
  onFinished,
}: {
  lang: LangId;
  active: boolean;
  initialName?: string;
  onBeginIris: (enteredName: string) => void;
  onFinished: () => void;
}) {
  const t = ceremonyStringsFor(lang);
  const [name, setName] = useState(initialName);
  const [revealed, setRevealed] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [farewellVisible, setFarewellVisible] = useState(false);
  const [farewellHiding, setFarewellHiding] = useState(false);
  const [irisOpening, setIrisOpening] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const onFinishedRef = useRef(onFinished);
  onFinishedRef.current = onFinished;
  const finishTimersRef = useRef<number[]>([]);
  const finishRafsRef = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      finishTimersRef.current.forEach((id) => window.clearTimeout(id));
      finishRafsRef.current.forEach((id) => window.cancelAnimationFrame(id));
      finishTimersRef.current = [];
      finishRafsRef.current = [];
    };
  }, []);

  useEffect(() => {
    if (!active) return;
    const rTimer = window.setTimeout(() => {
      setRevealed(true);
    }, 30);
    // Focus only after opacity transition completes so caret blink never collides with entrance
    const fTimer = window.setTimeout(() => {
      inputRef.current?.focus({ preventScroll: true });
    }, 660);
    return () => {
      window.clearTimeout(rTimer);
      window.clearTimeout(fTimer);
    };
  }, [active]);

  useEffect(() => {
    if (!irisOpening) return;
    const doneTimer = window.setTimeout(() => {
      onFinishedRef.current();
    }, 480);
    return () => window.clearTimeout(doneTimer);
  }, [irisOpening]);

  const finish = () => {
    const clean = name.trim();
    if (!clean || leaving) return;
    setLeaving(true);

    finishTimersRef.current.push(
      window.setTimeout(() => setFarewellVisible(true), 180),
      // Fade farewell text away cleanly BEFORE fading overlay out
      window.setTimeout(() => setFarewellHiding(true), 860),
      window.setTimeout(() => {
        onBeginIris(clean);
        const r1 = window.requestAnimationFrame(() => {
          const r2 = window.requestAnimationFrame(() => {
            setIrisOpening(true);
          });
          finishRafsRef.current.push(r2);
        });
        finishRafsRef.current.push(r1);
      }, 1160),
    );
  };

  const ready = name.trim().length > 0;

  return (
    <div className={`devx-welcome-overlay ${irisOpening ? 'iris-opening' : ''}`}>
      <div className={`devx-welcome-static-glow ${leaving ? 'soft' : ''}`} aria-hidden="true" />

      {active && (
        <div className="devx-welcome-frame">
          <div className={`devx-welcome-stage ${leaving ? 'faded' : ''}`}>
            <div className={`devx-welcome-brand ${revealed ? 'visible' : ''}`}>devx</div>

            <h1 className={`devx-welcome-question ${revealed ? 'visible' : ''}`}>
              {t.welcomeQuestion}
            </h1>

            <p className={`devx-welcome-sub ${revealed ? 'visible' : ''}`}>{t.welcomeSub}</p>

            <form
              className={`devx-welcome-pill ${revealed ? 'visible' : ''} ${ready ? 'ready' : ''}`}
              onSubmit={(e) => {
                e.preventDefault();
                finish();
              }}
            >
              <input
                ref={inputRef}
                type="text"
                className="devx-welcome-input"
                maxLength={32}
                placeholder={t.welcomeHint}
                value={name}
                onChange={(e) => setName(e.target.value.replace(/\r?\n/g, ''))}
                disabled={leaving}
              />
              <button
                type="submit"
                className={`devx-welcome-go ${ready ? 'visible' : ''}`}
                disabled={!ready || leaving}
                title={t.welcomeContinue}
                aria-label={t.welcomeContinue}
              >
                <IconArrowRight size={20} stroke={2.1} />
              </button>
            </form>
          </div>

          {leaving && !irisOpening && (
            <div className={`devx-welcome-farewell ${farewellVisible && !farewellHiding ? 'visible' : ''} ${farewellHiding ? 'fading' : ''}`}>
              <div className="devx-welcome-farewell-sub">{t.welcomeGreeting}</div>
              <div className="devx-welcome-farewell-name">{name.trim()}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Empty chat greeting:
 * Animates the whole phrase cleanly as one single block (no staggered multi-span WebKit layer
 * teardown blinks), memoized so typing in the composer never re-renders it.
 */
export const RotatingGreeting = memo(function RotatingGreeting({
  lang,
  name,
  mode,
  paused = false,
}: {
  lang: LangId;
  name: string;
  mode: 'chat' | 'agent';
  paused?: boolean;
}) {
  const cleanName = name && name !== 'Профиль' ? name.trim() : '';
  const t = ceremonyStringsFor(lang);

  const lines = useMemo(() => {
    if (mode === 'agent') {
      return [t.agentTitle(cleanName)];
    }
    const hour = new Date().getHours();
    const byTime =
      hour >= 5 && hour <= 11
        ? t.greetMorning(cleanName)
        : hour >= 12 && hour <= 17
          ? t.greetDay(cleanName)
          : hour >= 18 && hour <= 22
            ? t.greetEvening(cleanName)
            : t.greetNight(cleanName);

    const others = t.greetings
      .map((fn) => fn(cleanName))
      .filter((line) => line !== byTime);
    for (let i = others.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [others[i], others[j]] = [others[j], others[i]];
    }
    return [byTime, ...others];
  }, [cleanName, mode, t]);

  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<'visible' | 'exiting' | 'entering'>('visible');

  useEffect(() => {
    setIndex(0);
    setPhase('visible');
  }, [lines]);

  useEffect(() => {
    if (paused || lines.length <= 1) return;
    let swapTimer = 0;
    let raf1 = 0;
    let raf2 = 0;
    const interval = window.setInterval(() => {
      setPhase('exiting');
      swapTimer = window.setTimeout(() => {
        setIndex((i) => (i + 1) % lines.length);
        setPhase('entering');
        raf1 = window.requestAnimationFrame(() => {
          raf2 = window.requestAnimationFrame(() => {
            setPhase('visible');
          });
        });
      }, 430);
    }, 5600);
    return () => {
      window.clearInterval(interval);
      window.clearTimeout(swapTimer);
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
    };
  }, [lines, paused]);

  const line = lines[index % lines.length] ?? '';

  return (
    <h1 className="devx-greeting-stage" aria-label={line}>
      <span className={`devx-phrase-line ${phase}`}>{line}</span>
    </h1>
  );
});
