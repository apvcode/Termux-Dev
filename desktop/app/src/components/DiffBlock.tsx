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

export function DiffBlock({ text }: { text: string }) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');

  return (
    <div className="devx-diff">
      {lines.map((line, i) => {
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
    </div>
  );
}
