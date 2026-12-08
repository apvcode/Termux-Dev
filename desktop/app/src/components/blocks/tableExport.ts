function escapeCsvCell(raw: string): string {
  const s = raw.replace(/\r?\n/g, ' ').trim();
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildCsvFromRows(headers: string[], rows: string[][]): string {
  const lines: string[] = [];
  if (headers.length > 0) {
    lines.push(headers.map(escapeCsvCell).join(','));
  }
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}

function escapeMdCell(raw: string): string {
  return raw.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim();
}

export function buildMarkdownTable(headers: string[], rows: string[][]): string {
  const colCount = Math.max(headers.length, ...rows.map((r) => r.length), 0);
  if (colCount === 0) return '';
  const pad = (row: string[]) => Array.from({ length: colCount }, (_, i) => escapeMdCell(row[i] ?? ''));
  const head = headers.length > 0 ? pad(headers) : pad(rows[0] ?? []);
  const body = headers.length > 0 ? rows : rows.slice(1);
  const sep = Array.from({ length: colCount }, () => '---');
  return [
    `| ${head.join(' | ')} |`,
    `| ${sep.join(' | ')} |`,
    ...body.map((r) => `| ${pad(r).join(' | ')} |`),
  ].join('\n');
}

export function extractTableFromDom(tableEl: HTMLTableElement): { headers: string[]; rows: string[][] } {
  const headers: string[] = [];
  const rows: string[][] = [];

  const readCells = (tr: Element) =>
    Array.from(tr.children)
      .filter((el) => el.tagName === 'TH' || el.tagName === 'TD')
      .map((el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim());

  const theadRows = tableEl.querySelectorAll('thead > tr');
  if (theadRows.length > 0) {
    headers.push(...readCells(theadRows[0]));
    for (let i = 1; i < theadRows.length; i++) {
      rows.push(readCells(theadRows[i]));
    }
  }

  const tbodyRows = tableEl.querySelectorAll('tbody > tr');
  if (tbodyRows.length > 0) {
    tbodyRows.forEach((tr) => rows.push(readCells(tr)));
  } else if (theadRows.length === 0) {
    const allRows = tableEl.querySelectorAll('tr');
    allRows.forEach((tr, idx) => {
      const cells = readCells(tr);
      if (idx === 0 && tr.querySelector('th')) {
        headers.push(...cells);
      } else {
        rows.push(cells);
      }
    });
  }

  return { headers, rows };
}

export function downloadCsvFile(filename: string, csv: string): void {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
