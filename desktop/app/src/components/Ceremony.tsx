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
  return (
    <div className={`devx-splash-screen ${leaving ? 'leaving' : ''}`} aria-hidden={leaving}>
      <div className="devx-splash-center">
        <div className="devx-splash-lockup" aria-label="devx">
          <span className="devx-splash-mark-wrap" aria-hidden="true">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="16.5 16.5 75 75"
              width={76}
              height={76}
              className="devx-splash-mark"
              aria-hidden="true"
            >
              <defs>
                <clipPath id="devx-splash-tile-clip">
                  <rect x="18" y="18" width="72" height="72" rx="16" ry="16" />
                </clipPath>
                <linearGradient id="devx-splash-tile-fill" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="rgba(44, 38, 32, 0.94)" />
                  <stop offset="100%" stopColor="rgba(12, 11, 10, 0.96)" />
                </linearGradient>
                <linearGradient id="devx-splash-sheen-grad" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="rgba(255, 248, 238, 0)" />
                  <stop offset="45%" stopColor="rgba(255, 248, 238, 0.24)" />
                  <stop offset="68%" stopColor="rgba(216, 199, 174, 0.14)" />
                  <stop offset="100%" stopColor="rgba(216, 199, 174, 0)" />
                </linearGradient>
              </defs>
              <rect
                x="18"
                y="18"
                width="72"
                height="72"
                rx="16"
                ry="16"
                fill="url(#devx-splash-tile-fill)"
                className="devx-splash-fill"
              />
              <g clipPath="url(#devx-splash-tile-clip)">
                <rect
                  x="-38"
                  y="4"
                  width="34"
                  height="104"
                  fill="url(#devx-splash-sheen-grad)"
                  className="devx-splash-sheen"
                />
              </g>
              <rect
                x="18"
                y="18"
                width="72"
                height="72"
                rx="16"
                ry="16"
                fill="none"
                pathLength={100}
                className="devx-splash-frame-trace"
              />
              <rect
                x="18"
                y="18"
                width="72"
                height="72"
                rx="16"
                ry="16"
                fill="none"
                pathLength={100}
                className="devx-splash-frame-glint"
              />
              <g transform="translate(7.33 11.92) scale(0.3394)" fill="none">
                <path
                  className="devx-splash-d-bowl"
                  d="M141.5,144.5 A38.5,38.5 0 1 1 64.5,144.5 A38.5,38.5 0 1 1 141.5,144.5 Z"
                  strokeWidth="16"
                  strokeLinejoin="round"
                />
                <path
                  className="devx-splash-d-stem"
                  d="M141.5,65 L141.5,183"
                  strokeWidth="16"
                  strokeLinecap="round"
                />
                <path
                  className="devx-splash-x-1"
                  d="M170,141 L212,183"
                  strokeWidth="15"
                  strokeLinecap="round"
                />
                <path
                  className="devx-splash-x-2"
                  d="M212,141 L170,183"
                  strokeWidth="15"
                  strokeLinecap="round"
                />
              </g>
            </svg>
          </span>
          <span className="devx-splash-wordmark">devx</span>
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
