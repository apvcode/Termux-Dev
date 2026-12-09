import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  IconBook2,
  IconFile,
  IconFolder,
  IconLock,
  IconMessage,
  IconMessageSearch,
  IconTerminal2,
  IconVocabulary,
  IconX,
} from '@tabler/icons-react';
import { DesktopCoreClient, SessionListItem } from '../../api/coreClient';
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

const SEARCH_SPRING_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

function AnimatedSearchChatRows({
  items,
  query,
  lang,
  onSelectChat,
  onClose,
}: {
  items: ChatListItem[];
  query: string;
  lang: ReturnType<typeof useAppLang>;
  onSelectChat: (chatId: string) => void;
  onClose: () => void;
}) {
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const prevTopsRef = useRef<Map<string, number>>(new Map());
  const seenIdsRef = useRef<Set<string>>(new Set());
  const initializedRef = useRef(false);

  useLayoutEffect(() => {
    const nextTops = new Map<string, number>();
    for (const item of items) {
      const el = rowRefs.current.get(item.id);
      if (el) nextTops.set(item.id, el.getBoundingClientRect().top);
    }

    if (!initializedRef.current) {
      prevTopsRef.current = nextTops;
      seenIdsRef.current = new Set(items.map((i) => i.id));
      initializedRef.current = true;
      return;
    }

    let addedIdx = 0;
    for (const item of items) {
      const el = rowRefs.current.get(item.id);
      if (!el || typeof el.animate !== 'function') {
        seenIdsRef.current.add(item.id);
        continue;
      }

      const prevTop = prevTopsRef.current.get(item.id);
      const nextTop = nextTops.get(item.id);

      if (prevTop !== undefined && nextTop !== undefined) {
        const dy = prevTop - nextTop;
        if (Math.abs(dy) >= 1 && Math.abs(dy) < 900) {
          try {
            el.animate(
              [
                { transform: `translate3d(0, ${dy}px, 0)` },
                { transform: 'translate3d(0, 0, 0)' },
              ],
              { duration: 340, easing: SEARCH_SPRING_EASE },
            );
          } catch {}
        }
      } else if (!seenIdsRef.current.has(item.id)) {
        const delay = Math.min(addedIdx * 24, 160);
        addedIdx += 1;
        try {
          el.animate(
            [
              { opacity: 0, transform: 'translate3d(0, 10px, 0) scale(0.98)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
            ],
            {
              duration: 280,
              delay,
              easing: SEARCH_SPRING_EASE,
              fill: 'backwards',
            },
          );
        } catch {}
      }
      seenIdsRef.current.add(item.id);
    }

    // Keep seenIds synced to currently visible items so re-appearing chats animate in smoothly
    seenIdsRef.current = new Set(items.map((i) => i.id));
    prevTopsRef.current = nextTops;
  }, [items]);

  return (
    <div className="devx-android-group">
      {items.map((c, idx) => (
        <div
          key={c.id}
          ref={(el) => {
            if (el) rowRefs.current.set(c.id, el);
            else rowRefs.current.delete(c.id);
          }}
          className="devx-search-chat-item"
        >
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
                <HighlightText text={c.title || tr(lang, 'Новый чат')} query={query} />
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
  );
}

function AnimatedSearchSessionRows({
  items,
  query,
  lang,
  onSelectSession,
  onClose,
}: {
  items: SessionListItem[];
  query: string;
  lang: ReturnType<typeof useAppLang>;
  onSelectSession: (sessionId: string) => void;
  onClose: () => void;
}) {
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const prevTopsRef = useRef<Map<string, number>>(new Map());
  const seenIdsRef = useRef<Set<string>>(new Set());
  const initializedRef = useRef(false);

  useLayoutEffect(() => {
    const nextTops = new Map<string, number>();
    for (const item of items) {
      const el = rowRefs.current.get(item.id);
      if (el) nextTops.set(item.id, el.getBoundingClientRect().top);
    }

    if (!initializedRef.current) {
      prevTopsRef.current = nextTops;
      seenIdsRef.current = new Set(items.map((i) => i.id));
      initializedRef.current = true;
      return;
    }

    let addedIdx = 0;
    for (const item of items) {
      const el = rowRefs.current.get(item.id);
      if (!el || typeof el.animate !== 'function') {
        seenIdsRef.current.add(item.id);
        continue;
      }

      const prevTop = prevTopsRef.current.get(item.id);
      const nextTop = nextTops.get(item.id);

      if (prevTop !== undefined && nextTop !== undefined) {
        const dy = prevTop - nextTop;
        if (Math.abs(dy) >= 1 && Math.abs(dy) < 900) {
          try {
            el.animate(
              [
                { transform: `translate3d(0, ${dy}px, 0)` },
                { transform: 'translate3d(0, 0, 0)' },
              ],
              { duration: 340, easing: SEARCH_SPRING_EASE },
            );
          } catch {}
        }
      } else if (!seenIdsRef.current.has(item.id)) {
        const delay = Math.min(addedIdx * 24, 160);
        addedIdx += 1;
        try {
          el.animate(
            [
              { opacity: 0, transform: 'translate3d(0, 10px, 0) scale(0.98)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
            ],
            {
              duration: 280,
              delay,
              easing: SEARCH_SPRING_EASE,
              fill: 'backwards',
            },
          );
        } catch {}
      }
      seenIdsRef.current.add(item.id);
    }

    seenIdsRef.current = new Set(items.map((i) => i.id));
    prevTopsRef.current = nextTops;
  }, [items]);

  return (
    <div className="devx-android-group">
      {items.map((s, idx) => {
        const folderName = s.cwd ? s.cwd.split(/[\\/]/).filter(Boolean).pop() || s.cwd : '';
        return (
          <div
            key={s.id}
            ref={(el) => {
              if (el) rowRefs.current.set(s.id, el);
              else rowRefs.current.delete(s.id);
            }}
            className="devx-search-chat-item"
          >
            {idx > 0 && <div className="devx-android-divider" />}
            <button
              type="button"
              className="devx-android-row"
              onClick={() => {
                onSelectSession(s.id);
                onClose();
              }}
            >
              <span className="devx-android-row-left">
                <span className="devx-android-row-icon">
                  <IconTerminal2 size={19} stroke={1.8} />
                </span>
                <div>
                  <div className="devx-android-row-title">
                    <HighlightText text={s.title || tr(lang, 'Без названия')} query={query} />
                  </div>
                  {folderName && (
                    <div className="devx-session-meta">
                      <HighlightText text={folderName} query={query} />
                    </div>
                  )}
                </div>
              </span>
              <span className="devx-session-meta">
                {new Date(s.updatedAt || s.createdAt).toLocaleDateString(localeFor(lang), {
                  day: 'numeric',
                  month: 'short',
                })}
              </span>
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function SearchScreen({
  open,
  mode = 'chat',
  client,
  connected,
  chats,
  sessions = [],
  projects,
  notebooks,
  onSelectChat,
  onSelectSession,
  onSelectProject,
  onSelectNotebook,
  onOpenLibrary,
  onClose,
}: {
  open: boolean;
  mode?: 'chat' | 'agent';
  client: DesktopCoreClient | null;
  connected: boolean;
  chats: ChatListItem[];
  sessions?: SessionListItem[];
  projects: ProjectRecord[];
  notebooks: NotebookListItem[];
  onSelectChat: (chatId: string) => void;
  onSelectSession?: (sessionId: string) => void;
  onSelectProject: (projectId: string) => void;
  onSelectNotebook: (notebookId: string) => void;
  onOpenLibrary: () => void;
  onClose: () => void;
}) {
  const lang = useAppLang();
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);
  const [query, setQuery] = useState('');
  const [matchedChats, setMatchedChats] = useState<ChatListItem[]>([]);
  const [matchedFiles, setMatchedFiles] = useState<LibrarySearchItem[]>([]);
  const [searching, setSearching] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (open) {
      setRendered(true);
      setClosing(false);
      setQuery('');
      setMatchedChats([]);
      setMatchedFiles([]);
      setSearching(false);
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
    }
    if (rendered) {
      setClosing(true);
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        setRendered(false);
        setClosing(false);
      }, 190);
    }
  }, [open, rendered, onClose]);

  useEffect(() => {
    if (!open) return;
    if (mode === 'agent') {
      setMatchedChats([]);
      setMatchedFiles([]);
      setSearching(false);
      return;
    }
    const q = query.trim();
    if (!q) {
      setMatchedChats([]);
      setMatchedFiles([]);
      setSearching(false);
      return;
    }
    // Immediate local title match so matching chats smoothly jump to position right away
    const lq = q.toLowerCase();
    setMatchedChats(chats.filter((c) => (c.title || '').toLowerCase().includes(lq)));
    if (!client || !connected) {
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      void Promise.all([
        client.call<{ chats: ChatListItem[] }>('chat.list', { search: q, archived: true }).catch(() => ({ chats: [] })),
        client.call<{ files: LibrarySearchItem[] }>('library.list', { search: q }).catch(() => ({ files: [] })),
      ]).then(([chatRes, libRes]) => {
        if (cancelled) return;
        setMatchedChats(chatRes.chats ?? []);
        setMatchedFiles((libRes.files ?? []).slice(0, 12));
        setSearching(false);
      });
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, open, mode, client, connected, chats]);

  const matchedSessions = useMemo(() => {
    if (mode !== 'agent') return [];
    const q = query.trim().toLowerCase();
    if (!q) return sessions.slice(0, 30);
    return sessions.filter(
      (s) =>
        (s.title || '').toLowerCase().includes(q) ||
        (s.cwd || '').toLowerCase().includes(q) ||
        (s.model || '').toLowerCase().includes(q),
    );
  }, [mode, query, sessions]);

  const matchedSpaces = useMemo(() => {
    if (mode === 'agent') return [];
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const pHits = projects
      .filter((p) => p.name.toLowerCase().includes(q) || (p.description || '').toLowerCase().includes(q))
      .map((p) => ({ kind: 'project' as const, id: p.id, name: p.name, desc: p.description || '', color: p.look?.color }));
    const nHits = notebooks
      .filter((n) => n.name.toLowerCase().includes(q) || (n.description || '').toLowerCase().includes(q))
      .map((n) => ({ kind: 'notebook' as const, id: n.id, name: n.name, desc: n.description || '', color: undefined }));
    return [...pHits, ...nHits];
  }, [mode, query, projects, notebooks]);

  if (!rendered) return null;

  const trimmed = query.trim();
  const visibleChats = trimmed ? matchedChats : chats.slice(0, 30);
  const hasAny =
    mode === 'agent'
      ? matchedSessions.length > 0
      : matchedSpaces.length > 0 || matchedFiles.length > 0 || matchedChats.length > 0;

  return (
    <div className={`devx-search-overlay${closing ? ' closing' : ''}`}>
      <div className="devx-search-scrim-top" aria-hidden="true" />
      <div className="devx-search-results">
        <div className="devx-search-results-inner">
          {trimmed && !hasAny && !searching ? (
            <div className="devx-empty-note">{tr(lang, 'Ничего не найдено')}</div>
          ) : mode === 'agent' ? (
            !trimmed && sessions.length === 0 ? (
              <>
                <div className="devx-android-sec-label">{tr(lang, 'Недавние')}</div>
                <div className="devx-empty-note">{tr(lang, 'Сессий агента пока нет')}</div>
              </>
            ) : matchedSessions.length > 0 ? (
              <>
                <div className="devx-android-sec-label">
                  {trimmed ? tr(lang, 'Сессии агента') : tr(lang, 'Недавние')}
                </div>
                <AnimatedSearchSessionRows
                  items={matchedSessions}
                  query={trimmed}
                  lang={lang}
                  onSelectSession={(sid) => onSelectSession?.(sid)}
                  onClose={onClose}
                />
              </>
            ) : null
          ) : (
            <>
              {trimmed && matchedSpaces.length > 0 && (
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

              {trimmed && matchedFiles.length > 0 && (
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

              {!trimmed && chats.length === 0 ? (
                <>
                  <div className="devx-android-sec-label">{tr(lang, 'Недавние')}</div>
                  <div className="devx-empty-note">{tr(lang, 'Чатов пока нет')}</div>
                </>
              ) : visibleChats.length > 0 ? (
                <>
                  <div className="devx-android-sec-label">
                    {trimmed ? tr(lang, 'Чаты') : tr(lang, 'Недавние')}
                  </div>
                  <AnimatedSearchChatRows
                    items={visibleChats}
                    query={trimmed}
                    lang={lang}
                    onSelectChat={onSelectChat}
                    onClose={onClose}
                  />
                </>
              ) : null}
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
