import React, { useContext, useState } from 'react';
import { tr, useAppLang } from '../../i18n';

export const CiteOpenContext = React.createContext<((rawCite: string) => void) | null>(null);

const COLOR_MAP: Record<string, string> = {
  blue: '#6BA6FF',
  red: '#FF6B68',
  amber: '#FFB74D',
  yellow: '#F5C842',
  green: '#5AD47A',
  emerald: '#34D399',
  purple: '#C78DFF',
  violet: '#A78BFA',
  pink: '#FF7AA8',
  teal: '#4CD9C8',
  cyan: '#22D3EE',
  orange: '#FF934F',
  gray: '#9A9A9A',
  muted: '#9A9A9A',
  accent: 'var(--devx-accent)',
};

export function resolveDevxColor(raw?: string | null, fallback = '#6BA6FF'): string {
  if (!raw) return fallback;
  const s = raw.trim();
  const named = COLOR_MAP[s.toLowerCase()];
  if (named) return named;
  if (/^#[0-9a-fA-F]{3,8}$/.test(s)) return s;
  if (/^rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+(?:\s*,\s*[\d.]+)?\s*\)$/i.test(s)) return s;
  return fallback;
}

const CANONICAL_TAG_MAP: Record<string, string> = {
  ins: 'u',
  subj: 'u1',
  pred: 'u2',
  obj: 'ud',
  adv: 'udad',
  attr: 'uw',
  hl: 'mark',
  tag: 'badge',
  gap: 'blank',
  corr: 'fix',
  gloss: 'ruby',
  pos: 'ruby',
  color: 'c',
  span: 'c',
  s: 'del',
  strike: 'del',
};

const ALLOWED_TAGS = new Set([
  'u1',
  'u2',
  'ud',
  'udad',
  'uw',
  'u',
  'mark',
  'c',
  'badge',
  'spoiler',
  'ruby',
  'rt',
  'acc',
  'fix',
  'kbd',
  'blank',
  'swatch',
  'sup',
  'sub',
  'del',
]);

function canonicalTag(raw: string): string {
  const lower = raw.toLowerCase();
  return CANONICAL_TAG_MAP[lower] ?? lower;
}

function mdastText(nodes: any[]): string {
  return nodes
    .map((n) => {
      if (!n) return '';
      if (typeof n.value === 'string') return n.value;
      if (Array.isArray(n.children)) return mdastText(n.children);
      return '';
    })
    .join('');
}

function parseTagAttrs(rawAttrs: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rawAttrs)) !== null) {
    out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return out;
}

const SHORTCUT_RE = /(==([^=\n]{1,240})==)|(\+\+([^+\n]{1,240})\+\+)|(\|\|([^|\n]{1,300})\|\|)|(\[\[([^\[\]\n]{1,160})\]\])/;

function splitTextShortcuts(value: string): any[] {
  const out: any[] = [];
  let rest = value;
  while (rest.length > 0) {
    const m = SHORTCUT_RE.exec(rest);
    if (!m || m.index === undefined) {
      out.push({ type: 'text', value: rest });
      break;
    }
    if (m.index > 0) {
      out.push({ type: 'text', value: rest.slice(0, m.index) });
    }
    if (m[1]) {
      out.push({
        type: 'devxSpan',
        data: { hName: 'span', hProperties: { 'data-devx-tag': 'mark', 'data-devx-color': 'yellow' } },
        children: [{ type: 'text', value: m[2] }],
      });
    } else if (m[3]) {
      out.push({
        type: 'devxSpan',
        data: { hName: 'span', hProperties: { 'data-devx-tag': 'u' } },
        children: [{ type: 'text', value: m[4] }],
      });
    } else if (m[5]) {
      out.push({
        type: 'devxSpan',
        data: { hName: 'span', hProperties: { 'data-devx-tag': 'spoiler' } },
        children: [{ type: 'text', value: m[6] }],
      });
    } else if (m[7]) {
      out.push({
        type: 'devxSpan',
        data: { hName: 'span', hProperties: { 'data-devx-tag': 'cite' } },
        children: [{ type: 'text', value: m[8] }],
      });
    }
    rest = rest.slice(m.index + m[0].length);
  }
  return out;
}

