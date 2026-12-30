import { memo, useEffect, useState } from 'react';
import { IconChevronUp, IconFileDiff } from '@tabler/icons-react';
import { FileTypeIcon } from '../../components/FileTypeIcon';
import { SmoothCollapse } from '../../components/SmoothCollapse';
import { tr, useAppLang } from '../../i18n';

export interface PendingTurnChange {
  id: string;
  desc: string;
  diff: string;
  added: number;
  removed: number;
}

export const ComposerChangesDock = memo(function ComposerChangesDock({
  entries,
  visible,
  reverting,
  sessionKey,
  onAcceptAll,
  onRejectAll,
  onOpenFileDiff,
}: {
  entries: PendingTurnChange[];
  visible: boolean;
  reverting: boolean;
  sessionKey: string;
  onAcceptAll: () => void;
  onRejectAll: () => void;
  onOpenFileDiff: (entry: PendingTurnChange) => void;
}) {
  const lang = useAppLang();
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    setExpanded(false);
  }, [sessionKey]);

  useEffect(() => {
    if (!visible) {
      setExpanded(false);
    }
  }, [visible]);

  const totalAdded = entries.reduce((acc, e) => acc + e.added, 0);
  const totalRemoved = entries.reduce((acc, e) => acc + e.removed, 0);
  const countLabel =
    entries.length === 1
      ? tr(lang, 'Изменён 1 файл')
      : tr(lang, 'Изменено файлов: {0}', entries.length);

  return (
    <SmoothCollapse
      open={visible}
      collapseClassName="devx-changes-dock-collapse"
      innerClassName="devx-changes-dock-collapse-inner"
      exitMs={240}
    >
      <div className={`devx-changes-dock${expanded ? ' expanded' : ''}`}>
        <div className="devx-changes-dock-head">
          <button
            type="button"
            className="devx-changes-dock-toggle"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
          >
            <IconFileDiff size={14} stroke={1.9} className="devx-changes-dock-ico" />
            <span className="devx-changes-dock-title">{countLabel}</span>
            <span className="devx-ag-diff-add">+{totalAdded}</span>
            <span className="devx-ag-diff-del">-{totalRemoved}</span>
            <IconChevronUp
              size={15}
              stroke={1.9}
              className={`devx-changes-dock-chev${expanded ? ' rot' : ''}`}
            />
          </button>

          <div
            className="devx-changes-dock-actions"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="devx-changes-dock-btn reject"
              disabled={reverting}
              onClick={onRejectAll}
            >
              {tr(lang, 'Отклонить всё')}
            </button>
            <button
              type="button"
              className="devx-changes-dock-btn accept"
              disabled={reverting}
              onClick={onAcceptAll}
            >
              {tr(lang, 'Принять всё')}
            </button>
          </div>
        </div>

        <SmoothCollapse open={expanded}>
          <div className="devx-changes-dock-body">
            {entries.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className="devx-changes-dock-row"
                onClick={() => onOpenFileDiff(entry)}
              >
                <FileTypeIcon
                  name={entry.desc}
                  size={13}
                  strokeWidth={1.9}
                  className="devx-ag-file-ico"
                />
                <span className="devx-changes-dock-path">{entry.desc}</span>
                <span className="devx-changes-dock-stats">
                  <span className="devx-ag-diff-add">+{entry.added}</span>
                  <span className="devx-ag-diff-del">-{entry.removed}</span>
                </span>
              </button>
            ))}
          </div>
        </SmoothCollapse>
      </div>
    </SmoothCollapse>
  );
});
