import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  IconArrowUp,
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconCpu,
  IconEdit,
  IconFile,
  IconFolder,
  IconPaperclip,
  IconPin,
  IconPinnedFilled,
  IconPlayerStop,
  IconPlus,
  IconSend,
  IconTrash,
  IconX,
} from '@tabler/icons-react';
import { DesktopCoreClient } from '../../api/coreClient';
import {
  CommandPlusPopover,
  CommandPopoverSection,
  ModelPickerDropdown,
} from '../../components/ComposerControls';
import { StreamingMarkdownView } from '../../components/MarkdownView';
import { useAgentStore } from '../../stores/agentStore';
import { AttachmentRecord, ChatFullPayload, ChatSource, MessageRecord, useChatStore } from '../../stores/chatStore';
import { DraftAttachment, filesToDraftAttachments } from './attachments';
import {
  AnimatedCopyButton,
  AssistantOverflowMenu,
  FlyingUserBubble,
  FoldedUserText,
  LiveAssistantStatus,
  REGENERATE_MODIFIERS,
  RegenerateKind,
  RegeneratePopupMenu,
  SelectTextModal,
  SitesSummaryRow,
  SourcesListModal,
  ThinkingTimelineModal,
} from './ChatMessageParts';
import { consumeComposerGlide, consumeFreshSendPin, markSendFlight } from './composerFlight';
import { tr, useAppLang } from '../../i18n';

interface ChatWorkspaceProps {
  client: DesktopCoreClient;
  defaultProvider?: string;
  defaultModel?: string;
  onRefreshLists: () => void;
  onDeleted: (chatId: string) => void;
}

interface ChatComposerDockProps {
  client: DesktopCoreClient;
  currentModel: string;
  currentProvider?: string;
  onSelectModel: (model: string, provider?: string) => void | Promise<void>;
  isStreaming: boolean;
  sending: boolean;
  onSend: (text: string, attachments: DraftAttachment[]) => Promise<boolean>;
  onStop: () => void;
  registerAddFiles: (fn: ((files: FileList | File[]) => Promise<void>) | null) => void;
}

