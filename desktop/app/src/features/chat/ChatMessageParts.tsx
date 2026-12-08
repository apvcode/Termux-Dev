import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  IconArrowsVertical,
  IconBolt,
  IconBrain,
  IconBulb,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconCopy,
  IconDotsVertical,
  IconExternalLink,
  IconFileText,
  IconLoader2,
  IconMinimize,
  IconMoodSmile,
  IconNotebook,
  IconRefresh,
  IconSearch,
  IconSparkles,
  IconTerminal2,
  IconTie,
  IconUserX,
  IconWorld,
  IconWorldSearch,
  IconWorldWww,
  IconX,
} from '@tabler/icons-react';
import { tr, useAppLang , trStatic} from '../../i18n';
import { ThinkingSparkle } from '../../components/Ceremony';
import { MarkdownView } from '../../components/MarkdownView';
import { ChatSource, ChatStep } from '../../stores/chatStore';
import { AndroidModal } from '../settings/SettingsPrimitives';
import { consumeSendFlight } from './composerFlight';

export type RegenerateKind =
  | 'longer'
  | 'shorter'
  | 'simpler'
  | 'formal'
  | 'casual'
  | 'no_persona'
  | 'retry';

export const REGENERATE_MODIFIERS: Record<RegenerateKind, string | null> = {
  longer: 'Ответь заметно подробнее и глубже на тот же запрос.',
  shorter: 'Ответь намного короче и только по самой сути.',
  simpler: 'Объясни намного проще, понятным языком без лишних терминов.',
  formal: 'Ответь более официально и строго по-деловому.',
  casual: 'Ответь более неформально, легко и разговорно.',
  no_persona: 'Ответь нейтрально, без применения стилевых настроек персоны.',
  retry: null,
};

export function classifyToolStep(
  rawLabel: string,
  kind?: ChatStep['kind'],
): {
  label: string;
  icon: React.ComponentType<{ size?: number; stroke?: number }>;
} {
  if (kind === 'search') return { label: 'Поиск в интернете', icon: IconWorldSearch };
  if (kind === 'read') return { label: 'Читаю сайт', icon: IconWorldWww };
  if (kind === 'memory') return { label: 'Память', icon: IconNotebook };
  if (kind === 'history') return { label: 'Ищу в чатах', icon: IconSearch };
  if (kind === 'skill') return { label: 'Читаю навык', icon: IconBolt };
  if (kind === 'mcp') return { label: 'Использую MCP-сервер', icon: IconBrain };
  if (kind === 'file') return { label: 'Смотрю файл', icon: IconFileText };
  if (kind === 'terminal') return { label: 'Терминал и Python', icon: IconTerminal2 };

  const s = rawLabel.toLowerCase();
  if (s.includes('web_search') || s.includes('поиск в интернете') || s.includes('search')) {
    return { label: 'Поиск в интернете', icon: IconWorldSearch };
  }
  if (s.includes('fetch_url') || s.includes('страниц') || s.includes('сайт') || s.includes('http')) {
    return { label: 'Читаю сайт', icon: IconWorldWww };
  }
  if (s.includes('memory') || s.includes('памят')) {
    return { label: 'Память', icon: IconNotebook };
  }
  if (s.includes('search_chats') || s.includes('чат') || s.includes('истори')) {
    return { label: 'Ищу в чатах', icon: IconSearch };
  }
  if (s.includes('skill') || s.includes('навык')) {
    return { label: 'Читаю навык', icon: IconBolt };
  }
  if (s.includes('mcp')) {
    return { label: 'Использую MCP-сервер', icon: IconBrain };
  }
  if (s.includes('file') || s.includes('файл') || s.includes('source')) {
    return { label: 'Смотрю файл', icon: IconFileText };
  }
  return { label: rawLabel || 'Работаю…', icon: IconTerminal2 };
}

