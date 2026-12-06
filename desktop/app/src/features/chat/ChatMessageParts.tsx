import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  IconArrowsVertical,
  IconBolt,
  IconBrain,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconCopy,
  IconDotsVertical,
  IconExternalLink,
  IconFileText,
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

export function classifyToolStep(rawLabel: string): {
  label: string;
  icon: React.ComponentType<{ size?: number; stroke?: number }>;
} {
  const s = rawLabel.toLowerCase();
  if (s.includes('web_search') || s.includes('поиск в интернете') || s.includes('search')) {
    return { label: 'Поиск в интернете', icon: IconWorldSearch };
  }
  if (s.includes('fetch_url') || s.includes('страниц') || s.includes('http')) {
    return { label: 'Читаю страницу', icon: IconWorldWww };
  }
  if (s.includes('memory') || s.includes('памят')) {
    return { label: 'Память', icon: IconNotebook };
  }
  if (s.includes('search_chats') || s.includes('чатам') || s.includes('истори')) {
    return { label: 'Поиск по чатам', icon: IconSearch };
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

function extractThinkingHeadline(reasoning: string): string {
  const clean = reasoning.trim();
  if (!clean) return trStatic('Думает…');
  const boldMatches = Array.from(clean.matchAll(/\*\*([^*\n]{3,60})\*\*/g));
  if (boldMatches.length > 0) {
    return boldMatches[boldMatches.length - 1][1].trim();
  }
  const sentences = clean
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/^[#*\-\s>]+/, '').trim())
    .filter((s) => s.length >= 6);
  const last = sentences[sentences.length - 1];
  if (!last) return trStatic('Думает…');
  const words = last.split(/\s+/).slice(0, 6).join(' ');
  return words.length < last.length ? `${words}…` : words;
}

export function FlyingUserBubble({
  isLatest,
  children,
}: {
  isLatest: boolean;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (!isLatest || !ref.current) return;
    const from = consumeSendFlight();
    if (!from) return;
    const el = ref.current;
    const to = el.getBoundingClientRect();
    const dx = from.left + from.width * 0.35 - to.left;
    const dy = from.top - to.top;
    if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
    el.animate(
      [
        { transform: `translate(${dx}px, ${dy}px) scale(0.94)`, opacity: 0.72 },
        { transform: 'translate(0, 0) scale(1)', opacity: 1 },
      ],
      { duration: 340, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
  }, [isLatest]);

  return (
    <div ref={ref} className="devx-msg-user">
      {children}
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

export function LiveAssistantStatus({
  streaming,
  reasoning,
  steps,
  sources,
  onOpenThinking,
}: {
  streaming: boolean;
  reasoning: string;
  steps: ChatStep[];
  sources: ChatSource[];
  onOpenThinking: () => void;
}) {
  const lang = useAppLang();
  const runningStep = [...steps].reverse().find((s) => s.status === 'running') ?? steps[steps.length - 1];
  const hasAnyThinking = Boolean(reasoning.trim() || steps.length > 0);
  const show = streaming && hasAnyThinking;

  const activeInfo = runningStep ? classifyToolStep(runningStep.label) : null;
  const StepIcon = activeInfo?.icon;
  const textLabel = activeInfo
    ? `${tr(lang, activeInfo.label)}${runningStep?.detail ? ` · ${runningStep.detail}` : ''}`
    : tr(lang, extractThinkingHeadline(reasoning));

  return (
    <div className={`devx-live-status-wrap${show ? '' : ' collapsed'}`}>
      <div className="devx-live-status-inner">
        <button type="button" className="devx-live-status-btn" onClick={onOpenThinking}>
          {StepIcon ? <StepIcon size={17} stroke={1.85} /> : <ThinkingSparkle size={18} />}
          <span>{textLabel}</span>
          <IconChevronRight size={15} stroke={1.8} style={{ color: 'var(--devx-text-disabled)' }} />
        </button>

        {sources.length > 0 && (
          <div className="devx-session-meta" style={{ marginBottom: 8, paddingLeft: 4 }}>
            {tr(lang, 'Просмотрено сайтов: {0}', sources.length)}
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

export function ThinkingTimelineModal({
  open,
  onClose,
  reasoning,
  steps,
  durationSec,
}: {
  open: boolean;
  onClose: () => void;
  reasoning: string;
  steps: ChatStep[];
  durationSec?: number;
}) {
  const lang = useAppLang();
  return (
    <AndroidModal open={open} title={tr(lang, 'Размышления')} onClose={onClose} width={560}>
      {durationSec ? (
        <div className="devx-session-meta" style={{ marginBottom: 4 }}>
          {tr(lang, 'Размышлял {0} с', durationSec)}
        </div>
      ) : null}

      {steps.length > 0 && (
        <div className="devx-android-group">
          {steps.map((st, idx) => {
            const info = classifyToolStep(st.label);
            const Icon = info.icon;
            return (
              <div key={st.id}>
                {idx > 0 && <div className="devx-android-divider" />}
                <div className="devx-android-static-row">
                  <span className="devx-android-row-left">
                    <span className="devx-android-row-icon">
                      <Icon size={18} stroke={1.8} />
                    </span>
                    <div>
                      <div className="devx-android-row-title">{tr(lang, info.label)}</div>
                      {st.detail && <div className="devx-session-meta">{st.detail}</div>}
                    </div>
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {reasoning.trim() ? (
        <div className="devx-android-group" style={{ padding: '14px 18px' }}>
          <MarkdownView text={reasoning} serif={false} />
        </div>
      ) : steps.length === 0 ? (
        <div className="devx-empty-note" style={{ padding: '24px 12px' }}>
          {tr(lang, 'Нет записей размышлений.')} </div>
      ) : null}
    </AndroidModal>
  );
}

export function SelectTextModal({
  text,
  onClose,
}: {
  text: string | null;
  onClose: () => void;
}) {
  const lang = useAppLang();
  return (
    <AndroidModal open={text !== null} title={tr(lang, 'Выделить текст')} onClose={onClose} width={560}>
      <textarea
        readOnly
        className="devx-field-input devx-field-textarea"
        rows={14}
        value={text ?? ''}
        onFocus={(e) => e.currentTarget.select()}
      />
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
  return (
    <AndroidModal open={sources !== null} title={tr(lang, 'Посещённые сайты')} onClose={onClose} width={520}>
      <div className="devx-android-group">
        {(sources ?? []).map((src, idx) => (
          <div key={`${src.url}-${idx}`}>
            {idx > 0 && <div className="devx-android-divider" />}
            <a
              href={src.url}
              target="_blank"
              rel="noreferrer noopener"
              className="devx-android-row"
              style={{ textDecoration: 'none' }}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="devx-android-row-title">{src.title || src.url}</div>
                <div className="devx-session-meta">{src.url}</div>
              </div>
              <IconExternalLink size={17} stroke={1.8} style={{ color: 'var(--devx-text-secondary)' }} />
            </a>
          </div>
        ))}
      </div>
    </AndroidModal>
  );
}
