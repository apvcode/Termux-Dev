import { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  IconArrowUp,
  IconBulb,
  IconCheck,
  IconChevronRight,
  IconLoader2,
  IconPlayerStop,
  IconTrash,
  IconX,
} from '@tabler/icons-react';
import type { DesktopCoreClient } from '../../api/coreClient';
import { ThinkingSparkle } from '../../components/Ceremony';
import { StreamingMarkdownView } from '../../components/MarkdownView';
import { tr, useAppLang } from '../../i18n';
import { type BtwMessage, type BtwState, useAgentStore } from '../../stores/agentStore';

interface BtwSideDrawerProps {
  client: DesktopCoreClient;
  sessionId: string | null;
  onClose: () => void;
  onNotify?: (msg: string) => void;
  btwOverride?: BtwState;
}

const BtwAssistantTurn = memo(function BtwAssistantTurn({
  msg,
}: {
  msg: BtwMessage;
}) {
  const lang = useAppLang();
  const hasReasoning = Boolean(msg.reasoning && msg.reasoning.trim().length > 0);
  const [userToggled, setUserToggled] = useState<boolean | null>(null);

  // Auto-open reasoning while streaming thoughts before the main answer begins,
  // unless the user explicitly toggled it.
  const isThinkingActive = Boolean(msg.streaming && hasReasoning && !msg.text);
  const reasoningOpen = userToggled !== null ? userToggled : isThinkingActive;

  const tools = msg.tools ?? [];

  return (
    <div className="devx-btw-msg assistant">
      {hasReasoning && (
        <div className={`devx-btw-thought${reasoningOpen ? ' open' : ''}`}>
          <button
            type="button"
            className="devx-btw-thought-toggle"
            onClick={() => setUserToggled((prev) => (prev !== null ? !prev : !reasoningOpen))}
          >
            {isThinkingActive ? (
              <ThinkingSparkle size={15} />
            ) : (
              <IconBulb size={13} className="devx-btw-thought-icon" />
            )}
            <span>
              {isThinkingActive
                ? tr(lang, 'Рассуждаю…')
                : msg.reasoningSec
                  ? tr(lang, 'Рассуждения · {0}с', msg.reasoningSec)
                  : tr(lang, 'Рассуждения')}
            </span>
            <IconChevronRight
              size={13}
              className={`devx-btw-thought-chevron${reasoningOpen ? ' open' : ''}`}
            />
          </button>
          {reasoningOpen && (
            <div className="devx-btw-thought-body">
              <StreamingMarkdownView
                text={msg.reasoning ?? ''}
                streaming={Boolean(msg.streaming && !msg.text)}
                serif={false}
              />
            </div>
          )}
        </div>
      )}

      {tools.length > 0 && (
        <div className="devx-btw-tools">
          {tools.map((t) => (
            <div key={t.id} className="devx-btw-tool-row">
              {t.done ? (
                <IconCheck size={12} className="devx-btw-tool-icon done" />
              ) : (
                <IconLoader2 size={12} className="devx-btw-tool-icon devx-spin" />
              )}
              <span className="devx-btw-tool-label">{t.label || t.name}</span>
            </div>
          ))}
        </div>
      )}

      {msg.text ? (
        <div className="devx-btw-answer">
          <StreamingMarkdownView
            text={msg.text}
            streaming={Boolean(msg.streaming)}
            serif={false}
          />
        </div>
      ) : msg.streaming && !hasReasoning && tools.length === 0 ? (
        <div className="devx-btw-thinking-placeholder">
          <ThinkingSparkle size={18} />
          <span>{tr(lang, 'Думаю…')}</span>
        </div>
      ) : null}

      {msg.stopped && !msg.streaming && (
        <div className="devx-btw-status-note">{tr(lang, 'Остановлено')}</div>
      )}
      {msg.error && !msg.streaming && (
        <div className="devx-btw-error-note">{msg.error}</div>
      )}
    </div>
  );
});

