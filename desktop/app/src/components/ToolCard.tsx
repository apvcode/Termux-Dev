import { useState } from 'react';
import { IconCheck, IconChevronDown, IconChevronRight, IconDiamond, IconLoader2 } from '@tabler/icons-react';
import { DiffBlock, looksLikeDiff } from './DiffBlock';
import { tr, useAppLang } from '../i18n';

interface ToolCardProps {
  name: string;
  desc?: string;
  args: string;
  result: string | null;
}

export function ToolCard({ name, desc, args, result }: ToolCardProps) {
  const lang = useAppLang();
  const isDiff = result !== null && looksLikeDiff(result);
  const [open, setOpen] = useState(isDiff);
  const running = result === null;

  return (
    <div className="devx-tool">
      <button type="button" className="devx-tool-header" onClick={() => setOpen((v) => !v)}>
        <span className="devx-tool-left">
          {open ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
          <IconDiamond size={14} style={{ color: 'var(--devx-accent)' }} />
          <span className="devx-tool-title">{desc || name}</span>
          {desc && <span className="devx-tool-name">{name}</span>}
        </span>
        <span className="devx-tool-status">
          {running ? (
            <>
              <IconLoader2 size={14} className="devx-spin" />
              <span>{tr(lang, 'выполняется')}</span>
            </>
          ) : (
            <>
              <IconCheck size={14} style={{ color: 'var(--devx-success)' }} />
              <span>{tr(lang, 'готово')}</span>
            </>
          )}
        </span>
      </button>
      {open && (
        <div className="devx-tool-body">
          {args && args !== '{}' && (
            <div className="devx-tool-section">
              <div className="devx-tool-label">{tr(lang, 'Параметры')}</div>
              <pre className="devx-tool-pre">{args}</pre>
            </div>
          )}
          {result !== null && (
            <div className="devx-tool-section">
              <div className="devx-tool-label">{tr(lang, 'Результат')}</div>
              {isDiff ? (
                <DiffBlock text={result} />
              ) : (
                <pre className="devx-tool-pre">{result || tr(lang, '(пустой вывод)')}</pre>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
