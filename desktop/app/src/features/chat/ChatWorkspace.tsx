import { useCallback, useEffect, useRef, useState } from 'react';
import {
  IconArrowUp,
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconCopy,
  IconEdit,
  IconExternalLink,
  IconFile,
  IconFolder,
  IconLoader2,
  IconPin,
  IconPinnedFilled,
  IconPlayerStop,
  IconPlus,
  IconRefresh,
  IconSend,
  IconTrash,
  IconWorld,
  IconX,
} from '@tabler/icons-react';
import { DesktopCoreClient } from '../../api/coreClient';
import { MarkdownView } from '../../components/MarkdownView';
import { ReasoningBlock } from '../../components/ReasoningBlock';
import { AttachmentRecord, ChatFullPayload, MessageRecord, useChatStore } from '../../stores/chatStore';
import { DraftAttachment, filesToDraftAttachments } from './attachments';

interface ChatWorkspaceProps {
  client: DesktopCoreClient;
  onRefreshLists: () => void;
  onDeleted: (chatId: string) => void;
}

export function ChatWorkspace({
  client,
  onRefreshLists,
  onDeleted,
}: ChatWorkspaceProps) {
  const activeChatId = useChatStore((s) => s.activeChatId);
  const activeChat = useChatStore((s) => s.activeChat);
  const activePath = useChatStore((s) => s.activePath);
  const siblingsMap = useChatStore((s) => s.siblingsMap);
  const attachmentsById = useChatStore((s) => s.attachmentsById);
  const webSearchEnabled = useChatStore((s) => s.webSearchEnabled);
  const streaming = useChatStore((s) => s.streaming);
  const loadingChat = useChatStore((s) => s.loadingChat);
  const errorBanner = useChatStore((s) => s.errorBanner);
  const setWebSearchEnabled = useChatStore((s) => s.setWebSearchEnabled);
  const setErrorBanner = useChatStore((s) => s.setErrorBanner);
  const loadChatPayload = useChatStore((s) => s.loadChatPayload);
  const clearPendingQuestion = useChatStore((s) => s.clearPendingQuestion);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [prompt, setPrompt] = useState('');
  const [draftFiles, setDraftFiles] = useState<DraftAttachment[]>([]);
  const [sending, setSending] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [blobUrls, setBlobUrls] = useState<Record<string, string>>({});
  const [questionChoices, setQuestionChoices] = useState<Record<number, string>>({});
  const [questionCustom, setQuestionCustom] = useState<Record<number, string>>({});

  const feedRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stickBottomRef = useRef(true);
  const requestedHashesRef = useRef<Set<string>>(new Set());

  const reloadCurrentChat = useCallback(async () => {
    if (!activeChatId) return;
    try {
      const payload = await client.call<ChatFullPayload>('chat.get', { chatId: activeChatId });
      loadChatPayload(payload);
    } catch {}
  }, [activeChatId, client, loadChatPayload]);

  useEffect(() => {
    setEditingTitle(false);
    setEditingMsgId(null);
    setQuestionChoices({});
    setQuestionCustom({});
    stickBottomRef.current = true;
  }, [activeChatId]);

  useEffect(() => {
    setQuestionChoices({});
    setQuestionCustom({});
  }, [streaming?.pendingQuestion?.qid]);

  // Fetch image blobs referenced by visible messages
  useEffect(() => {
    const needed: AttachmentRecord[] = [];
    for (const msg of activePath) {
      for (const attId of msg.attachmentIds || []) {
        const att = attachmentsById[attId];
        if (att && att.kind === 'image' && !blobUrls[att.blobHash] && !requestedHashesRef.current.has(att.blobHash)) {
          needed.push(att);
        }
      }
    }
    if (needed.length === 0) return;
    for (const att of needed) {
      requestedHashesRef.current.add(att.blobHash);
      void client
        .call<{ dataUrl: string }>('blob.get', { hash: att.blobHash, mime: att.mime })
        .then((res) => {
          if (res?.dataUrl) {
            setBlobUrls((prev) => ({ ...prev, [att.blobHash]: res.dataUrl }));
          }
        })
        .catch(() => {
          requestedHashesRef.current.delete(att.blobHash);
        });
    }
  }, [activePath, attachmentsById, blobUrls, client]);

  useEffect(() => {
    const el = feedRef.current;
    if (!el || !stickBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [
    activePath.length,
    streaming?.content,
    streaming?.reasoning,
    streaming?.steps.length,
    streaming?.pendingQuestion?.qid,
  ]);

  if (!activeChatId || !activeChat) return null;

  const isStreaming = Boolean(streaming && streaming.chatId === activeChatId);

  const handleScroll = () => {
    const el = feedRef.current;
    if (!el) return;
    stickBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  const handleCopy = (id: string, text: string) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
    });
  };

  const addFiles = async (files: FileList | File[]) => {
    const added = await filesToDraftAttachments(files);
    if (added.length > 0) {
      setDraftFiles((prev) => [...prev, ...added]);
    }
  };

  const sendMessageText = async (textOverride?: string) => {
    const text = (textOverride ?? prompt).trim();
    const attachmentsToSend = textOverride !== undefined ? [] : draftFiles;
    if ((!text && attachmentsToSend.length === 0) || sending || isStreaming) return;

    setSending(true);
    setErrorBanner(null);
    if (textOverride === undefined) {
      setPrompt('');
      setDraftFiles([]);
    }

    try {
      await client.call('chat.send', {
        chatId: activeChatId,
        text,
        webSearch: webSearchEnabled,
        attachments: attachmentsToSend.map((a) => ({
          name: a.name,
          mime: a.mime,
          dataBase64: a.dataBase64,
        })),
      });
      await reloadCurrentChat();
      onRefreshLists();
    } catch (err: any) {
      setErrorBanner(err?.message || 'Не удалось отправить сообщение');
    } finally {
      setSending(false);
    }
  };

  const saveTitle = async () => {
    const trimmed = titleDraft.trim();
    setEditingTitle(false);
    if (!trimmed || trimmed === activeChat.title) return;
    try {
      await client.call('chat.update', { chatId: activeChatId, title: trimmed });
      await reloadCurrentChat();
      onRefreshLists();
    } catch {}
  };

  const togglePin = async () => {
    try {
      await client.call('chat.update', { chatId: activeChatId, pinned: !activeChat.pinned });
      await reloadCurrentChat();
      onRefreshLists();
    } catch {}
  };

  const deleteChat = async () => {
    try {
      await client.call('chat.delete', { chatId: activeChatId });
      onDeleted(activeChatId);
    } catch (err: any) {
      setErrorBanner(err?.message || 'Не удалось удалить чат');
    }
  };

  const selectBranch = async (parentId: string | null, childId: string) => {
    try {
      const payload = await client.call<ChatFullPayload>('chat.branch.select', {
        chatId: activeChatId,
        parentId,
        childId,
      });
      loadChatPayload(payload);
    } catch (err: any) {
      setErrorBanner(err?.message || 'Не удалось переключить ветку');
    }
  };

  const submitEdit = async (msg: MessageRecord) => {
    const nextText = editDraft.trim();
    if (!nextText) return;
    setEditingMsgId(null);
    setErrorBanner(null);
    try {
      await client.call('chat.edit', {
        chatId: activeChatId,
        messageId: msg.id,
        text: nextText,
        webSearch: webSearchEnabled,
      });
      await reloadCurrentChat();
    } catch (err: any) {
      setErrorBanner(err?.message || 'Не удалось отредактировать сообщение');
    }
  };

  const regenerateMessage = async (msg: MessageRecord) => {
    if (isStreaming) return;
    setErrorBanner(null);
    try {
      await client.call('chat.regenerate', {
        chatId: activeChatId,
        messageId: msg.id,
        webSearch: webSearchEnabled,
      });
      await reloadCurrentChat();
    } catch (err: any) {
      setErrorBanner(err?.message || 'Не удалось перегенерировать ответ');
    }
  };

  const stopGeneration = async () => {
    try {
      await client.call('chat.stop', { chatId: activeChatId });
    } catch {}
  };

  const submitPendingQuestions = async () => {
    const pq = streaming?.pendingQuestion;
    if (!pq) return;
    const answers = pq.questions.map((q, idx) => ({
      id: q.id,
      question: q.question,
      answer: (questionCustom[idx]?.trim() || questionChoices[idx] || q.options?.[0] || '').trim(),
    }));
    clearPendingQuestion();
    try {
      await client.call('chat.answer', {
        chatId: activeChatId,
        qid: pq.qid,
        answers,
      });
    } catch {}
  };

  const renderBranchPager = (msg: MessageRecord) => {
    const key = msg.parentId ?? 'root';
    const siblings = siblingsMap[key] ?? [];
    if (siblings.length <= 1) return null;
    const idx = siblings.indexOf(msg.id);
    if (idx < 0) return null;
    return (
      <div className="devx-branch-pager">
        <button
          type="button"
          className="devx-branch-btn"
          disabled={idx <= 0}
          onClick={() => void selectBranch(msg.parentId, siblings[idx - 1])}
          title="Предыдущая ветка"
        >
          <IconChevronLeft size={14} />
        </button>
        <span className="devx-branch-label">
          {idx + 1} / {siblings.length}
        </span>
        <button
          type="button"
          className="devx-branch-btn"
          disabled={idx >= siblings.length - 1}
          onClick={() => void selectBranch(msg.parentId, siblings[idx + 1])}
          title="Следующая ветка"
        >
          <IconChevronRight size={14} />
        </button>
      </div>
    );
  };

  return (
    <div
      className="devx-workspace devx-chat-workspace"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.files?.length) void addFiles(e.dataTransfer.files);
      }}
    >
      <div className="devx-ws-header">
        <div className="devx-ws-title-group">
          {editingTitle ? (
            <form
              className="devx-title-edit"
              onSubmit={(e) => {
                e.preventDefault();
                void saveTitle();
              }}
            >
              <input
                type="text"
                autoFocus
                className="devx-input"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={() => void saveTitle()}
              />
              <button type="submit" className="devx-icon-btn" title="Сохранить">
                <IconCheck size={16} />
              </button>
            </form>
          ) : (
            <button
              type="button"
              className="devx-ws-title-btn"
              onClick={() => {
                setTitleDraft(activeChat.title);
                setEditingTitle(true);
              }}
              title="Нажмите, чтобы переименовать"
            >
              <span className="devx-ws-title">{activeChat.title || 'Новый чат'}</span>
              <IconEdit size={14} className="devx-muted-icon" />
            </button>
          )}
          {activeChat.spaceName && (
            <span className="devx-ws-cwd">
              <IconFolder size={13} />
              <span>{activeChat.spaceName}</span>
            </span>
          )}
        </div>

        <div className="devx-ws-actions">
          <button
            type="button"
            className="devx-icon-btn"
            onClick={() => void togglePin()}
            title={activeChat.pinned ? 'Открепить' : 'Закрепить'}
          >
            {activeChat.pinned ? <IconPinnedFilled size={16} /> : <IconPin size={16} />}
          </button>
          <button
            type="button"
            className="devx-icon-btn devx-danger-text"
            onClick={() => void deleteChat()}
            title="Удалить чат"
          >
            <IconTrash size={16} />
          </button>
        </div>
      </div>

      {errorBanner && <div className="devx-error-banner">{errorBanner}</div>}

      <div className="devx-feed" ref={feedRef} onScroll={handleScroll}>
        <div className="devx-feed-inner">
          {loadingChat && activePath.length === 0 ? (
            <div className="devx-feed-empty">Загрузка чата…</div>
          ) : activePath.length === 0 ? (
            <div className="devx-feed-empty">Напишите сообщение, чтобы начать диалог.</div>
          ) : (
            activePath.map((msg) => {
              const isLiveMsg = Boolean(streaming && streaming.messageId === msg.id);
              const displayContent = isLiveMsg ? streaming!.content : msg.content;
              const displayReasoning = isLiveMsg
                ? streaming!.reasoning
                : msg.reasoning?.text || '';
              const displaySteps = isLiveMsg ? streaming!.steps : msg.steps || [];

              if (msg.role === 'user') {
                const atts = (msg.attachmentIds || [])
                  .map((id) => attachmentsById[id])
                  .filter(Boolean);
                const editingThis = editingMsgId === msg.id;

                return (
                  <div key={msg.id} className="devx-msg-user-wrap">
                    <div className="devx-msg-user">
                      {editingThis ? (
                        <div className="devx-user-edit-box">
                          <textarea
                            className="devx-input"
                            rows={3}
                            value={editDraft}
                            onChange={(e) => setEditDraft(e.target.value)}
                            autoFocus
                          />
                          <div className="devx-user-edit-actions">
                            <button
                              type="button"
                              className="devx-ghost-pill"
                              onClick={() => setEditingMsgId(null)}
                            >
                              Отмена
                            </button>
                            <button
                              type="button"
                              className="devx-btn-primary"
                              disabled={!editDraft.trim() || isStreaming}
                              onClick={() => void submitEdit(msg)}
                            >
                              Сохранить и отправить
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          {atts.length > 0 && (
                            <div className="devx-msg-attachments">
                              {atts.map((att) =>
                                att.kind === 'image' ? (
                                  blobUrls[att.blobHash] ? (
                                    <img
                                      key={att.id}
                                      src={blobUrls[att.blobHash]}
                                      alt={att.name}
                                      className="devx-att-thumb"
                                    />
                                  ) : (
                                    <div key={att.id} className="devx-att-chip">
                                      <IconFile size={13} />
                                      <span>{att.name}</span>
                                    </div>
                                  )
                                ) : (
                                  <div key={att.id} className="devx-att-chip">
                                    <IconFile size={13} />
                                    <span>{att.name}</span>
                                  </div>
                                ),
                              )}
                            </div>
                          )}
                          {msg.content && <div className="devx-user-text">{msg.content}</div>}
                        </>
                      )}
                    </div>

                    {!editingThis && (
                      <div className="devx-msg-actions user">
                        {renderBranchPager(msg)}
                        <button
                          type="button"
                          className="devx-msg-act-btn"
                          onClick={() => handleCopy(msg.id, msg.content)}
                          title="Копировать"
                        >
                          {copiedId === msg.id ? <IconCheck size={14} /> : <IconCopy size={14} />}
                        </button>
                        <button
                          type="button"
                          className="devx-msg-act-btn"
                          disabled={isStreaming}
                          onClick={() => {
                            setEditingMsgId(msg.id);
                            setEditDraft(msg.content);
                          }}
                          title="Редактировать (создаст новую ветку)"
                        >
                          <IconEdit size={14} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              }

              return (
                <div key={msg.id} className="devx-msg-assistant-wrap">
                  {displayReasoning && (
                    <ReasoningBlock
                      text={displayReasoning}
                      sec={msg.reasoning?.durationSeconds ? `${msg.reasoning.durationSeconds}с` : undefined}
                      streaming={isLiveMsg}
                    />
                  )}

                  {displaySteps.length > 0 && (
                    <div className="devx-chat-steps">
                      {displaySteps.map((st) => (
                        <div key={st.id} className={`devx-chat-step ${st.status}`}>
                          {st.status === 'running' ? (
                            <IconLoader2 size={13} className="devx-spin" />
                          ) : (
                            <IconCheck size={13} />
                          )}
                          <span>{st.label}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {displayContent ? (
                    <MarkdownView
                      text={displayContent}
                      serif
                      onFormSubmit={(answerText) => void sendMessageText(answerText)}
                    />
                  ) : isLiveMsg ? (
                    <div className="devx-working-indicator">
                      <span className="devx-pulse-dot" />
                      <span>Печатает…</span>
                    </div>
                  ) : null}

                  {msg.status === 'error' && msg.errorDetail && (
                    <div className="devx-inline-error">{msg.errorDetail}</div>
                  )}

                  {Array.isArray(msg.sources) && msg.sources.length > 0 && (
                    <div className="devx-sources-strip">
                      {msg.sources.map((src, idx) => (
                        <a
                          key={`${src.url}-${idx}`}
                          href={src.url}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="devx-source-pill"
                          title={src.snippet || src.url}
                        >
                          <IconExternalLink size={12} />
                          <span>{src.title}</span>
                        </a>
                      ))}
                    </div>
                  )}

                  {!isLiveMsg && (
                    <div className="devx-msg-actions">
                      {renderBranchPager(msg)}
                      <button
                        type="button"
                        className="devx-msg-act-btn"
                        onClick={() => handleCopy(msg.id, displayContent)}
                        title="Копировать ответ"
                      >
                        {copiedId === msg.id ? <IconCheck size={14} /> : <IconCopy size={14} />}
                      </button>
                      <button
                        type="button"
                        className="devx-msg-act-btn"
                        disabled={isStreaming}
                        onClick={() => void regenerateMessage(msg)}
                        title="Сгенерировать другой вариант"
                      >
                        <IconRefresh size={14} />
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}

          {streaming?.pendingQuestion && (
            <div className="devx-md-form devx-chat-question-card">
              <div className="devx-md-form-title">Уточняющие вопросы</div>
              <div className="devx-md-form-fields">
                {streaming.pendingQuestion.questions.map((q, idx) => (
                  <div key={q.id || idx} className="devx-md-form-field">
                    <div className="devx-md-form-label">{q.question}</div>
                    {Array.isArray(q.options) && q.options.length > 0 && (
                      <div className="devx-md-form-opts">
                        {q.options.map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            className={`devx-form-chip ${questionChoices[idx] === opt ? 'active' : ''}`}
                            onClick={() => setQuestionChoices((p) => ({ ...p, [idx]: opt }))}
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                    )}
                    {q.allowCustom !== false && (
                      <input
                        type="text"
                        className="devx-input"
                        placeholder="Свой ответ (необязательно)"
                        value={questionCustom[idx] ?? ''}
                        onChange={(e) => setQuestionCustom((p) => ({ ...p, [idx]: e.target.value }))}
                      />
                    )}
                  </div>
                ))}
              </div>
              <div className="devx-md-form-footer">
                <button
                  type="button"
                  className="devx-btn-primary"
                  onClick={() => void submitPendingQuestions()}
                >
                  <IconSend size={15} />
                  <span>Отправить</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="devx-composer-dock">
        <div className="devx-pill-composer compact">
          {draftFiles.length > 0 && (
            <div className="devx-draft-att-list">
              {draftFiles.map((f) => (
                <div key={f.id} className="devx-draft-att-item">
                  {f.isImage && f.previewUrl ? (
                    <img src={f.previewUrl} alt={f.name} className="devx-draft-att-img" />
                  ) : (
                    <IconFile size={14} />
                  )}
                  <span className="devx-draft-att-name">{f.name}</span>
                  <button
                    type="button"
                    className="devx-draft-att-rm"
                    onClick={() => setDraftFiles((prev) => prev.filter((x) => x.id !== f.id))}
                  >
                    <IconX size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <textarea
            className="devx-home-textarea"
            rows={1}
            placeholder="Написать сообщение… (Shift+Enter — новая строка)"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onPaste={(e) => {
              const items = e.clipboardData?.files;
              if (items && items.length > 0) {
                void addFiles(items);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void sendMessageText();
              }
            }}
          />

          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files?.length) void addFiles(e.target.files);
              e.target.value = '';
            }}
          />

          <div className="devx-pill-footer">
            <div className="devx-pill-tools">
              <button
                type="button"
                className="devx-circle-icon"
                onClick={() => fileInputRef.current?.click()}
                title="Прикрепить файлы или изображения"
              >
                <IconPlus size={18} stroke={1.8} />
              </button>

              <button
                type="button"
                className={`devx-chip-toggle ${webSearchEnabled ? 'active' : ''}`}
                onClick={() => setWebSearchEnabled(!webSearchEnabled)}
                title="Веб-поиск в интернете"
              >
                <IconWorld size={14} />
                <span>Поиск</span>
              </button>
            </div>

            {isStreaming ? (
              <button
                type="button"
                className="devx-circle-send stop"
                onClick={() => void stopGeneration()}
                title="Остановить генерацию"
              >
                <IconPlayerStop size={16} />
              </button>
            ) : (
              <button
                type="button"
                className="devx-circle-send"
                disabled={(!prompt.trim() && draftFiles.length === 0) || sending}
                onClick={() => void sendMessageText()}
                title="Отправить"
              >
                <IconArrowUp size={18} stroke={2.2} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
