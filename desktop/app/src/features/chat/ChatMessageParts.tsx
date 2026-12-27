import { type CSSProperties, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
  IconLayoutGrid,
  IconLoader2,
  IconMinimize,
  IconMoodSmile,
  IconNotebook,
  IconPalette,
  IconPhoto,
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
import { formatDurationHms } from '../../utils/formatDuration';
import { ThinkingSparkle } from '../../components/Ceremony';
import { orbKindForChatTool, useOrbPrefs } from '../../lib/orbPrefs';
import {
  AnimatedTerminalIcon,
  CsvBrandIcon,
  DocInspectBrandIcon,
  EbookBrandIcon,
  ExcelBrandIcon,
  PdfBrandIcon,
  PowerPointBrandIcon,
  WordBrandIcon,
} from '../../components/DocBrandIcons';
import { BlockCachedMarkdownView, MarkdownView, snapCodePoint } from '../../components/MarkdownView';
import { ChatSource, ChatStep } from '../../stores/chatStore';
import { AndroidModal } from '../settings/SettingsPrimitives';
import { consumeSendFlight, type SendFlightRect } from './composerFlight';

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

type DetectedDocKind = 'excel' | 'csv' | 'word' | 'slides' | 'pdf' | 'ebook';

function detectDocKind(text?: string): DetectedDocKind | null {
  if (!text) return null;
  const s = text.toLowerCase();
  if (/\.(xlsx|xls|xlsm|xlsb|ods|numbers)\b/.test(s) || /\b(openpyxl|excel|xlsx_create|xlsx_edit)\b/.test(s)) {
    return 'excel';
  }
  if (/\.(csv|tsv)\b/.test(s)) return 'csv';
  if (/\.(docx|doc|docm|dotx|odt|rtf|pages)\b/.test(s) || /\b(python-docx|docx_create|docx_edit|word)\b/.test(s)) {
    return 'word';
  }
  if (/\.(pptx|ppt|pptm|odp|key)\b/.test(s) || /\b(python-pptx|pptx_create|pptx_edit|powerpoint)\b/.test(s)) {
    return 'slides';
  }
  if (/\.pdf\b/.test(s) || /\b(pdf_create|pdf_edit)\b/.test(s)) return 'pdf';
  if (/\.(epub|fb2|mobi|azw3|djvu)\b/.test(s)) return 'ebook';
  return null;
}

function docIconForKind(doc: DetectedDocKind) {
  switch (doc) {
    case 'excel':
      return ExcelBrandIcon;
    case 'csv':
      return CsvBrandIcon;
    case 'word':
      return WordBrandIcon;
    case 'slides':
      return PowerPointBrandIcon;
    case 'pdf':
      return PdfBrandIcon;
    case 'ebook':
      return EbookBrandIcon;
  }
}

export function classifyToolStep(
  rawLabel: string,
  kind?: ChatStep['kind'],
  detail?: string,
  name?: string,
): {
  label: string;
  icon: React.ComponentType<{ size?: number; stroke?: number }>;
  isDocBrand?: boolean;
} {
  if (name === 'workspace_theme') {
    return { label: 'Меняю оформление', icon: IconPalette };
  }
  if (name === 'workspace_wallpaper') {
    return { label: 'Обновляю обои', icon: IconPhoto };
  }
  if (name === 'workspace_widgets') {
    return { label: 'Настраиваю виджеты', icon: IconLayoutGrid };
  }
  if (kind === 'doc_excel') {
    return {
      label: name === 'xlsx_edit' ? 'Редактирую таблицу' : 'Собираю таблицу',
      icon: ExcelBrandIcon,
      isDocBrand: true,
    };
  }
  if (kind === 'doc_slides') {
    return {
      label: name === 'pptx_edit' ? 'Редактирую презентацию' : 'Создаю презентацию',
      icon: PowerPointBrandIcon,
      isDocBrand: true,
    };
  }
  if (kind === 'doc_word') {
    return {
      label: name === 'docx_edit' ? 'Редактирую документ' : 'Готовлю документ',
      icon: WordBrandIcon,
      isDocBrand: true,
    };
  }
  if (kind === 'doc_pdf') {
    return {
      label: name === 'pdf_edit' ? 'Редактирую PDF' : 'Собираю PDF',
      icon: PdfBrandIcon,
      isDocBrand: true,
    };
  }
  if (kind === 'doc_inspect') {
    if (name === 'doc_diff') return { label: 'Сравниваю документы', icon: DocInspectBrandIcon, isDocBrand: true };
    if (name === 'doc_convert') return { label: 'Конвертирую документ', icon: DocInspectBrandIcon, isDocBrand: true };
    const doc = detectDocKind(detail || rawLabel);
    if (doc === 'excel') return { label: 'Анализирую таблицу', icon: ExcelBrandIcon, isDocBrand: true };
    if (doc === 'csv') return { label: 'Анализирую таблицу', icon: CsvBrandIcon, isDocBrand: true };
    if (doc === 'word') return { label: 'Анализирую документ Word', icon: WordBrandIcon, isDocBrand: true };
    if (doc === 'slides') return { label: 'Анализирую презентацию', icon: PowerPointBrandIcon, isDocBrand: true };
    if (doc === 'pdf') return { label: 'Анализирую PDF', icon: PdfBrandIcon, isDocBrand: true };
    if (doc === 'ebook') return { label: 'Анализирую книгу', icon: EbookBrandIcon, isDocBrand: true };
    return { label: 'Анализирую документ', icon: DocInspectBrandIcon, isDocBrand: true };
  }
  if (kind === 'search') return { label: 'Поиск в интернете', icon: IconWorldSearch };
  if (kind === 'read') return { label: 'Читаю сайт', icon: IconWorldWww };
  if (kind === 'memory') return { label: 'Память', icon: IconNotebook };
  if (kind === 'history') return { label: 'Ищу в чатах', icon: IconSearch };
  if (kind === 'skill') return { label: 'Читаю навык', icon: IconBolt };
  if (kind === 'mcp') return { label: 'Использую MCP-сервер', icon: IconBrain };
  if (kind === 'file') {
    const doc = detectDocKind(detail || rawLabel);
    if (doc === 'excel') return { label: 'Читаю таблицу', icon: docIconForKind(doc), isDocBrand: true };
    if (doc === 'csv') return { label: 'Читаю таблицу', icon: docIconForKind(doc), isDocBrand: true };
    if (doc === 'word') return { label: 'Читаю документ Word', icon: docIconForKind(doc), isDocBrand: true };
    if (doc === 'slides') return { label: 'Читаю презентацию', icon: docIconForKind(doc), isDocBrand: true };
    if (doc === 'pdf') return { label: 'Читаю PDF', icon: docIconForKind(doc), isDocBrand: true };
    if (doc === 'ebook') return { label: 'Читаю книгу', icon: docIconForKind(doc), isDocBrand: true };
    return { label: 'Смотрю файл', icon: IconFileText };
  }
  if (kind === 'terminal') return { label: 'Терминал и Python', icon: AnimatedTerminalIcon };
  if (kind === 'image_gen') return { label: 'Создаю изображение', icon: IconPhoto };

  const s = rawLabel.toLowerCase();
  if (s.includes('generate_image') || s.includes('создание изображ') || s.includes('создаю изображ')) {
    return { label: 'Создаю изображение', icon: IconPhoto };
  }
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

const HEADLINE_TAIL = 3000;
const HEADLINE_MIN_WORDS = 3;
const HEADLINE_MAX_WORDS = 5;
const HEADLINE_MIN_SHOWN_MS = 2500;
const HEADLINE_TITLE_RE = /\*\*([^*\n]{3,70})\*\*/g;
const HEADLINE_SENTENCE_RE = /[^.!?\n]+/g;
const HEADLINE_FILLER_RE =
  /^(okay|ok|alright|so|hmm+|well|now|first|then|wait|actually|let me|let's|i need to|i should|i'll|i will|the user (wants|is asking|asks) (me )?(to )?|хорошо|итак|ладно|так|значит|теперь|сначала|потом|давай(те)?|посмотрим|подожди|нужно|надо|мне нужно|пользователь (хочет|просит|спрашивает)( чтобы)?)[,:]?\s+/i;

function stripThinkingFiller(sentence: string): string {
  let stripped = sentence;
  while (true) {
    const next = stripped.replace(HEADLINE_FILLER_RE, '');
    if (next === stripped) return stripped;
    stripped = next;
  }
}

/**
 * Extracts a short 3-5 word live headline from the tail of the model's reasoning,
 * matching devx-android's ThinkingHeadline.kt.
 */
function extractThinkingHeadline(reasoning: string): string | null {
  if (!reasoning) return null;
  const tail = reasoning.length > HEADLINE_TAIL ? reasoning.slice(-HEADLINE_TAIL) : reasoning;

  let lastTitle: string | null = null;
  HEADLINE_TITLE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = HEADLINE_TITLE_RE.exec(tail)) !== null) {
    lastTitle = match[1].trim().replace(/[:.…]+$/, '');
  }
  if (lastTitle) return lastTitle;

  const paragraphs = tail.trim().split(/\n\s*\n/).filter((p) => p.trim().length > 0);
  for (let pIdx = paragraphs.length - 1; pIdx >= 0; pIdx--) {
    const plain = paragraphs[pIdx].replace(/[*_`#>]+/g, '').replace(/\s+/g, ' ').trim();
    const sentences: string[] = [];
    HEADLINE_SENTENCE_RE.lastIndex = 0;
    let sMatch: RegExpExecArray | null;
    while ((sMatch = HEADLINE_SENTENCE_RE.exec(plain)) !== null) {
      const s = sMatch[0].trim();
      if (s) sentences.push(s);
    }
    for (let sIdx = sentences.length - 1; sIdx >= 0; sIdx--) {
      const words = stripThinkingFiller(sentences[sIdx]).split(' ').filter(Boolean);
      if (words.length >= HEADLINE_MIN_WORDS) {
        const head = words.slice(0, HEADLINE_MAX_WORDS).join(' ');
        const capitalized = head.charAt(0).toUpperCase() + head.slice(1);
        return words.length > HEADLINE_MAX_WORDS ? `${capitalized}…` : capitalized;
      }
    }
  }
  return null;
}

/**
 * Throttles live thinking headlines so each one stays readable for at least
 * HEADLINE_MIN_SHOWN_MS before morphing to the newest headline.
 */
function useThinkingHeadline(reasoning: string, active: boolean): string | null {
  const [shown, setShown] = useState<string | null>(() =>
    active && reasoning ? extractThinkingHeadline(reasoning) : null,
  );
  const shownRef = useRef<string | null>(shown);
  shownRef.current = shown;
  const lastUpdatedRef = useRef<number>(shown ? Date.now() : 0);
  const pendingRef = useRef<string | null>(null);
  const timerRef = useRef<number | null>(null);

  const candidate = useMemo(
    () => (active && reasoning ? extractThinkingHeadline(reasoning) : null),
    [active, reasoning],
  );

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!reasoning) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      pendingRef.current = null;
      lastUpdatedRef.current = 0;
      if (shownRef.current !== null) setShown(null);
      return;
    }
    if (!active || !candidate || candidate === shownRef.current) return;

    const elapsed = Date.now() - lastUpdatedRef.current;
    if (shownRef.current === null || elapsed >= HEADLINE_MIN_SHOWN_MS) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      pendingRef.current = null;
      lastUpdatedRef.current = Date.now();
      setShown(candidate);
      return;
    }

    pendingRef.current = candidate;
    if (timerRef.current === null) {
      const waitMs = Math.max(0, HEADLINE_MIN_SHOWN_MS - elapsed);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        const next = pendingRef.current;
        pendingRef.current = null;
        if (next && next !== shownRef.current) {
          lastUpdatedRef.current = Date.now();
          setShown(next);
        }
      }, waitMs);
    }
  }, [active, reasoning, candidate]);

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
  const dismissedStepIdRef = useRef<string | null>(null);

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
      dismissedStepIdRef.current = null;
      return;
    }
    if (running) {
      dismissedStepIdRef.current = null;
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

    if (latestDone && latestDone.id !== dismissedStepIdRef.current) {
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
      const t = window.setTimeout(() => {
        dismissedStepIdRef.current = held.id;
        setHeld(null);
      }, wait);
      return () => window.clearTimeout(t);
    }

    const capLeft = Math.max(0, 5800 - (performance.now() - heldAtRef.current));
    const capTimer = window.setTimeout(() => {
      dismissedStepIdRef.current = held.id;
      setHeld(null);
    }, capLeft);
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
  overlay,
  children,
}: {
  isLatest: boolean;
  overlay?: React.ReactNode;
  children: React.ReactNode;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const bgRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const pendingFlightRef = useRef<SendFlightRect | null>(null);

  useLayoutEffect(() => {
    if (!isLatest || !wrapRef.current || !contentRef.current) return;
    const from = pendingFlightRef.current ?? consumeSendFlight();
    if (!from) return;
    pendingFlightRef.current = from;

    let cancelled = false;
    // Wait a microtask so parent ChatWorkspace's useLayoutEffect (syncPinSpacer)
    // updates feed.scrollTop before we measure the bubble's final viewport rect.
    // Microtasks flush before paint, so there is no flash on frame 1.
    queueMicrotask(() => {
      if (cancelled) return;
      pendingFlightRef.current = null;
      const wrap = wrapRef.current;
      const content = contentRef.current;
      const bg = bgRef.current;
      if (!wrap || !content) return;

      const to = wrap.getBoundingClientRect();
      const dx = from.left + Math.min(from.width * 0.35, 140) - (to.left + 18);
      const dy = from.top + (from.height - 22) * 0.5 - (to.top + 12);
      if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;

      const duration = 340;
      const easing = 'cubic-bezier(0.22, 1, 0.36, 1)';

      content.animate(
        [
          {
            transform: `translate(${dx}px, ${dy}px) scale(0.96)`,
            opacity: 0.78,
          },
          {
            transform: 'translate(0, 0) scale(1)',
            opacity: 1,
          },
        ],
        { duration, easing, fill: 'both' },
      );

      if (bg) {
        bg.animate(
          [
            { transform: 'scale(0.90, 0.80)', opacity: 0, offset: 0 },
            { transform: 'scale(0.93, 0.86)', opacity: 0.14, offset: 0.28 },
            { transform: 'scale(1, 1)', opacity: 1, offset: 0.88 },
            { transform: 'scale(1, 1)', opacity: 1, offset: 1 },
          ],
          { duration, easing, fill: 'both' },
        );
      }
    });

    return () => {
      cancelled = true;
    };
  }, [isLatest]);

  return (
    <div ref={wrapRef} className="devx-msg-user">
      <div ref={bgRef} className="devx-msg-user-bg" aria-hidden="true" />
      <div ref={contentRef} className="devx-msg-user-inner">
        {children}
      </div>
      {overlay}
    </div>
  );
}

const INLINE_FORMULA_RE = /(?<![\\$])\$[^$\n]{1,120}\$(?![\d$])/;
const MD_LIST_LINE_RE = /^(?:[-*+]|\d+\.)\s+\S/;

export function looksMarkdown(text: string): boolean {
  if (text.length < 4) return false;
  if (text.includes('**')) return true;
  if (text.includes('$') && INLINE_FORMULA_RE.test(text)) return true;
  return text.split('\n').some((line) => {
    const t = line.trimStart();
    return (
      t.startsWith('# ') ||
      t.startsWith('## ') ||
      t.startsWith('### ') ||
      t.startsWith('> ') ||
      t.startsWith('```') ||
      t.startsWith('- [ ] ') ||
      t.startsWith('- [x] ') ||
      t.startsWith('$$') ||
      (t.startsWith('|') && t.trimEnd().endsWith('|')) ||
      MD_LIST_LINE_RE.test(t)
    );
  });
}

