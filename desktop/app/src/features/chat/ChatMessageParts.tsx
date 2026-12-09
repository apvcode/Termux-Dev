import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  IconAdjustmentsHorizontal,
  IconAlertCircle,
  IconArrowsVertical,
  IconBan,
  IconBolt,
  IconBrain,
  IconBulb,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconClock,
  IconCloudOff,
  IconCopy,
  IconDotsVertical,
  IconExternalLink,
  IconFileText,
  IconGauge,
  IconKey,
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
  IconWallet,
  IconWifiOff,
  IconWorld,
  IconWorldSearch,
  IconWorldWww,
  IconX,
} from '@tabler/icons-react';
import { tr, useAppLang } from '../../i18n';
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

function extractHost(url: string, explicitHost?: string): string {
  if (explicitHost) return explicitHost;
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url;
  }
}

/**
 * Reveals streaming text character-by-character at 60fps so chunked reasoning
 * deltas read like smooth live typing instead of sudden jumps.
 */
function useCharStream(text: string, active: boolean): string {
  const [shownLen, setShownLen] = useState(() => (active ? 0 : text.length));
  const shownRef = useRef(shownLen);
  const targetRef = useRef(text);
  targetRef.current = text;
  const rafRef = useRef<number>(0);

  useEffect(() => {
    return () => {
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };
  }, []);

  useEffect(() => {
    if (!active) {
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
      shownRef.current = text.length;
      setShownLen(text.length);
      return;
    }
    if (text.length < shownRef.current) {
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
      shownRef.current = text.length;
      setShownLen(text.length);
      return;
    }
    if (shownRef.current >= text.length || rafRef.current) return;

    const step = () => {
      rafRef.current = 0;
      const targetLen = targetRef.current.length;
      const cur = shownRef.current;
      if (cur >= targetLen) return;
      const backlog = targetLen - cur;
      const advance = backlog <= 24 ? 1 : Math.ceil(backlog / 12);
      const next = Math.min(targetLen, cur + advance);
      shownRef.current = next;
      setShownLen(next);
      if (next < targetLen) {
        rafRef.current = window.requestAnimationFrame(step);
      }
    };
    rafRef.current = window.requestAnimationFrame(step);
  }, [text, active]);

  return text.slice(0, shownLen);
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
  const cleanHost = extractHost(url, host);
  const [fallbackIdx, setFallbackIdx] = useState(0);

  useEffect(() => {
    setFallbackIdx(0);
  }, [cleanHost]);

  const candidates = useMemo(() => {
    if (!cleanHost) return [];
    return [
      `https://www.google.com/s2/favicons?domain=${encodeURIComponent(cleanHost)}&sz=64`,
      `https://icons.duckduckgo.com/ip3/${encodeURIComponent(cleanHost)}.ico`,
    ];
  }, [cleanHost]);

  const src = candidates[fallbackIdx];

  return (
    <span
      className="devx-site-favicon"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {src ? (
        <img
          src={src}
          alt=""
          width={Math.round(size * 0.68)}
          height={Math.round(size * 0.68)}
          loading="lazy"
          onError={() => setFallbackIdx((i) => i + 1)}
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
      if (!byHost.has(h)) byHost.set(h, src);
      if (byHost.size >= 6) break;
    }
    return Array.from(byHost.values());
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
      <span className="devx-sites-count">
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
  const hasReasoning = Boolean(reasoning.trim());
  const hasSteps = steps.length > 0;
  const hasAnyThinking = hasReasoning || hasSteps;
  const tappable = Boolean(heldStep || hasAnyThinking);
  const activeInfo = heldStep ? classifyToolStep(heldStep.label, heldStep.kind) : null;
  const StepIcon = activeInfo?.icon;
  const statusText = activeInfo
    ? `${tr(lang, activeInfo.label)}${heldStep?.detail ? ` · ${heldStep.detail}` : ''}`
    : hasReasoning
      ? tr(lang, 'Мысли')
      : '';
  const show = streaming && (!hasContent || Boolean(heldStep) || hasAnyThinking);
  const showThoughtPreview = streaming && !hasContent && !heldStep && hasReasoning;
  const streamedReasoning = useCharStream(reasoning, showThoughtPreview);
  const previewText = useMemo(() => {
    if (!streamedReasoning) return '';
    const firstLine = streamedReasoning
      .replace(/\*\*/g, '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean) ?? '';
    if (!firstLine) return '';
    const words = firstLine.split(/\s+/);
    let out = '';
    let truncated = false;
    for (let i = 0; i < words.length; i++) {
      const next = out ? `${out} ${words[i]}` : words[i];
      if (i >= 5 || next.length > 42) {
        truncated = true;
        break;
      }
      out = next;
    }
    if (!out) out = firstLine.slice(0, 42).trimEnd();
    return truncated ? `${out}…` : out;
  }, [streamedReasoning]);
  const lastPreviewRef = useRef<string>('');
  if (previewText) lastPreviewRef.current = previewText;
  const renderedPreview = showThoughtPreview ? previewText : lastPreviewRef.current;

  const lastLabelRef = useRef<{ key: string; text: string; iconKey: string; stepKind?: string; stepName?: string }>({
    key: 'thoughts-label',
    text: statusText,
    iconKey: 'sparkle',
  });
  if (streaming && statusText) {
    lastLabelRef.current = {
      key: activeInfo ? statusText : 'thoughts-label',
      text: statusText,
      iconKey: activeInfo ? `step-${heldStep?.kind || heldStep?.name}` : 'sparkle',
      stepKind: heldStep?.kind,
      stepName: heldStep?.name,
    };
  }
  const effectiveStatusText = streaming ? statusText : lastLabelRef.current.text;
  const effectiveLabelKey = streaming ? (activeInfo ? statusText : 'thoughts-label') : lastLabelRef.current.key;
  const effectiveIconKey = streaming
    ? activeInfo
      ? `step-${heldStep?.kind || heldStep?.name}`
      : 'sparkle'
    : lastLabelRef.current.iconKey;

  const showSitesRow = streaming && sources.length > 0 && (heldStep !== null || !hasContent);
  const lastSourcesRef = useRef<ChatSource[]>(sources);
  if (sources.length > 0) lastSourcesRef.current = sources;
  const renderedSources = showSitesRow ? sources : lastSourcesRef.current;

  return (
    <div className={`devx-live-status-wrap${show ? '' : ' collapsed'}`}>
      <div className="devx-live-status-inner">
        <button
          type="button"
          className={`devx-live-status-btn${tappable ? ' clickable' : ''}${heldStep?.status === 'running' ? ' running' : ''}`}
          onClick={tappable ? onOpenThinking : undefined}
          disabled={!tappable}
        >
          <span key={effectiveIconKey} className="devx-live-icon-slot">
            {StepIcon ? <StepIcon size={17} stroke={1.85} /> : <ThinkingSparkle size={19} />}
          </span>
          {effectiveStatusText && (
            <span key={effectiveLabelKey} className="devx-live-status-label">
              {effectiveStatusText}
            </span>
          )}
          {tappable && (
            <IconChevronRight size={15} stroke={1.8} style={{ color: 'var(--devx-text-disabled)', flexShrink: 0 }} />
          )}
        </button>

        <div className={`devx-live-thought-wrap${showThoughtPreview && previewText ? '' : ' collapsed'}`}>
          <div className="devx-live-thought-inner">
            <div className="devx-live-thought-preview">
              {renderedPreview}
            </div>
          </div>
        </div>

        <div className={`devx-sites-row-wrap${showSitesRow ? '' : ' collapsed'}`}>
          <div className="devx-sites-row-inner">
            <div className="devx-sites-line-wrap">
              <SitesSummaryRow sources={renderedSources} onOpenSources={onOpenSources} />
            </div>
          </div>
        </div>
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

  // Normalize reasoning summaries where bold headings are glued together without newlines
  // (e.g. "text**Next heading**more", "**Heading 1****Heading 2**", or streaming "text****Next heading").
  let normalized = trimmed
    .replace(/([^\s*])\*\*([^*\n]{2,90})\*\*/g, '$1\n**$2**\n')
    .replace(/\*\*([^*\n]{2,90})\*\*([^\s.,;:!?)\n])/g, '**$1**\n$2')
    .replace(/(^|\n)\s*\*\*([^*\n]{2,90})\*\*:?\s+([^\n]+)/g, '$1**$2**\n$3')
    .replace(/\*{3,}(?=\S)/g, '\n**');

  // Split into sections when model uses bold step titles (`**Step title**\n...`)
  const lines = normalized.split('\n');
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
    const line = lines[i].trim();
    const boldTitle = line.match(/^\*\*([^*\n]{2,90})\*\*:?\s*$/);
    const unclosedTrailingTitle =
      i === lines.length - 1 ? line.match(/^\*\*([^*\n]{2,90})$/) : null;
    if (boldTitle) {
      if (curTitle || buf.length > 0) flush(i);
      curTitle = boldTitle[1].trim();
    } else if (unclosedTrailingTitle) {
      if (curTitle || buf.length > 0) flush(i);
      curTitle = unclosedTrailingTitle[1].trim();
    } else {
      buf.push(lines[i]);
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
  name?: string,
): string {
  if (name === 'guide') {
    return done ? tr(lang, 'Изучил руководство') : tr(lang, 'Читаю руководство');
  }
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
  const hasSearch = useMemo(
    () =>
      sources.length > 0 ||
      steps.some(
        (s) =>
          s.kind === 'search' ||
          s.kind === 'read' ||
          classifyToolStep(s.label, s.kind).label === 'Поиск в интернете' ||
          classifyToolStep(s.label, s.kind).label === 'Читаю сайт',
      ),
    [sources.length, steps],
  );
  const titleText = tr(lang, hasSearch ? 'Мышление и поиск' : 'Мышление');

  useEffect(() => {
    setShowAllSources(false);
  }, [open, sources.length]);

  useEffect(() => {
    if (!open) return;
    followRef.current = streaming;
    const el = bodyRef.current;
    if (!el) return;
    const raf = window.requestAnimationFrame(() => {
      el.scrollTop = streaming ? el.scrollHeight : 0;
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
      aria-label={titleText}
    >
      <div className="devx-thinking-drawer-inner">
        <div className="devx-thinking-drawer-head">
          <div className="devx-thinking-drawer-title-wrap">
            <IconBulb size={18} stroke={1.8} className="devx-thinking-drawer-bulb" />
            <span
              key={hasSearch ? 'thinking-search' : 'thinking-only'}
              className="devx-thinking-drawer-title devx-thinking-title-swap"
            >
              {titleText}
            </span>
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
                const titleText = stepDoneTitle(lang, st.label, st.kind, !running, st.name);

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
  const open = sources !== null;
  const [cachedSources, setCachedSources] = useState<ChatSource[]>(() => sources ?? []);
  useEffect(() => {
    if (sources !== null) setCachedSources(sources);
  }, [sources]);

  const list = open ? sources : cachedSources;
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
    <aside
      className={`devx-thinking-drawer devx-sources-drawer${open ? ' open' : ''}`}
      aria-hidden={!open}
      aria-label={tr(lang, 'Посещённые сайты')}
    >
      <div className="devx-thinking-drawer-inner">
        <div className="devx-thinking-drawer-head">
          <div className="devx-thinking-drawer-title-wrap">
            <IconWorld size={18} stroke={1.8} className="devx-thinking-drawer-bulb" />
            <span className="devx-thinking-drawer-title">{tr(lang, 'Посещённые сайты')}</span>
            {list.length > 0 ? (
              <span className="devx-thinking-drawer-sec">{list.length}</span>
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

        <div className="devx-thinking-drawer-body">
          {list.length === 0 ? (
            <div className="devx-empty-note" style={{ padding: '24px 8px' }}>
              {tr(lang, 'Сайтов нет')}
            </div>
          ) : (
            <div className="devx-sources-modal-list">
              {renderGroup(tr(lang, 'Прочитано'), openedList)}
              {renderGroup(tr(lang, 'Найдено'), foundList)}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}

export type ChatErrorKind =
  | 'no_internet'
  | 'timeout'
  | 'invalid_key'
  | 'rate_limit'
  | 'quota'
  | 'provider_down'
  | 'bad_request'
  | 'no_model'
  | 'no_provider'
  | 'interrupted'
  | 'unknown';

export function classifyChatError(detail?: string | null): ChatErrorKind {
  const raw = (detail || '').trim();
  const s = raw.toLowerCase();
  if (!s) return 'unknown';

  const isMoney = /quota|billing|credit|balance|insufficient|payment required|недостаточно|баланс|квот|оплат|out of credits|not enough/.test(s);
  if (isMoney || /\b402\b/.test(s)) return 'quota';

  if (/no provider|provider not configured|нет провайдера|не настроен провайдер|missing provider/.test(s)) {
    return 'no_provider';
  }
  if (/no model|model not selected|не выбрана модель|model_not_found|no default model/.test(s)) {
    return 'no_model';
  }
  if (/\b401\b|\b403\b|invalid api key|invalid_api_key|incorrect api key|authentication|unauthorized|forbidden/.test(s)) {
    return 'invalid_key';
  }
  if (/\b429\b|rate_limit|rate limit|too many requests/.test(s)) {
    return 'rate_limit';
  }
  if (/timed out|timeout|etimedout|\b408\b|\b504\b|deadline exceeded/.test(s)) {
    return 'timeout';
  }
  if (
    /fetch failed|failed to fetch|network|enotfound|econnrefused|econnreset|enetunreach|ehostunreach|err_internet_disconnected|offline|socket hang up|epipe|broken pipe|unexpected end|stream was reset|connection (reset|closed|abort)/.test(s)
  ) {
    return 'no_internet';
  }
  if (/\b(500|502|503|520|521|522|524|529)\b|overloaded|bad gateway|service unavailable|internal server error|server error|empty answer|empty response/.test(s)) {
    return 'provider_down';
  }
  if (/\b(400|404|422)\b|bad request|context length|context_length|maximum context|invalid_request/.test(s)) {
    return 'bad_request';
  }
  if (/interrupted|прервал/.test(s)) {
    return 'interrupted';
  }
  return 'unknown';
}

const ERROR_CARD_META: Record<
  ChatErrorKind,
  {
    icon: React.ComponentType<{ size?: number; stroke?: number }>;
    title: string;
    body: string;
  }
> = {
  no_internet: {
    icon: IconWifiOff,
    title: 'Нет подключения к интернету',
    body: 'Проверьте сеть и попробуйте снова.',
  },
  timeout: {
    icon: IconClock,
    title: 'Провайдер слишком долго отвечает',
    body: 'Время запроса вышло. Попробуйте ещё раз чуть позже.',
  },
  invalid_key: {
    icon: IconKey,
    title: 'Ключ API не принят',
    body: 'Проверьте ключ в настройках провайдера.',
  },
  rate_limit: {
    icon: IconGauge,
    title: 'Слишком много запросов',
    body: 'Провайдер просит притормозить. Подождите немного и повторите.',
  },
  quota: {
    icon: IconWallet,
    title: 'Лимит исчерпан',
    body: 'Баланс или квота этого провайдера закончились.',
  },
  provider_down: {
    icon: IconCloudOff,
    title: 'Провайдер не отвечает',
    body: 'Возможно, его серверы недоступны или перегружены.',
  },
  bad_request: {
    icon: IconBan,
    title: 'Запрос отклонён',
    body: 'Провайдер не принял этот запрос.',
  },
  no_model: {
    icon: IconAdjustmentsHorizontal,
    title: 'Не выбрана модель',
    body: 'Выберите модель, которая будет отвечать.',
  },
  no_provider: {
    icon: IconAdjustmentsHorizontal,
    title: 'Нет провайдера',
    body: 'Добавьте провайдера в настройках, чтобы начать.',
  },
  interrupted: {
    icon: IconClock,
    title: 'Ответ прервался',
    body: 'Приложение закрылось, не дождавшись конца. Повторите: возьмётся та же модель, что и в этом чате.',
  },
  unknown: {
    icon: IconAlertCircle,
    title: 'Что-то пошло не так',
    body: 'Ответ не удалось завершить.',
  },
};

export function ChatErrorCard({
  detail,
  canContinue = false,
  onRetry,
  onOpenSettings,
  onPickModel,
}: {
  detail?: string | null;
  canContinue?: boolean;
  onRetry: () => void;
  onOpenSettings?: () => void;
  onPickModel?: () => void;
}) {
  const lang = useAppLang();
  const kind = classifyChatError(detail);
  const meta = ERROR_CARD_META[kind];
  const Icon = meta.icon;
  const showDetail =
    Boolean(detail?.trim()) &&
    (kind === 'bad_request' || kind === 'unknown' || kind === 'provider_down');

  let actionLabel = canContinue ? tr(lang, 'Продолжить') : tr(lang, 'Повторить');
  let actionClick = onRetry;
  if ((kind === 'invalid_key' || kind === 'no_provider') && onOpenSettings) {
    actionLabel = tr(lang, 'Открыть настройки');
    actionClick = onOpenSettings;
  } else if (kind === 'no_model' && onPickModel) {
    actionLabel = tr(lang, 'Выбрать модель');
    actionClick = onPickModel;
  }

  return (
    <div className="devx-chat-error-card" role="alert">
      <div className="devx-chat-error-head">
        <div className="devx-chat-error-badge" aria-hidden="true">
          <Icon size={20} stroke={1.8} />
        </div>
        <div className="devx-chat-error-copy">
          <div className="devx-chat-error-title">{tr(lang, meta.title)}</div>
          <div className="devx-chat-error-body">{tr(lang, meta.body)}</div>
          {showDetail && <div className="devx-chat-error-detail">{detail}</div>}
        </div>
      </div>
      <div className="devx-chat-error-actions">
        <button type="button" className="devx-chat-error-pill" onClick={actionClick}>
          {actionLabel}
        </button>
      </div>
    </div>
  );
}

function formatCompactTokens(n: number): string {
  if (n >= 1000) {
    const k = n / 1000;
    return k >= 10 ? `${Math.round(k)}k` : `${k.toFixed(1).replace(/\.0$/, '')}k`;
  }
  return String(n);
}

export const CompressedContextCard = memo(function CompressedContextCard({
  summary,
  before = 0,
  after = 0,
  seconds = 0,
  summaryCount = 0,
  originals,
}: {
  summary: string;
  before?: number;
  after?: number;
  seconds?: number;
  summaryCount?: number;
  originals: Array<{ id: string; role: string; content: string }>;
}) {
  const lang = useAppLang();
  const [open, setOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);

  const msgCount = originals.length > 0 ? originals.length : summaryCount;
  const metaParts: string[] = [];
  if (before > 0 && after > 0) {
    metaParts.push(`≈${formatCompactTokens(before)} → ≈${formatCompactTokens(after)}`);
  }
  if (msgCount > 0) {
    metaParts.push(tr(lang, 'Сообщений: {0}', msgCount));
  }
  if (seconds > 0) {
    metaParts.push(tr(lang, '{0} с', seconds));
  }

  return (
    <div className="devx-compressed-card">
      <button
        type="button"
        className="devx-compressed-head"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <IconMinimize size={20} stroke={1.8} className="devx-compressed-icon" />
        <div className="devx-compressed-head-text">
          <div className="devx-compressed-title">{tr(lang, 'Контекст сжат')}</div>
          {metaParts.length > 0 && (
            <div className="devx-compressed-meta">{metaParts.join(' · ')}</div>
          )}
        </div>
        <IconChevronRight
          size={18}
          stroke={1.8}
          className={`devx-compressed-chevron${open ? ' open' : ''}`}
        />
      </button>

      {open && (
        <div className="devx-compressed-body">
          <div className="devx-compressed-label">{tr(lang, 'Что получилось')}</div>
          <div className="devx-compressed-summary">
            <MarkdownView text={summary} serif={false} />
          </div>
          {originals.length > 0 && (
            <>
              <button
                type="button"
                className="devx-compressed-originals-toggle"
                aria-expanded={listOpen}
                onClick={() => setListOpen((v) => !v)}
              >
                <span>{tr(lang, 'Что сжато · сообщений: {0}', originals.length)}</span>
                <IconChevronRight
                  size={16}
                  stroke={1.8}
                  className={`devx-compressed-chevron${listOpen ? ' open' : ''}`}
                />
              </button>
              {listOpen && (
                <div className="devx-compressed-originals">
                  {originals.map((m) => (
                    <div key={m.id} className="devx-compressed-orig-row">
                      <span className="devx-compressed-orig-role">
                        {m.role === 'user' ? tr(lang, 'Вы') : 'Devx'}
                      </span>
                      <span className="devx-compressed-orig-text">
                        {m.content.replace(/\s+/g, ' ').trim()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
});
