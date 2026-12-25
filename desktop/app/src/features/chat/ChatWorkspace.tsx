import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  IconArrowDown,
  IconArrowUp,
  IconBook2,
  IconChevronLeft,
  IconChevronRight,
  IconCpu,
  IconDeviceDesktop,
  IconDownload,
  IconEdit,
  IconMinimize,
  IconPaperclip,
  IconPlayerStop,
  IconPlus,
  IconQuote,
  IconSend,
  IconX,
} from '@tabler/icons-react';
import { DesktopCoreClient } from '../../api/coreClient';
import { captureDesktopScreen, isComputerUseSupported } from '../../api/computerUse';
import { ComposerAttachmentBar, DropZoneOverlay } from '../../components/ComposerAttachmentBar';
import { ComposerDecorLayer } from '../../components/ComposerDecorLayer';
import { ComposerResizeHandles, StandaloneWidgetsLayer } from '../../components/StandaloneWidgetsLayer';
import {
  CommandPlusPopover,
  CommandPopoverSection,
  extractAtMentionQuery,
  filterMentionItems,
  type MentionKind,
  ModelPickerDropdown,
  SpaceMentionCandidate,
  SpaceMentionPopover,
} from '../../components/ComposerControls';
import { FeedSkeleton } from '../../components/FeedSkeleton';
import { CompressingCardSlot } from '../../components/ContextCompactionCard';
import { FileTypeIcon } from '../../components/FileTypeIcon';
import { FullscreenFileViewer, type PreviewFileTarget } from '../../components/FullscreenFileViewer';
import { FrostedGlassCanvas } from '../../components/FrostedGlassCanvas';
import { WorkspaceHudLayer, type WorkspaceHudMetrics } from '../../components/WorkspaceHudLayer';
import { useWorkspaceThemeStore } from '../../stores/workspaceThemeStore';
import { CiteOpenContext } from '../../components/blocks/InlineRichText';
import { DevxImageTile } from '../../components/blocks/RichAnswerBlocks';
import { extractLeadingDevxImage, StreamingMarkdownView } from '../../components/MarkdownView';
import {
  ComposerActionCluster,
  useVoiceDictation,
  VoiceComposerOverlay,
} from '../../components/VoiceInputButton';
import { useFileDrop, useWindowPasteFiles } from '../../hooks/useFileDropAndPaste';
import { saveDataUrlWithDialog } from '../../api/saveFile';
import { useAgentStore } from '../../stores/agentStore';
import { AttachmentRecord, ChatFullPayload, ChatSource, MessageRecord, useChatStore } from '../../stores/chatStore';
import { SourceRecord, useNotebookStore } from '../../stores/notebookStore';
import { SourceViewerModal } from '../spaces/SpaceModals';
import {
  createSnippetAttachment,
  type DiskFileRef,
  diskFileToDraftAttachment,
  DraftAttachment,
  extractClipboardFiles,
  filesToDraftAttachments,
  QUOTE_MIME,
} from './attachments';
import {
  AnimatedCopyButton,
  AssistantOverflowMenu,
  ChatErrorCard,
  CompressedContextCard,
  FlyingUserBubble,
  FoldedUserText,
  LiveAssistantStatus,
  REGENERATE_MODIFIERS,
  RegenerateKind,
  RegeneratePopupMenu,
  SelectTextModal,
  SitesSummaryRow,
  SourcesListModal,
  ThinkingSidePanel,
} from './ChatMessageParts';
import { consumeComposerGlide, consumeFreshSendPin, markSendFlight } from './composerFlight';
import { tr, useAppLang } from '../../i18n';

interface ChatWorkspaceProps {
  client: DesktopCoreClient;
  defaultProvider?: string;
  defaultModel?: string;
  onRefreshLists: () => void;
  onDeleted: (chatId: string) => void;
  onOpenSettings?: () => void;
}

function isImageAttachment(att: AttachmentRecord): boolean {
  return (
    att.kind === 'image' ||
    Boolean(att.mime && att.mime.toLowerCase().startsWith('image/')) ||
    /\.(png|jpe?g|gif|webp|bmp|heic|heif|avif)$/i.test(att.name || '')
  );
}

function isQuoteAttachment(att: AttachmentRecord): boolean {
  return att.mime === QUOTE_MIME;
}

function decodeDataUrlText(dataUrl?: string): string {
  if (!dataUrl) return '';
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return '';
  try {
    const b64 = dataUrl.slice(comma + 1);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    return '';
  }
}

