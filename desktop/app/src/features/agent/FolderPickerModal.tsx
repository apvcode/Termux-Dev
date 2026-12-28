import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  IconArrowUp,
  IconCheck,
  IconChevronRight,
  IconClock,
  IconDeviceDesktop,
  IconDownload,
  IconFileText,
  IconFolder,
  IconFolderCode,
  IconFolderOpen,
  IconHome,
  IconLoader2,
  IconPencil,
  IconSearch,
  IconX,
} from '@tabler/icons-react';
import type { DesktopCoreClient } from '../../api/coreClient';
import { tr, useAppLang } from '../../i18n';
import { projectPathKey } from './projects/groupSessions';

interface DirListing {
  path: string;
  parent: string | null;
  home: string;
  dirs: string[];
  recent: string[];
  drives?: string[];
}

function joinDir(base: string, name: string): string {
  const sep = base.includes('\\') ? '\\' : '/';
  return base.endsWith(sep) ? `${base}${name}` : `${base}${sep}${name}`;
}

function baseName(p: string): string {
  const clean = p.replace(/[\\/]+$/, '');
  if (!clean) return p;
  const parts = clean.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || p;
}

function splitBreadcrumbs(fullPath: string): Array<{ label: string; path: string }> {
  if (!fullPath) return [];
  const isWin = /^[a-zA-Z]:/.test(fullPath) || fullPath.includes('\\');
  if (!isWin) {
    const parts = fullPath.split('/').filter(Boolean);
    const out: Array<{ label: string; path: string }> = [{ label: '/', path: '/' }];
    let acc = '';
    for (const part of parts) {
      acc += `/${part}`;
      out.push({ label: part, path: acc });
    }
    return out;
  }
  const winPath = fullPath.replace(/\//g, '\\').replace(/\\+$/, '');
  if (winPath.startsWith('\\\\')) {
    const parts = winPath.slice(2).split('\\').filter(Boolean);
    if (parts.length < 2) {
      return [{ label: winPath, path: winPath }];
    }
    const shareRoot = `\\\\${parts[0]}\\${parts[1]}`;
    const out: Array<{ label: string; path: string }> = [{ label: shareRoot, path: shareRoot }];
    let acc = shareRoot;
    for (let i = 2; i < parts.length; i += 1) {
      acc += `\\${parts[i]}`;
      out.push({ label: parts[i], path: acc });
    }
    return out;
  }
  const parts = winPath.split('\\').filter(Boolean);
  const out: Array<{ label: string; path: string }> = [];
  let acc = '';
  parts.forEach((part, idx) => {
    acc = idx === 0 ? `${part}\\` : `${acc.replace(/\\$/, '')}\\${part}`;
    out.push({ label: part, path: acc });
  });
  return out;
}

function quickFolderIcon(name: string) {
  const lower = name.toLowerCase();
  if (lower === 'projects' || lower === 'src' || lower === 'dev') {
    return <IconFolderCode size={15} stroke={1.8} />;
  }
  if (lower === 'desktop') return <IconDeviceDesktop size={15} stroke={1.8} />;
  if (lower === 'downloads') return <IconDownload size={15} stroke={1.8} />;
  if (lower === 'documents') return <IconFileText size={15} stroke={1.8} />;
  return <IconFolder size={15} stroke={1.8} />;
}

export function FolderPickerModal({
  client,
  initialPath,
  onSelect,
  onClose,
}: {
  client: DesktopCoreClient;
  initialPath?: string;
  onSelect: (cwd: string) => void;
  onClose: () => void;
}) {
  const lang = useAppLang();
  const [listing, setListing] = useState<DirListing | null>(null);
  const [manualPath, setManualPath] = useState(initialPath ?? '');
  const [editingPath, setEditingPath] = useState(false);
  const [filter, setFilter] = useState('');
  const [quickFolders, setQuickFolders] = useState<Array<{ name: string; path: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const pathInputRef = useRef<HTMLInputElement | null>(null);
  const quickLoadedForHomeRef = useRef<string | null>(null);

  const loadDir = async (target?: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await client.call<DirListing>('dirs.list', target ? { path: target } : {});
      setListing(res);
      setManualPath(res.path);
      setFilter('');
      setEditingPath(false);

      if (res.home && quickLoadedForHomeRef.current !== projectPathKey(res.home)) {
        quickLoadedForHomeRef.current = projectPathKey(res.home);
        const preferred = ['Projects', 'Desktop', 'Downloads', 'Documents'];
        const findActualDir = (dirs: string[], name: string) =>
          dirs.find((d) => d.toLowerCase() === name.toLowerCase()) ?? null;
        if (projectPathKey(res.path) === projectPathKey(res.home)) {
          setQuickFolders(
            preferred
              .map((n) => findActualDir(res.dirs, n))
              .filter((n): n is string => n !== null)
              .map((n) => ({ name: n, path: joinDir(res.home, n) })),
          );
        } else {
          void client
            .call<DirListing>('dirs.list', { path: res.home })
            .then((homeRes) => {
              setQuickFolders(
                preferred
                  .map((n) => findActualDir(homeRes.dirs, n))
                  .filter((n): n is string => n !== null)
                  .map((n) => ({ name: n, path: joinDir(res.home, n) })),
              );
            })
            .catch(() => null);
        }
      }
    } catch (err: any) {
      setError(err?.message ?? tr(lang, 'Не удалось открыть папку'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDir(initialPath);
  }, [initialPath]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editingPath) {
          setEditingPath(false);
          setManualPath(listing?.path ?? '');
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingPath, listing?.path, onClose]);

  useEffect(() => {
    if (editingPath) {
      pathInputRef.current?.focus();
      pathInputRef.current?.select();
    }
  }, [editingPath]);

  const breadcrumbs = useMemo(
    () => splitBreadcrumbs(listing?.path ?? ''),
    [listing?.path],
  );

  const filteredDirs = useMemo(() => {
    if (!listing) return [];
    const q = filter.trim().toLowerCase();
    if (!q) return listing.dirs;
    return listing.dirs.filter((d) => d.toLowerCase().includes(q));
  }, [listing, filter]);

  return (
    <div className="devx-modal-backdrop" onClick={onClose}>
      <div
        className="devx-modal devx-fp-modal"
        role="dialog"
        aria-modal="true"
        aria-label={tr(lang, 'Выбор рабочей папки проекта')}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="devx-fp-head">
          <div className="devx-fp-title-wrap">
            <span className="devx-fp-title-badge" aria-hidden="true">
              <IconFolderOpen size={17} stroke={1.85} />
            </span>
            <div>
              <div className="devx-fp-title">{tr(lang, 'Выбор рабочей папки проекта')}</div>
              <div className="devx-fp-subtitle">
                {tr(lang, 'Укажите каталог, в котором будет работать агент')}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="devx-icon-btn"
            onClick={onClose}
            aria-label={tr(lang, 'Закрыть')}
          >
            <IconX size={18} />
          </button>
        </div>

        <div className="devx-fp-toolbar">
          <div className="devx-fp-nav-btns">
            <button
              type="button"
              className="devx-fp-nav-btn"
              disabled={!listing?.parent || loading}
              onClick={() => listing?.parent && void loadDir(listing.parent)}
              title={tr(lang, 'Вверх')}
              aria-label={tr(lang, 'Вверх')}
            >
              <IconArrowUp size={15} stroke={1.9} />
            </button>
            <button
              type="button"
              className="devx-fp-nav-btn"
              disabled={!listing?.home || loading}
              onClick={() => listing?.home && void loadDir(listing.home)}
              title={tr(lang, 'Домой')}
              aria-label={tr(lang, 'Домой')}
            >
              <IconHome size={15} stroke={1.9} />
            </button>
          </div>

          {editingPath ? (
            <form
              className="devx-fp-path-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (manualPath.trim()) void loadDir(manualPath.trim());
              }}
            >
              <input
                ref={pathInputRef}
                type="text"
                className="devx-fp-path-input"
                value={manualPath}
                onChange={(e) => setManualPath(e.target.value)}
                onBlur={() => {
                  setEditingPath(false);
                  setManualPath(listing?.path ?? '');
                }}
                placeholder="/path/to/project"
              />
            </form>
          ) : (
            <div
              className="devx-fp-breadcrumbs"
              onClick={() => setEditingPath(true)}
              title={tr(lang, 'Нажмите на пустую область или карандаш, чтобы ввести путь')}
            >
              <div className="devx-fp-crumbs-scroll" onClick={(e) => e.stopPropagation()}>
                {breadcrumbs.map((seg, idx) => (
                  <Fragment key={seg.path}>
                    {idx > 0 && (
                      <IconChevronRight
                        size={12}
                        stroke={1.9}
                        className="devx-fp-crumb-sep"
                      />
                    )}
                    <button
                      type="button"
                      className={`devx-fp-crumb${
                        idx === breadcrumbs.length - 1 ? ' active' : ''
                      }`}
                      onClick={() => void loadDir(seg.path)}
                    >
                      {seg.label}
                    </button>
                  </Fragment>
                ))}
              </div>
              <button
                type="button"
                className="devx-fp-edit-path-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  setEditingPath(true);
                }}
                title={tr(lang, 'Ввести путь вручную')}
                aria-label={tr(lang, 'Ввести путь вручную')}
              >
                <IconPencil size={13} stroke={1.85} />
              </button>
            </div>
          )}

          <div className="devx-fp-search">
            <IconSearch size={14} stroke={1.85} className="devx-fp-search-ico" />
            <input
              type="text"
              className="devx-fp-search-input"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={tr(lang, 'Фильтр папок…')}
            />
            {filter && (
              <button
                type="button"
                className="devx-fp-search-clear"
                onClick={() => setFilter('')}
                aria-label={tr(lang, 'Очистить фильтр')}
              >
                <IconX size={12} />
              </button>
            )}
          </div>
        </div>

        {error && <div className="devx-inline-error">{error}</div>}

        <div className="devx-fp-body">
          <aside className="devx-fp-sidebar">
            <div className="devx-fp-side-group">
              <div className="devx-fp-side-label">{tr(lang, 'Быстрый доступ')}</div>
              {listing?.home && (
                <button
                  type="button"
                  className={`devx-fp-side-item${
                    projectPathKey(listing.path) === projectPathKey(listing.home) ? ' active' : ''
                  }`}
                  onClick={() => void loadDir(listing.home)}
                >
                  <IconHome size={15} stroke={1.8} />
                  <span>{tr(lang, 'Домой')}</span>
                </button>
              )}
              {quickFolders.map((qf) => (
                <button
                  key={qf.path}
                  type="button"
                  className={`devx-fp-side-item${
                    listing && projectPathKey(listing.path) === projectPathKey(qf.path) ? ' active' : ''
                  }`}
                  onClick={() => void loadDir(qf.path)}
                >
                  {quickFolderIcon(qf.name)}
                  <span>{qf.name}</span>
                </button>
              ))}
            </div>

            {listing && listing.drives && listing.drives.length > 0 && (
              <div className="devx-fp-side-group">
                <div className="devx-fp-side-label">{tr(lang, 'Диски')}</div>
                {listing.drives.map((drv) => (
                  <button
                    key={drv}
                    type="button"
                    className={`devx-fp-side-item${
                      projectPathKey(listing.path) === projectPathKey(drv) ? ' active' : ''
                    }`}
                    onClick={() => void loadDir(drv)}
                  >
                    <IconDeviceDesktop size={15} stroke={1.8} />
                    <span>{drv}</span>
                  </button>
                ))}
              </div>
            )}

            {listing && listing.recent.length > 0 && (
              <div className="devx-fp-side-group">
                <div className="devx-fp-side-label">{tr(lang, 'Недавние проекты')}</div>
                <div className="devx-fp-recent-list">
                  {listing.recent.map((r) => {
                    const active = projectPathKey(listing.path) === projectPathKey(r);
                    return (
                      <div
                        key={r}
                        className={`devx-fp-recent-item${active ? ' active' : ''}`}
                      >
                        <button
                          type="button"
                          className="devx-fp-recent-main"
                          onClick={() => void loadDir(r)}
                          onDoubleClick={() => onSelect(r)}
                          title={r}
                        >
                          <IconClock size={14} stroke={1.75} className="devx-fp-recent-ico" />
                          <span className="devx-fp-recent-text">
                            <span className="devx-fp-recent-name">{baseName(r)}</span>
                            <span className="devx-fp-recent-path">{r}</span>
                          </span>
                        </button>
                        <button
                          type="button"
                          className="devx-fp-recent-pick"
                          onClick={() => onSelect(r)}
                          title={tr(lang, 'Открыть здесь')}
                          aria-label={tr(lang, 'Открыть здесь')}
                        >
                          <IconCheck size={13} stroke={2.2} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </aside>

          <div className="devx-fp-main">
            {!listing && loading ? (
              <div className="devx-fp-empty">
                <IconLoader2 size={20} className="devx-spin" />
                <span>{tr(lang, 'Загрузка папок…')}</span>
              </div>
            ) : filteredDirs.length === 0 ? (
              <div className="devx-fp-empty">
                <IconFolder size={22} stroke={1.5} />
                <span>
                  {filter.trim()
                    ? tr(lang, 'Нет папок по запросу «{0}»', filter.trim())
                    : tr(lang, 'Подпапок нет')}
                </span>
              </div>
            ) : (
              <div className="devx-fp-dir-grid">
                {filteredDirs.map((d) => {
                  const full = joinDir(listing!.path, d);
                  return (
                    <div
                      key={d}
                      className="devx-fp-dir-row"
                      onDoubleClick={() => onSelect(full)}
                    >
                      <button
                        type="button"
                        className="devx-fp-dir-enter"
                        onClick={() => void loadDir(full)}
                      >
                        <IconFolder size={17} stroke={1.8} className="devx-fp-dir-ico" />
                        <span className="devx-fp-dir-name">{d}</span>
                        <IconChevronRight
                          size={14}
                          stroke={1.8}
                          className="devx-fp-dir-chev"
                        />
                      </button>
                      <button
                        type="button"
                        className="devx-fp-dir-select"
                        onClick={() => onSelect(full)}
                        title={tr(lang, 'Открыть сессию здесь')}
                      >
                        {tr(lang, 'Выбрать')}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="devx-fp-foot">
          <div className="devx-fp-current-pill" title={listing?.path || ''}>
            <IconFolder size={13} stroke={1.8} />
            <span>{listing?.path || '—'}</span>
          </div>
          <div className="devx-fp-foot-actions">
            <button type="button" className="devx-btn" onClick={onClose}>
              {tr(lang, 'Отмена')}
            </button>
            <button
              type="button"
              className="devx-btn primary"
              disabled={!listing?.path}
              onClick={() => listing && onSelect(listing.path)}
            >
              <IconCheck size={15} stroke={2.2} />
              <span>{tr(lang, 'Открыть здесь')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