export const BtwSideDrawer = memo(function BtwSideDrawer({
  client,
  sessionId,
  onClose,
  onNotify,
  btwOverride,
}: BtwSideDrawerProps) {
  const lang = useAppLang();
  const storeBtw = useAgentStore((s) => s.btw);
  const btw = btwOverride ?? storeBtw;
  const resetBtwLocal = useAgentStore((s) => s.resetBtwLocal);

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const stickBottomRef = useRef(true);

  const open = btw.open;
  const running = btw.running || sending;

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (open) {
      const id = window.setTimeout(() => {
        inputRef.current?.focus();
      }, 120);
      return () => window.clearTimeout(id);
    }
  }, [open]);

  const handleScroll = useCallback(() => {
    const el = bodyRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickBottomRef.current = dist < 64;
  }, []);

  useEffect(() => {
    if (!open || !stickBottomRef.current) return;
    const el = bodyRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [open, btw.messages]);

  const handleSend = useCallback(async () => {
    const q = draft.trim();
    if (!q || !sessionId || running) return;
    setDraft('');
    setSending(true);
    stickBottomRef.current = true;
    try {
      const res = await client.call<{ ok?: boolean; error?: string }>(
        'session.btw',
        { s: sessionId, question: q },
        300_000,
      );
      if (res && res.ok === false && res.error) {
        onNotify?.(res.error);
      }
    } catch (err: any) {
      onNotify?.(err?.message || tr(lang, 'Не удалось выполнить /btw.'));
    } finally {
      setSending(false);
    }
  }, [client, draft, lang, onNotify, running, sessionId]);

  const handleStop = useCallback(async () => {
    if (!sessionId) return;
    try {
      await client.call('session.btw.stop', { s: sessionId });
    } catch {}
  }, [client, sessionId]);

  const handleReset = useCallback(async () => {
    if (!sessionId || running) return;
    resetBtwLocal();
    try {
      await client.call('session.btw.reset', { s: sessionId });
    } catch {}
  }, [client, resetBtwLocal, running, sessionId]);

  return (
    <aside
      className={`devx-thinking-drawer devx-btw-drawer${open ? ' open' : ''}`}
      aria-hidden={!open}
    >
      <div className="devx-thinking-drawer-inner devx-btw-drawer-inner">
        <div className="devx-thinking-drawer-head">
          <div className="devx-thinking-drawer-title-wrap">
            <span className="devx-thinking-drawer-title">/btw</span>
            <span className="devx-btw-readonly-badge">{tr(lang, 'только чтение')}</span>
          </div>
          <div className="devx-btw-head-actions">
            {btw.messages.length > 0 && !running && (
              <button
                type="button"
                className="devx-icon-btn"
                title={tr(lang, 'Очистить чат /btw')}
                onClick={handleReset}
              >
                <IconTrash size={15} />
              </button>
            )}
            <button
              type="button"
              className="devx-icon-btn"
              title={tr(lang, 'Закрыть (Esc)')}
              onClick={onClose}
            >
              <IconX size={16} />
            </button>
          </div>
        </div>

        <div
          ref={bodyRef}
          className="devx-thinking-drawer-body devx-btw-drawer-body"
          onScroll={handleScroll}
        >
          {btw.messages.length === 0 ? (
            <div className="devx-btw-empty">
              <div className="devx-btw-empty-title">{tr(lang, 'Побочный чат /btw')}</div>
              <div className="devx-btw-empty-desc">
                {tr(
                  lang,
                  'Спросите что угодно про текущий разговор или проект. Панель читает файлы и не меняет историю основного агента.',
                )}
              </div>
            </div>
          ) : (
            <div className="devx-btw-messages">
              {btw.messages.map((msg) =>
                msg.role === 'user' ? (
                  <div key={msg.id} className="devx-btw-msg user">
                    <div className="devx-btw-user-bubble">{msg.text}</div>
                  </div>
                ) : (
                  <BtwAssistantTurn key={msg.id} msg={msg} />
                ),
              )}
            </div>
          )}
        </div>

        <div className="devx-btw-composer-wrap">
          <div className="devx-btw-composer">
            <textarea
              ref={inputRef}
              className="devx-btw-input"
              rows={1}
              value={draft}
              placeholder={tr(lang, 'Спросить про чат или проект…')}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
            />
            {running ? (
              <button
                type="button"
                className="devx-btw-send-btn stop"
                title={tr(lang, 'Остановить')}
                onClick={handleStop}
              >
                <IconPlayerStop size={14} />
              </button>
            ) : (
              <button
                type="button"
                className="devx-btw-send-btn"
                disabled={!draft.trim() || !sessionId}
                title={tr(lang, 'Отправить')}
                onClick={() => void handleSend()}
              >
                <IconArrowUp size={15} />
              </button>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
});