const HEADLINE_FILLERS_RE =
  /^(okay|ok|alright|well|so|now|let me|let's|first|next|then|i need to|i will|i'll|хорошо|ладно|итак|ну|давай|сейчас|теперь|сначала|далее|так|посмотрим|проверим)[,:\s]+/i;

function extractThinkingHeadline(reasoning: string): string {
  const clean = reasoning.slice(-3000).trim();
  if (!clean) return trStatic('Думает…');
  const boldMatches = Array.from(clean.matchAll(/\*\*([^*\n]{3,70})\*\*/g));
  if (boldMatches.length > 0) {
    return boldMatches[boldMatches.length - 1][1].trim();
  }
  const sentences = clean
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/^[#*\-\s>]+/, '').replace(HEADLINE_FILLERS_RE, '').trim())
    .filter((s) => s.length >= 6);
  const last = sentences[sentences.length - 1];
  if (!last) return trStatic('Думает…');
  const words = last.split(/\s+/).slice(0, 5).join(' ');
  return words.length < last.length ? `${words}…` : words;
}

function extractHost(url: string, explicitHost?: string): string {
  if (explicitHost) return explicitHost;
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url;
  }
}

function useThrottledHeadline(reasoning: string, active: boolean): string {
  const candidate = useMemo(() => extractThinkingHeadline(reasoning), [reasoning]);
  const [shown, setShown] = useState(candidate);
  const lastChangedRef = useRef<number>(0);

  useEffect(() => {
    if (!active) {
      setShown(candidate);
      lastChangedRef.current = 0;
      return;
    }
    if (!reasoning.trim()) {
      setShown(candidate);
      return;
    }
    const now = performance.now();
    const elapsed = now - lastChangedRef.current;
    if (lastChangedRef.current === 0 || elapsed >= 2200) {
      setShown(candidate);
      lastChangedRef.current = now;
      return;
    }
    const timer = window.setTimeout(() => {
      setShown(candidate);
      lastChangedRef.current = performance.now();
    }, 2200 - elapsed);
    return () => window.clearTimeout(timer);
  }, [candidate, active, reasoning]);

  return shown;
}

function useHeldStep(
  steps: ChatStep[],
  reasoningLen: number,
  hasText: boolean,
  streaming: boolean,
): ChatStep | null {
  const [held, setHeld] = useState<ChatStep | null>(null);
  const heldAtRef = useRef<number>(0);
  const endedReasoningLenRef = useRef<number>(0);
  const prevStatusRef = useRef<string | null>(null);

  const running = useMemo(
    () => [...steps].reverse().find((s) => s.status === 'running') ?? null,
    [steps],
  );
  const latestDone = useMemo(
    () => (running ? running : steps.length > 0 ? steps[steps.length - 1] : null),
    [running, steps],
  );

  useEffect(() => {
    if (!streaming) {
      setHeld(null);
      prevStatusRef.current = null;
      return;
    }
    if (running) {
      if (!held || held.id !== running.id || held.status !== running.status || held.note !== running.note) {
        const now = performance.now();
        const age = now - heldAtRef.current;
        if (!held || held.id === running.id || age >= 1200) {
          setHeld(running);
          heldAtRef.current = now;
          prevStatusRef.current = running.status;
          return;
        }
        const t = window.setTimeout(() => {
          setHeld(running);
          heldAtRef.current = performance.now();
          prevStatusRef.current = running.status;
        }, 1200 - age);
        return () => window.clearTimeout(t);
      }
      return;
    }

    if (latestDone) {
      if (!held || held.id !== latestDone.id) {
        setHeld(latestDone);
        heldAtRef.current = performance.now();
        endedReasoningLenRef.current = reasoningLen;
        prevStatusRef.current = latestDone.status;
        return;
      }
      if (held.id === latestDone.id && prevStatusRef.current === 'running' && latestDone.status !== 'running') {
        setHeld(latestDone);
        endedReasoningLenRef.current = reasoningLen;
        prevStatusRef.current = latestDone.status;
      }
    }

    if (!held) return;
    if (hasText || reasoningLen > endedReasoningLenRef.current + 36) {
      const elapsed = performance.now() - heldAtRef.current;
      const wait = Math.max(0, 1400 - elapsed);
      const t = window.setTimeout(() => setHeld(null), wait);
      return () => window.clearTimeout(t);
    }

    const capLeft = Math.max(0, 5800 - (performance.now() - heldAtRef.current));
    const capTimer = window.setTimeout(() => setHeld(null), capLeft);
    return () => window.clearTimeout(capTimer);
  }, [steps, running, latestDone, held, reasoningLen, hasText, streaming]);

  return held;
}

