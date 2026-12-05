import { useEffect, useRef, useState } from 'react';
import { IconCheck, IconEdit, IconFolder, IconLoader2, IconTerminal2, IconTrash } from '@tabler/icons-react';
import type { DesktopCoreClient } from '../../api/coreClient';
import { MarkdownView } from '../../components/MarkdownView';
import { ReasoningBlock } from '../../components/ReasoningBlock';
import { ToolCard } from '../../components/ToolCard';
import { useAgentStore } from '../../stores/agentStore';
import { Composer } from './Composer';
import { AskCard, PermCard, PlanCard } from './InteractiveCards';
import { ModelEffortBar } from './ModelEffortBar';

export function AgentWorkspace({
  client,
  onDeleted,
}: {
  client: DesktopCoreClient;
  onDeleted: (id: string) => void;
}) {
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

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const feedRef = useRef<HTMLDivElement | null>(null);
  const stickBottomRef = useRef(true);

  useEffect(() => {
    setEditingTitle(false);
    stickBottomRef.current = true;
  }, [activeSessionId]);

  useEffect(() => {
    const el = feedRef.current;
    if (!el || !stickBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [items.length, liveText, liveReasoning, pendingPerm?.id, pendingAsk?.id, pendingPlan?.id]);

  if (!activeSessionId || !sessionState) return null;

  const handleScroll = () => {
    const el = feedRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickBottomRef.current = dist < 80;
  };

  const sendText = async (raw: string) => {
    const trimmed = raw.trim();
    setErrorBanner(null);
    try {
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
        await client.call('session.mode', { s: activeSessionId, plan: false, yolo: false });
        return;
      }
      if (trimmed === '/yolo') {
        await client.call('session.mode', { s: activeSessionId, plan: false, yolo: true });
        return;
      }

      let toSend = trimmed;
      if (trimmed.startsWith('/')) {
        const expanded = await client.call<{ text: string | null }>('session.expand', {
          s: activeSessionId,
          line: trimmed,
        }).catch(() => ({ text: null }));
        if (expanded?.text) toSend = expanded.text;
      }
      stickBottomRef.current = true;
      await client.call('session.send', { s: activeSessionId, text: toSend });
    } catch (err: any) {
      setErrorBanner(err?.message ?? 'Не удалось отправить сообщение');
    }
  };

  const saveRename = async () => {
    const next = titleDraft.trim();
    setEditingTitle(false);
    if (!next || next === sessionState.title) return;
    try {
      await client.call('session.rename', { s: activeSessionId, title: next });
    } catch (err: any) {
      setErrorBanner(err?.message ?? 'Не удалось переименовать сессию');
    }
  };

  const deleteSession = async () => {
    try {
      await client.call('session.delete', { id: activeSessionId });
      onDeleted(activeSessionId);
    } catch (err: any) {
      setErrorBanner(err?.message ?? 'Не удалось удалить сессию');
    }
  };

  return (
    <div className="devx-workspace">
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
              <button type="submit" className="devx-icon-btn" title="Сохранить">
                <IconCheck size={16} />
              </button>
            </form>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <h2 className="devx-ws-title">{sessionState.title || 'Новая сессия'}</h2>
              <button
                type="button"
                className="devx-icon-btn"
                title="Переименовать"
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
                  терминал
                </span>
              )}
            </div>
          )}
          <div className="devx-ws-cwd">
            <IconFolder size={13} />
            <span>{sessionState.cwd}</span>
          </div>
        </div>

        <button type="button" className="devx-icon-btn danger" onClick={() => void deleteSession()} title="Удалить сессию">
          <IconTrash size={17} />
        </button>
      </div>

      {errorBanner && <div className="devx-error-banner">{errorBanner}</div>}

      <div className="devx-feed" ref={feedRef} onScroll={handleScroll}>
        <div className="devx-feed-inner">
          {loadingSession ? (
            <div className="devx-empty-feed">
              <IconLoader2 size={20} className="devx-spin" />
              <span>Загрузка сессии…</span>
            </div>
          ) : items.length === 0 && !liveText && !liveReasoning ? (
            <div className="devx-empty-feed">
              <h3 className="devx-greeting" style={{ fontSize: 24, lineHeight: '32px' }}>
                Готов к работе в {sessionState.cwd.split(/[\\/]/).pop() || sessionState.cwd}
              </h3>
              <p className="devx-reply-sample">
                Опишите задачу ниже. Агент может читать и править файлы, запускать команды и предлагать план.
              </p>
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
                              <span className="devx-file-chip">Изображений: {item.images}</span>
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
                      Контекст сжат: {item.text}
                    </div>
                  );
                case 'media':
                  return (
                    <div key={idx} className="devx-feed-notice">
                      Файл от агента: {item.name} ({Math.round(item.size / 1024)} КБ)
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
              <IconLoader2 size={15} className="devx-spin" />
              <span>Агент работает…</span>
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

      <ModelEffortBar client={client} onNotify={setErrorBanner} />

      <Composer
        running={sessionState.running}
        commands={commands}
        onSend={(t) => void sendText(t)}
        onStop={() => void client.call('session.stop', { s: activeSessionId })}
      />
    </div>
  );
}
