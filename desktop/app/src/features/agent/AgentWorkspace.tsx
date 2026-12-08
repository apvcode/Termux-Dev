import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { IconCheck, IconEdit, IconFolder, IconLoader2, IconTerminal2, IconTrash, IconX } from '@tabler/icons-react';
import type { DesktopCoreClient } from '../../api/coreClient';
import { tr, useAppLang } from '../../i18n';
import { DropZoneOverlay } from '../../components/ComposerAttachmentBar';
import { ThinkingSparkle } from '../../components/Ceremony';
import { MarkdownView } from '../../components/MarkdownView';
import { ReasoningBlock } from '../../components/ReasoningBlock';
import { ToolCard } from '../../components/ToolCard';
import { useFileDrop } from '../../hooks/useFileDropAndPaste';
import { useAgentStore } from '../../stores/agentStore';
import type { DraftAttachment } from '../chat/attachments';
import { Composer } from './Composer';
import { AskCard, PermCard, PlanCard } from './InteractiveCards';
import { uploadFilesToCore } from './uploadAgentFiles';

export function AgentWorkspace({
  client,
  onDeleted,
}: {
  client: DesktopCoreClient;
  onDeleted: (id: string) => void;
}) {
  const lang = useAppLang();
  const activeSessionId = useAgentStore((s) => s.activeSessionId);
  const sessionState = useAgentStore((s) => s.sessionState);
  const items = useAgentStore((s) => s.items);
  const liveText = useAgentStore((s) => s.liveText);
  const liveReasoning = useAgentStore((s) => s.liveReasoning);
  const pendingPerm = useAgentStore((s) => s.pendingPerm);
  const pendingAsk = useAgentStore((s) => s.pendingAsk);
  const pendingPlan = useAgentStore((s) => s.pendingPlan);
  const commands = useAgentStore((s) => s.commands);
  const loadingSession = useAgentStore((s) => s.loadingSession);
  const errorBanner = useAgentStore((s) => s.errorBanner);
  const setErrorBanner = useAgentStore((s) => s.setErrorBanner);
  const appendSystemNotice = useAgentStore((s) => s.appendSystemNotice);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const feedRef = useRef<HTMLDivElement | null>(null);
  const stickBottomRef = useRef(true);
  const prevSessionIdRef = useRef<string | null>(null);
  const addFilesRef = useRef<((files: FileList | File[]) => Promise<void>) | null>(null);
  const { dragActive, dropProps } = useFileDrop((files) => {
    void addFilesRef.current?.(files);
  });
  const registerAddFiles = useCallback((fn: ((files: FileList | File[]) => Promise<void>) | null) => {
    addFilesRef.current = fn;
  }, []);

  useLayoutEffect(() => {
    if (activeSessionId === prevSessionIdRef.current) return;
    prevSessionIdRef.current = activeSessionId;
    setEditingTitle(false);
    stickBottomRef.current = true;
    const el = feedRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [activeSessionId]);

  useEffect(() => {
    const el = feedRef.current;
    if (!el || !stickBottomRef.current) return;
    let raf = 0;
    raf = window.requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
    return () => window.cancelAnimationFrame(raf);
  }, [activeSessionId, items.length, liveText, liveReasoning, pendingPerm?.id, pendingAsk?.id, pendingPlan?.id]);

  if (!activeSessionId || !sessionState) return null;

  const handleScroll = () => {
    const el = feedRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickBottomRef.current = dist < 80;
  };

  const sendText = async (raw: string, attachments: DraftAttachment[] = []) => {
    const trimmed = raw.trim();
    if (!trimmed && attachments.length === 0) return;
    setErrorBanner(null);
    try {
      if (attachments.length === 0) {
        if (trimmed === '/compact') {
          await client.call('session.compact', { s: activeSessionId }, 180_000);
          return;
        }
        if (trimmed === '/undo') {
          await client.call('session.undo', { s: activeSessionId });
          return;
        }
        if (trimmed === '/clear') {
          await client.call('session.reset', { s: activeSessionId });
          return;
        }
        if (trimmed === '/plan') {
          await client.call('session.mode', { s: activeSessionId, plan: !sessionState.plan });
          return;
        }
        if (trimmed === '/agent') {
          await client.call('session.mode', { s: activeSessionId, plan: false, yolo: false, extra: false });
          return;
        }
        if (trimmed === '/yolo') {
          await client.call('session.mode', { s: activeSessionId, plan: false, yolo: true, extra: false });
          return;
        }
        if (trimmed === '/extra') {
          await client.call('session.mode', { s: activeSessionId, plan: false, yolo: true, extra: true });
          return;
        }
        if (trimmed === '/trust') {
          await client.call('session.trust', { s: activeSessionId });
          return;
        }
        if (trimmed === '/info') {
          const info = await client.call<any>('session.info', { s: activeSessionId });
          const ctx = info?.context ?? {};
          const usage = info?.usage ?? {};
          const pct = ctx.limit > 0 ? Math.min(100, Math.round((Number(ctx.total ?? 0) / Number(ctx.limit)) * 100)) : 0;
          const costStr = `${usage.estimated ? '~' : ''}$${Number(usage.totalCost ?? sessionState.cost ?? 0).toFixed(4)}`;
          const promptTok = Number(usage.promptTokens ?? 0).toLocaleString();
          const compTok = Number(usage.completionTokens ?? 0).toLocaleString();
          appendSystemNotice(
            tr(
              lang,
              'Контекст: {0}% ({1} / {2}) · Запросов: {3} · Токены: {4} вх / {5} исх · Стоимость: {6}',
              pct,
              Number(ctx.total ?? 0).toLocaleString(),
              Number(ctx.limit ?? 0).toLocaleString(),
              usage.requests ?? 0,
              promptTok,
              compTok,
              costStr,
            ),
          );
          stickBottomRef.current = true;
          return;
        }
        if (trimmed === '/tasks') {
          const list = await client.call<any[]>('session.tasks', { s: activeSessionId });
          if (!Array.isArray(list) || list.length === 0) {
            appendSystemNotice(tr(lang, 'Нет активных фоновых задач.'));
          } else {
            const lines = list
              .map((t) => `• ${t.label || t.id} [${t.status}]${t.command ? ` — ${t.command}` : ''}`)
              .join('\n');
            appendSystemNotice(tr(lang, 'Фоновые задачи ({0}):\n{1}', list.length, lines));
          }
          stickBottomRef.current = true;
          return;
        }
        if (trimmed === '/mcp' || trimmed.startsWith('/mcp ')) {
          const args = trimmed === '/mcp' ? '' : trimmed.slice(5).trim();
          const res = await client.call<{ ok?: boolean; text?: string }>(
            'session.mcp',
            { s: activeSessionId, args },
            120_000,
          );
          appendSystemNotice(res?.text || tr(lang, 'Нет данных о MCP-серверах.'));
          stickBottomRef.current = true;
          return;
        }
      }

      let toSend = trimmed;
      if (trimmed.startsWith('/')) {
        const expanded = await client.call<{ text: string | null }>('session.expand', {
          s: activeSessionId,
          line: trimmed,
        }).catch(() => ({ text: null }));
        if (expanded?.text) toSend = expanded.text;
      }
      const fileUids = attachments.length > 0 ? await uploadFilesToCore(client, attachments) : [];
      stickBottomRef.current = true;
      await client.call('session.send', {
        s: activeSessionId,
        text: toSend,
        ...(fileUids.length > 0 ? { files: fileUids } : {}),
      });
    } catch (err: any) {
      setErrorBanner(err?.message ?? tr(lang, 'Не удалось отправить сообщение'));
    }
  };

  const saveRename = async () => {
    const next = titleDraft.trim();
    setEditingTitle(false);
    if (!next || next === sessionState.title) return;
    try {
      await client.call('session.rename', { s: activeSessionId, title: next });
    } catch (err: any) {
      setErrorBanner(err?.message ?? tr(lang, 'Не удалось переименовать сессию'));
    }
  };

  const deleteSession = async () => {
    try {
      await client.call('session.delete', { id: activeSessionId });
      onDeleted(activeSessionId);
    } catch (err: any) {
      setErrorBanner(err?.message ?? tr(lang, 'Не удалось удалить сессию'));
    }
  };

  return (
    <div className="devx-workspace" {...dropProps}>
      <DropZoneOverlay active={dragActive} />
      <div className="devx-ws-header">
        <div className="devx-ws-title-block">
          {editingTitle ? (
            <form
              style={{ display: 'flex', gap: 6, alignItems: 'center' }}
              onSubmit={(e) => {
                e.preventDefault();
                void saveRename();
              }}
            >
              <input
                type="text"
                className="devx-input"
                autoFocus
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={() => void saveRename()}
              />
              <button type="submit" className="devx-icon-btn" title={tr(lang, 'Сохранить')}>
                <IconCheck size={16} />
              </button>
            </form>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <h2 className="devx-ws-title">{sessionState.title || tr(lang, 'Новая сессия')}</h2>
              <button
                type="button"
                className="devx-icon-btn"
                title={tr(lang, 'Переименовать')}
                onClick={() => {
                  setTitleDraft(sessionState.title || '');
                  setEditingTitle(true);
                }}
              >
                <IconEdit size={15} />
              </button>
              {sessionState.terminal && (
                <span className="devx-badge">
                  <IconTerminal2 size={13} />
                  {tr(lang, 'терминал')} </span>
              )}
            </div>
          )}
          <div className="devx-ws-cwd">
            <IconFolder size={13} />
            <span>{sessionState.cwd}</span>
          </div>
        </div>

        <button type="button" className="devx-icon-btn danger" onClick={() => void deleteSession()} title={tr(lang, 'Удалить сессию')}>
          <IconTrash size={17} />
        </button>
      </div>

      {errorBanner && <div className="devx-error-banner">{errorBanner}</div>}

      <div className="devx-feed" ref={feedRef} onScroll={handleScroll}>
        <div className="devx-feed-inner">
          {loadingSession ? (
            <div className="devx-empty-feed">
              <IconLoader2 size={20} className="devx-spin" />
              <span>{tr(lang, 'Загрузка сессии…')}</span>
            </div>
          ) : items.length === 0 && !liveText && !liveReasoning ? (
            <div className="devx-empty-feed">
              <h3 className="devx-greeting" style={{ fontSize: 24, lineHeight: '32px' }}>
                {tr(lang, 'Готов к работе в {0}', sessionState.cwd.split(/[\\/]/).pop() || sessionState.cwd)}
              </h3>
              <p className="devx-reply-sample">
                {tr(lang, 'Опишите задачу ниже. Агент может читать и править файлы, запускать команды и предлагать план.')} </p>
            </div>
          ) : (
            items.map((item, idx) => {
              switch (item.k) {
                case 'user':
                  return (
                    <div key={idx} className="devx-msg-user">
                      <div className="devx-msg-user-bubble">
                        <div>{item.text}</div>
                        {((item.files && item.files.length > 0) || (item.images ?? 0) > 0) && (
                          <div className="devx-msg-attachments">
                            {item.files?.map((f, i) => (
                              <span key={i} className="devx-file-chip">
                                {f}
                              </span>
                            ))}
                            {(item.images ?? 0) > 0 && (
                              <span className="devx-file-chip">{tr(lang, 'Изображений: {0}', item.images ?? 0)}</span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                case 'thought':
                  return <ReasoningBlock key={idx} text={item.text} sec={item.sec} />;
                case 'assistant':
                  return (
                    <div key={idx} className="devx-msg-assistant">
                      <MarkdownView text={item.text} serif />
                    </div>
                  );
                case 'tool':
                  return (
                    <ToolCard
                      key={item.id || idx}
                      name={item.name}
                      desc={item.desc}
                      args={item.args}
                      result={item.result}
                    />
                  );
                case 'compact':
                  return (
                    <div key={idx} className="devx-feed-notice">
                      {tr(lang, 'Контекст сжат: {0}', item.text)}
                    </div>
                  );
                case 'media':
                  return (
                    <div key={idx} className="devx-feed-notice">
                      {tr(lang, 'Файл от агента: {0} ({1} КБ)', item.name, Math.round(item.size / 1024))}
                    </div>
                  );
                case 'note':
                case 'system':
                  return (
                    <div key={idx} className="devx-feed-notice">
                      {item.text}
                    </div>
                  );
                case 'error':
                  return (
                    <div key={idx} className="devx-error-banner">
                      {item.text}
                    </div>
                  );
                default:
                  return null;
              }
            })
          )}

          {liveReasoning && <ReasoningBlock text={liveReasoning} streaming />}
          {liveText && (
            <div className="devx-msg-assistant">
              <MarkdownView text={liveText} serif />
            </div>
          )}

          {sessionState.running && !liveText && !liveReasoning && !pendingPerm && !pendingAsk && (
            <div className="devx-working-indicator">
              <ThinkingSparkle size={20} />
              <span>{tr(lang, 'Агент работает…')}</span>
            </div>
          )}

          {pendingPerm && (
            <PermCard
              perm={pendingPerm}
              onAnswer={(id, answer) => void client.call('perm.answer', { s: activeSessionId, id, answer })}
            />
          )}
          {pendingPlan && (
            <PlanCard
              plan={pendingPlan}
              onDecide={(id, choice) => void client.call('plan.decide', { s: activeSessionId, id, choice })}
            />
          )}
          {pendingAsk && (
            <AskCard
              ask={pendingAsk}
              onAnswer={(id, answers) => void client.call('ask.answer', { s: activeSessionId, id, answers })}
            />
          )}
        </div>
      </div>

      {(() => {
        const ctxPct =
          sessionState.ctx?.limit > 0
            ? Math.min(100, Math.round((sessionState.ctx.used / sessionState.ctx.limit) * 100))
            : 0;
        return (
          <div className="devx-agent-statusbar">
            <div className="devx-agent-status-left">
              {sessionState.plan && (
                <button
                  type="button"
                  className="devx-plan-pill"
                  onClick={() =>
                    void client
                      .call('session.mode', { s: activeSessionId, plan: false })
                      .catch((err: any) => setErrorBanner(err?.message ?? tr(lang, 'Не удалось выйти из режима Plan')))
                  }
                  title={tr(lang, 'Выйти из режима планирования')}
                >
                  <span>Plan</span>
                  <IconX size={12} />
                </button>
              )}
            </div>
            <span
              className="devx-agent-metrics"
              title={tr(lang, '{0} / {1} токенов', sessionState.ctx?.used ?? 0, sessionState.ctx?.limit ?? 0)}
            >
              {tr(lang, 'контекст {0}%', ctxPct)} · {sessionState.costEstimated ? '~' : ''}${Number(sessionState.cost ?? 0).toFixed(4)}
            </span>
          </div>
        );
      })()}

      <Composer
        client={client}
        running={sessionState.running}
        commands={commands}
        onSend={(t, atts) => void sendText(t, atts)}
        onStop={() => void client.call('session.stop', { s: activeSessionId })}
        onNotify={setErrorBanner}
        registerAddFiles={registerAddFiles}
      />
    </div>
  );
}
