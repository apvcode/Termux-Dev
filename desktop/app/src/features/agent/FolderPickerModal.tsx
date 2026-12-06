import { useEffect, useState } from 'react';
import { IconArrowUp, IconFolder, IconHome, IconX } from '@tabler/icons-react';
import type { DesktopCoreClient } from '../../api/coreClient';
import { tr, useAppLang } from '../../i18n';

interface DirListing {
  path: string;
  parent: string | null;
  home: string;
  dirs: string[];
  recent: string[];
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
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const loadDir = async (target?: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await client.call<DirListing>('dirs.list', target ? { path: target } : {});
      setListing(res);
      setManualPath(res.path);
    } catch (err: any) {
      setError(err?.message ?? tr(lang, 'Не удалось открыть папку'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDir(initialPath);
  }, [initialPath]);

  const joinDir = (base: string, name: string) => {
    const sep = base.includes('\\') ? '\\' : '/';
    return base.endsWith(sep) ? `${base}${name}` : `${base}${sep}${name}`;
  };

  return (
    <div className="devx-modal-backdrop" onClick={onClose}>
      <div className="devx-modal" onClick={(e) => e.stopPropagation()}>
        <div className="devx-modal-head">
          <span style={{ fontWeight: 500, fontSize: 16 }}>{tr(lang, 'Выбор рабочей папки проекта')}</span>
          <button type="button" className="devx-icon-btn" onClick={onClose} aria-label={tr(lang, 'Закрыть')}>
            <IconX size={18} />
          </button>
        </div>

        <form
          className="devx-modal-path-row"
          onSubmit={(e) => {
            e.preventDefault();
            void loadDir(manualPath.trim());
          }}
        >
          <input
            type="text"
            className="devx-input"
            value={manualPath}
            onChange={(e) => setManualPath(e.target.value)}
            placeholder="/path/to/project"
          />
          <button type="submit" className="devx-btn" disabled={loading}>
            {tr(lang, 'Перейти')} </button>
        </form>

        {error && <div className="devx-inline-error">{error}</div>}

        {listing && (
          <>
            <div className="devx-modal-nav">
              <button
                type="button"
                className="devx-btn"
                disabled={!listing.parent || loading}
                onClick={() => listing.parent && void loadDir(listing.parent)}
              >
                <IconArrowUp size={15} />
                {tr(lang, 'Вверх')} </button>
              <button
                type="button"
                className="devx-btn"
                disabled={loading}
                onClick={() => void loadDir(listing.home)}
              >
                <IconHome size={15} />
                {tr(lang, 'Домой')} </button>
            </div>

            {listing.recent.length > 0 && (
              <div className="devx-modal-section">
                <div className="devx-tool-label">{tr(lang, 'Недавние проекты')}</div>
                <div className="devx-recent-chips">
                  {listing.recent.map((r) => (
                    <button
                      key={r}
                      type="button"
                      className="devx-opt-chip"
                      onClick={() => onSelect(r)}
                      title={r}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="devx-dir-list">
              {listing.dirs.length === 0 ? (
                <div className="devx-session-meta" style={{ padding: 12 }}>
                  {tr(lang, 'Подпапок нет')} </div>
              ) : (
                listing.dirs.map((d) => (
                  <button
                    key={d}
                    type="button"
                    className="devx-dir-item"
                    onClick={() => void loadDir(joinDir(listing.path, d))}
                  >
                    <IconFolder size={16} color="var(--devx-text-secondary)" />
                    <span>{d}</span>
                  </button>
                ))
              )}
            </div>

            <div className="devx-modal-foot">
              <span className="devx-session-meta" style={{ fontFamily: 'var(--font-mono)' }}>
                {listing.path}
              </span>
              <button type="button" className="devx-btn primary" onClick={() => onSelect(listing.path)}>
                {tr(lang, 'Открыть сессию здесь')} </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
