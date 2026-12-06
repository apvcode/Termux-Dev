import { useEffect, useMemo, useRef, useState } from 'react';
import {
  IconBook2,
  IconFile,
  IconFolder,
  IconLock,
  IconMessage,
  IconMessageSearch,
  IconVocabulary,
  IconX,
} from '@tabler/icons-react';
import { DesktopCoreClient } from '../../api/coreClient';
import { localeFor, useAppLang , tr} from '../../i18n';
import { ChatListItem, ProjectRecord } from '../../stores/chatStore';
import { NotebookListItem } from '../../stores/notebookStore';

interface LibrarySearchItem {
  id: string;
  name: string;
  summary: string;
  kind: string;
}

function HighlightText({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <>{text}</>;
  const lower = text.toLowerCase();
  const idx = lower.indexOf(q.toLowerCase());
  if (idx < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, idx)}
      <span className="devx-search-hit-hl">{text.slice(idx, idx + q.length)}</span>
      {text.slice(idx + q.length)}
    </>
  );
}

export function SearchScreen({
  open,
  client,
  connected,
  chats,
  projects,
  notebooks,
  onSelectChat,
  onSelectProject,
  onSelectNotebook,
  onOpenLibrary,
  onClose,
}: {
  open: boolean;
  client: DesktopCoreClient | null;
  connected: boolean;
  chats: ChatListItem[];
  projects: ProjectRecord[];
  notebooks: NotebookListItem[];
  onSelectChat: (chatId: string) => void;
  onSelectProject: (projectId: string) => void;
  onSelectNotebook: (notebookId: string) => void;
  onOpenLibrary: () => void;
  onClose: () => void;
}) {
  const lang = useAppLang();
  const [query, setQuery] = useState('');
  const [matchedChats, setMatchedChats] = useState<ChatListItem[]>([]);
  const [matchedFiles, setMatchedFiles] = useState<LibrarySearchItem[]>([]);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    const t = window.setTimeout(() => inputRef.current?.focus(), 80);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (!q) {
      setMatchedChats([]);
      setMatchedFiles([]);
      return;
    }
    const timer = window.setTimeout(() => {
      if (!client || !connected) {
        const lq = q.toLowerCase();
        setMatchedChats(chats.filter((c) => (c.title || '').toLowerCase().includes(lq)));
        return;
      }
      void Promise.all([
        client.call<{ chats: ChatListItem[] }>('chat.list', { search: q, archived: true }).catch(() => ({ chats: [] })),
        client.call<{ files: LibrarySearchItem[] }>('library.list', { search: q }).catch(() => ({ files: [] })),
      ]).then(([chatRes, libRes]) => {
        setMatchedChats(chatRes.chats ?? []);
        setMatchedFiles((libRes.files ?? []).slice(0, 12));
      });
    }, 150);
    return () => window.clearTimeout(timer);
  }, [query, open, client, connected, chats]);

  const matchedSpaces = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const pHits = projects
      .filter((p) => p.name.toLowerCase().includes(q) || (p.description || '').toLowerCase().includes(q))
      .map((p) => ({ kind: 'project' as const, id: p.id, name: p.name, desc: p.description || '', color: p.look?.color }));
    const nHits = notebooks
      .filter((n) => n.name.toLowerCase().includes(q) || (n.description || '').toLowerCase().includes(q))
      .map((n) => ({ kind: 'notebook' as const, id: n.id, name: n.name, desc: n.description || '', color: undefined }));
    return [...pHits, ...nHits];
  }, [query, projects, notebooks]);

  if (!open) return null;

  const trimmed = query.trim();
  const hasAny =
    matchedSpaces.length > 0 || matchedFiles.length > 0 || matchedChats.length > 0;

  return (
    <div className="devx-search-overlay">
      <div className="devx-search-results">
        <div className="devx-search-results-inner">
          {!trimmed ? (
            <>
              <div className="devx-android-sec-label">{tr(lang, 'Недавние')}</div>
              {chats.length === 0 ? (
                <div className="devx-empty-note">{tr(lang, 'Чатов пока нет')}</div>
              ) : (
                <div className="devx-android-group">
                  {chats.slice(0, 30).map((c, idx) => (
                    <div key={c.id}>
                      {idx > 0 && <div className="devx-android-divider" />}
                      <button
                        type="button"
                        className="devx-android-row"
                        onClick={() => {
                          onSelectChat(c.id);
                          onClose();
                        }}
                      >
                        <span className="devx-android-row-left">
                          <span className="devx-android-row-icon">
                            {c.locked ? <IconLock size={19} stroke={1.8} /> : <IconMessage size={19} stroke={1.8} />}
                          </span>
                          <span className="devx-android-row-title">{c.title || tr(lang, 'Новый чат')}</span>
                        </span>
                        <span className="devx-session-meta">
                          {new Date(c.updatedAt || c.createdAt).toLocaleDateString(localeFor(lang), {
                            day: 'numeric',
                            month: 'short',
                          })}
                        </span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : !hasAny ? (
            <div className="devx-empty-note">{tr(lang, 'Ничего не найдено')}</div>
          ) : (
            <>
              {matchedSpaces.length > 0 && (
                <>
                  <div className="devx-android-sec-label">{tr(lang, 'Блокноты и проекты')}</div>
                  <div className="devx-android-group">
                    {matchedSpaces.map((sp, idx) => (
                      <div key={`${sp.kind}-${sp.id}`}>
                        {idx > 0 && <div className="devx-android-divider" />}
                        <button
                          type="button"
                          className="devx-android-row"
                          onClick={() => {
                            if (sp.kind === 'project') onSelectProject(sp.id);
                            else onSelectNotebook(sp.id);
                            onClose();
                          }}
                        >
                          <span className="devx-android-row-left">
                            <span className="devx-android-row-icon">
                              {sp.kind === 'project' ? (
                                <IconFolder size={19} stroke={1.8} />
                              ) : (
                                <IconVocabulary size={19} stroke={1.8} />
                              )}
                            </span>
                            <div>
                              <div className="devx-android-row-title">
                                <HighlightText text={sp.name} query={trimmed} />
                              </div>
                              {sp.desc && (
                                <div className="devx-session-meta">
                                  <HighlightText text={sp.desc} query={trimmed} />
                                </div>
                              )}
                            </div>
                          </span>
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {matchedFiles.length > 0 && (
                <>
                  <div className="devx-android-sec-label">{tr(lang, 'Файлы и источники')}</div>
                  <div className="devx-android-group">
                    {matchedFiles.map((f, idx) => (
                      <div key={f.id}>
                        {idx > 0 && <div className="devx-android-divider" />}
                        <button
                          type="button"
                          className="devx-android-row"
                          onClick={() => {
                            onOpenLibrary();
                            onClose();
                          }}
                        >
                          <span className="devx-android-row-left">
                            <span className="devx-android-row-icon">
                              {f.kind === 'image' ? (
                                <IconBook2 size={19} stroke={1.8} />
                              ) : (
                                <IconFile size={19} stroke={1.8} />
                              )}
                            </span>
                            <div>
                              <div className="devx-android-row-title">
                                <HighlightText text={f.name} query={trimmed} />
                              </div>
                              {f.summary && (
                                <div className="devx-session-meta">
                                  <HighlightText text={f.summary.slice(0, 120)} query={trimmed} />
                                </div>
                              )}
                            </div>
                          </span>
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {matchedChats.length > 0 && (
                <>
                  <div className="devx-android-sec-label">{tr(lang, 'Чаты')}</div>
                  <div className="devx-android-group">
                    {matchedChats.map((c, idx) => (
                      <div key={c.id}>
                        {idx > 0 && <div className="devx-android-divider" />}
                        <button
                          type="button"
                          className="devx-android-row"
                          onClick={() => {
                            onSelectChat(c.id);
                            onClose();
                          }}
                        >
                          <span className="devx-android-row-left">
                            <span className="devx-android-row-icon">
                              {c.locked ? <IconLock size={19} stroke={1.8} /> : <IconMessage size={19} stroke={1.8} />}
                            </span>
                            <span className="devx-android-row-title">
                              <HighlightText text={c.title || tr(lang, 'Новый чат')} query={trimmed} />
                            </span>
                          </span>
                          <span className="devx-session-meta">
                            {new Date(c.updatedAt || c.createdAt).toLocaleDateString(localeFor(lang), {
                              day: 'numeric',
                              month: 'short',
                            })}
                          </span>
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </div>

      <div className="devx-search-bottom">
        <div className="devx-search-bar-row">
          <div className="devx-search-pill">
            <IconMessageSearch size={21} stroke={1.8} style={{ color: 'var(--devx-text-secondary)' }} />
            <input
              ref={inputRef}
              type="text"
              placeholder={tr(lang, 'Поиск')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <button
            type="button"
            className="devx-search-close"
            onClick={onClose}
            aria-label={tr(lang, 'Закрыть поиск')}
          >
            <IconX size={21} stroke={1.9} />
          </button>
        </div>
      </div>
    </div>
  );
}
