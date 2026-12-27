import { memo, useMemo, useState } from 'react';
import { tr, useAppLang } from '../i18n';

const INITIAL_MAX_LINES = 400;

export function looksLikeDiff(text: string): boolean {
  if (!text || !text.includes('\n')) return false;
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let hasHunk = false;
  let hasHeader = false;
  let plusMinus = 0;

  for (const line of lines.slice(0, 80)) {
    if (/^@@\s+-\d+/.test(line)) hasHunk = true;
    if (/^(---|\+\+\+|diff --git)\s/.test(line)) hasHeader = true;
    if (/^[+-][^+-]/.test(line)) plusMinus++;
  }
  return hasHunk || (hasHeader && plusMinus >= 1);
}

export const DiffBlock = memo(function DiffBlock({ text }: { text: string }) {
  const lang = useAppLang();
  const [showAll, setShowAll] = useState(false);
  const lines = useMemo(() => text.replace(/\r\n?/g, '\n').split('\n'), [text]);
  const truncated = !showAll && lines.length > INITIAL_MAX_LINES;
  const shownLines = truncated ? lines.slice(0, INITIAL_MAX_LINES) : lines;

  return (
    <div className="devx-diff">
      {shownLines.map((line, i) => {
        let cls = 'devx-diff-line';
        if (line.startsWith('@@')) cls += ' hunk';
        else if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff --git')) cls += ' meta';
        else if (line.startsWith('+')) cls += ' add';
        else if (line.startsWith('-')) cls += ' del';
        return (
          <div key={i} className={cls}>
            {line || ' '}
          </div>
        );
      })}
      {truncated && (
        <button
          type="button"
          className="devx-diff-line meta"
          style={{
            width: '100%',
            border: 'none',
            background: 'transparent',
            textAlign: 'left',
            cursor: 'pointer',
            padding: '6px 8px',
          }}
          onClick={() => setShowAll(true)}
        >
          {tr(lang, 'Показать ещё строк: {0}', lines.length - INITIAL_MAX_LINES)}
        </button>
      )}
    </div>
  );
});