export function FoldedUserText({ text }: { text: string }) {
  const lang = useAppLang();
  const needsFold = text.length >= 500 || text.split('\n').length > 14;
  const [expanded, setExpanded] = useState(false);
  const [expandedHeight, setExpandedHeight] = useState<number | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const renderMarkdown = !needsFold && looksMarkdown(text);

  useEffect(() => {
    if (!needsFold) return;
    const el = contentRef.current;
    if (!el) return;
    const measure = () => {
      // Reserve 38px under the last line for the round toggle button (matching Android FoldedText).
      setExpandedHeight(el.scrollHeight + 38);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [needsFold, text]);

  if (!needsFold) {
    return (
      <div className="devx-user-fold-wrap">
        {renderMarkdown ? (
          <div className="devx-user-text devx-user-md">
            <MarkdownView text={text} serif={true} />
          </div>
        ) : (
          <div className="devx-user-text">{text}</div>
        )}
      </div>
    );
  }

  const bodyStyle: CSSProperties = {
    height: expanded && expandedHeight !== null ? `${expandedHeight}px` : '88px',
  };

  return (
    <div className={`devx-user-fold-wrap${expanded ? ' expanded' : ' folded'}`}>
      <div className="devx-user-fold-body" style={bodyStyle}>
        <div ref={contentRef} className="devx-user-text">
          {text}
        </div>
        <div className="devx-user-fold-fade" aria-hidden="true" />
      </div>
      <button
        type="button"
        className="devx-fold-toggle"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        title={expanded ? tr(lang, 'Свернуть') : tr(lang, 'Развернуть полностью')}
      >
        <IconChevronDown
          size={17}
          stroke={2}
          style={{
            transform: expanded ? 'rotate(180deg)' : 'rotate(0deg)',
            transition: 'transform 340ms cubic-bezier(0.4, 0, 0.2, 1)',
          }}
        />
      </button>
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
  const headline = useThinkingHeadline(reasoning, streaming);
  const orbPrefs = useOrbPrefs();
  const hasReasoning = Boolean(reasoning.trim());
  const hasSteps = steps.length > 0;
  const hasAnyThinking = hasReasoning || hasSteps;
  const tappable = Boolean(heldStep || hasAnyThinking);
  const activeInfo = heldStep
    ? classifyToolStep(heldStep.label, heldStep.kind, heldStep.detail, heldStep.name)
    : null;
  const isImageGenStep =
    heldStep?.kind === 'image_gen' || heldStep?.name === 'generate_image';
  const keepDocBrand = Boolean(activeInfo?.isDocBrand);
  const useOrb = orbPrefs.mode !== 'classic' && !keepDocBrand;
  const activeOrbKind = heldStep
    ? orbKindForChatTool(heldStep.kind, heldStep.label)
    : 'thinking';
  const StepIcon = activeInfo && !isImageGenStep && !useOrb ? activeInfo.icon : undefined;
  const statusText = activeInfo
    ? `${tr(lang, activeInfo.label)}${heldStep?.detail ? ` · ${heldStep.detail}` : ''}`
    : (headline ?? '');
  const show = streaming && (!hasContent || Boolean(heldStep) || hasAnyThinking);
  const currentDocKind = heldStep ? detectDocKind(heldStep.detail || heldStep.label) : null;
  const liveIconKey = StepIcon
    ? `step-${heldStep?.kind || heldStep?.name}-${currentDocKind || activeInfo?.label || ''}`
    : useOrb
      ? 'orb'
      : 'sparkle';

  const lastLabelRef = useRef<{
    key: string;
    text: string;
    iconKey: string;
    IconComp: typeof StepIcon;
  }>({
    key: 'thoughts-label',
    text: statusText,
    iconKey: 'sparkle',
    IconComp: StepIcon,
  });
  if (streaming && statusText) {
    lastLabelRef.current = {
      key: activeInfo ? `step:${statusText}` : `thought:${statusText}`,
      text: statusText,
      iconKey: liveIconKey,
      IconComp: StepIcon,
    };
  }
  const effectiveStatusText = streaming ? statusText : lastLabelRef.current.text;
  const effectiveLabelKey = streaming
    ? activeInfo
      ? `step:${statusText}`
      : `thought:${statusText}`
    : lastLabelRef.current.key;
  const effectiveIconKey = streaming ? liveIconKey : lastLabelRef.current.iconKey;
  const EffectiveIcon = streaming ? StepIcon : lastLabelRef.current.IconComp;

  // Smooth 2-layer crossfade for label and icon so switching tools or headlines never snaps or shifts layout
  const [labelTransition, setLabelTransition] = useState<{
    current: { key: string; text: string };
    exiting: { key: string; text: string } | null;
  }>(() => ({
    current: { key: effectiveLabelKey, text: effectiveStatusText },
    exiting: null,
  }));

  const [iconTransition, setIconTransition] = useState<{
    current: { key: string; IconComp: typeof StepIcon };
    exiting: { key: string; IconComp: typeof StepIcon } | null;
  }>(() => ({
    current: { key: effectiveIconKey, IconComp: EffectiveIcon },
    exiting: null,
  }));

  useEffect(() => {
    setLabelTransition((prev) => {
      if (prev.current.key === effectiveLabelKey && prev.current.text === effectiveStatusText) {
        return prev;
      }
      return {
        current: { key: effectiveLabelKey, text: effectiveStatusText },
        exiting: prev.current.text ? prev.current : null,
      };
    });
  }, [effectiveLabelKey, effectiveStatusText]);

  useEffect(() => {
    if (!labelTransition.exiting) return;
    const t = window.setTimeout(() => {
      setLabelTransition((prev) => (prev.exiting ? { ...prev, exiting: null } : prev));
    }, 300);
    return () => window.clearTimeout(t);
  }, [labelTransition.exiting]);

  useEffect(() => {
    setIconTransition((prev) => {
      if (prev.current.key === effectiveIconKey) return prev;
      return {
        current: { key: effectiveIconKey, IconComp: EffectiveIcon },
        exiting: prev.current,
      };
    });
  }, [effectiveIconKey, EffectiveIcon]);

  useEffect(() => {
    if (!iconTransition.exiting) return;
    const t = window.setTimeout(() => {
      setIconTransition((prev) => (prev.exiting ? { ...prev, exiting: null } : prev));
    }, 300);
    return () => window.clearTimeout(t);
  }, [iconTransition.exiting]);

  const showSitesRow = streaming && sources.length > 0;
  const lastSourcesRef = useRef<ChatSource[]>(sources);
  if (sources.length > 0) lastSourcesRef.current = sources;
  const renderedSources = showSitesRow ? sources : lastSourcesRef.current;

  const CurrentIcon = iconTransition.current.IconComp;
  const ExitingIcon = iconTransition.exiting?.IconComp;

  return (
    <div className={`devx-live-status-wrap${show ? '' : ' collapsed'}`}>
      <div className="devx-live-status-inner">
        <button
          type="button"
          className={`devx-live-status-btn${tappable ? ' clickable' : ''}${streaming ? ' running' : ''}`}
          onClick={tappable ? onOpenThinking : undefined}
          disabled={!tappable}
        >
          <span className="devx-live-icon-stage" aria-hidden="true">
            {iconTransition.exiting && (
              <span key={`exit-${iconTransition.exiting.key}`} className="devx-live-icon-layer exiting">
                {ExitingIcon ? <ExitingIcon size={18} stroke={1.85} /> : <ThinkingSparkle size={28} orbKind={activeOrbKind} />}
              </span>
            )}
            <span key={`cur-${iconTransition.current.key}`} className="devx-live-icon-layer entering">
              {CurrentIcon ? <CurrentIcon size={18} stroke={1.85} /> : <ThinkingSparkle size={28} orbKind={activeOrbKind} />}
            </span>
          </span>

          <span className="devx-live-label-stage">
            {labelTransition.exiting && (
              <span key={`exit-${labelTransition.exiting.key}`} className="devx-live-label-layer exiting">
                <span className="devx-live-status-label">{labelTransition.exiting.text}</span>
                {tappable && (
                  <IconChevronRight size={15} stroke={1.8} className="devx-live-status-chev" />
                )}
              </span>
            )}
            {labelTransition.current.text ? (
              <span key={`cur-${labelTransition.current.key}`} className="devx-live-label-layer entering">
                <span className={`devx-live-status-label active${useOrb ? ' devx-orb-shimmer-text' : ''}`}>{labelTransition.current.text}</span>
                {tappable && (
                  <IconChevronRight size={15} stroke={1.8} className="devx-live-status-chev" />
                )}
              </span>
            ) : (
              tappable && (
                <span key="cur-chevron-only" className="devx-live-label-layer entering">
                  <IconChevronRight size={15} stroke={1.8} className="devx-live-status-chev" />
                </span>
              )
            )}
          </span>
        </button>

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

  const flush = () => {
    const body = buf.join('\n').trim();
    if (curTitle || body) {
      out.push({ type: 'thought', key: `${baseKey}-seg-${out.length}`, title: curTitle, body });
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
      if (curTitle || buf.length > 0) flush();
      curTitle = boldTitle[1].replace(/[`*_#]+/g, '').trim();
    } else if (unclosedTrailingTitle) {
      if (curTitle || buf.length > 0) flush();
      curTitle = unclosedTrailingTitle[1].replace(/[`*_#]+/g, '').trim();
    } else {
      buf.push(lines[i]);
    }
  }
  flush();
  return out;
}

export function buildThinkingTimeline(reasoning: string, steps: ChatStep[]): ThinkingTimelineItem[] {
  const sorted = [...steps].sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  if (!reasoning) {
    return sorted.map((step, i) => ({ type: 'step', key: `s-${step.id}-${i}`, step }));
  }

  const out: ThinkingTimelineItem[] = [];
  let cursor = 0;

  sorted.forEach((step, idx) => {
    const cut = Math.max(cursor, Math.min(reasoning.length, step.at ?? 0));
    if (cut > cursor) {
      out.push(...splitThoughtSegments(reasoning.slice(cursor, cut), `w-${cursor}`));
      cursor = cut;
    }
    out.push({ type: 'step', key: `s-${step.id}-${idx}`, step });
  });

  if (cursor < reasoning.length) {
    out.push(...splitThoughtSegments(reasoning.slice(cursor), `w-${cursor}`));
  }
  return out;
}

function stepDoneTitle(
  lang: ReturnType<typeof useAppLang>,
  rawLabel: string,
  kind?: ChatStep['kind'],
  done = true,
  name?: string,
  detail?: string,
): string {
  if (name === 'guide') {
    return done ? tr(lang, 'Изучил руководство') : tr(lang, 'Читаю руководство');
  }
  if (name === 'workspace_theme') {
    return done ? tr(lang, 'Изменил оформление') : tr(lang, 'Меняю оформление');
  }
  if (name === 'workspace_wallpaper') {
    return done ? tr(lang, 'Обновил обои') : tr(lang, 'Обновляю обои');
  }
  if (name === 'workspace_widgets') {
    return done ? tr(lang, 'Настроил виджеты') : tr(lang, 'Настраиваю виджеты');
  }
  const info = classifyToolStep(rawLabel, kind, detail, name);
  if (!done) return tr(lang, info.label);
  const doc = detectDocKind(detail || rawLabel);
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
      if (doc === 'excel' || doc === 'csv') return tr(lang, 'Изучил таблицу');
      if (doc === 'word') return tr(lang, 'Изучил документ Word');
      if (doc === 'slides') return tr(lang, 'Изучил презентацию');
      if (doc === 'pdf') return tr(lang, 'Изучил PDF');
      if (doc === 'ebook') return tr(lang, 'Изучил книгу');
      return tr(lang, 'Изучил файл');
    case 'doc_excel':
      return name === 'xlsx_edit'
        ? tr(lang, 'Отредактировал таблицу')
        : tr(lang, 'Подготовил таблицу');
    case 'doc_slides':
      return name === 'pptx_edit'
        ? tr(lang, 'Отредактировал презентацию')
        : tr(lang, 'Собрал презентацию');
    case 'doc_word':
      return name === 'docx_edit'
        ? tr(lang, 'Отредактировал документ')
        : tr(lang, 'Подготовил документ');
    case 'doc_pdf':
      return name === 'pdf_edit'
        ? tr(lang, 'Отредактировал PDF')
        : tr(lang, 'Собрал PDF');
    case 'doc_inspect':
      if (name === 'doc_diff') return tr(lang, 'Сравнил документы');
      if (name === 'doc_convert') return tr(lang, 'Конвертировал документ');
      if (doc === 'excel' || doc === 'csv') return tr(lang, 'Проанализировал таблицу');
      if (doc === 'word') return tr(lang, 'Проанализировал документ Word');
      if (doc === 'slides') return tr(lang, 'Проанализировал презентацию');
      if (doc === 'pdf') return tr(lang, 'Проанализировал PDF');
      if (doc === 'ebook') return tr(lang, 'Проанализировал книгу');
      return tr(lang, 'Проанализировал документ');
    case 'image_gen':
      return tr(lang, 'Создал изображение');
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
  const [bodyMounted, setBodyMounted] = useState(open);

  useEffect(() => {
    if (open) {
      setBodyMounted(true);
      return;
    }
    const timer = window.setTimeout(() => {
      setBodyMounted(false);
    }, 320);
    return () => window.clearTimeout(timer);
  }, [open]);

  const [shownLen, setShownLen] = useState(reasoning.length);
  const shownLenRef = useRef(reasoning.length);
  const shownFloatRef = useRef(reasoning.length);
  const speedRef = useRef(90);
  const lastGrowthRef = useRef(0);
  const prevReasoningRef = useRef(reasoning);
  const targetReasoningRef = useRef(reasoning);
  const streamingRef = useRef(streaming);
  const openRef = useRef(open);
  const prevOpenRef = useRef(open);

  targetReasoningRef.current = reasoning;
  streamingRef.current = streaming;
  openRef.current = open;

  if (open !== prevOpenRef.current) {
    prevOpenRef.current = open;
    if (open) {
      shownFloatRef.current = reasoning.length;
      shownLenRef.current = reasoning.length;
      if (shownLen !== reasoning.length) setShownLen(reasoning.length);
    }
  }

  if (reasoning !== prevReasoningRef.current) {
    const prev = prevReasoningRef.current;
    const samePrefix = open && reasoning.length >= prev.length && reasoning.startsWith(prev);
    if (samePrefix) {
      lastGrowthRef.current = typeof performance !== 'undefined' ? performance.now() : 0;
    } else {
      shownFloatRef.current = reasoning.length;
      shownLenRef.current = reasoning.length;
      if (shownLen !== reasoning.length) setShownLen(reasoning.length);
    }
    prevReasoningRef.current = reasoning;
  }

  const isRevealing = open && (streaming || shownLen < reasoning.length);
  const visibleReasoning =
    open && shownLen < reasoning.length
      ? reasoning.slice(0, snapCodePoint(reasoning, shownLen))
      : reasoning;
  const visibleSteps = useMemo(
    () =>
      isRevealing && shownLen < reasoning.length
        ? steps.filter((s) => (s.at ?? 0) <= visibleReasoning.length)
        : steps,
    [isRevealing, shownLen, reasoning.length, steps, visibleReasoning.length],
  );

  const timeline = useMemo(
    () => buildThinkingTimeline(visibleReasoning, visibleSteps),
    [visibleReasoning, visibleSteps],
  );
  const hasSearch = useMemo(
    () =>
      sources.length > 0 ||
      steps.some((s) => {
        if (s.kind === 'search' || s.kind === 'read') return true;
        const stepIcon = classifyToolStep(s.label, s.kind).icon;
        return stepIcon === IconWorldSearch || stepIcon === IconWorldWww;
      }),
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

  const needsPace = open && shownLen < reasoning.length;

  useEffect(() => {
    if (!open) return;
    const el = bodyRef.current;
    const initialScrollDiff =
      followRef.current && el ? Math.max(0, el.scrollHeight - el.clientHeight) - el.scrollTop : 0;
    if (!needsPace && initialScrollDiff <= 0.8) return;

    let raf = 0;
    let lastTick = performance.now();

    const step = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.004, (now - lastTick) / 1000));
      lastTick = now;

      const targetText = targetReasoningRef.current;
      const targetLen = targetText.length;
      const cur = shownLenRef.current;

      if (cur < targetLen) {
        const behind = targetLen - cur;
        const growing = streamingRef.current && now - lastGrowthRef.current < 450;
        const lagSec = streamingRef.current ? (growing ? 0.45 : 0.25) : 0.14;
        const maxCps = streamingRef.current ? 2400 : 6400;
        const wanted = Math.min(maxCps, Math.max(55, behind / lagSec));
        speedRef.current += (wanted - speedRef.current) * (1 - Math.exp(-dt / 0.22));

        shownFloatRef.current = Math.min(targetLen, shownFloatRef.current + speedRef.current * dt);
        let next = snapCodePoint(targetText, Math.floor(shownFloatRef.current));
        if (next === cur && shownFloatRef.current - cur >= 1) {
          next = snapCodePoint(targetText, cur + 1);
        }
        next = Math.min(targetLen, next);
        if (next !== cur) {
          if (shownFloatRef.current < next) shownFloatRef.current = next;
          shownLenRef.current = next;
          setShownLen(next);
        }
      }

      let stillScrolling = false;
      const scrollEl = bodyRef.current;
      if (followRef.current && scrollEl) {
        const targetTop = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
        const diff = targetTop - scrollEl.scrollTop;
        if (diff > 0.8) {
          scrollEl.scrollTop += diff * (1 - Math.exp(-dt / 0.08));
          stillScrolling = targetTop - scrollEl.scrollTop > 0.8;
        } else if (diff > 0) {
          scrollEl.scrollTop = targetTop;
        }
      }

      if (openRef.current && (shownLenRef.current < targetReasoningRef.current.length || stillScrolling)) {
        raf = window.requestAnimationFrame(step);
      }
    };

    raf = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(raf);
  }, [open, needsPace, visibleSteps.length]);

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
              <span className="devx-thinking-drawer-sec">{formatDurationHms(durationSec)}</span>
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
          onWheel={(e) => {
            if (e.deltaY < 0) {
              followRef.current = false;
            }
          }}
          onScroll={() => {
            const el = bodyRef.current;
            if (!el) return;
            const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
            if (distFromBottom < 24) {
              followRef.current = true;
            } else if (distFromBottom > 64) {
              followRef.current = false;
            }
          }}
        >
          {!bodyMounted ? null : timeline.length === 0 ? (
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
                            <BlockCachedMarkdownView
                              text={item.body}
                              serif={false}
                              streaming={activeThought || isRevealing}
                            />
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
                const stepInfo = classifyToolStep(st.label, st.kind, st.detail, st.name);
                const StepBrandIcon = stepInfo.isDocBrand ? stepInfo.icon : null;
                const titleText = stepDoneTitle(lang, st.label, st.kind, !running, st.name, st.detail);

                return (
                  <div key={item.key} className="devx-qwen-node">
                    <div className="devx-qwen-rail">
                      <span className={`devx-qwen-badge${running ? ' active' : st.status === 'error' ? ' error' : ' done'}`}>
                        {running ? (
                          <IconLoader2 size={12} className="devx-spin" />
                        ) : st.status === 'error' ? (
                          <IconX size={10} stroke={2.5} />
                        ) : (
                          <IconCheck size={10} stroke={2.6} />
                        )}
                      </span>
                      {!isLast && <span className="devx-qwen-line" />}
                    </div>
                    <div className="devx-qwen-content">
                      <div
                        className="devx-qwen-step-title"
                        style={
                          StepBrandIcon
                            ? { display: 'inline-flex', alignItems: 'center', gap: 6 }
                            : undefined
                        }
                      >
                        {StepBrandIcon && <StepBrandIcon size={16} />}
                        <span>{titleText}</span>
                      </div>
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

export { CompressedContextCard, formatCompactTokens } from '../../components/ContextCompactionCard';