const MessageAttachmentsBlock = memo(function MessageAttachmentsBlock({
  atts,
  blobUrls,
  lang,
  onOpenLightbox,
  onDownload,
  onOpenQuote,
}: {
  atts: AttachmentRecord[];
  blobUrls: Record<string, string>;
  lang: ReturnType<typeof useAppLang>;
  onOpenLightbox: (src: string, name: string) => void;
  onDownload: (att: AttachmentRecord) => void;
  onOpenQuote: (text: string) => void;
}) {
  if (atts.length === 0) return null;
  const quoteAtts = atts.filter(isQuoteAttachment);
  const mediaAtts = atts.filter((a) => !isQuoteAttachment(a) && isImageAttachment(a));
  const fileAtts = atts.filter((a) => !isQuoteAttachment(a) && !isImageAttachment(a));
  const shownMedia = mediaAtts.slice(0, 6);
  const restMedia = mediaAtts.length - shownMedia.length;

  return (
    <div className="devx-msg-attachments-col">
      {quoteAtts.map((att) => {
        const quoteText = decodeDataUrlText(blobUrls[att.blobHash]);
        return (
          <button
            key={att.id}
            type="button"
            className="devx-msg-quote-card"
            onClick={() => {
              if (quoteText) onOpenQuote(quoteText);
              else void onDownload(att);
            }}
            title={quoteText || att.name}
          >
            <span className="devx-msg-quote-bar" aria-hidden="true" />
            <span className="devx-msg-quote-text">
              {quoteText ? quoteText.replace(/\s+/g, ' ').trim() : tr(lang, 'Цитата DevX')}
            </span>
          </button>
        );
      })}
      {shownMedia.length > 0 && (
        <div
          className={
            shownMedia.length === 1
              ? 'devx-msg-media-group single'
              : 'devx-msg-media-group grid'
          }
        >
          {shownMedia.map((att, idx) => {
            const url = blobUrls[att.blobHash];
            const extraCount = idx === shownMedia.length - 1 && restMedia > 0 ? restMedia : 0;
            if (!url) {
              return (
                <button
                  key={att.id}
                  type="button"
                  className="devx-att-file-pill"
                  onClick={() => void onDownload(att)}
                  title={tr(lang, 'Скачать')}
                >
                  <FileTypeIcon name={att.name} size={24} strokeWidth={1.75} className="devx-att-file-icon" />
                  <span className="devx-att-file-name">{att.name}</span>
                </button>
              );
            }
            return (
              <button
                key={att.id}
                type="button"
                className={
                  shownMedia.length === 1 ? 'devx-msg-media-single' : 'devx-msg-media-tile'
                }
                onClick={() => onOpenLightbox(url, att.name)}
                title={att.name}
              >
                <img src={url} alt={att.name} loading="lazy" decoding="async" />
                {extraCount > 0 && (
                  <span className="devx-msg-media-more">+{extraCount}</span>
                )}
              </button>
            );
          })}
        </div>
      )}
      {fileAtts.length > 0 && (
        <div className="devx-att-file-list">
          {fileAtts.map((att) => (
            <button
              key={att.id}
              type="button"
              className="devx-att-file-pill"
              onClick={() => void onDownload(att)}
              title={tr(lang, 'Скачать')}
            >
              <FileTypeIcon name={att.name} size={24} strokeWidth={1.75} className="devx-att-file-icon" />
              <span className="devx-att-file-name">{att.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
});

const BranchPager = memo(function BranchPager({
  msgId,
  parentId,
  siblings,
  onSelectBranch,
}: {
  msgId: string;
  parentId: string | null;
  siblings: string[];
  onSelectBranch: (parentId: string | null, childId: string) => void;
}) {
  const lang = useAppLang();
  if (siblings.length <= 1) return null;
  const idx = siblings.indexOf(msgId);
  if (idx < 0) return null;
  return (
    <div className="devx-branch-pager">
      <button
        type="button"
        className="devx-branch-btn"
        disabled={idx <= 0}
        onClick={() => onSelectBranch(parentId, siblings[idx - 1])}
        title={tr(lang, 'Предыдущая ветка')}
      >
        <IconChevronLeft size={14} />
      </button>
      <span className="devx-branch-label">
        {idx + 1}/{siblings.length}
      </span>
      <button
        type="button"
        className="devx-branch-btn"
        disabled={idx >= siblings.length - 1}
        onClick={() => onSelectBranch(parentId, siblings[idx + 1])}
        title={tr(lang, 'Следующая ветка')}
      >
        <IconChevronRight size={14} />
      </button>
    </div>
  );
});

interface ChatMessageRowProps {
  msg: MessageRecord;
  attachments: AttachmentRecord[];
  blobUrls: Record<string, string>;
  siblings: string[];
  isLatestUser: boolean;
  isLiveMsg: boolean;
  isInflight: boolean;
  isAnyStreaming: boolean;
  displayContent: string;
  displayReasoning: string;
  displaySteps: MessageRecord['steps'];
  displaySources: ChatSource[];
  editingThis: boolean;
  editDraft: string;
  justReacted?: boolean;
  rowRef?: React.Ref<HTMLDivElement>;
  onSelectBranch: (parentId: string | null, childId: string) => void;
  onCopy: (id: string, text: string) => void;
  onStartEdit: (msg: MessageRecord) => void;
  onEditDraftChange: (value: string) => void;
  onCancelEdit: () => void;
  onSubmitEdit: (msg: MessageRecord) => void;
  onRegenerate: (msg: MessageRecord, kind: RegenerateKind) => void;
  onOpenThinking: (msgId: string) => void;
  onOpenSources: (sources: ChatSource[]) => void;
  onSelectText: (text: string) => void;
  onFormSubmit: (formattedAnswer: string) => void;
  onOpenLightbox: (src: string, name: string) => void;
  onDownloadAttachment: (att: AttachmentRecord) => void;
  onOpenSettings?: () => void;
}

const EMPTY_SOURCES: ChatSource[] = [];
const EMPTY_STEPS: NonNullable<MessageRecord['steps']> = [];
const EMPTY_ATTS: AttachmentRecord[] = [];
const EMPTY_SIBLINGS: string[] = [];

const ChatMessageRow = memo(function ChatMessageRow({
  msg,
  attachments,
  blobUrls,
  siblings,
  isLatestUser,
  isInflight,
  isAnyStreaming,
  displayContent,
  displayReasoning,
  displaySteps,
  displaySources,
  editingThis,
  editDraft,
  justReacted,
  rowRef,
  onSelectBranch,
  onCopy,
  onStartEdit,
  onEditDraftChange,
  onCancelEdit,
  onSubmitEdit,
  onRegenerate,
  onOpenThinking,
  onOpenSources,
  onSelectText,
  onFormSubmit,
  onOpenLightbox,
  onDownloadAttachment,
  onOpenSettings,
}: ChatMessageRowProps) {
  const lang = useAppLang();

  if (msg.role === 'user') {
    const showBubble = editingThis || Boolean(msg.content.trim());
    const reaction = !editingThis ? msg.reaction || null : null;
    const reactionPill = reaction ? (
      <div
        className={`devx-user-reaction-wrap${showBubble ? ' overlay' : ' standalone'}`}
        aria-label={reaction}
      >
        <div
          key={`${msg.id}-${reaction}-${justReacted ? 'fresh' : 'static'}`}
          className={`devx-user-reaction-pill${justReacted ? ' fresh' : ''}`}
        >
          {justReacted && (
            <>
              <span className="devx-user-reaction-ring" aria-hidden="true" />
              <span className="devx-user-reaction-sparks" aria-hidden="true">
                {[0, 60, 120, 180, 240, 300].map((deg) => (
                  <span
                    key={deg}
                    className="devx-user-reaction-spark"
                    style={{ '--react-angle': `${deg}deg` } as React.CSSProperties}
                  />
                ))}
              </span>
            </>
          )}
          <span className="devx-user-reaction-emoji">{reaction}</span>
        </div>
      </div>
    ) : null;
    return (
      <div ref={rowRef} className={`devx-msg-user-wrap${reaction ? ' has-reaction' : ''}`}>
        {!editingThis && attachments.length > 0 && (
          <MessageAttachmentsBlock
            atts={attachments}
            blobUrls={blobUrls}
            lang={lang}
            onOpenLightbox={onOpenLightbox}
            onDownload={onDownloadAttachment}
            onOpenQuote={onSelectText}
          />
        )}

        {showBubble && (
          <FlyingUserBubble isLatest={isLatestUser} overlay={reactionPill}>
            {editingThis ? (
              <div className="devx-user-edit-box">
                <textarea
                  className="devx-user-edit-input"
                  rows={Math.min(10, Math.max(2, editDraft.split('\n').length))}
                  value={editDraft}
                  onChange={(e) => onEditDraftChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      onCancelEdit();
                    } else if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      if (editDraft.trim() && !isAnyStreaming) onSubmitEdit(msg);
                    }
                  }}
                  autoFocus
                />
                <div className="devx-user-edit-actions">
                  <button type="button" className="devx-user-edit-cancel" onClick={onCancelEdit}>
                    {tr(lang, 'Отмена')}
                  </button>
                  <button
                    type="button"
                    className="devx-user-edit-submit"
                    disabled={!editDraft.trim() || isAnyStreaming}
                    onClick={() => onSubmitEdit(msg)}
                  >
                    {tr(lang, 'Сохранить и отправить')}
                  </button>
                </div>
              </div>
            ) : (
              <FoldedUserText text={msg.content} />
            )}
          </FlyingUserBubble>
        )}
        {!showBubble && reactionPill}

        {!editingThis && (
          <div className="devx-msg-actions user">
            <BranchPager
              msgId={msg.id}
              parentId={msg.parentId}
              siblings={siblings}
              onSelectBranch={onSelectBranch}
            />
            {msg.content && (
              <AnimatedCopyButton onCopy={() => onCopy(msg.id, msg.content)} title={tr(lang, 'Копировать')} />
            )}
            <button
              type="button"
              className="devx-msg-act-btn"
              disabled={isAnyStreaming}
              onClick={() => onStartEdit(msg)}
              title={tr(lang, 'Редактировать (создаст новую ветку)')}
            >
              <IconEdit size={14} />
            </button>
          </div>
        )}
      </div>
    );
  }

  const steps = displaySteps ?? EMPTY_STEPS;
  const hasThinking = Boolean(displayReasoning.trim() || steps.length > 0);
  const runningImageStep = useMemo(
    () =>
      steps.find(
        (s) => (s.name === 'generate_image' || s.kind === 'image_gen') && s.status === 'running',
      ) ?? null,
    [steps],
  );
  const leadingImg = useMemo(() => extractLeadingDevxImage(displayContent), [displayContent]);
  const [hadLiveImageGen, setHadLiveImageGen] = useState(false);
  const [liveRevealSettled, setLiveRevealSettled] = useState(false);

  useEffect(() => {
    if (isInflight && runningImageStep) {
      setHadLiveImageGen(true);
      setLiveRevealSettled(false);
    }
  }, [isInflight, runningImageStep]);

  const hasLiveImageOrLeading = Boolean(
    runningImageStep ||
      leadingImg.unclosed ||
      (hadLiveImageGen && (isInflight || leadingImg.item)),
  );
  const hoistedActive = Boolean(
    (runningImageStep && !leadingImg.item) ||
      (hadLiveImageGen && isInflight && !leadingImg.item) ||
      (hasLiveImageOrLeading && (isInflight || !liveRevealSettled)),
  );
  const markdownContent = hoistedActive
    ? leadingImg.item
      ? leadingImg.restText
      : leadingImg.unclosed
        ? ''
        : displayContent
    : displayContent;

  return (
    <div className="devx-msg-assistant-wrap">
      <LiveAssistantStatus
        streaming={isInflight}
        hasContent={Boolean(displayContent)}
        reasoning={displayReasoning}
        steps={steps}
        sources={displaySources}
        onOpenThinking={() => onOpenThinking(msg.id)}
        onOpenSources={() => onOpenSources(displaySources)}
      />

      {hoistedActive && (
        <DevxImageTile
          key={`live-img-${msg.id}`}
          item={leadingImg.item}
          forceLiveGenerating={!leadingImg.item}
          forcePlayReveal={hadLiveImageGen || isInflight}
          onRevealSettled={() => setLiveRevealSettled(true)}
          onZoom={(src) =>
            onOpenLightbox(
              src,
              leadingImg.item?.caption || tr(lang, 'Сгенерированное изображение'),
            )
          }
        />
      )}

      {markdownContent ? (
        <StreamingMarkdownView
          text={markdownContent}
          streaming={isInflight}
          serif
          onFormSubmit={onFormSubmit}
        />
      ) : null}

      {msg.status === 'stopped' && !isInflight && (
        <div className="devx-msg-stopped-note">
          {tr(lang, 'Остановлено')}
        </div>
      )}

      {msg.status === 'error' && (
        <ChatErrorCard
          detail={msg.errorDetail}
          canContinue={Boolean(displayContent.trim() || steps.length > 0)}
          onRetry={() => onRegenerate(msg, 'retry')}
          onOpenSettings={onOpenSettings}
        />
      )}

      {displaySources.length > 0 && !isInflight && (
        <div className="devx-sources-footer-row">
          <SitesSummaryRow
            sources={displaySources}
            onOpenSources={() => onOpenSources(displaySources)}
            compact
          />
        </div>
      )}

      {!isInflight && (Boolean(displayContent.trim()) || msg.status !== 'stopped' || siblings.length > 1) && (
        <div className="devx-msg-actions">
          <BranchPager
            msgId={msg.id}
            parentId={msg.parentId}
            siblings={siblings}
            onSelectBranch={onSelectBranch}
          />
          {Boolean(displayContent.trim()) && (
            <AnimatedCopyButton
              onCopy={() => onCopy(msg.id, displayContent)}
              title={tr(lang, 'Копировать ответ')}
            />
          )}
          <RegeneratePopupMenu
            disabled={isAnyStreaming}
            onPick={(kind) => onRegenerate(msg, kind)}
          />
          <AssistantOverflowMenu
            hasThinking={hasThinking}
            hasSources={displaySources.length > 0}
            onOpenThinking={() => onOpenThinking(msg.id)}
            onOpenSources={() => onOpenSources(displaySources)}
            onSelectText={() => onSelectText(displayContent)}
            onCopy={() => onCopy(msg.id, displayContent)}
          />
        </div>
      )}
    </div>
  );
});

type DraftInput = DraftAttachment | ((existingNames: string[]) => DraftAttachment | null);

interface ChatComposerDockProps {
  client: DesktopCoreClient;
  currentModel: string;
  currentProvider?: string;
  currentEffort?: string | null;
  onSelectModel: (model: string, provider?: string) => void | Promise<void>;
  onSelectEffort?: (level: string | null) => void | Promise<void>;
  isStreaming: boolean;
  sending: boolean;
  onSend: (text: string, attachments: DraftAttachment[]) => Promise<boolean>;
  onStop: () => void;
  onError?: (msg: string) => void;
  registerAddFiles: (fn: ((files: FileList | File[]) => Promise<void>) | null) => void;
  registerAddDiskFiles: (fn: ((files: DiskFileRef[]) => void) | null) => void;
  registerAddDraft: (fn: ((draft: DraftInput) => void) | null) => void;
  feedRef?: React.RefObject<HTMLDivElement | null>;
  contentKey?: string | number;
  currentSpaceId?: string | null;
  showScrollBottom?: boolean;
  onScrollToBottom?: () => void;
  canCompact?: boolean;
  onCompact?: () => void;
  hudMetrics?: WorkspaceHudMetrics;
}

const ChatComposerDock = memo(function ChatComposerDock({
  client,
  currentModel,
  currentProvider,
  currentEffort = null,
  onSelectModel,
  onSelectEffort,
  isStreaming,
  sending,
  onSend,
  onStop,
  onError,
  registerAddFiles,
  registerAddDiskFiles,
  registerAddDraft,
  feedRef,
  contentKey,
  currentSpaceId,
  showScrollBottom = false,
  onScrollToBottom,
  canCompact = false,
  onCompact,
  hudMetrics,
}: ChatComposerDockProps) {
  const lang = useAppLang();
  const providers = useAgentStore((s) => s.providers);
  const models = useAgentStore((s) => s.models);
  const modelsByProvider = useAgentStore((s) => s.modelsByProvider);
  const setModels = useAgentStore((s) => s.setModels);
  const [fallbackCaps, setFallbackCaps] = useState<{ supported: boolean; levels: string[]; alwaysOn: boolean } | null>(null);

  const cachedModelEffort = useMemo(() => {
    const provModels = currentProvider ? modelsByProvider[currentProvider] : undefined;
    const hit = provModels?.find((m) => m.id === currentModel) ?? models.find((m) => m.id === currentModel);
    return hit?.effort ?? null;
  }, [currentModel, currentProvider, models, modelsByProvider]);

  useEffect(() => {
    if (cachedModelEffort || !currentModel) {
      setFallbackCaps(null);
      return;
    }
    let cancelled = false;
    void client
      .call<{ supported: boolean; levels: string[]; alwaysOn: boolean }>('reasoning.caps', {
        model: currentModel,
        ...(currentProvider ? { provider: currentProvider } : {}),
      })
      .then((res) => {
        if (!cancelled && res) setFallbackCaps(res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [cachedModelEffort, client, currentModel, currentProvider]);

  const effectiveCaps = cachedModelEffort ?? fallbackCaps;
  const chatEffortState = useMemo(() => {
    if (!effectiveCaps) return null;
    return {
      supported: effectiveCaps.supported,
      levels: effectiveCaps.levels,
      level: currentEffort && effectiveCaps.levels.includes(currentEffort) ? currentEffort : null,
      alwaysOn: effectiveCaps.alwaysOn,
    };
  }, [currentEffort, effectiveCaps]);
  const projects = useChatStore((s) => s.projects);
  const notebooks = useNotebookStore((s) => s.notebooks);

  const [prompt, setPrompt] = useState('');
  const voice = useVoiceDictation({
    value: prompt,
    onChange: setPrompt,
  });
  const [caretPos, setCaretPos] = useState(0);
  const [mentionIdx, setMentionIdx] = useState(0);
  const [mentionKind, setMentionKind] = useState<MentionKind | null>(null);
  const [draftFiles, setDraftFiles] = useState<DraftAttachment[]>([]);
  const [plusOpen, setPlusOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [sendPulse, setSendPulse] = useState(false);
  const [capturingScreen, setCapturingScreen] = useState(false);
  const [glideIn] = useState(() => consumeComposerGlide());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const pillRef = useRef<HTMLDivElement | null>(null);
  const scrollBtnRef = useRef<HTMLButtonElement | null>(null);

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

  const addDiskFiles = useCallback((files: DiskFileRef[]) => {
    const added = files.map(diskFileToDraftAttachment);
    if (added.length > 0) {
      setDraftFiles((prev) => [...prev, ...added]);
    }
  }, []);

  const addDraft = useCallback((input: DraftInput) => {
    setDraftFiles((prev) => {
      const next = typeof input === 'function' ? input(prev.map((d) => d.name)) : input;
      return next ? [...prev, next] : prev;
    });
    window.setTimeout(() => {
      textareaRef.current?.focus();
    }, 20);
  }, []);

  useEffect(() => {
    registerAddFiles(addFiles);
    return () => registerAddFiles(null);
  }, [addFiles, registerAddFiles]);

  useEffect(() => {
    registerAddDiskFiles(addDiskFiles);
    return () => registerAddDiskFiles(null);
  }, [addDiskFiles, registerAddDiskFiles]);

  useEffect(() => {
    registerAddDraft(addDraft);
    return () => registerAddDraft(null);
  }, [addDraft, registerAddDraft]);

  useWindowPasteFiles(true, addFiles, addDiskFiles);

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

  const activeMention = useMemo(() => extractAtMentionQuery(prompt, caretPos), [prompt, caretPos]);

  const mentionCandidates = useMemo<SpaceMentionCandidate[]>(() => {
    if (!activeMention) return [];
    return [
      ...notebooks
        .filter((nb) => !nb.archived && nb.id !== currentSpaceId)
        .map((nb) => ({
          id: nb.id,
          name: nb.name,
          kind: nb.kind,
          color: nb.look?.color,
          icon: nb.look?.icon,
          subtitle: nb.goal || nb.description,
        })),
      ...projects
        .filter((p) => !p.archived && p.id !== currentSpaceId)
        .map((p) => ({
          id: p.id,
          name: p.name,
          kind: 'project' as const,
          color: p.look?.color,
          icon: p.look?.icon,
          subtitle: p.description,
        })),
    ];
  }, [activeMention, currentSpaceId, notebooks, projects]);

  const mentionActionList = useMemo<
    Array<{ type: 'kind'; kind: MentionKind } | { type: 'item'; item: SpaceMentionCandidate }>
  >(() => {
    if (!activeMention) return [];
    if (mentionKind) {
      const scoped = mentionCandidates.filter((it) =>
        mentionKind === 'project' ? it.kind === 'project' : it.kind !== 'project',
      );
      return filterMentionItems(scoped, activeMention.query).map((item) => ({ type: 'item', item }));
    }
    const q = activeMention.query.trim();
    if (q) {
      return filterMentionItems(mentionCandidates, q)
        .slice(0, 12)
        .map((item) => ({ type: 'item', item }));
    }
    const out: Array<{ type: 'kind'; kind: MentionKind }> = [];
    if (mentionCandidates.some((it) => it.kind !== 'project')) out.push({ type: 'kind', kind: 'notebook' });
    if (mentionCandidates.some((it) => it.kind === 'project')) out.push({ type: 'kind', kind: 'project' });
    return out;
  }, [activeMention, mentionCandidates, mentionKind]);

  const pickMention = useCallback(
    (item: SpaceMentionCandidate) => {
      if (!activeMention) return;
      const inserted = `@${item.name} `;
      const nextText = prompt.slice(0, activeMention.start) + inserted + prompt.slice(activeMention.end);
      const nextCaret = activeMention.start + inserted.length;
      setPrompt(nextText);
      setCaretPos(nextCaret);
      setMentionIdx(0);
      window.requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(nextCaret, nextCaret);
        }
      });
    },
    [activeMention, prompt],
  );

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
          ...(isComputerUseSupported()
            ? [
                {
                  id: 'screenshot',
                  label: tr(lang, 'Скриншот экрана'),
                  desc: capturingScreen
                    ? tr(lang, 'Захват экрана…')
                    : tr(lang, 'Сделать снимок экрана и прикрепить к сообщению'),
                  icon: <IconDeviceDesktop size={15} />,
                  onSelect: () => {
                    if (capturingScreen) return;
                    setCapturingScreen(true);
                    window.setTimeout(() => {
                      void captureDesktopScreen({ maxDim: 1280, png: false })
                        .then((shot) => {
                          const comma = shot.dataUrl.indexOf(',');
                          if (comma < 0) {
                            onError?.(tr(lang, 'Не удалось обработать снимок экрана.'));
                            return;
                          }
                          const base64 = shot.dataUrl.slice(comma + 1);
                          const mime = shot.mime || 'image/jpeg';
                          const ext = mime === 'image/png' ? 'png' : 'jpg';
                          const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
                          const approxBytes = Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
                          const attachment: DraftAttachment = {
                            id: `screen-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                            name: `screen-${Date.now()}.${ext}`,
                            mime,
                            size: approxBytes,
                            dataBase64: base64,
                            isImage: true,
                            previewUrl: shot.dataUrl,
                          };
                          setDraftFiles((prev) => [...prev, attachment]);
                        })
                        .catch((err: any) => {
                          const msg = err?.message || String(err);
                          onError?.(`${tr(lang, 'Не удалось сделать скриншот')}: ${msg}`);
                        })
                        .finally(() => {
                          setCapturingScreen(false);
                        });
                    }, 180);
                  },
                },
              ]
            : []),
          ...(notebooks.length + projects.length > 0
            ? [
                {
                  id: 'mention',
                  label: tr(lang, 'Упомянуть (@)'),
                  desc: tr(lang, 'Подключить блокнот или проект через @'),
                  icon: <IconBook2 size={15} />,
                  onSelect: () => {
                    const el = textareaRef.current;
                    const pos = el?.selectionStart ?? prompt.length;
                    const prefix = pos > 0 && !/\s$/.test(prompt.slice(0, pos)) ? ' @' : '@';
                    const nextText = prompt.slice(0, pos) + prefix + prompt.slice(pos);
                    const nextPos = pos + prefix.length;
                    setPrompt(nextText);
                    setCaretPos(nextPos);
                    setMentionIdx(0);
                    window.requestAnimationFrame(() => {
                      if (el) {
                        el.focus();
                        el.setSelectionRange(nextPos, nextPos);
                      }
                    });
                  },
                },
              ]
            : []),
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
          {
            id: 'compact',
            label: tr(lang, 'Сжать контекст'),
            desc: tr(lang, 'Сжать историю диалога'),
            icon: <IconMinimize size={15} />,
            disabled: !canCompact,
            onSelect: () => onCompact?.(),
          },
        ],
      },
    ],
    [lang, canCompact, onCompact, notebooks.length, projects.length, prompt],
  );

  return (
    <div className={`devx-composer-dock${glideIn ? ' devx-composer-glide-in' : ''}`}>
      {hudMetrics && <WorkspaceHudLayer slot="above-composer" metrics={hudMetrics} />}
      <div className="devx-composer-shell">
        <CommandPlusPopover
          open={plusOpen}
          onClose={() => setPlusOpen(false)}
          sections={plusSections}
        />

        <SpaceMentionPopover
          open={!plusOpen && Boolean(activeMention)}
          query={activeMention?.query ?? ''}
          items={mentionCandidates}
          selectedIdx={mentionIdx >= mentionActionList.length ? 0 : mentionIdx}
          kind={mentionKind}
          onKindChange={(k) => {
            setMentionKind(k);
            setMentionIdx(0);
          }}
          onPick={pickMention}
        />

        <button
          type="button"
          ref={scrollBtnRef}
          className={`devx-scroll-bottom-btn${showScrollBottom ? ' visible' : ''}`}
          onClick={onScrollToBottom}
          tabIndex={showScrollBottom ? 0 : -1}
          aria-hidden={!showScrollBottom}
          title={tr(lang, 'Вниз')}
        >
          {feedRef && (
            <FrostedGlassCanvas
              feedRef={feedRef}
              pillRef={scrollBtnRef}
              contentKey={contentKey}
              active={showScrollBottom}
            />
          )}
          <IconArrowDown size={18} stroke={2.1} className="devx-scroll-bottom-icon" />
        </button>

        <div
          ref={pillRef}
          className={`devx-pill-composer compact ${isStreaming || sending ? 'generating' : ''}${sendPulse ? ' send-pulse' : ''}${voice.listening || voice.finishing || voice.settling ? ' voice-stage-open' : ''}`}
        >
          {feedRef && (
            <FrostedGlassCanvas feedRef={feedRef} pillRef={pillRef} contentKey={contentKey} />
          )}
          <ComposerDecorLayer />
          <StandaloneWidgetsLayer anchor="composer" viewContext="chat" />
          <ComposerResizeHandles />
          <ComposerAttachmentBar
            items={draftFiles}
            onRemove={(id) => setDraftFiles((prev) => prev.filter((x) => x.id !== id))}
          />
          <VoiceComposerOverlay voice={voice} />

          <div className="devx-composer-input-wrap">
            <span className={`devx-composer-placeholder${prompt ? ' hidden' : ''}`}>
              {tr(lang, 'Спросить DevX…')} </span>
            <textarea
              ref={textareaRef}
              className="devx-home-textarea"
              rows={1}
              value={prompt}
              onChange={(e) => {
                setPrompt(e.target.value);
                setCaretPos(e.target.selectionStart ?? e.target.value.length);
                setMentionIdx(0);
              }}
              onClick={(e) => setCaretPos(e.currentTarget.selectionStart ?? prompt.length)}
              onKeyUp={(e) => setCaretPos(e.currentTarget.selectionStart ?? prompt.length)}
              onPaste={(e) => {
                const files = extractClipboardFiles(e.clipboardData);
                if (files.length > 0) {
                  e.preventDefault();
                  void addFiles(files);
                }
              }}
              onKeyDown={(e) => {
                if (plusOpen) return;
                if (activeMention) {
                  if (e.key === 'Escape' && mentionKind) {
                    e.preventDefault();
                    setMentionKind(null);
                    setMentionIdx(0);
                    return;
                  }
                  if (mentionActionList.length > 0) {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setMentionIdx((i) => (i + 1) % mentionActionList.length);
                      return;
                    }
                    if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setMentionIdx((i) => (i - 1 + mentionActionList.length) % mentionActionList.length);
                      return;
                    }
                    if (e.key === 'Enter' || e.key === 'Tab') {
                      e.preventDefault();
                      const chosen = mentionActionList[mentionIdx] || mentionActionList[0];
                      if (chosen.type === 'kind') {
                        setMentionKind(chosen.kind);
                        setMentionIdx(0);
                      } else {
                        pickMention(chosen.item);
                      }
                      return;
                    }
                  }
                }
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
                effort={chatEffortState}
                onSelectEffort={onSelectEffort}
                open={modelPickerOpen}
                onOpenChange={setModelPickerOpen}
                onSelectModel={onSelectModel}
              />

              <ComposerActionCluster
                voice={voice}
                hasContent={Boolean(prompt.trim() || draftFiles.length > 0)}
                running={isStreaming}
                disabled={sending}
                sendPulse={sendPulse}
                onSend={handleSend}
                onStop={onStop}
                stopTitle={tr(lang, 'Остановить генерацию')}
              />
            </div>
          </div>
        </div>
      </div>
      {hudMetrics && <WorkspaceHudLayer slot="composer-footer" metrics={hudMetrics} />}
    </div>
  );
});

export function ChatWorkspace({
  client,
  defaultProvider = '',
  defaultModel = '',
  onRefreshLists,
  onDeleted: _onDeleted,
  onOpenSettings,
}: ChatWorkspaceProps) {
  const lang = useAppLang();
  const activeChatId = useChatStore((s) => s.activeChatId);
  const activeChat = useChatStore((s) => s.activeChat);
  const activePath = useChatStore((s) => s.activePath);
  const siblingsMap = useChatStore((s) => s.siblingsMap);
  const attachmentsById = useChatStore((s) => s.attachmentsById);
  const webSearchEnabled = useChatStore((s) => s.webSearchEnabled);
  const streaming = useChatStore((s) => s.streaming);
  const compacting = useChatStore((s) => s.compacting);
  const freshCompacted = useChatStore((s) => s.freshCompacted);
  const justReactedIds = useChatStore((s) => s.justReactedIds);
  const clearFreshCompacted = useChatStore((s) => s.clearFreshCompacted);
  const loadingChat = useChatStore((s) => s.loadingChat);
  const errorBanner = useChatStore((s) => s.errorBanner);
  const setErrorBanner = useChatStore((s) => s.setErrorBanner);
  const beginStreaming = useChatStore((s) => s.beginStreaming);
  const enqueueOptimisticTurn = useChatStore((s) => s.enqueueOptimisticTurn);
  const reconcileSentTurn = useChatStore((s) => s.reconcileSentTurn);
  const rollbackOptimisticTurn = useChatStore((s) => s.rollbackOptimisticTurn);
  const loadChatPayload = useChatStore((s) => s.loadChatPayload);
  const clearPendingQuestion = useChatStore((s) => s.clearPendingQuestion);

  const handleCompact = useCallback(async () => {
    if (!activeChatId || streaming || compacting) return;
    setErrorBanner(null);
    stickBottomRef.current = true;
    try {
      const res = await client.call<{ ok?: boolean; cancelled?: boolean; error?: string }>(
        'chat.compact',
        {
          chatId: activeChatId,
          provider: activeChat?.model?.provider || defaultProvider,
          model: activeChat?.model?.model || defaultModel,
        },
        180_000,
      );
      if (res && res.ok === false && !res.cancelled && res.error) {
        setErrorBanner(res.error);
      }
    } catch (err: any) {
      setErrorBanner(err?.message || tr(lang, 'Не удалось сжать контекст'));
    }
  }, [activeChat?.model?.model, activeChat?.model?.provider, activeChatId, client, compacting, defaultModel, defaultProvider, lang, setErrorBanner, streaming]);

  const canCompact = useMemo(() => {
    if (!activeChatId || streaming || compacting) return false;
    const upTo = activeChat?.summaryUpTo || null;
    const upIdx = upTo ? activePath.findIndex((m) => m.id === upTo) : -1;
    const from = upIdx >= 0 ? upIdx + 1 : 0;
    const tail = activePath.slice(from).filter((m) => m.content.trim().length > 0);
    return tail.length >= 2;
  }, [activeChat?.summaryUpTo, activeChatId, activePath, compacting, streaming]);

  const [sending, setSending] = useState(false);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [blobUrls, setBlobUrls] = useState<Record<string, string>>({});
  const [questionChoices, setQuestionChoices] = useState<Record<number, string>>({});
  const [questionCustom, setQuestionCustom] = useState<Record<number, string>>({});
  const [thinkingModalMsgId, setThinkingModalMsgId] = useState<string | null>(null);
  const [selectModalText, setSelectModalText] = useState<string | null>(null);
  const [sourcesModalList, setSourcesModalList] = useState<ChatSource[] | null>(null);
  const [lightboxImage, setLightboxImage] = useState<{ src: string; name: string } | null>(null);
  const [previewFile, setPreviewFile] = useState<PreviewFileTarget | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  useEffect(() => {
    const onOpenPreview = (ev: Event) => {
      const detail = (ev as CustomEvent<PreviewFileTarget>).detail;
      if (detail?.name) setPreviewFile(detail);
    };
    window.addEventListener('devx:open-file-preview', onOpenPreview);
    return () => window.removeEventListener('devx:open-file-preview', onOpenPreview);
  }, []);

  const feedRef = useRef<HTMLDivElement | null>(null);
  const lastUserRef = useRef<HTMLDivElement | null>(null);
  const stableMsgKeysRef = useRef<Map<string, string>>(new Map());
  const spacerRef = useRef<HTMLDivElement | null>(null);
  const addFilesRef = useRef<((files: FileList | File[]) => Promise<void>) | null>(null);
  const addDiskFilesRef = useRef<((files: DiskFileRef[]) => void) | null>(null);
  const addDraftRef = useRef<((draft: DraftInput) => void) | null>(null);
  const attachmentsByMsgIdRef = useRef<Record<string, AttachmentRecord[]>>({});
  const [viewerSource, setViewerSource] = useState<{
    source: SourceRecord;
    spaceId: string;
    page: number;
  } | null>(null);
  const [selectionPrompt, setSelectionPrompt] = useState<{
    text: string;
    top: number;
    left: number;
  } | null>(null);
  const { dragActive: chatDragActive, dropProps: chatDropProps } = useFileDrop(
    (files) => {
      void addFilesRef.current?.(files);
    },
    true,
    (diskFiles) => {
      addDiskFilesRef.current?.(diskFiles);
    },
  );
  const stickBottomRef = useRef(true);
  const showScrollBottomRef = useRef(false);
  const pinTurnRef = useRef(false);
  const smoothPinRef = useRef(false);
  const pendingInstantScrollRef = useRef(false);
  const prevChatIdRef = useRef<string | null>(null);
  const lastScrollTopRef = useRef(0);
  const lastUserScrollInputRef = useRef(0);
  const programmaticScrollRef = useRef(false);
  const programmaticScrollUntilRef = useRef(0);
  const autoScrollRafRef = useRef(0);
  const requestedHashesRef = useRef<Set<string>>(new Set());

  const reloadCurrentChat = useCallback(async () => {
    if (!activeChatId) return;
    try {
      const payload = await client.call<ChatFullPayload>('chat.get', { chatId: activeChatId });
      loadChatPayload(payload);
    } catch {}
  }, [activeChatId, client, loadChatPayload]);

  const stopAutoScroll = useCallback(() => {
    if (autoScrollRafRef.current) {
      window.cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = 0;
    }
  }, []);

  useLayoutEffect(() => {
    if (activeChatId === prevChatIdRef.current) return;
    prevChatIdRef.current = activeChatId;
    stopAutoScroll();
    stickBottomRef.current = true;
    showScrollBottomRef.current = false;
    setShowScrollBottom(false);
    const freshSend = consumeFreshSendPin();
    pinTurnRef.current = Boolean(activeChatId);
    smoothPinRef.current = Boolean(activeChatId) && freshSend;
    pendingInstantScrollRef.current = Boolean(activeChatId) && !freshSend;
    lastScrollTopRef.current = 0;
    stableMsgKeysRef.current.clear();
    if (spacerRef.current) spacerRef.current.style.height = '0px';
  }, [activeChatId, stopAutoScroll]);

  useEffect(() => {
    setEditingMsgId(null);
    setThinkingModalMsgId(null);
    setSourcesModalList(null);
    setQuestionChoices({});
    setQuestionCustom({});
  }, [activeChatId]);

  useEffect(() => {
    if (thinkingModalMsgId === null && sourcesModalList === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (lightboxImage || selectModalText !== null) return;
      setThinkingModalMsgId(null);
      setSourcesModalList(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [thinkingModalMsgId, sourcesModalList, lightboxImage, selectModalText]);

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
        if (
          att &&
          (isImageAttachment(att) || isQuoteAttachment(att)) &&
          !blobUrls[att.blobHash] &&
          !requestedHashesRef.current.has(att.blobHash)
        ) {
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
    if (!lightboxImage) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxImage(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxImage]);

  const syncPinSpacer = useCallback(() => {
    const feed = feedRef.current;
    const spacer = spacerRef.current;
    const userEl = lastUserRef.current;
    if (!feed || !spacer) return { pinned: false, target: 0 };
    const userTop = userEl
      ? userEl.getBoundingClientRect().top - feed.getBoundingClientRect().top + feed.scrollTop
      : 0;
    if (!userEl || userTop <= 80) {
      if (spacer.style.height !== '0px') {
        spacer.style.height = '0px';
        lastScrollTopRef.current = feed.scrollTop;
      }
      return { pinned: false, target: Math.max(0, feed.scrollHeight - feed.clientHeight) };
    }
    const curSpacer = spacer.offsetHeight;
    const contentBelowUser = feed.scrollHeight - curSpacer - userTop;
    const desired = Math.max(0, Math.round(feed.clientHeight - 68 - contentBelowUser));
    if (!pinTurnRef.current) {
      // Never slam the spacer to 0px mid-turn while user is reading; only shrink as real content grows.
      if (desired < curSpacer) {
        spacer.style.height = `${desired}px`;
        lastScrollTopRef.current = feed.scrollTop;
      }
      const maxScroll = Math.max(0, feed.scrollHeight - feed.clientHeight);
      return { pinned: desired > 0, target: maxScroll };
    }
    if (desired !== curSpacer) {
      spacer.style.height = `${desired}px`;
      lastScrollTopRef.current = feed.scrollTop;
    }
    const markProgrammaticScroll = (el: HTMLElement, nextTop: number) => {
      programmaticScrollRef.current = true;
      programmaticScrollUntilRef.current = performance.now() + 120;
      el.scrollTop = nextTop;
      lastScrollTopRef.current = el.scrollTop;
      programmaticScrollRef.current = false;
    };
    const maxScroll = Math.max(0, feed.scrollHeight - feed.clientHeight);
    const target = desired > 0 ? Math.min(maxScroll, Math.max(0, userTop - 68)) : maxScroll;
    // Do NOT jump instantaneously while a smooth send-scroll animation is active.
    if (
      desired > 0 &&
      stickBottomRef.current &&
      !pendingInstantScrollRef.current &&
      !smoothPinRef.current &&
      Math.abs(target - feed.scrollTop) > 1
    ) {
      markProgrammaticScroll(feed, target);
    }
    return { pinned: desired > 0, target };
  }, []);

  const lastPathMsg = activePath[activePath.length - 1];

  useLayoutEffect(() => {
    if (pendingInstantScrollRef.current) return;
    syncPinSpacer();
  }, [
    activePath.length,
    lastPathMsg?.id,
    lastPathMsg?.status,
    lastPathMsg?.content,
    lastPathMsg?.reasoning?.text,
    lastPathMsg?.steps?.length,
    lastPathMsg?.sources?.length,
    streaming?.messageId,
    streaming?.content,
    streaming?.reasoning,
    streaming?.steps.length,
    streaming?.sources.length,
    streaming?.pendingQuestion?.qid,
    compacting?.chatId,
    compacting?.startedAt,
    compacting?.text.length,
    activeChatId ? freshCompacted[activeChatId] : '',
    Object.keys(blobUrls).length,
    syncPinSpacer,
  ]);

  useLayoutEffect(() => {
    const feed = feedRef.current;
    if (!feed || !activeChatId || !pendingInstantScrollRef.current) return;
    if (activeChat?.id !== activeChatId) return;
    if (loadingChat && activePath.length === 0) return;

    pendingInstantScrollRef.current = false;
    stopAutoScroll();
    const { target } = syncPinSpacer();
    programmaticScrollRef.current = true;
    programmaticScrollUntilRef.current = performance.now() + 120;
    feed.scrollTop = target;
    lastScrollTopRef.current = feed.scrollTop;
    programmaticScrollRef.current = false;
    showScrollBottomRef.current = false;
    setShowScrollBottom(false);
  }, [activeChatId, activeChat?.id, activePath.length, loadingChat, stopAutoScroll, syncPinSpacer]);

  useEffect(() => () => stopAutoScroll(), [stopAutoScroll]);

  useEffect(() => {
    const el = feedRef.current;
    if (!el || !stickBottomRef.current || pendingInstantScrollRef.current) return;
    if (autoScrollRafRef.current) return;

    let lastFrameTime = performance.now();
    const stepScroll = (now: number) => {
      autoScrollRafRef.current = 0;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
      lastFrameTime = now;
      const feed = feedRef.current;
      if (!feed || !stickBottomRef.current) {
        smoothPinRef.current = false;
        return;
      }
      const userEl = lastUserRef.current;
      const spacer = spacerRef.current;
      const maxScroll = Math.max(0, feed.scrollHeight - feed.clientHeight);
      let target = maxScroll;
      let pinnedMode = false;
      if (pinTurnRef.current && userEl && spacer && spacer.offsetHeight > 0) {
        const userTop = userEl.getBoundingClientRect().top - feed.getBoundingClientRect().top + feed.scrollTop;
        if (userTop > 80) {
          pinnedMode = true;
          target = Math.min(maxScroll, Math.max(0, userTop - 68));
        }
      }
      const diff = target - feed.scrollTop;
      // Auto-follow only advances downward; in pinned mode, align the user message to the top.
      if (pinnedMode ? Math.abs(diff) <= 0.8 : diff <= 0) {
        if (pinnedMode && Math.abs(diff) > 0) {
          programmaticScrollRef.current = true;
          feed.scrollTop = target;
          lastScrollTopRef.current = feed.scrollTop;
          programmaticScrollRef.current = false;
        }
        smoothPinRef.current = false;
        return;
      }
      if (Math.abs(diff) <= 0.8) {
        programmaticScrollRef.current = true;
        feed.scrollTop = target;
        lastScrollTopRef.current = feed.scrollTop;
        programmaticScrollRef.current = false;
        smoothPinRef.current = false;
        return;
      }
      // Frame-rate-independent exponential glide (smooth on 60Hz, 120Hz, 144Hz, 240Hz).
      const rate = smoothPinRef.current ? 8.5 : 10.5;
      const factor = 1 - Math.exp(-dt * rate);
      const step = diff > 0 ? Math.max(0.6, diff * factor) : Math.min(-0.6, diff * factor);
      programmaticScrollRef.current = true;
      feed.scrollTop += step;
      lastScrollTopRef.current = feed.scrollTop;
      programmaticScrollRef.current = false;
      autoScrollRafRef.current = window.requestAnimationFrame(stepScroll);
    };

    autoScrollRafRef.current = window.requestAnimationFrame(stepScroll);
  }, [
    activePath.length,
    lastPathMsg?.id,
    lastPathMsg?.status,
    lastPathMsg?.content,
    lastPathMsg?.reasoning?.text,
    lastPathMsg?.steps?.length,
    lastPathMsg?.sources?.length,
    streaming?.messageId,
    streaming?.content,
    streaming?.reasoning,
    streaming?.steps.length,
    streaming?.sources.length,
    streaming?.pendingQuestion?.qid,
    compacting?.chatId,
    compacting?.startedAt,
    compacting?.text.length,
    activeChatId ? freshCompacted[activeChatId] : '',
    Object.keys(blobUrls).length,
  ]);

  const sendMessage = useCallback(
    async (rawText: string, attachmentsToSend: DraftAttachment[]): Promise<boolean> => {
      const text = rawText.trim();
      if ((!text && attachmentsToSend.length === 0) || sending || !activeChatId) return false;
      if (streaming && streaming.chatId === activeChatId) return false;

      if (attachmentsToSend.some((a) => a.diskPath)) {
        setErrorBanner(
          tr(
            lang,
            'Файлы больше 64 МБ нельзя отправить напрямую в чат — используйте режим Агента или загрузите файл в Библиотеку / Пространство.',
          ),
        );
        return false;
      }

      setSending(true);
      setErrorBanner(null);
      pinTurnRef.current = true;
      smoothPinRef.current = true;
      stickBottomRef.current = true;
      const { tempUserId, tempAssistantId } = enqueueOptimisticTurn(activeChatId, text);

      try {
        const sent = await client.call<{
          userMessage?: MessageRecord;
          assistantMessage?: MessageRecord;
        }>('chat.send', {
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
          userName: localStorage.getItem('devx.nickname') || '',
        });
        if (sent?.userMessage?.id) {
          stableMsgKeysRef.current.set(sent.userMessage.id, tempUserId);
        }
        if (sent?.assistantMessage?.id) {
          stableMsgKeysRef.current.set(sent.assistantMessage.id, tempAssistantId);
        }
        reconcileSentTurn(
          activeChatId,
          tempUserId,
          tempAssistantId,
          sent?.userMessage,
          sent?.assistantMessage,
        );
        if (attachmentsToSend.length > 0) {
          void reloadCurrentChat();
        }
        onRefreshLists();
        return true;
      } catch (err: any) {
        rollbackOptimisticTurn(activeChatId, tempUserId, tempAssistantId);
        setErrorBanner(err?.message || tr(lang, 'Не удалось отправить сообщение'));
        return false;
      } finally {
        setSending(false);
      }
    },
    [
      activeChatId,
      client,
      enqueueOptimisticTurn,
      lang,
      onRefreshLists,
      reconcileSentTurn,
      reloadCurrentChat,
      rollbackOptimisticTurn,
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

  const registerAddDiskFiles = useCallback((fn: ((files: DiskFileRef[]) => void) | null) => {
    addDiskFilesRef.current = fn;
  }, []);

  const registerAddDraft = useCallback(
    (fn: ((draft: DraftInput) => void) | null) => {
      addDraftRef.current = fn;
    },
    [],
  );

  const askWithQuote = useCallback((quotedText: string) => {
    addDraftRef.current?.((existingNames) => createSnippetAttachment(quotedText, existingNames, 'Fragment {0}.txt'));
    window.getSelection()?.removeAllRanges();
    setSelectionPrompt(null);
  }, []);

  const handleOpenCite = useCallback(
    (rawCite: string) => {
      const pageMatch = rawCite.match(/(?:,|\s)\s*(?:p\.?|pp\.?|page|стр\.?|страница|с\.|s\.)\s*(\d{1,4})\s*$/i);
      const page = pageMatch ? Number.parseInt(pageMatch[1], 10) || 1 : 1;
      const name = (pageMatch ? rawCite.slice(0, pageMatch.index) : rawCite).trim().replace(/[,;]+$/, '');
      const want = name.toLowerCase();
      if (!want) return;

      const matchByName = <T,>(items: T[], getTitle: (x: T) => string): T | undefined =>
        items.find((x) => getTitle(x).toLowerCase() === want) ??
        (want.length >= 3 ? items.find((x) => getTitle(x).toLowerCase().includes(want)) : undefined);

      void (async () => {
        const allAtts = Object.values(attachmentsByMsgIdRef.current).flat();
        const attMatch = matchByName(allAtts, (a) => a.name);
        if (attMatch && attMatch.blobHash) {
          const kind: SourceRecord['kind'] =
            attMatch.mime?.includes('pdf') || attMatch.name.toLowerCase().endsWith('.pdf')
              ? 'pdf'
              : attMatch.mime?.startsWith('image/')
                ? 'image'
                : attMatch.mime?.startsWith('video/')
                  ? 'video'
                  : 'file';
          setViewerSource({
            spaceId: '',
            page,
            source: {
              id: attMatch.id,
              spaceKind: 'project',
              spaceId: '',
              kind,
              title: attMatch.name,
              mime: attMatch.mime || 'text/plain',
              size: attMatch.size || 0,
              url: null,
              blobHash: attMatch.blobHash,
              summary: '',
              enabled: true,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            },
          });
          return;
        }

        const spaceId = activeChat?.spaceId;
        if (spaceId) {
          try {
            let sources: SourceRecord[] = [];
            try {
              const nb = await client.call<{ sources?: SourceRecord[] }>('notebook.get', { notebookId: spaceId });
              sources = nb.sources ?? [];
            } catch {
              const pr = await client.call<{ sources?: SourceRecord[] }>('project.get', { projectId: spaceId });
              sources = pr.sources ?? [];
            }
            const srcMatch = matchByName(sources, (s) => s.title);
            if (srcMatch) {
              setViewerSource({ source: srcMatch, spaceId, page });
              return;
            }
          } catch {}
        }

        try {
          const lib = await client.call<{ files?: any[] }>('library.list', {});
          const libMatch = matchByName(lib.files ?? [], (f) => f.name || f.title || '');
          if (libMatch) {
            const title = libMatch.name || libMatch.title || name;
            const kind: SourceRecord['kind'] =
              libMatch.mime?.includes('pdf') || title.toLowerCase().endsWith('.pdf')
                ? 'pdf'
                : libMatch.mime?.startsWith('image/')
                  ? 'image'
                  : libMatch.mime?.startsWith('video/')
                    ? 'video'
                    : 'file';
            setViewerSource({
              spaceId: '',
              page,
              source: {
                id: libMatch.id,
                spaceKind: 'project',
                spaceId: '',
                kind,
                title,
                mime: libMatch.mime || 'text/plain',
                size: libMatch.size || 0,
                url: libMatch.url || null,
                blobHash: libMatch.blobHash || null,
                summary: libMatch.summary || '',
                enabled: true,
                createdAt: libMatch.createdAt || Date.now(),
                updatedAt: libMatch.updatedAt || libMatch.createdAt || Date.now(),
              },
            });
            return;
          }
        } catch {}

        setErrorBanner(tr(lang, 'Источник «{0}» не найден', name));
      })();
    },
    [activeChat?.spaceId, client, lang, setErrorBanner],
  );

  const updateSelectionPrompt = useCallback(() => {
    const sel = window.getSelection();
    const feedEl = feedRef.current;
    if (!sel || sel.isCollapsed || !feedEl || sel.rangeCount === 0) {
      setSelectionPrompt(null);
      return;
    }
    const text = sel.toString().trim();
    if (!text) {
      setSelectionPrompt(null);
      return;
    }
    const range = sel.getRangeAt(0);
    const startEl =
      range.startContainer instanceof Element
        ? range.startContainer
        : range.startContainer.parentElement;
    const endEl =
      range.endContainer instanceof Element
        ? range.endContainer
        : range.endContainer.parentElement;
    const startWrap =
      startEl?.closest('.devx-msg-assistant-wrap') ??
      startEl?.closest('.devx-thinking-drawer-body');
    const endWrap =
      endEl?.closest('.devx-msg-assistant-wrap') ??
      endEl?.closest('.devx-thinking-drawer-body');
    if (
      (!startWrap && !endWrap) ||
      startEl?.closest('.devx-msg-actions') ||
      endEl?.closest('.devx-msg-actions') ||
      startEl?.closest('.devx-composer') ||
      endEl?.closest('.devx-composer')
    ) {
      setSelectionPrompt(null);
      return;
    }
    const rect = range.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) {
      setSelectionPrompt(null);
      return;
    }
    const top = rect.top > 76 ? rect.top - 42 : Math.min(window.innerHeight - 64, rect.bottom + 8);
    const left = Math.min(Math.max(88, rect.left + rect.width / 2), window.innerWidth - 88);
    setSelectionPrompt({ text, top, left });
  }, []);

  useEffect(() => {
    const onSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.toString().trim()) {
        setSelectionPrompt(null);
      }
    };
    const onWindowMouseUp = () => window.setTimeout(updateSelectionPrompt, 0);
    const hide = () => setSelectionPrompt(null);
    document.addEventListener('selectionchange', onSelectionChange);
    window.addEventListener('mouseup', onWindowMouseUp);
    window.addEventListener('resize', hide);
    return () => {
      document.removeEventListener('selectionchange', onSelectionChange);
      window.removeEventListener('mouseup', onWindowMouseUp);
      window.removeEventListener('resize', hide);
    };
  }, [updateSelectionPrompt]);

  useEffect(() => {
    setSelectionPrompt(null);
  }, [activeChatId]);

  const isStreaming = Boolean(activeChatId && streaming && streaming.chatId === activeChatId);
  const hasFeed = Boolean(activeChatId && activeChat);

  useEffect(() => {
    const el = feedRef.current;
    if (!hasFeed || !el) return;

    let metricsRaf = 0;

    const flushScrollMetrics = () => {
      metricsRaf = 0;
      const curTop = el.scrollTop;
      const distFromBottom = el.scrollHeight - curTop - el.clientHeight;
      const nextShow = distFromBottom > 140;
      if (nextShow !== showScrollBottomRef.current) {
        showScrollBottomRef.current = nextShow;
        setShowScrollBottom(nextShow);
      }
      if (!programmaticScrollRef.current && performance.now() > programmaticScrollUntilRef.current && !stickBottomRef.current && distFromBottom <= 14) {
        stickBottomRef.current = true;
      }
    };

    const onScroll = () => {
      const curTop = el.scrollTop;

      if (programmaticScrollRef.current || performance.now() <= programmaticScrollUntilRef.current) {
        lastScrollTopRef.current = curTop;
      } else {
        const prevTop = lastScrollTopRef.current;
        lastScrollTopRef.current = curTop;
        const userDriven = performance.now() - lastUserScrollInputRef.current < 450;

        if (curTop < prevTop - 2 && userDriven) {
          stickBottomRef.current = false;
          stopAutoScroll();
        }
      }

      if (!metricsRaf) {
        metricsRaf = window.requestAnimationFrame(flushScrollMetrics);
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (e.deltaY !== 0) {
        lastUserScrollInputRef.current = performance.now();
      }
      if (e.deltaY < 0) {
        stickBottomRef.current = false;
        stopAutoScroll();
      }
    };

    const onTouchStart = () => {
      lastUserScrollInputRef.current = performance.now();
      stopAutoScroll();
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.clientX >= el.getBoundingClientRect().right - 16) {
        lastUserScrollInputRef.current = performance.now();
      }
    };

    let roRaf = 0;
    const innerEl = el.firstElementChild;
    const ro = innerEl
      ? new ResizeObserver(() => {
          if (roRaf || pendingInstantScrollRef.current) return;
          roRaf = window.requestAnimationFrame(() => {
            roRaf = 0;
            const { pinned, target } = syncPinSpacer();
            if (pinned && stickBottomRef.current && !smoothPinRef.current && Math.abs(target - el.scrollTop) > 1) {
              programmaticScrollRef.current = true;
              programmaticScrollUntilRef.current = performance.now() + 120;
              el.scrollTop = target;
              lastScrollTopRef.current = el.scrollTop;
              programmaticScrollRef.current = false;
            }
          });
        })
      : null;
    if (ro && innerEl) ro.observe(innerEl);

    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('wheel', onWheel, { passive: true });
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('pointerdown', onPointerDown, { passive: true });
    return () => {
      if (ro) ro.disconnect();
      if (roRaf) window.cancelAnimationFrame(roRaf);
      if (metricsRaf) window.cancelAnimationFrame(metricsRaf);
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('pointerdown', onPointerDown);
    };
  }, [hasFeed, activeChatId, stopAutoScroll, syncPinSpacer]);

  const scrollToBottomSmooth = useCallback(() => {
    const el = feedRef.current;
    if (!el) return;
    stopAutoScroll();
    // Re-enable pin mode and reuse the same pinned target as entering the chat,
    // so the latest user message stays pinned at the top instead of collapsing the spacer.
    pinTurnRef.current = true;
    stickBottomRef.current = true;
    const savedPending = pendingInstantScrollRef.current;
    pendingInstantScrollRef.current = true;
    const { target: targetTop } = syncPinSpacer();
    pendingInstantScrollRef.current = savedPending;

    const startTop = el.scrollTop;
    const distance = targetTop - startTop;
    if (Math.abs(distance) <= 2) {
      programmaticScrollRef.current = true;
      el.scrollTop = targetTop;
      lastScrollTopRef.current = el.scrollTop;
      programmaticScrollRef.current = false;
      showScrollBottomRef.current = false;
      setShowScrollBottom(false);
      return;
    }

    const duration = Math.min(560, Math.max(280, Math.abs(distance) * 0.28));
    const startTime = performance.now();

    const tick = (now: number) => {
      const feed = feedRef.current;
      if (!feed) {
        autoScrollRafRef.current = 0;
        return;
      }
      const t = Math.min(1, (now - startTime) / duration);
      // Fast launch with smooth quartic ease-out deceleration near the end
      const eased = 1 - Math.pow(1 - t, 4);
      const prevPending = pendingInstantScrollRef.current;
      pendingInstantScrollRef.current = true;
      const currentTarget = syncPinSpacer().target;
      pendingInstantScrollRef.current = prevPending;
      const nextTop = startTop + (currentTarget - startTop) * eased;

      programmaticScrollRef.current = true;
      feed.scrollTop = nextTop;
      lastScrollTopRef.current = feed.scrollTop;
      programmaticScrollRef.current = false;

      if (t >= 0.82 && showScrollBottomRef.current) {
        showScrollBottomRef.current = false;
        setShowScrollBottom(false);
      }

      if (t < 1) {
        autoScrollRafRef.current = window.requestAnimationFrame(tick);
      } else {
        autoScrollRafRef.current = 0;
        showScrollBottomRef.current = false;
        setShowScrollBottom(false);
      }
    };

    autoScrollRafRef.current = window.requestAnimationFrame(tick);
  }, [stopAutoScroll]);

  const handleDownloadAttachment = useCallback(
    async (att: AttachmentRecord) => {
      const kind: SourceRecord['kind'] =
        att.mime?.includes('pdf') || att.name.toLowerCase().endsWith('.pdf')
          ? 'pdf'
          : att.mime?.startsWith('image/')
            ? 'image'
            : att.mime?.startsWith('video/')
              ? 'video'
              : 'file';
      setViewerSource({
        spaceId: '',
        page: 1,
        source: {
          id: att.id,
          spaceKind: 'project',
          spaceId: '',
          kind,
          title: att.name,
          mime: att.mime || 'application/octet-stream',
          size: att.size || 0,
          url: null,
          blobHash: att.blobHash,
          summary: '',
          enabled: true,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      });
    },
    [],
  );

  const handleCopy = useCallback((_id: string, text: string) => {
    void navigator.clipboard?.writeText(text);
  }, []);

  const selectBranch = useCallback(
    async (parentId: string | null, childId: string) => {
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
    },
    [activeChatId, client, lang, loadChatPayload, setErrorBanner],
  );

  const handleStartEdit = useCallback((msg: MessageRecord) => {
    setEditingMsgId(msg.id);
    setEditDraft(msg.content);
  }, []);

  const handleCancelEdit = useCallback(() => {
    setEditingMsgId(null);
  }, []);

  const editDraftRef = useRef(editDraft);
  editDraftRef.current = editDraft;

  const handleSubmitEdit = useCallback(
    (msg: MessageRecord) => {
      const nextText = editDraftRef.current.trim();
      if (!nextText || !activeChatId) return;
      setEditingMsgId(null);
      setErrorBanner(null);
      pinTurnRef.current = true;
      stickBottomRef.current = true;
      void (async () => {
        try {
          const sent = await client.call<{ assistantMessage?: { id: string } }>('chat.edit', {
            chatId: activeChatId,
            messageId: msg.id,
            text: nextText,
            webSearch: webSearchEnabled,
            tools: true,
            terminal: localStorage.getItem('devx.cap.terminal') !== '0',
            userName: localStorage.getItem('devx.nickname') || '',
          });
          if (sent?.assistantMessage?.id) {
            beginStreaming(activeChatId, sent.assistantMessage.id);
          }
          await reloadCurrentChat();
        } catch (err: any) {
          setErrorBanner(err?.message || tr(lang, 'Не удалось отредактировать сообщение'));
        }
      })();
    },
    [activeChatId, beginStreaming, client, lang, reloadCurrentChat, setErrorBanner, webSearchEnabled],
  );

  const handleRegenerate = useCallback(
    (msg: MessageRecord, kind: RegenerateKind = 'retry') => {
      if (isStreaming || !activeChatId) return;
      setErrorBanner(null);
      pinTurnRef.current = true;
      stickBottomRef.current = true;
      const modifier = REGENERATE_MODIFIERS[kind];
      void (async () => {
        try {
          const sent = await client.call<{ assistantMessage?: { id: string } }>('chat.regenerate', {
            chatId: activeChatId,
            messageId: msg.id,
            webSearch: webSearchEnabled,
            tools: true,
            terminal: localStorage.getItem('devx.cap.terminal') !== '0',
            ...(modifier ? { modifier } : {}),
            userName: localStorage.getItem('devx.nickname') || '',
          });
          if (sent?.assistantMessage?.id) {
            beginStreaming(activeChatId, sent.assistantMessage.id);
          }
          await reloadCurrentChat();
        } catch (err: any) {
          setErrorBanner(err?.message || tr(lang, 'Не удалось перегенерировать ответ'));
        }
      })();
    },
    [activeChatId, beginStreaming, client, isStreaming, lang, reloadCurrentChat, setErrorBanner, webSearchEnabled],
  );

  const handleOpenLightbox = useCallback((src: string, name: string) => {
    setLightboxImage({ src, name });
  }, []);

  const handleSelectBranch = useCallback(
    (parentId: string | null, childId: string) => {
      void selectBranch(parentId, childId);
    },
    [selectBranch],
  );

  const handleDownloadAtt = useCallback(
    (att: AttachmentRecord) => {
      void handleDownloadAttachment(att);
    },
    [handleDownloadAttachment],
  );

  const attachmentsByMsgId = useMemo(() => {
    const out: Record<string, AttachmentRecord[]> = {};
    for (const m of activePath) {
      if (m.role === 'user' && m.attachmentIds?.length) {
        const list = m.attachmentIds.map((id) => attachmentsById[id]).filter(Boolean);
        if (list.length > 0) out[m.id] = list;
      }
    }
    return out;
  }, [activePath, attachmentsById]);
  attachmentsByMsgIdRef.current = attachmentsByMsgId;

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

  const activeChatModelId = activeChat?.model?.model || defaultModel;
  const activeChatProviderId = activeChat?.model?.provider || defaultProvider;
  const resolvedContextLimit = useAgentStore((s) => {
    const list = activeChatProviderId ? s.modelsByProvider[activeChatProviderId] : undefined;
    const hit = list?.find((m) => m.id === activeChatModelId) ?? s.models.find((m) => m.id === activeChatModelId);
    return hit?.context && hit.context > 0 ? hit.context : null;
  });
  const hasHudWidgets = useWorkspaceThemeStore((s) =>
    Boolean(
      s.config.widgets?.some(
        (w) => w.enabled !== false && (!w.scope || w.scope === 'all' || w.scope === 'chat'),
      ),
    ),
  );
  const hasTokenHudWidgets = useWorkspaceThemeStore((s) =>
    Boolean(
      s.config.widgets?.some(
        (w) =>
          w.enabled !== false &&
          (!w.scope || w.scope === 'all' || w.scope === 'chat') &&
          (w.kind === 'context-meter' || w.kind === 'token-counter'),
      ),
    ),
  );
  const attachmentCount = useMemo(() => (hasHudWidgets ? Object.keys(attachmentsById).length : 0), [hasHudWidgets, attachmentsById]);
  const chatTokenTotals = useMemo(() => {
    if (!hasTokenHudWidgets) return { prompt: 0, completion: 0 };
    let prompt = 0;
    let completion = 0;
    for (const m of activePath) {
      const len = m.content?.length ?? 0;
      if (m.role === 'user') prompt += Math.ceil(len / 3.2);
      else if (m.role === 'assistant') completion += Math.ceil(len / 3.2);
    }
    return { prompt, completion };
  }, [hasTokenHudWidgets, activePath]);
  const chatHudMetrics = useMemo<WorkspaceHudMetrics>(() => {
    const mLower = (activeChatModelId || '').toLowerCase();
    const guessLimit = mLower.includes('gemini')
      ? 1_000_000
      : mLower.includes('claude') || mLower.includes('gpt-5') || mLower.includes('gpt-6') || mLower.includes('o3') || mLower.includes('o4')
        ? 200_000
        : 128_000;
    return {
      mode: 'chat',
      contextUsed: chatTokenTotals.prompt + chatTokenTotals.completion,
      contextLimit: resolvedContextLimit ?? guessLimit,
      promptTokens: chatTokenTotals.prompt,
      completionTokens: chatTokenTotals.completion,
      modelName: activeChatModelId,
      streaming: isStreaming,
      messageCount: activePath.length,
      attachmentCount,
    };
  }, [chatTokenTotals, resolvedContextLimit, activeChatModelId, isStreaming, activePath.length, attachmentCount]);

  if (!activeChatId || !activeChat) return null;

  return (
    <CiteOpenContext.Provider value={handleOpenCite}>
    <div className="devx-chat-layout">
      <div
        className="devx-workspace devx-chat-workspace"
        {...chatDropProps}
      >
      <WorkspaceHudLayer slot="top-left" metrics={chatHudMetrics} />
      <WorkspaceHudLayer slot="top-center" metrics={chatHudMetrics} />
      <WorkspaceHudLayer slot="top-right" metrics={chatHudMetrics} />
      <WorkspaceHudLayer slot="bottom-left" metrics={chatHudMetrics} />
      <WorkspaceHudLayer slot="bottom-right" metrics={chatHudMetrics} />
      <DropZoneOverlay active={chatDragActive} />
      {errorBanner && <div className="devx-error-banner devx-chat-error-float">{errorBanner}</div>}

      <div
        className="devx-feed devx-chat-feed"
        ref={feedRef}
        onMouseUp={() => window.setTimeout(updateSelectionPrompt, 0)}
        onKeyUp={() => window.setTimeout(updateSelectionPrompt, 0)}
        onScroll={() => {
          if (selectionPrompt) setSelectionPrompt(null);
        }}
      >
        <div key={activeChatId || 'empty'} className="devx-feed-inner devx-feed-switch-in">
          {loadingChat && activePath.length === 0 ? (
            <FeedSkeleton label={tr(lang, 'Загрузка чата…')} />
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
              const displaySteps = isLiveMsg ? streaming!.steps : msg.steps ?? EMPTY_STEPS;
              const displaySources = isLiveMsg
                ? streaming!.sources.length > 0
                  ? streaming!.sources
                  : msg.sources ?? EMPTY_SOURCES
                : msg.sources ?? EMPTY_SOURCES;
              const atts = attachmentsByMsgId[msg.id] ?? EMPTY_ATTS;
              const editingThis = editingMsgId === msg.id;
              const isLatestUser =
                msg.role === 'user' &&
                (msgIdx === activePath.length - 1 ||
                  (msgIdx === activePath.length - 2 && activePath[activePath.length - 1]?.role === 'assistant'));
              const siblings = siblingsMap[msg.parentId ?? 'root'] ?? EMPTY_SIBLINGS;

              return (
                <Fragment key={stableMsgKeysRef.current.get(msg.id) ?? msg.id}>
                  <ChatMessageRow
                    msg={msg}
                    attachments={atts}
                    blobUrls={blobUrls}
                    siblings={siblings}
                    isLatestUser={isLatestUser}
                    isLiveMsg={isLiveMsg}
                    isInflight={isInflight}
                    isAnyStreaming={isStreaming}
                    displayContent={displayContent}
                    displayReasoning={displayReasoning}
                    displaySteps={displaySteps}
                    displaySources={displaySources}
                    editingThis={editingThis}
                    editDraft={editingThis ? editDraft : ''}
                    justReacted={Boolean(justReactedIds[msg.id])}
                    rowRef={isLatestUser ? lastUserRef : undefined}
                    onSelectBranch={handleSelectBranch}
                    onCopy={handleCopy}
                    onStartEdit={handleStartEdit}
                    onEditDraftChange={setEditDraft}
                    onCancelEdit={handleCancelEdit}
                    onSubmitEdit={handleSubmitEdit}
                    onRegenerate={handleRegenerate}
                    onOpenThinking={(msgId) => {
                      setSourcesModalList(null);
                      setThinkingModalMsgId(msgId);
                    }}
                    onOpenSources={(sources) => {
                      setThinkingModalMsgId(null);
                      setSourcesModalList(sources);
                    }}
                    onSelectText={setSelectModalText}
                    onFormSubmit={handleFormSubmit}
                    onOpenLightbox={handleOpenLightbox}
                    onDownloadAttachment={handleDownloadAtt}
                    onOpenSettings={onOpenSettings}
                  />
                  {(() => {
                    const comps = Array.isArray(activeChat?.compactions) && activeChat.compactions.length > 0
                      ? activeChat.compactions.filter((c) => c.upToMessageId === msg.id)
                      : activeChat?.summary?.trim() && activeChat.summaryUpTo === msg.id
                        ? [
                            {
                              upToMessageId: msg.id,
                              summary: activeChat.summary,
                              before: activeChat.summaryBefore ?? 0,
                              after: activeChat.summaryAfter ?? 0,
                              count: activeChat.summaryCount ?? 0,
                              seconds: activeChat.summarySeconds ?? 0,
                              createdAt: activeChat.updatedAt,
                            },
                          ]
                        : [];
                    return comps.map((c, cIdx) => {
                      const count = c.count || 0;
                      const originals =
                        count > 0
                          ? activePath
                              .slice(Math.max(0, msgIdx + 1 - count), msgIdx + 1)
                              .filter((m) => m.content.trim().length > 0)
                          : activePath.slice(0, msgIdx + 1).filter((m) => m.content.trim().length > 0);
                      return (
                        <CompressedContextCard
                          key={`compact-${msg.id}-${cIdx}`}
                          summary={c.summary}
                          before={c.before}
                          after={c.after}
                          seconds={c.seconds}
                          summaryCount={c.count}
                          originals={originals}
                          fresh={Boolean(activeChatId && freshCompacted[activeChatId] === msg.id)}
                          onSeen={() => activeChatId && clearFreshCompacted(activeChatId)}
                        />
                      );
                    });
                  })()}
                  <CompressingCardSlot
                    active={Boolean(compacting && compacting.chatId === activeChatId && compacting.afterMessageId === msg.id)}
                    text={compacting?.text ?? ''}
                    startedAt={compacting?.startedAt ?? 0}
                    count={compacting?.count ?? 0}
                    tokens={compacting?.tokens ?? 0}
                    onCancel={() => void client.call('chat.compact.cancel', { chatId: activeChatId })}
                  />
                </Fragment>
              );
            })
          )}

          <CompressingCardSlot
            active={Boolean(
              compacting &&
                compacting.chatId === activeChatId &&
                (!compacting.afterMessageId || !activePath.some((m) => m.id === compacting.afterMessageId)),
            )}
            text={compacting?.text ?? ''}
            startedAt={compacting?.startedAt ?? 0}
            count={compacting?.count ?? 0}
            tokens={compacting?.tokens ?? 0}
            onCancel={() => void client.call('chat.compact.cancel', { chatId: activeChatId })}
          />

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
                            onClick={() => {
                              const nextOpt = questionChoices[idx] === opt ? '' : opt;
                              setQuestionChoices((p) => ({ ...p, [idx]: nextOpt }));
                              if (nextOpt) {
                                setQuestionCustom((p) => ({ ...p, [idx]: '' }));
                              }
                            }}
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
                        onChange={(e) => {
                          const val = e.target.value;
                          setQuestionCustom((p) => ({ ...p, [idx]: val }));
                          if (val.length > 0) {
                            setQuestionChoices((p) => ({ ...p, [idx]: '' }));
                          }
                        }}
                      />
                    )}
                  </div>
                ))}
              </div>
              <div className="devx-md-form-footer">
                <button
                  type="button"
                  className="devx-pill-btn filled"
                  onClick={() => void submitPendingQuestions()}
                >
                  <span>{tr(lang, 'Отправить')}</span>
                </button>
              </div>
            </div>
          )}
          <div ref={spacerRef} className="devx-pin-tail-spacer" aria-hidden="true" />
        </div>
      </div>

      <ChatComposerDock
        client={client}
        hudMetrics={hasHudWidgets ? chatHudMetrics : undefined}
        canCompact={canCompact}
        onCompact={handleCompact}
        currentModel={activeChat?.model?.model || defaultModel}
        currentProvider={activeChat?.model?.provider || defaultProvider}
        currentEffort={activeChat?.reasoningEffort ?? null}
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
        onSelectEffort={async (level) => {
          if (!activeChatId) return;
          try {
            await client.call('chat.update', {
              chatId: activeChatId,
              reasoningEffort: level,
            });
            await reloadCurrentChat();
          } catch (err: any) {
            setErrorBanner(err?.message ?? tr(lang, 'Не удалось изменить глубину рассуждения'));
          }
        }}
        isStreaming={isStreaming}
        sending={sending}
        onSend={sendMessage}
        onError={setErrorBanner}
        onStop={() => void stopGeneration()}
        registerAddFiles={registerAddFiles}
        registerAddDiskFiles={registerAddDiskFiles}
        registerAddDraft={registerAddDraft}
        feedRef={feedRef}
        contentKey={`${activeChatId ?? ''}:${activePath.length}:${isStreaming ? 'live' : 'idle'}:${Math.floor((activePath[activePath.length - 1]?.content?.length ?? 0) / 600)}:${Object.keys(blobUrls).length}`}
        currentSpaceId={activeChat?.spaceId ?? null}
        showScrollBottom={showScrollBottom}
        onScrollToBottom={scrollToBottomSmooth}
      />
      </div>

      {(() => {
        const modalMsg = thinkingModalMsgId
          ? activePath.find((m) => m.id === thinkingModalMsgId) ?? null
          : null;
        const modalLive = Boolean(modalMsg && streaming && streaming.messageId === modalMsg.id);
        const modalReasoning = modalLive ? streaming!.reasoning : modalMsg?.reasoning?.text ?? '';
        const modalSteps = modalLive ? streaming!.steps : modalMsg?.steps ?? [];
        const modalSources = modalLive ? streaming!.sources : modalMsg?.sources ?? [];
        const modalSec = modalLive ? undefined : modalMsg?.reasoning?.durationSeconds;
        return (
          <ThinkingSidePanel
            open={thinkingModalMsgId !== null}
            onClose={() => setThinkingModalMsgId(null)}
            reasoning={modalReasoning}
            steps={modalSteps}
            sources={modalSources}
            durationSec={modalSec}
            streaming={modalLive}
          />
        );
      })()}

      <SourcesListModal sources={sourcesModalList} onClose={() => setSourcesModalList(null)} />

      <FullscreenFileViewer
        file={previewFile}
        client={client}
        onClose={() => setPreviewFile(null)}
        onAskAi={(p) => {
          void sendMessage(p, []);
        }}
      />

      {selectionPrompt && (
        <button
          type="button"
          className="devx-ask-selection-pill"
          style={{ top: selectionPrompt.top, left: selectionPrompt.left }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => askWithQuote(selectionPrompt.text)}
        >
          <IconQuote size={14} />
          <span>{tr(lang, 'Спросить DevX')}</span>
        </button>
      )}

      <SelectTextModal
        text={selectModalText}
        onClose={() => setSelectModalText(null)}
        onAskDevx={askWithQuote}
      />

      {lightboxImage && (
        <div
          className="devx-lightbox-overlay"
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxImage(null)}
        >
          <div className="devx-lightbox-card" onClick={(e) => e.stopPropagation()}>
            <div className="devx-lightbox-bar">
              <span className="devx-lightbox-title">{lightboxImage.name}</span>
              <div className="devx-lightbox-actions">
                <button
                  type="button"
                  className="devx-ghost-pill"
                  onClick={() => void saveDataUrlWithDialog(lightboxImage.src, lightboxImage.name || 'image.png')}
                  title={tr(lang, 'Скачать')}
                >
                  <IconDownload size={15} />
                  <span>{tr(lang, 'Скачать')}</span>
                </button>
                <button
                  type="button"
                  className="devx-icon-btn"
                  onClick={() => setLightboxImage(null)}
                  title={tr(lang, 'Закрыть')}
                >
                  <IconX size={18} />
                </button>
              </div>
            </div>
            <div className="devx-lightbox-body">
              <img src={lightboxImage.src} alt={lightboxImage.name} />
            </div>
          </div>
        </div>
      )}
      <SourceViewerModal
        source={viewerSource?.source ?? null}
        spaceId={viewerSource?.spaceId ?? ''}
        initialPage={viewerSource?.page ?? 1}
        client={client}
        onClose={() => setViewerSource(null)}
        onChanged={async () => {}}
        onToast={(msg, kind) => {
          if (kind === 'error') setErrorBanner(msg);
        }}
      />
    </div>
    </CiteOpenContext.Provider>
  );
}