function processInlineChildren(nodes: any[]): any[] {
  // Pass 1: pair matching <tag ...> ... </tag> html nodes & handle <br>
  const paired: any[] = [];
  let i = 0;
  while (i < nodes.length) {
    const node = nodes[i];
    if (node.type === 'html' && typeof node.value === 'string') {
      const trimmed = node.value.trim();
      if (/^<br\s*\/?>$/i.test(trimmed)) {
        paired.push({ type: 'break' });
        i++;
        continue;
      }
      const openM = trimmed.match(/^<([a-zA-Z0-9]+)(\s+[^>]*)?>$/);
      const tag = openM?.[1] ? canonicalTag(openM[1]) : undefined;
      if (tag && ALLOWED_TAGS.has(tag)) {
        // Look ahead for matching </tag> keeping nesting depth
        let depth = 1;
        let closeIdx = -1;
        for (let j = i + 1; j < nodes.length; j++) {
          const nj = nodes[j];
          if (nj.type === 'html' && typeof nj.value === 'string') {
            const v = nj.value.trim();
            const nestedOpen = v.match(/^<([a-zA-Z0-9]+)(?:\s+[^>]*)?>$/);
            const nestedClose = v.match(/^<\/([a-zA-Z0-9]+)\s*>$/);
            if (nestedOpen && canonicalTag(nestedOpen[1]) === tag) depth++;
            else if (nestedClose && canonicalTag(nestedClose[1]) === tag) {
              depth--;
              if (depth === 0) {
                closeIdx = j;
                break;
              }
            }
          }
        }
        if (closeIdx !== -1) {
          const attrs = parseTagAttrs(openM?.[2] ?? '');
          let inner = processInlineChildren(nodes.slice(i + 1, closeIdx));
          const props: Record<string, string> = { 'data-devx-tag': tag };
          if (attrs.color) props['data-devx-color'] = attrs.color;
          let noteAttr = attrs.note || attrs.top || attrs.label || attrs.rt || '';
          if (tag === 'ruby') {
            const rtNodes: string[] = [];
            inner = inner.filter((ch) => {
              if (ch?.type === 'devxSpan' && ch.data?.hProperties?.['data-devx-tag'] === 'rt') {
                rtNodes.push(mdastText(ch.children ?? []).trim());
                return false;
              }
              return true;
            });
            if (!noteAttr && rtNodes.length > 0) {
              noteAttr = rtNodes.filter(Boolean).join(' ');
            }
          }
          if (noteAttr) props['data-devx-note'] = noteAttr;
          const oldAttr = attrs.old || attrs.wrong || attrs.was;
          if (oldAttr) props['data-devx-old'] = oldAttr;
          paired.push({
            type: 'devxSpan',
            data: { hName: 'span', hProperties: props },
            children: inner,
          });
          i = closeIdx + 1;
          continue;
        }
      }
    }
    if (Array.isArray(node.children) && node.type !== 'code' && node.type !== 'inlineCode') {
      node.children = processInlineChildren(node.children);
    }
    paired.push(node);
    i++;
  }

  // Pass 2: expand ==highlight==, ++underline++, ||spoiler||, [[cite]] in remaining text nodes
  const out: any[] = [];
  for (const n of paired) {
    if (n.type === 'text' && typeof n.value === 'string' && SHORTCUT_RE.test(n.value)) {
      out.push(...splitTextShortcuts(n.value));
    } else {
      out.push(n);
    }
  }
  return out;
}

export function remarkDevxInline() {
  return (tree: any) => {
    const visit = (node: any) => {
      if (!node || typeof node !== 'object') return;
      if (node.type === 'code' || node.type === 'inlineCode' || node.type === 'math' || node.type === 'inlineMath') {
        return;
      }
      if (Array.isArray(node.children)) {
        if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'tableCell') {
          node.children = processInlineChildren(node.children);
        } else {
          for (const ch of node.children) visit(ch);
        }
      }
    };
    visit(tree);
  };
}

function InteractiveSpoiler({ children }: { children: React.ReactNode }) {
  const lang = useAppLang();
  const [revealed, setRevealed] = useState(false);
  return (
    <span
      role="button"
      tabIndex={0}
      className={`devx-rich-spoiler${revealed ? ' revealed' : ''}`}
      onClick={() => setRevealed((v) => !v)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          setRevealed((v) => !v);
        }
      }}
      title={revealed ? tr(lang, 'Скрыть') : tr(lang, 'Показать спойлер')}
    >
      {children}
    </span>
  );
}

function InteractiveBlank({ children }: { children: React.ReactNode }) {
  const lang = useAppLang();
  const [revealed, setRevealed] = useState(false);
  return (
    <span
      role="button"
      tabIndex={0}
      className={`devx-rich-blank${revealed ? ' revealed' : ''}`}
      onClick={() => setRevealed((v) => !v)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          setRevealed((v) => !v);
        }
      }}
      title={revealed ? tr(lang, 'Скрыть ответ') : tr(lang, 'Показать ответ')}
    >
      {revealed ? children : '____'}
    </span>
  );
}