const ChatComposerDock = memo(function ChatComposerDock({
  client,
  currentModel,
  currentProvider,
  onSelectModel,
  isStreaming,
  sending,
  onSend,
  onStop,
  registerAddFiles,
}: ChatComposerDockProps) {
  const lang = useAppLang();
  const providers = useAgentStore((s) => s.providers);
  const models = useAgentStore((s) => s.models);
  const setModels = useAgentStore((s) => s.setModels);

  const [prompt, setPrompt] = useState('');
  const [draftFiles, setDraftFiles] = useState<DraftAttachment[]>([]);
  const [plusOpen, setPlusOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [sendPulse, setSendPulse] = useState(false);
  const [glideIn] = useState(() => consumeComposerGlide());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 28), 200)}px`;
  }, [prompt]);

  const addFiles = useCallback(async (files: FileList | File[]) => {
    const added = await filesToDraftAttachments(files);
    if (added.length > 0) {
      setDraftFiles((prev) => [...prev, ...added]);
    }
  }, []);

  useEffect(() => {
    registerAddFiles(addFiles);
    return () => registerAddFiles(null);
  }, [addFiles, registerAddFiles]);

  const handleSend = () => {
    const text = prompt.trim();
    const atts = draftFiles;
    if ((!text && atts.length === 0) || sending || isStreaming) return;
    if (textareaRef.current) {
      const rect = textareaRef.current.getBoundingClientRect();
      markSendFlight({
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
      });
    }
    setSendPulse(true);
    window.setTimeout(() => setSendPulse(false), 380);
    setPrompt('');
    setDraftFiles([]);
    void onSend(text, atts);
  };

  const plusSections: CommandPopoverSection[] = useMemo(
    () => [
      {
        title: tr(lang, 'Добавить'),
        items: [
          {
            id: 'file',
            label: tr(lang, 'Файл'),
            desc: tr(lang, 'Прикрепить файл или изображение'),
            icon: <IconPaperclip size={15} />,
            onSelect: () => fileInputRef.current?.click(),
          },
        ],
      },
      {
        title: tr(lang, 'Настройки ответа'),
        items: [
          {
            id: 'model',
            label: tr(lang, 'Модель'),
            desc: tr(lang, 'Выбрать модель для этого чата'),
            icon: <IconCpu size={15} />,
            onSelect: () => setModelPickerOpen(true),
          },
        ],
      },
    ],
    [lang],
  );

  return (
    <div className={`devx-composer-dock${glideIn ? ' devx-composer-glide-in' : ''}`}>
      <div className="devx-composer-shell">
        <CommandPlusPopover
          open={plusOpen}
          onClose={() => setPlusOpen(false)}
          sections={plusSections}
        />

        <div className={`devx-pill-composer compact ${isStreaming || sending ? 'generating' : ''}${sendPulse ? ' send-pulse' : ''}`}>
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

          <div className="devx-composer-input-wrap">
            <span className={`devx-composer-placeholder${prompt ? ' hidden' : ''}`}>
              {tr(lang, 'Спросить DevX…')} </span>
            <textarea
              ref={textareaRef}
              className="devx-home-textarea"
              rows={1}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onPaste={(e) => {
                const items = e.clipboardData?.files;
                if (items && items.length > 0) {
                  void addFiles(items);
                }
              }}
              onKeyDown={(e) => {
                if (plusOpen) return;
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
            />
          </div>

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
                data-plus-trigger="true"
                className={`devx-circle-icon ${plusOpen ? 'active' : ''}`}
                onClick={() => setPlusOpen((v) => !v)}
                title={tr(lang, 'Вложения и команды (+)')}
                aria-expanded={plusOpen}
              >
                <IconPlus size={18} stroke={1.8} />
              </button>
            </div>

            <div className="devx-pill-actions">
              <ModelPickerDropdown
                client={client}
                currentModel={currentModel}
                currentProvider={currentProvider}
                providers={providers}
                models={models}
                onModelsLoaded={setModels}
                open={modelPickerOpen}
                onOpenChange={setModelPickerOpen}
                onSelectModel={onSelectModel}
              />

              {isStreaming ? (
                <button
                  type="button"
                  className={`devx-circle-send stop${sendPulse ? ' launching' : ''}`}
                  onClick={onStop}
                  title={tr(lang, 'Остановить генерацию')}
                >
                  <IconPlayerStop size={16} />
                </button>
              ) : (
                <button
                  type="button"
                  className={`devx-circle-send${sendPulse ? ' launching' : ''}`}
                  disabled={(!prompt.trim() && draftFiles.length === 0) || sending}
                  onClick={handleSend}
                  title={tr(lang, 'Отправить')}
                >
                  <IconArrowUp size={18} stroke={2.2} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});

export function ChatWorkspace({
  client,
  defaultProvider = '',
  defaultModel = '',
  onRefreshLists,
  onDeleted,
}: ChatWorkspaceProps) {
  const lang = useAppLang();
  const activeChatId = useChatStore((s) => s.activeChatId);
  const activeChat = useChatStore((s) => s.activeChat);
  const activePath = useChatStore((s) => s.activePath);
  const siblingsMap = useChatStore((s) => s.siblingsMap);
  const attachmentsById = useChatStore((s) => s.attachmentsById);
  const webSearchEnabled = useChatStore((s) => s.webSearchEnabled);
  const streaming = useChatStore((s) => s.streaming);
  const loadingChat = useChatStore((s) => s.loadingChat);
  const errorBanner = useChatStore((s) => s.errorBanner);
  const setErrorBanner = useChatStore((s) => s.setErrorBanner);
  const beginStreaming = useChatStore((s) => s.beginStreaming);
  const loadChatPayload = useChatStore((s) => s.loadChatPayload);
  const clearPendingQuestion = useChatStore((s) => s.clearPendingQuestion);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [blobUrls, setBlobUrls] = useState<Record<string, string>>({});
  const [questionChoices, setQuestionChoices] = useState<Record<number, string>>({});
  const [questionCustom, setQuestionCustom] = useState<Record<number, string>>({});
  const [thinkingModalMsgId, setThinkingModalMsgId] = useState<string | null>(null);
  const [selectModalText, setSelectModalText] = useState<string | null>(null);
  const [sourcesModalList, setSourcesModalList] = useState<ChatSource[] | null>(null);
  const [pinTailSpacer, setPinTailSpacer] = useState(false);

  const feedRef = useRef<HTMLDivElement | null>(null);
  const addFilesRef = useRef<((files: FileList | File[]) => Promise<void>) | null>(null);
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
    setThinkingModalMsgId(null);
    setQuestionChoices({});
    setQuestionCustom({});
    stickBottomRef.current = true;
    setPinTailSpacer(consumeFreshSendPin());
  }, [activeChatId]);

  useEffect(() => {
    if (!streaming && pinTailSpacer) {
      const t = window.setTimeout(() => setPinTailSpacer(false), 600);
      return () => window.clearTimeout(t);
    }
  }, [streaming, pinTailSpacer]);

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
    let raf = 0;
    const stepScroll = () => {
      const target = el.scrollHeight - el.clientHeight;
      const diff = target - el.scrollTop;
      if (diff <= 1) return;
      if (diff < 4 || diff > 950) {
        el.scrollTop = target;
      } else {
        el.scrollTop += Math.max(2, diff * 0.34);
        raf = window.requestAnimationFrame(stepScroll);
      }
    };
    raf = window.requestAnimationFrame(stepScroll);
    return () => window.cancelAnimationFrame(raf);
  }, [
    activePath.length,
    streaming?.content,
    streaming?.reasoning,
    streaming?.steps.length,
    streaming?.sources.length,
    streaming?.pendingQuestion?.qid,
  ]);

  const sendMessage = useCallback(
    async (rawText: string, attachmentsToSend: DraftAttachment[]): Promise<boolean> => {
      const text = rawText.trim();
      if ((!text && attachmentsToSend.length === 0) || sending || !activeChatId) return false;
      if (streaming && streaming.chatId === activeChatId) return false;

      setSending(true);
      setErrorBanner(null);
      setPinTailSpacer(true);
      stickBottomRef.current = true;

      try {
        const sent = await client.call<{ assistantMessage?: { id: string } }>('chat.send', {
          chatId: activeChatId,
          text,
          webSearch: webSearchEnabled,
          tools: true,
          terminal: localStorage.getItem('devx.cap.terminal') !== '0',
          attachments: attachmentsToSend.map((a) => ({
            name: a.name,
            mime: a.mime,
            dataBase64: a.dataBase64,
          })),
        });
        if (sent?.assistantMessage?.id) {
          beginStreaming(activeChatId, sent.assistantMessage.id);
        }
        await reloadCurrentChat();
        onRefreshLists();
        return true;
      } catch (err: any) {
        setErrorBanner(err?.message || tr(lang, 'Не удалось отправить сообщение'));
        return false;
      } finally {
        setSending(false);
      }
    },
    [
      activeChatId,
      beginStreaming,
      client,
      lang,
      onRefreshLists,
      reloadCurrentChat,
      sending,
      setErrorBanner,
      streaming,
      webSearchEnabled,
    ],
  );

  const sendRef = useRef(sendMessage);
  sendRef.current = sendMessage;

  const handleFormSubmit = useCallback((answerText: string) => {
    void sendRef.current(answerText, []);
  }, []);

  const registerAddFiles = useCallback(
    (fn: ((files: FileList | File[]) => Promise<void>) | null) => {
      addFilesRef.current = fn;
    },
    [],
  );

  if (!activeChatId || !activeChat) return null;

  const isStreaming = Boolean(streaming && streaming.chatId === activeChatId);

  const handleScroll = () => {
    const el = feedRef.current;
    if (!el) return;
    stickBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  const handleCopy = (_id: string, text: string) => {
    void navigator.clipboard?.writeText(text);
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
      setErrorBanner(err?.message || tr(lang, 'Не удалось удалить чат'));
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
      setErrorBanner(err?.message || tr(lang, 'Не удалось переключить ветку'));
    }
  };

  const submitEdit = async (msg: MessageRecord) => {
    const nextText = editDraft.trim();
    if (!nextText) return;
    setEditingMsgId(null);
    setErrorBanner(null);
    setPinTailSpacer(true);
    stickBottomRef.current = true;
    try {
      const sent = await client.call<{ assistantMessage?: { id: string } }>('chat.edit', {
        chatId: activeChatId,
        messageId: msg.id,
        text: nextText,
        webSearch: webSearchEnabled,
        tools: true,
        terminal: localStorage.getItem('devx.cap.terminal') !== '0',
      });
      if (sent?.assistantMessage?.id) {
        beginStreaming(activeChatId, sent.assistantMessage.id);
      }
      await reloadCurrentChat();
    } catch (err: any) {
      setErrorBanner(err?.message || tr(lang, 'Не удалось отредактировать сообщение'));
    }
  };

  const regenerateMessage = async (msg: MessageRecord, kind: RegenerateKind = 'retry') => {
    if (isStreaming) return;
    setErrorBanner(null);
    stickBottomRef.current = true;
    const modifier = REGENERATE_MODIFIERS[kind];
    try {
      const sent = await client.call<{ assistantMessage?: { id: string } }>('chat.regenerate', {
        chatId: activeChatId,
        messageId: msg.id,
        webSearch: webSearchEnabled,
        tools: true,
        terminal: localStorage.getItem('devx.cap.terminal') !== '0',
        ...(modifier ? { modifier } : {}),
      });
      if (sent?.assistantMessage?.id) {
        beginStreaming(activeChatId, sent.assistantMessage.id);
      }
      await reloadCurrentChat();
    } catch (err: any) {
      setErrorBanner(err?.message || tr(lang, 'Не удалось перегенерировать ответ'));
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
          title={tr(lang, 'Предыдущая ветка')}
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
          title={tr(lang, 'Следующая ветка')}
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
        if (e.dataTransfer.files?.length) void addFilesRef.current?.(e.dataTransfer.files);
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
              <button type="submit" className="devx-icon-btn" title={tr(lang, 'Сохранить')}>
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
              title={tr(lang, 'Нажмите, чтобы переименовать')}
            >
              <span className="devx-ws-title">{activeChat.title || tr(lang, 'Новый чат')}</span>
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
            title={activeChat.pinned ? tr(lang, 'Открепить') : tr(lang, 'Закрепить')}
          >
            {activeChat.pinned ? <IconPinnedFilled size={16} /> : <IconPin size={16} />}
          </button>
          <button
            type="button"
            className="devx-icon-btn devx-danger-text"
            onClick={() => void deleteChat()}
            title={tr(lang, 'Удалить чат')}
          >
            <IconTrash size={16} />
          </button>
          {pinTailSpacer && <div className="devx-pin-tail-spacer" aria-hidden="true" />}
        </div>
      </div>

      {errorBanner && <div className="devx-error-banner">{errorBanner}</div>}

      <div className="devx-feed" ref={feedRef} onScroll={handleScroll}>
        <div className="devx-feed-inner">
          {loadingChat && activePath.length === 0 ? (
            <div className="devx-feed-empty">{tr(lang, 'Загрузка чата…')}</div>
          ) : activePath.length === 0 ? (
            <div className="devx-feed-empty">{tr(lang, 'Напишите сообщение, чтобы начать диалог.')}</div>
          ) : (
            activePath.map((msg, msgIdx) => {
              const isLiveMsg = Boolean(streaming && streaming.messageId === msg.id);
              const isInflight = isLiveMsg || msg.status === 'inflight';
              const displayContent = isLiveMsg ? streaming!.content : msg.content;
              const displayReasoning = isLiveMsg
                ? streaming!.reasoning
                : msg.reasoning?.text || '';
              const displaySteps = isLiveMsg ? streaming!.steps : msg.steps || [];
              const displaySources = isLiveMsg
                ? streaming!.sources.length > 0
                  ? streaming!.sources
                  : msg.sources || []
                : msg.sources || [];

              if (msg.role === 'user') {
                const atts = (msg.attachmentIds || [])
                  .map((id) => attachmentsById[id])
                  .filter(Boolean);
                const editingThis = editingMsgId === msg.id;
                const isLatestUser =
                  msgIdx === activePath.length - 1 ||
                  (msgIdx === activePath.length - 2 && activePath[activePath.length - 1]?.role === 'assistant');

                return (
                  <div key={msg.id} className="devx-msg-user-wrap">
                    <FlyingUserBubble isLatest={isLatestUser}>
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
                              {tr(lang, 'Отмена')} </button>
                            <button
                              type="button"
                              className="devx-btn-primary"
                              disabled={!editDraft.trim() || isStreaming}
                              onClick={() => void submitEdit(msg)}
                            >
                              {tr(lang, 'Сохранить и отправить')} </button>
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
                          {msg.content && <FoldedUserText text={msg.content} />}
                        </>
                      )}
                    </FlyingUserBubble>

                    {!editingThis && (
                      <div className="devx-msg-actions user">
                        {renderBranchPager(msg)}
                        <AnimatedCopyButton onCopy={() => handleCopy(msg.id, msg.content)} title={tr(lang, 'Копировать')} />
                        <button
                          type="button"
                          className="devx-msg-act-btn"
                          disabled={isStreaming}
                          onClick={() => {
                            setEditingMsgId(msg.id);
                            setEditDraft(msg.content);
                          }}
                          title={tr(lang, 'Редактировать (создаст новую ветку)')}
                        >
                          <IconEdit size={14} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              }

              const hasThinking = Boolean(displayReasoning.trim() || displaySteps.length > 0);

              return (
                <div key={msg.id} className="devx-msg-assistant-wrap">
                  <LiveAssistantStatus
                    streaming={isInflight}
                    hasContent={Boolean(displayContent)}
                    reasoning={displayReasoning}
                    steps={displaySteps}
                    sources={displaySources}
                    onOpenThinking={() => setThinkingModalMsgId(msg.id)}
                    onOpenSources={() => setSourcesModalList(displaySources)}
                  />

                  {displayContent ? (
                    <StreamingMarkdownView
                      text={displayContent}
                      streaming={isInflight}
                      serif
                      onFormSubmit={handleFormSubmit}
                    />
                  ) : null}

                  {msg.status === 'error' && msg.errorDetail && (
                    <div className="devx-inline-error">{msg.errorDetail}</div>
                  )}

                  {displaySources.length > 0 && !isInflight && (
                    <div className="devx-sources-footer-row">
                      <SitesSummaryRow
                        sources={displaySources}
                        onOpenSources={() => setSourcesModalList(displaySources)}
                        compact
                      />
                    </div>
                  )}

                  {!isInflight && (
                    <div className="devx-msg-actions">
                      {renderBranchPager(msg)}
                      <AnimatedCopyButton
                        onCopy={() => handleCopy(msg.id, displayContent)}
                        title={tr(lang, 'Копировать ответ')}
                      />
                      <RegeneratePopupMenu
                        disabled={isStreaming}
                        onPick={(kind) => void regenerateMessage(msg, kind)}
                      />
                      <AssistantOverflowMenu
                        hasThinking={hasThinking}
                        hasSources={displaySources.length > 0}
                        onOpenThinking={() => setThinkingModalMsgId(msg.id)}
                        onOpenSources={() => setSourcesModalList(displaySources)}
                        onSelectText={() => setSelectModalText(displayContent)}
                        onCopy={() => handleCopy(msg.id, displayContent)}
                      />
                    </div>
                  )}
                </div>
              );
            })
          )}

          {streaming?.pendingQuestion && (
            <div className="devx-md-form devx-chat-question-card">
              <div className="devx-md-form-title">{tr(lang, 'Уточняющие вопросы')}</div>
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
                        placeholder={tr(lang, 'Свой ответ (необязательно)')}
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
                  <span>{tr(lang, 'Отправить')}</span>
                </button>
              </div>
            </div>
          )}
          {pinTailSpacer && <div className="devx-pin-tail-spacer" aria-hidden="true" />}
        </div>
      </div>

      <ChatComposerDock
        client={client}
        currentModel={activeChat?.model?.model || defaultModel}
        currentProvider={activeChat?.model?.provider || defaultProvider}
        onSelectModel={async (model, provider) => {
          if (!activeChatId) return;
          const nextProvider = provider || activeChat?.model?.provider || defaultProvider;
          try {
            await client.call('chat.update', {
              chatId: activeChatId,
              model: { provider: nextProvider, model },
            });
            await reloadCurrentChat();
          } catch (err: any) {
            setErrorBanner(err?.message ?? tr(lang, 'Не удалось сменить модель чата'));
          }
        }}
        isStreaming={isStreaming}
        sending={sending}
        onSend={sendMessage}
        onStop={() => void stopGeneration()}
        registerAddFiles={registerAddFiles}
      />

      {(() => {
        const modalMsg = thinkingModalMsgId
          ? activePath.find((m) => m.id === thinkingModalMsgId) ?? null
          : null;
        const modalLive = Boolean(modalMsg && streaming && streaming.messageId === modalMsg.id);
        const modalReasoning = modalLive ? streaming!.reasoning : modalMsg?.reasoning?.text ?? '';
        const modalSteps = modalLive ? streaming!.steps : modalMsg?.steps ?? [];
        const modalSec = modalLive ? undefined : modalMsg?.reasoning?.durationSeconds;
        return (
          <ThinkingTimelineModal
            open={thinkingModalMsgId !== null}
            onClose={() => setThinkingModalMsgId(null)}
            reasoning={modalReasoning}
            steps={modalSteps}
            durationSec={modalSec}
            streaming={modalLive}
          />
        );
      })()}

      <SelectTextModal text={selectModalText} onClose={() => setSelectModalText(null)} />
      <SourcesListModal sources={sourcesModalList} onClose={() => setSourcesModalList(null)} />
    </div>
  );
}