export function SiteFavicon({
  url,
  host,
  size = 20,
}: {
  url: string;
  host?: string;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);
  const cleanHost = extractHost(url, host);

  return (
    <span
      className="devx-site-favicon"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {!failed && cleanHost ? (
        <img
          src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(cleanHost)}&sz=64`}
          alt=""
          width={Math.round(size * 0.68)}
          height={Math.round(size * 0.68)}
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        <IconWorld size={Math.round(size * 0.6)} stroke={1.75} />
      )}
    </span>
  );
}

export function FlyingUserBubble({
  isLatest,
  children,
}: {
  isLatest: boolean;
  children: React.ReactNode;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const bgRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (!isLatest || !wrapRef.current || !contentRef.current) return;
    const from = consumeSendFlight();
    if (!from) return;
    const wrap = wrapRef.current;
    const content = contentRef.current;
    const bg = bgRef.current;
    const to = wrap.getBoundingClientRect();
    const dx = from.left + Math.min(from.width * 0.35, 140) - (to.left + 18);
    const dy = from.top + (from.height - 22) * 0.5 - (to.top + 12);
    if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;

    content.animate(
      [
        {
          transform: `translate(${dx}px, ${dy}px)`,
          opacity: 0.84,
        },
        {
          transform: 'translate(0, 0)',
          opacity: 1,
        },
      ],
      { duration: 380, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'both' },
    );

    if (bg) {
      bg.animate(
        [
          { transform: 'scale(0.86, 0.72)', opacity: 0, offset: 0 },
          { transform: 'scale(0.88, 0.78)', opacity: 0.08, offset: 0.12 },
          { transform: 'scale(1, 1)', opacity: 1, offset: 0.78 },
          { transform: 'scale(1, 1)', opacity: 1, offset: 1 },
        ],
        { duration: 380, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'both' },
      );
    }
  }, [isLatest]);

  return (
    <div ref={wrapRef} className="devx-msg-user">
      <div ref={bgRef} className="devx-msg-user-bg" aria-hidden="true" />
      <div ref={contentRef} className="devx-msg-user-inner">
        {children}
      </div>
    </div>
  );
}

export function FoldedUserText({ text }: { text: string }) {
  const lang = useAppLang();
  const needsFold = text.length >= 500 || text.split('\n').length > 14;
  const [expanded, setExpanded] = useState(false);

  return (
    <div className={`devx-user-fold-wrap${needsFold && !expanded ? ' folded' : ''}`}>
      <div className="devx-user-text">{text}</div>
      {needsFold && (
        <button
          type="button"
          className="devx-fold-toggle"
          onClick={() => setExpanded((v) => !v)}
          title={expanded ? tr(lang, 'Свернуть') : tr(lang, 'Развернуть полностью')}
        >
          <IconChevronDown
            size={16}
            stroke={1.9}
            style={{
              transform: expanded ? 'rotate(180deg)' : 'rotate(0deg)',
              transition: 'transform 0.25s ease',
            }}
          />
        </button>
      )}
    </div>
  );
}

export function SitesSummaryRow({
  sources,
  onOpenSources,
  compact = false,
}: {
  sources: ChatSource[];
  onOpenSources: () => void;
  compact?: boolean;
}) {
  const lang = useAppLang();
  const uniqueShown = useMemo(() => {
    const byHost = new Map<string, ChatSource>();
    for (const src of sources) {
      const h = extractHost(src.url, src.host);
      byHost.set(h, src);
    }
    return Array.from(byHost.values()).slice(-6);
  }, [sources]);

  if (sources.length === 0) return null;

  return (
    <button
      type="button"
      className={`devx-sites-line${compact ? ' compact' : ''}`}
      onClick={onOpenSources}
    >
      <span className="devx-favicon-stack" aria-hidden="true">
        {uniqueShown.map((src, i) => (
          <span
            key={extractHost(src.url, src.host)}
            className="devx-favicon-item"
            style={{ zIndex: uniqueShown.length - i }}
          >
            <SiteFavicon url={src.url} host={src.host} size={compact ? 19 : 22} />
          </span>
        ))}
      </span>
      <span key={sources.length} className="devx-sites-count">
        {tr(lang, 'Просмотрено сайтов: {0}', sources.length)}
      </span>
      {compact && (
        <IconChevronRight size={14} stroke={1.8} style={{ color: 'var(--devx-text-disabled)' }} />
      )}
    </button>
  );
}

export function LiveAssistantStatus({
  streaming,
  hasContent,
  reasoning,
  steps,
  sources,
  onOpenThinking,
  onOpenSources,
}: {
  streaming: boolean;
  hasContent: boolean;
  reasoning: string;
  steps: ChatStep[];
  sources: ChatSource[];
  onOpenThinking: () => void;
  onOpenSources: () => void;
}) {
  const lang = useAppLang();
  const heldStep = useHeldStep(steps, reasoning.length, hasContent, streaming);
  const headline = useThrottledHeadline(reasoning, streaming);
  const hasAnyThinking = Boolean(reasoning.trim() || steps.length > 0);
  const tappable = Boolean(heldStep || hasAnyThinking || streaming);
  const activeInfo = heldStep ? classifyToolStep(heldStep.label, heldStep.kind) : null;
  const StepIcon = activeInfo?.icon;
  const statusText = activeInfo
    ? `${tr(lang, activeInfo.label)}${heldStep?.detail ? ` · ${heldStep.detail}` : ''}`
    : hasAnyThinking
      ? tr(lang, headline)
      : tr(lang, 'Думает…');
  const show = streaming && (!hasContent || Boolean(heldStep) || hasAnyThinking);
  const showSitesRow = sources.length > 0 && (heldStep !== null || !hasContent);

  return (
    <div className={`devx-live-status-wrap${show ? '' : ' collapsed'}`}>
      <div className="devx-live-status-inner">
        <button
          type="button"
          className={`devx-live-status-btn${tappable ? ' clickable' : ''}${heldStep?.status === 'running' ? ' running' : ''}`}
          onClick={tappable ? onOpenThinking : undefined}
          disabled={!tappable}
        >
          <span key={activeInfo ? `step-${heldStep?.kind || heldStep?.name}` : 'sparkle'} className="devx-live-icon-slot">
            {StepIcon ? <StepIcon size={17} stroke={1.85} /> : <ThinkingSparkle size={19} />}
          </span>
          {statusText && (
            <span key={statusText} className="devx-live-status-label">
              {statusText}
            </span>
          )}
          {tappable && (
            <IconChevronRight size={15} stroke={1.8} style={{ color: 'var(--devx-text-disabled)', flexShrink: 0 }} />
          )}
        </button>

        {showSitesRow && (
          <div className="devx-sites-line-wrap">
            <SitesSummaryRow sources={sources} onOpenSources={onOpenSources} />
          </div>
        )}
      </div>
    </div>
  );
}

export function AnimatedCopyButton({
  onCopy,
  title,
}: {
  onCopy: () => void;
  title?: string;
}) {
  const lang = useAppLang();
  const resolvedTitle = title ?? tr(lang, 'Копировать');
  const [copied, setCopied] = useState(false);

  return (
    <button
      type="button"
      className="devx-msg-act-btn"
      title={resolvedTitle}
      onClick={() => {
        onCopy();
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      }}
    >
      {copied ? (
        <IconCheck size={16} stroke={2.1} className="devx-copy-check-pop" />
      ) : (
        <IconCopy size={16} stroke={1.8} />
      )}
    </button>
  );
}

export function RegeneratePopupMenu({
  disabled,
  onPick,
}: {
  disabled: boolean;
  onPick: (kind: RegenerateKind) => void;
}) {
  const lang = useAppLang();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  const items: Array<{ id: RegenerateKind; label: string; icon: React.ReactNode }> = [
    { id: 'longer', label: tr(lang, 'Длиннее'), icon: <IconArrowsVertical size={17} stroke={1.8} /> },
    { id: 'shorter', label: tr(lang, 'Короче'), icon: <IconMinimize size={17} stroke={1.8} /> },
    { id: 'simpler', label: tr(lang, 'Проще'), icon: <IconSparkles size={17} stroke={1.8} /> },
    { id: 'formal', label: tr(lang, 'Более официально'), icon: <IconTie size={17} stroke={1.8} /> },
    { id: 'casual', label: tr(lang, 'Более неформально'), icon: <IconMoodSmile size={17} stroke={1.8} /> },
    { id: 'no_persona', label: tr(lang, 'Без персонализации'), icon: <IconUserX size={17} stroke={1.8} /> },
    { id: 'retry', label: tr(lang, 'Попробовать снова'), icon: <IconRefresh size={17} stroke={1.8} /> },
  ];

  return (
    <div ref={wrapRef} className="devx-action-menu-anchor">
      <button
        type="button"
        className="devx-msg-act-btn"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        title={tr(lang, 'Сгенерировать заново')}
      >
        <IconRefresh size={16} stroke={1.8} />
      </button>

      {open && (
        <div className="devx-action-popup">
          {items.map((it) => (
            <button
              key={it.id}
              type="button"
              className="devx-pop-menu-item"
              onClick={() => {
                setOpen(false);
                onPick(it.id);
              }}
            >
              {it.icon}
              <span>{it.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function AssistantOverflowMenu({
  hasThinking,
  hasSources,
  onOpenThinking,
  onOpenSources,
  onSelectText,
  onCopy,
}: {
  hasThinking: boolean;
  hasSources: boolean;
  onOpenThinking: () => void;
  onOpenSources: () => void;
  onSelectText: () => void;
  onCopy: () => void;
}) {
  const lang = useAppLang();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  return (
    <div ref={wrapRef} className="devx-action-menu-anchor">
      <button
        type="button"
        className="devx-msg-act-btn"
        onClick={() => setOpen((o) => !o)}
        title={tr(lang, 'Ещё')}
      >
        <IconDotsVertical size={16} stroke={1.8} />
      </button>

      {open && (
        <div className="devx-action-popup">
          {hasThinking && (
            <button
              type="button"
              className="devx-pop-menu-item"
              onClick={() => {
                setOpen(false);
                onOpenThinking();
              }}
            >
              <IconBrain size={17} stroke={1.8} />
              <span>{tr(lang, 'Размышления')}</span>
            </button>
          )}
          {hasSources && (
            <button
              type="button"
              className="devx-pop-menu-item"
              onClick={() => {
                setOpen(false);
                onOpenSources();
              }}
            >
              <IconWorld size={17} stroke={1.8} />
              <span>{tr(lang, 'Посещённые сайты')}</span>
            </button>
          )}
          <button
            type="button"
            className="devx-pop-menu-item"
            onClick={() => {
              setOpen(false);
              onSelectText();
            }}
          >
            <IconFileText size={17} stroke={1.8} />
            <span>{tr(lang, 'Выделить текст')}</span>
          </button>
          <button
            type="button"
            className="devx-pop-menu-item"
            onClick={() => {
              setOpen(false);
              onCopy();
            }}
          >
            <IconCopy size={17} stroke={1.8} />
            <span>{tr(lang, 'Копировать')}</span>
          </button>
        </div>
      )}
    </div>
  );
}

type ThinkingTimelineItem =
  | { type: 'thought'; key: string; title?: string; body: string }
  | { type: 'step'; key: string; step: ChatStep };

function splitThoughtSegments(raw: string, baseKey: string): ThinkingTimelineItem[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  // Split into sections when model uses bold step titles (`**Step title**\n...`)
  const lines = trimmed.split('\n');
  const out: ThinkingTimelineItem[] = [];
  let curTitle: string | undefined;
  let buf: string[] = [];

  const flush = (idx: number) => {
    const body = buf.join('\n').trim();
    if (curTitle || body) {
      out.push({ type: 'thought', key: `${baseKey}-${idx}`, title: curTitle, body });
    }
    curTitle = undefined;
    buf = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const boldTitle = line.trim().match(/^\*\*([^*\n]{3,90})\*\*:?\s*$/);
    if (boldTitle) {
      if (curTitle || buf.length > 0) flush(i);
      curTitle = boldTitle[1].trim();
    } else {
      buf.push(line);
    }
  }
  flush(lines.length);
  return out;
}

function buildThinkingTimeline(reasoning: string, steps: ChatStep[]): ThinkingTimelineItem[] {
  const sorted = [...steps].sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  if (!reasoning) {
    return sorted.map((step, i) => ({ type: 'step', key: `s-${step.id}-${i}`, step }));
  }

  const out: ThinkingTimelineItem[] = [];
  let cursor = 0;

  sorted.forEach((step, idx) => {
    const cut = Math.max(cursor, Math.min(reasoning.length, step.at ?? 0));
    if (cut > cursor) {
      out.push(...splitThoughtSegments(reasoning.slice(cursor, cut), `w-${idx}-${cursor}`));
      cursor = cut;
    }
    out.push({ type: 'step', key: `s-${step.id}-${idx}`, step });
  });

  if (cursor < reasoning.length) {
    out.push(...splitThoughtSegments(reasoning.slice(cursor), `w-tail-${cursor}`));
  }
  return out;
}

function stepDoneTitle(
  lang: ReturnType<typeof useAppLang>,
  rawLabel: string,
  kind?: ChatStep['kind'],
  done = true,
): string {
  const info = classifyToolStep(rawLabel, kind);
  if (!done) return tr(lang, info.label);
  switch (kind) {
    case 'search':
      return tr(lang, 'Выполнил поиск в интернете');
    case 'read':
      return tr(lang, 'Прочитал страницу');
    case 'memory':
      return tr(lang, 'Проверил память');
    case 'history':
      return tr(lang, 'Проверил прошлые чаты');
    case 'skill':
      return tr(lang, 'Изучил навык');
    case 'terminal':
      return tr(lang, 'Выполнил в терминале');
    case 'mcp':
      return tr(lang, 'Использовал MCP-сервер');
    case 'file':
      return tr(lang, 'Изучил файл');
    default:
      return tr(lang, info.label);
  }
}

export const ThinkingSidePanel = memo(function ThinkingSidePanel({
  open,
  onClose,
  reasoning,
  steps,
  sources = [],
  durationSec,
  streaming = false,
}: {
  open: boolean;
  onClose: () => void;
  reasoning: string;
  steps: ChatStep[];
  sources?: ChatSource[];
  durationSec?: number;
  streaming?: boolean;
}) {
  const lang = useAppLang();
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const followRef = useRef(true);
  const [showAllSources, setShowAllSources] = useState(false);

  const timeline = useMemo(() => buildThinkingTimeline(reasoning, steps), [reasoning, steps]);

  useEffect(() => {
    setShowAllSources(false);
  }, [open, sources.length]);

  useEffect(() => {
    if (!open) return;
    followRef.current = true;
    const el = bodyRef.current;
    if (!el) return;
    const raf = window.requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open]);

  useEffect(() => {
    if (!open || !streaming || !followRef.current) return;
    const el = bodyRef.current;
    if (!el) return;
    const raf = window.requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, streaming, reasoning, steps.length]);

  const openedSources = useMemo(() => sources.filter((s) => s.opened), [sources]);

  return (
    <aside
      className={`devx-thinking-drawer${open ? ' open' : ''}`}
      aria-hidden={!open}
      aria-label={tr(lang, 'Мышление и поиск')}
    >
      <div className="devx-thinking-drawer-inner">
        <div className="devx-thinking-drawer-head">
          <div className="devx-thinking-drawer-title-wrap">
            <IconBulb size={18} stroke={1.8} className="devx-thinking-drawer-bulb" />
            <span className="devx-thinking-drawer-title">{tr(lang, 'Мышление и поиск')}</span>
            {!streaming && durationSec ? (
              <span className="devx-thinking-drawer-sec">{tr(lang, '{0} с', durationSec)}</span>
            ) : null}
          </div>
          <button
            type="button"
            className="devx-icon-btn"
            onClick={onClose}
            title={tr(lang, 'Закрыть')}
          >
            <IconX size={17} />
          </button>
        </div>

        <div
          ref={bodyRef}
          className="devx-thinking-drawer-body"
          onScroll={() => {
            const el = bodyRef.current;
            if (!el) return;
            followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
          }}
        >
          {timeline.length === 0 ? (
            <div className="devx-empty-note" style={{ padding: '24px 8px' }}>
              {streaming ? tr(lang, 'Думает…') : tr(lang, 'Нет записей размышлений.')}
            </div>
          ) : (
            <div className="devx-qwen-timeline">
              {timeline.map((item, idx) => {
                const isLast = idx === timeline.length - 1;
                if (item.type === 'thought') {
                  const activeThought = streaming && isLast && !steps.some((s) => s.status === 'running');
                  return (
                    <div key={item.key} className="devx-qwen-node">
                      <div className="devx-qwen-rail">
                        <span className={`devx-qwen-badge${activeThought ? ' active' : ' done'}`}>
                          {activeThought ? (
                            <IconLoader2 size={12} className="devx-spin" />
                          ) : (
                            <IconCheck size={11} stroke={2.6} />
                          )}
                        </span>
                        {!isLast && <span className="devx-qwen-line" />}
                      </div>
                      <div className="devx-qwen-content">
                        {item.title && <div className="devx-qwen-step-title">{item.title}</div>}
                        {item.body && (
                          <div className="devx-qwen-thought-body">
                            <MarkdownView text={item.body} serif={false} />
                          </div>
                        )}
                      </div>
                    </div>
                  );
                }

                const st = item.step;
                const running = st.status === 'running';
                const isSearchStep = st.kind === 'search';
                const isReadStep = st.kind === 'read';
                const stepSources = isSearchStep
                  ? sources
                  : isReadStep
                    ? openedSources.length > 0
                      ? openedSources
                      : sources.slice(0, 3)
                    : [];
                const shownSources = showAllSources ? stepSources : stepSources.slice(0, 4);
                const hiddenCount = Math.max(0, stepSources.length - shownSources.length);
                const titleText = stepDoneTitle(lang, st.label, st.kind, !running);

                return (
                  <div key={item.key} className="devx-qwen-node">
                    <div className="devx-qwen-rail">
                      <span className={`devx-qwen-badge${running ? ' active' : st.status === 'error' ? ' error' : ' done'}`}>
                        {running ? (
                          <IconLoader2 size={12} className="devx-spin" />
                        ) : st.status === 'error' ? (
                          <IconX size={11} stroke={2.5} />
                        ) : (
                          <IconCheck size={11} stroke={2.6} />
                        )}
                      </span>
                      {!isLast && <span className="devx-qwen-line" />}
                    </div>
                    <div className="devx-qwen-content">
                      <div className="devx-qwen-step-title">{titleText}</div>
                      {st.detail && (
                        <div className="devx-qwen-step-detail">{st.detail}</div>
                      )}
                      {st.note && (
                        <div className="devx-thinking-step-note">{st.note}</div>
                      )}
                      {stepSources.length > 0 && (
                        <div className="devx-qwen-source-chips">
                          {shownSources.map((src, sIdx) => {
                            const host = extractHost(src.url, src.host);
                            return (
                              <a
                                key={`${src.url}-${sIdx}`}
                                href={src.url}
                                target="_blank"
                                rel="noreferrer noopener"
                                className="devx-qwen-source-chip"
                                title={src.title || src.url}
                              >
                                <SiteFavicon url={src.url} host={host} size={15} />
                                <span>{host}</span>
                              </a>
                            );
                          })}
                          {hiddenCount > 0 && (
                            <button
                              type="button"
                              className="devx-qwen-source-more"
                              onClick={() => setShowAllSources(true)}
                            >
                              +{hiddenCount}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
});

export function SelectTextModal({
  text,
  onClose,
  onAskDevx,
}: {
  text: string | null;
  onClose: () => void;
  onAskDevx?: (selected: string) => void;
}) {
  const lang = useAppLang();
  const areaRef = useRef<HTMLTextAreaElement | null>(null);
  return (
    <AndroidModal open={text !== null} title={tr(lang, 'Выделить текст')} onClose={onClose} width={560}>
      <textarea
        ref={areaRef}
        readOnly
        className="devx-field-input devx-field-textarea"
        rows={14}
        value={text ?? ''}
        onFocus={(e) => e.currentTarget.select()}
      />
      {onAskDevx && text && (
        <div className="devx-user-edit-actions" style={{ marginTop: 12 }}>
          <button
            type="button"
            className="devx-btn-primary"
            onClick={() => {
              const el = areaRef.current;
              const picked =
                el && el.selectionEnd > el.selectionStart
                  ? el.value.slice(el.selectionStart, el.selectionEnd).trim()
                  : text.trim();
              if (picked) onAskDevx(picked);
              onClose();
            }}
          >
            {tr(lang, 'Спросить DevX')}
          </button>
        </div>
      )}
    </AndroidModal>
  );
}

export function SourcesListModal({
  sources,
  onClose,
}: {
  sources: ChatSource[] | null;
  onClose: () => void;
}) {
  const lang = useAppLang();
  const list = sources ?? [];
  const openedList = useMemo(() => list.filter((s) => s.opened), [list]);
  const foundList = useMemo(() => list.filter((s) => !s.opened), [list]);

  const renderGroup = (title: string, items: ChatSource[]) => {
    if (items.length === 0) return null;
    return (
      <div className="devx-sources-section">
        <div className="devx-sources-section-title">{title}</div>
        <div className="devx-android-group">
          {items.map((src, idx) => {
            const host = extractHost(src.url, src.host);
            return (
              <div key={`${src.url}-${idx}`}>
                {idx > 0 && <div className="devx-android-divider" />}
                <a
                  href={src.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="devx-android-row devx-source-modal-row"
                  style={{ textDecoration: 'none' }}
                >
                  <SiteFavicon url={src.url} host={host} size={28} />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="devx-android-row-title devx-source-row-title">
                      {src.title && src.title !== src.url ? src.title : host}
                    </div>
                    <div className="devx-session-meta">{host}</div>
                  </div>
                  <IconExternalLink size={17} stroke={1.8} style={{ color: 'var(--devx-text-secondary)' }} />
                </a>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <AndroidModal open={sources !== null} title={tr(lang, 'Посещённые сайты')} onClose={onClose} width={540}>
      {list.length === 0 ? (
        <div className="devx-empty-note" style={{ padding: '24px 12px' }}>
          {tr(lang, 'Сайтов нет')}
        </div>
      ) : (
        <div className="devx-sources-modal-list">
          {renderGroup(tr(lang, 'Прочитано'), openedList)}
          {renderGroup(tr(lang, 'Найдено'), foundList)}
        </div>
      )}
    </AndroidModal>
  );
}