function extractTextContent(children: React.ReactNode): string {
  if (typeof children === 'string' || typeof children === 'number') return String(children);
  if (Array.isArray(children)) return children.map(extractTextContent).join('');
  if (React.isValidElement(children)) {
    return extractTextContent((children.props as any)?.children);
  }
  return '';
}

export function DevxInlineSpan(props: any) {
  const lang = useAppLang();
  const onCiteOpen = useContext(CiteOpenContext);
  const tag = props['data-devx-tag'] as string | undefined;
  if (!tag) return <span {...props} />;

  const colorRaw = props['data-devx-color'] as string | undefined;
  const note = props['data-devx-note'] as string | undefined;
  const oldVal = props['data-devx-old'] as string | undefined;
  const children = props.children;

  switch (tag) {
    case 'c':
      return <span style={{ color: resolveDevxColor(colorRaw, 'var(--devx-text)') }}>{children}</span>;
    case 'mark': {
      const col = resolveDevxColor(colorRaw, '#F5C842');
      return (
        <mark
          className="devx-rich-mark"
          style={{
            backgroundColor: `color-mix(in srgb, ${col} 24%, transparent)`,
            borderBottom: `1.5px solid color-mix(in srgb, ${col} 60%, transparent)`,
            color: 'inherit',
          }}
        >
          {children}
        </mark>
      );
    }
    case 'del':
      return <del className="devx-rich-del">{children}</del>;
    case 'badge': {
      const col = resolveDevxColor(colorRaw, '#60A5FA');
      return (
        <span
          className="devx-rich-badge"
          style={{
            backgroundColor: `color-mix(in srgb, ${col} 18%, transparent)`,
            borderColor: `color-mix(in srgb, ${col} 42%, transparent)`,
            color: col,
          }}
        >
          {children}
        </span>
      );
    }
    case 'u':
      return (
        <span
          className="devx-rich-u"
          style={{
            textDecorationLine: 'underline',
            textDecorationColor: resolveDevxColor(colorRaw, 'currentColor'),
            textUnderlineOffset: '3px',
            textDecorationThickness: '1.8px',
          }}
        >
          {children}
        </span>
      );
    case 'u1':
    case 'u2':
    case 'ud':
    case 'udad':
    case 'uw':
      return <span className={`devx-syntax-u devx-syntax-${tag}`}>{children}</span>;
    case 'spoiler':
      return <InteractiveSpoiler>{children}</InteractiveSpoiler>;
    case 'blank':
      return <InteractiveBlank>{children}</InteractiveBlank>;
    case 'kbd':
      return <kbd className="devx-rich-kbd">{children}</kbd>;
    case 'sup':
      return <sup>{children}</sup>;
    case 'sub':
      return <sub>{children}</sub>;
    case 'acc': {
      const raw = extractTextContent(children);
      return (
        <span className="devx-rich-acc" title={tr(lang, 'Ударение')}>
          {raw.includes('\u0301') ? raw : `${raw}\u0301`}
        </span>
      );
    }
    case 'ruby':
      return (
        <ruby className="devx-rich-ruby">
          {children}
          {note && <rt>{note}</rt>}
        </ruby>
      );
    case 'fix':
      return (
        <span className="devx-rich-fix">
          {oldVal && <del className="devx-rich-fix-old">{oldVal}</del>}
          <span className="devx-rich-fix-new">{children}</span>
        </span>
      );
    case 'swatch': {
      const rawHex = extractTextContent(children).trim();
      const col = resolveDevxColor(rawHex || colorRaw, '#60A5FA');
      return (
        <span className="devx-rich-swatch-wrap">
          <span className="devx-rich-swatch-dot" style={{ backgroundColor: col }} />
          <code className="devx-inline-code">{rawHex || col}</code>
        </span>
      );
    }
    case 'cite': {
      const rawCite = extractTextContent(children).trim();
      if (onCiteOpen && rawCite) {
        return (
          <button
            type="button"
            className="devx-rich-cite clickable"
            onClick={(e) => {
              e.stopPropagation();
              onCiteOpen(rawCite);
            }}
            title={rawCite}
          >
            {children}
          </button>
        );
      }
      return <span className="devx-rich-cite">{children}</span>;
    }
    default:
      return <span>{children}</span>;
  }
}
