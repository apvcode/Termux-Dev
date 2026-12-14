import { useMemo, useState } from 'react';
import {
  IconChevronRight,
  IconFileCode,
  IconLoader2,
  IconSearch,
  IconTerminal2,
} from '@tabler/icons-react';
import { DiffBlock, looksLikeDiff } from './DiffBlock';
import { FileTypeIcon } from './FileTypeIcon';
import { tr, useAppLang } from '../i18n';

interface ToolCardProps {
  name: string;
  desc?: string;
  args: string;
  result: string | null;
}

export function isFileEditDiff(toolName: string, result: string | null): boolean {
  if (!result) return false;
  const isModifyTool = /edit|write|patch|replace|create|apply/i.test(toolName);
  if (isModifyTool) {
    return looksLikeDiff(result);
  }
  if (/^diff --git /m.test(result)) return true;
  return (
    /^--- \S/m.test(result) &&
    /^\+\+\+ \S/m.test(result) &&
    /^@@ -\d+/m.test(result)
  );
}

function extractTargetFile(name: string, desc: string | undefined, args: string): string | null {
  const lower = name.toLowerCase();
  const isFileTool =
    lower.includes('file') ||
    lower.includes('read') ||
    lower.includes('write') ||
    lower.includes('edit') ||
    lower.includes('view');
  if (!isFileTool) return null;

  try {
    const parsed = JSON.parse(args || '{}');
    const candidate =
      parsed?.path ||
      parsed?.file ||
      parsed?.target_file ||
      parsed?.AbsolutePath ||
      parsed?.TargetFile;
    if (typeof candidate === 'string' && candidate.trim()) {
      const base = candidate.trim().split(/[\\/]/).filter(Boolean).pop();
      if (base) return base;
    }
  } catch {}

  if (desc) {
    const cleaned = desc.replace(/^[→\s]+/, '').trim();
    const m = cleaned.match(/([^\s"'`]+\.[a-z0-9]{1,8})/i);
    if (m) return m[1].split(/[\\/]/).pop() || m[1];
  }
  return null;
}

function formatToolAction(
  lang: ReturnType<typeof useAppLang>,
  name: string,
  desc: string | undefined,
  targetFile: string | null,
): { verb: string; target: string } {
  const lower = name.toLowerCase();
  let raw = (desc || name).replace(/^[→\s]+/, '').trim();

  if (lower.includes('bash') || lower.includes('exec') || lower.includes('run') || lower.includes('shell')) {
    raw = raw.replace(/^Run:\s*/i, '').trim();
    return { verb: tr(lang, 'Выполнил'), target: raw };
  }
  if (lower.includes('edit') || lower.includes('write') || lower.includes('patch') || lower.includes('replace')) {
    raw = raw.replace(/^(Edit|Write|Patch|Update)\s+/i, '').trim();
    return { verb: tr(lang, 'Изменил'), target: targetFile || raw };
  }
  if (lower.includes('read') || lower.includes('view') || lower.includes('list')) {
    raw = raw.replace(/^(Read|View|List)\s+/i, '').trim();
    return { verb: tr(lang, 'Прочитал'), target: targetFile || raw };
  }
  if (lower.includes('search') || lower.includes('grep') || lower.includes('find') || lower.includes('web')) {
    raw = raw.replace(/^(Search|Grep|Find)\s+/i, '').trim();
    return { verb: tr(lang, 'Нашёл'), target: raw };
  }
  if (lower === 'spawn_subagent') {
    const role = raw.replace(/^Spawn subagent:\s*/i, '').trim();
    return { verb: tr(lang, 'Запуск субагента'), target: role };
  }
  if (lower === 'spawn_swarm') {
    const info = raw.replace(/^Spawn swarm\s*/i, '').trim();
    return { verb: tr(lang, 'Субагенты'), target: info };
  }
  if (lower === 'wait_subagents') {
    const info = raw.replace(/^Wait for subagents\s*/i, '').trim();
    return { verb: tr(lang, 'Ожидаю субагентов…'), target: info };
  }
  if (lower === 'send_to_subagent') {
    const info = raw.replace(/^Message subagent\s*/i, '').trim();
    return { verb: tr(lang, 'Написать субагенту…'), target: info };
  }
  return { verb: name, target: targetFile || raw };
}

function countDiffStats(diff: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@')) continue;
    if (line.startsWith('+')) added += 1;
    else if (line.startsWith('-')) removed += 1;
  }
  return { added, removed };
}

export function ToolCard({ name, desc, args, result }: ToolCardProps) {
  const lang = useAppLang();
  const isDiff = useMemo(() => isFileEditDiff(name, result), [name, result]);
  const [open, setOpen] = useState(false);
  const running = result === null;

  const targetFile = useMemo(() => extractTargetFile(name, desc, args), [name, desc, args]);
  const diffStats = useMemo(() => (isDiff && result ? countDiffStats(result) : null), [isDiff, result]);
  const { verb, target } = useMemo(
    () => formatToolAction(lang, name, desc, targetFile),
    [lang, name, desc, targetFile],
  );

  const lower = name.toLowerCase();
  const renderActionIcon = () => {
    if (targetFile) return null;
    if (lower.includes('search') || lower.includes('grep') || lower.includes('find')) {
      return <IconSearch size={13} className="devx-ag-tool-ico" />;
    }
    if (lower.includes('file') || lower.includes('read') || lower.includes('edit') || lower.includes('write')) {
      return <IconFileCode size={13} className="devx-ag-tool-ico" />;
    }
    return <IconTerminal2 size={13} className="devx-ag-tool-ico" />;
  };

  return (
    <div className={`devx-tool devx-ag-tool${open ? ' open' : ''}${running ? ' running' : ''}`}>
      <button
        type="button"
        className="devx-tool-header devx-ag-tool-header"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span className="devx-tool-left">
          {renderActionIcon()}
          <span className="devx-ag-tool-verb">{verb}</span>
          {targetFile && (
            <FileTypeIcon name={targetFile} size={14} strokeWidth={1.9} className="devx-ag-file-ico" />
          )}
          <span className="devx-ag-tool-target" title={desc || target}>
            {target}
          </span>
          {diffStats && (diffStats.added > 0 || diffStats.removed > 0) && (
            <span className="devx-ag-tool-diff-inline">
              {diffStats.added > 0 && <span className="devx-ag-diff-add">+{diffStats.added}</span>}
              {diffStats.removed > 0 && <span className="devx-ag-diff-del">-{diffStats.removed}</span>}
            </span>
          )}
        </span>
        <span className="devx-tool-status">
          {running && <IconLoader2 size={13} className="devx-spin" />}
          <IconChevronRight
            size={13}
            className={`devx-tool-chev devx-ag-tool-chev${open ? ' rot' : ''}`}
          />
        </span>
      </button>
      <div className={`devx-ag-collapse${open ? ' open' : ''}`}>
        <div className="devx-ag-collapse-inner">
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
        </div>
      </div>
    </div>
  );
}
