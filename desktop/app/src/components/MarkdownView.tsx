import { isValidElement, memo, useEffect, useId, useMemo, useRef, useState } from 'react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import hljs from 'highlight.js';
import { IconCheck, IconCode, IconCopy, IconDownload, IconGraph, IconSend, IconTable } from '@tabler/icons-react';
import { tr, useAppLang } from '../i18n';
import { FileTypeIcon } from './FileTypeIcon';
import { parseLocalFileHref } from '../utils/fileLinks';
import { DevxInlineSpan, remarkDevxInline } from './blocks/InlineRichText';
import { buildCsvFromRows, buildMarkdownTable, downloadCsvFile, extractTableFromDom } from './blocks/tableExport';
import {
  DevxAppsBlock,
  DevxBarsBlock,
  DevxChecklistBlock,
  DevxCollapseBlock,
  DevxCompareBlock,
  DevxContactBlock,
  DevxFileBlock,
  DevxImageBlock,
  DevxLinkBlock,
  DevxQuoteBlock,
  DevxReplyBlock,
  DevxShopBlock,
  DevxTableBlock,
  DevxTimelineBlock,
  DevxTimerBlock,
  DevxWeatherBlock,
  RawImageItem,
  safeParseBlockJson,
  WebPhotoCard,
} from './blocks/RichAnswerBlocks';
import { HalftoneImageCard } from './HalftoneImageCard';
import {
  DevxCardBlock,
  DevxChartBlock,
  DevxMapBlock,
  SvgArtifactBlock,
} from './blocks/InteractiveCardBlock';
import {
  DevxCalloutBlock,
  DevxColumnBlock,
  DevxElementBlock,
  DevxFlashcardBlock,
  DevxGivenBlock,
  DevxMorphemeBlock,
  DevxNumberlineBlock,
  DevxStepsBlock,
} from './blocks/StudyBlocks';

const REMARK_PLUGINS: any[] = [remarkGfm, remarkMath, remarkDevxInline];
const REHYPE_PLUGINS: any[] = [[rehypeKatex, { strict: false, throwOnError: false }]];

/**
 * Balances unclosed `{` or stray unmatched `}` inside a LaTeX math span
 * (ignoring escaped `\{` and `\}`), matching Android's `MathClean.balanceBraces`.
 */
function balanceLatexBraces(tex: string): string {
  let depth = 0;
  let out = '';
  for (let i = 0; i < tex.length; i++) {
    const ch = tex[i];
    if (ch === '\\' && i + 1 < tex.length) {
      out += ch + tex[i + 1];
      i++;
      continue;
    }
    if (ch === '{') {
      depth++;
      out += ch;
    } else if (ch === '}') {
      if (depth > 0) {
        depth--;
        out += ch;
      }
    } else {
      out += ch;
    }
  }
  if (depth > 0) out += '}'.repeat(depth);
  return out;
}

function looksLikeMath(inner: string): boolean {
  const s = inner.trim();
  if (!s) return false;
  if (s.length === 1 && /[A-Za-z\u0391-\u03A9\u03B1-\u03C9]/.test(s)) return true;
  return /[\\^_=+\-*/<>{}()]/.test(s);
}

/**
 * Matches Android MathExtract.kt preprocessing:
 * supports \[...\], \(...\), bare LaTeX math environments, and spaced `$ x $`,
 * while leaving fenced and inline code blocks untouched.
 */
export function preprocessDevxMarkdown(source: string): string {
  if (!source.includes('$') && !source.includes('\\')) return source;

  const codeChunks: string[] = [];
  const protect = (input: string, re: RegExp) =>
    input.replace(re, (match) => {
      const idx = codeChunks.length;
      codeChunks.push(match);
      return `\uE000${idx}\uE001`;
    });

  let text = protect(source, /(```|~~~)[\s\S]*?(?:\1|$)/g);
  text = protect(text, /`+[^`\n]+?`+/g);

  // \[ ... \] -> display math $$ ... $$
  text = text.replace(/\\\[([\s\S]+?)\\\]/g, (_m, inner) => `\n$$\n${String(inner).trim()}\n$$\n`);

  // Bare \begin{align|equation|cases|pmatrix|...}...\end{...} outside delimiters -> display math
  text = text.replace(
    /(?<!\$\$[\t \n]*)\\begin\{(align\*?|aligned|equation\*?|gather\*?|multline\*?|cases|dcases|rcases|pmatrix|bmatrix|Bmatrix|vmatrix|Vmatrix|matrix|array|split|eqnarray\*?)\}[\s\S]*?\\end\{\1\}/g,
    (match) => `\n$$\n${match.trim()}\n$$\n`,
  );

  // \( ... \) -> inline math $...$
  text = text.replace(/\\\(([\s\S]+?)\\\)/g, (_m, inner) => `$${String(inner).trim()}$`);

  // Spaced inline math: $ x + y $ -> $x + y$ (keeping currency "$5 and $10" intact)
  text = text.replace(
    /(?<![\\$\d])\$\s+([^$\n]+?)\s+\$(?![\d$])/g,
    (match, inner) => (looksLikeMath(inner) ? `$${String(inner).trim()}$` : match),
  );

  // Repair unbalanced braces inside $$...$$ and $...$ (e.g. LLM typo `$8\ \text{Н$` -> `$8\ \text{Н}$`)
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (match, inner) => {
    const fixed = balanceLatexBraces(String(inner));
    return fixed === inner ? match : `$$${fixed}$$`;
  });
  text = text.replace(/(?<![\\$\d])\$([^$\n]+?)\$(?![\d$])/g, (match, inner) => {
    if (!looksLikeMath(inner)) return match;
    const fixed = balanceLatexBraces(String(inner));
    return fixed === inner ? match : `$${fixed}$`;
  });

  return text.replace(/\uE000(\d+)\uE001/g, (_m, idx) => codeChunks[Number(idx)] ?? '');
}

function MarkdownTableBlock({ children }: { children?: React.ReactNode }) {
  const lang = useAppLang();
  const tableRef = useRef<HTMLTableElement | null>(null);
  const [copied, setCopied] = useState(false);
  const [exported, setExported] = useState(false);

  const copyTable = () => {
    const el = tableRef.current;
    if (!el) return;
    const { headers, rows } = extractTableFromDom(el);
    const md = buildMarkdownTable(headers, rows);
    if (!md) return;
    void navigator.clipboard?.writeText(md).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  const exportCsv = () => {
    const el = tableRef.current;
    if (!el) return;
    const { headers, rows } = extractTableFromDom(el);
    if (headers.length === 0 && rows.length === 0) return;
    const csv = buildCsvFromRows(headers, rows);
    downloadCsvFile(`devx-table-${Date.now()}.csv`, csv);
    setExported(true);
    window.setTimeout(() => setExported(false), 1500);
  };

  return (
    <div className="devx-md-table-card">
      <div className="devx-md-table-header">
        <span className="devx-md-table-title">
          <IconTable size={14} />
          <span>{tr(lang, 'Таблица')}</span>
        </span>
        <div className="devx-md-table-actions">
          <button
            type="button"
            className="devx-copy-btn"
            onClick={copyTable}
            title={tr(lang, 'Копировать')}
          >
            {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
            <span>{copied ? tr(lang, 'Скопировано') : tr(lang, 'Копировать')}</span>
          </button>
          <button
            type="button"
            className="devx-copy-btn"
            onClick={exportCsv}
            title={tr(lang, 'Экспорт CSV')}
          >
            {exported ? <IconCheck size={14} /> : <IconDownload size={14} />}
            <span>{exported ? tr(lang, 'Экспортировано') : tr(lang, 'Экспорт CSV')}</span>
          </button>
        </div>
      </div>
      <div className="devx-md-table-scroll">
        <table ref={tableRef}>{children}</table>
      </div>
    </div>
  );
}

interface MarkdownViewProps {
  text: string;
  serif?: boolean;
  onFormSubmit?: (formattedAnswer: string) => void;
  onOpenFile?: (filePath: string, line?: number, endLine?: number) => void;
}

interface InlineFormField {
  id?: string;
  label: string;
  type?: 'select' | 'multi' | 'text';
  options?: string[];
  placeholder?: string;
}

interface InlineFormSpec {
  title?: string;
  submitLabel?: string;
  fields: InlineFormField[];
}

function parseFormSpec(raw: string): InlineFormSpec | null {
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.fields) || parsed.fields.length === 0) {
      return null;
    }
    const valid = parsed.fields.every(
      (f: any) => f && typeof f === 'object' && typeof f.label === 'string' && f.label.trim().length > 0,
    );
    if (!valid) return null;
    return parsed as InlineFormSpec;
  } catch {
    return null;
  }
}

function MermaidBlock({ code }: { code: string }) {
  const lang = useAppLang();
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [viewMode, setViewMode] = useState<'diagram' | 'code'>('diagram');
  const [svg, setSvg] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const mod = await import('mermaid');
          const mermaid = mod.default;
          const isLight = document.documentElement.style.colorScheme === 'light';
          mermaid.initialize({
            startOnLoad: false,
            securityLevel: 'strict',
            theme: isLight ? 'default' : 'dark',
          });
          const renderId = `devx-mmd-${reactId}-${Date.now()}`;
          const res = await mermaid.render(renderId, code.trim());
          if (!cancelled) {
            setSvg(res.svg);
            setError(null);
          }
        } catch (err: any) {
          if (!cancelled) {
            setError(err?.message ? String(err.message) : tr(lang, 'Не удалось построить диаграмму'));
          }
        }
      })();
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [code, reactId]);

  const copy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div className="devx-code-wrap devx-mermaid-wrap">
      <div className="devx-code-header">
        <span className="devx-code-lang">
          <IconGraph size={14} />
          <span>mermaid</span>
        </span>
        <div className="devx-code-actions">
          <button
            type="button"
            className="devx-copy-btn"
            onClick={() => setViewMode((m) => (m === 'diagram' ? 'code' : 'diagram'))}
          >
            <IconCode size={14} />
            <span>{viewMode === 'diagram' ? tr(lang, 'Код') : tr(lang, 'Диаграмма')}</span>
          </button>
          <button type="button" className="devx-copy-btn" onClick={copy} title={tr(lang, 'Копировать')}>
            {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
            <span>{copied ? tr(lang, 'Скопировано') : tr(lang, 'Копировать')}</span>
          </button>
        </div>
      </div>
      {viewMode === 'code' ? (
        <pre className="devx-code-pre">
          <code>{code}</code>
        </pre>
      ) : svg && !error ? (
        <div className="devx-mermaid-svg" dangerouslySetInnerHTML={{ __html: svg }} />
      ) : error ? (
        <div className="devx-mermaid-fallback">
          <div className="devx-mermaid-err">{error}</div>
          <pre className="devx-code-pre">
            <code>{code}</code>
          </pre>
        </div>
      ) : (
        <div className="devx-mermaid-loading">{tr(lang, 'Построение диаграммы…')}</div>
      )}
    </div>
  );
}

function InlineFormBlock({
  raw,
  onFormSubmit,
}: {
  raw: string;
  onFormSubmit?: (formattedAnswer: string) => void;
}) {
  const lang = useAppLang();
  const spec = useMemo(() => parseFormSpec(raw), [raw]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [multiValues, setMultiValues] = useState<Record<string, string[]>>({});
  const [submitted, setSubmitted] = useState(false);

  if (!spec) {
    return <CodeBlock className="language-json">{raw}</CodeBlock>;
  }

  const toggleMulti = (key: string, opt: string) => {
    if (submitted) return;
    setMultiValues((prev) => {
      const cur = prev[key] ?? [];
      const exists = cur.includes(opt);
      return {
        ...prev,
        [key]: exists ? cur.filter((x) => x !== opt) : [...cur, opt],
      };
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (submitted || !onFormSubmit) return;
    const lines = spec.fields.map((field, idx) => {
      const key = field.id || `f-${idx}`;
      if (field.type === 'multi') {
        const picked = multiValues[key] ?? [];
        const extra = (values[key] ?? '').trim();
        const combined = [...picked, ...(extra ? [extra] : [])].join(', ');
        return `- **${field.label}**: ${combined || '—'}`;
      }
      return `- **${field.label}**: ${(values[key] ?? '').trim() || '—'}`;
    });
    const header = spec.title ? `**${spec.title}**\n` : '';
    onFormSubmit(`${header}${lines.join('\n')}`);
    setSubmitted(true);
  };

  return (
    <form className="devx-md-form" onSubmit={handleSubmit}>
      {spec.title && <div className="devx-md-form-title">{spec.title}</div>}
      <div className="devx-md-form-fields">
        {spec.fields.map((field, idx) => {
          const key = field.id || `f-${idx}`;
          const fType = field.type || (field.options && field.options.length > 0 ? 'select' : 'text');
          return (
            <div key={key} className="devx-md-form-field">
              <div className="devx-md-form-label">{field.label}</div>
              {(fType === 'select' || fType === 'multi') && Array.isArray(field.options) && field.options.length > 0 && (
                <div className="devx-md-form-opts">
                  {field.options.map((opt) => {
                    const active =
                      fType === 'multi' ? (multiValues[key] ?? []).includes(opt) : values[key] === opt;
                    return (
                      <button
                        key={opt}
                        type="button"
                        disabled={submitted}
                        className={`devx-form-chip ${active ? 'active' : ''}`}
                        onClick={() => {
                          if (fType === 'multi') toggleMulti(key, opt);
                          else setValues((p) => ({ ...p, [key]: opt }));
                        }}
                      >
                        {opt}
                      </button>
                    );
                  })}
                </div>
              )}
              {(fType === 'text' || field.placeholder) && (
                <input
                  type="text"
                  disabled={submitted}
                  className="devx-input"
                  placeholder={field.placeholder || tr(lang, 'Ваш ответ…')}
                  value={values[key] ?? ''}
                  onChange={(e) => setValues((p) => ({ ...p, [key]: e.target.value }))}
                />
              )}
            </div>
          );
        })}
      </div>
      {onFormSubmit && (
        <div className="devx-md-form-footer">
          <button type="submit" className="devx-pill-btn filled" disabled={submitted}>
            {submitted ? (
              <>
                <IconCheck size={16} />
                <span>{tr(lang, 'Отправлено')}</span>
              </>
            ) : (
              <span>{spec.submitLabel || tr(lang, 'Отправить')}</span>
            )}
          </button>
        </div>
      )}
    </form>
  );
}

function PlainCodeCard({ raw, lang, appLang }: { raw: string; lang: string; appLang: any }) {
  const [copied, setCopied] = useState(false);

  const highlighted = useMemo(() => {
    try {
      if (lang && hljs.getLanguage(lang)) {
        return hljs.highlight(raw, { language: lang, ignoreIllegals: true }).value;
      }
      if (!lang && raw.length <= 4000) {
        return hljs.highlightAuto(raw).value;
      }
    } catch {}
    return null;
  }, [raw, lang]);

  const copy = () => {
    void navigator.clipboard?.writeText(raw).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div className="devx-code-wrap">
      <div className="devx-code-header">
        <span>{lang || 'text'}</span>
        <button type="button" className="devx-copy-btn" onClick={copy} title={tr(appLang, 'Копировать')}>
          {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
          <span>{copied ? tr(appLang, 'Скопировано') : tr(appLang, 'Копировать')}</span>
        </button>
      </div>
      <pre className="devx-code-pre">
        {highlighted ? (
          <code className="hljs" dangerouslySetInnerHTML={{ __html: highlighted }} />
        ) : (
          <code>{raw}</code>
        )}
      </pre>
    </div>
  );
}

const RICH_JSON_LANGS = new Set([
  'devx-card',
  'devx-chart',
  'devx-map',
  'devx-image',
  'devx-weather',
  'devx-timer',
  'devx-checklist',
  'devx-table',
  'devx-contact',
  'devx-link',
  'devx-apps',
  'devx-shop',
  'devx-timeline',
  'devx-compare',
  'devx-bars',
  'devx-collapse',
  'devx-quote',
  'devx-reply',
  'devx-column',
  'devx-given',
  'devx-numberline',
  'devx-element',
  'devx-morpheme',
  'devx-callout',
  'devx-steps',
  'devx-flashcard',
]);

function CodeBlock({
  className,
  children,
  isBlockHint,
  onFormSubmit,
}: {
  className?: string;
  children?: React.ReactNode;
  isBlockHint?: boolean;
  onFormSubmit?: (formattedAnswer: string) => void;
}) {
  const _appLang = useAppLang();
  const raw = String(children ?? '').replace(/\n$/, '');
  const lang = className?.replace(/^language-/, '').toLowerCase() ?? '';
  const isBlock = Boolean(className) || raw.includes('\n') || Boolean(isBlockHint);

  if (!isBlock) {
    return <code className="devx-inline-code">{children}</code>;
  }

  if (lang === 'mermaid' || lang === 'devx-mermaid') {
    return <MermaidBlock code={raw} />;
  }

  if (lang === 'latex' || lang === 'math' || lang === 'tex') {
    try {
      const html = katex.renderToString(raw, { displayMode: true, throwOnError: false });
      return (
        <div
          className="devx-math-block"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      );
    } catch {}
  }

  const trimmedRaw = raw.trimStart();
  const isXmlSvg =
    lang === 'xml' &&
    (trimmedRaw.startsWith('<svg') || (trimmedRaw.startsWith('<?xml') && trimmedRaw.includes('<svg')));

  if (lang === 'svg' || isXmlSvg) {
    if (!raw.includes('</svg>')) {
      return <div className="devx-rich-card devx-session-meta">{tr(_appLang, 'Рисуем SVG-иллюстрацию…')}</div>;
    }
    return <SvgArtifactBlock code={raw} />;
  }

  if (lang === 'devx-form' || lang === 'form') {
    return <InlineFormBlock raw={raw} onFormSubmit={onFormSubmit} />;
  }

  if (lang === 'devx-file') {
    const trimmed = raw.trim();
    if (!trimmed) {
      return (
        <div className="devx-rich-card devx-session-meta">
          {tr(_appLang, 'Собираем карточку…')}
        </div>
      );
    }
    if (trimmed.startsWith('{')) {
      const data = safeParseBlockJson(raw);
      if (data === null) {
        return (
          <div className="devx-rich-card devx-session-meta">
            {tr(_appLang, 'Собираем карточку…')}
          </div>
        );
      }
      return <DevxFileBlock data={data} />;
    }
    return <DevxFileBlock artifactId={trimmed} />;
  }

  if (lang === 'devx-image') {
    const data = safeParseBlockJson(raw);
    if (data === null) {
      return <HalftoneImageCard status="generating" playReveal />;
    }
    return <DevxImageBlock data={data} />;
  }

  if (RICH_JSON_LANGS.has(lang)) {
    const data = safeParseBlockJson(raw);
    if (data === null) {
      return (
        <div className="devx-rich-card devx-session-meta">
          {tr(_appLang, 'Собираем карточку…')}
        </div>
      );
    }
    if (data !== null) {
      const renderMd = (t: string) => <MarkdownView text={t} serif={false} onFormSubmit={onFormSubmit} />;
      switch (lang) {
        case 'devx-card':
          return (
            <DevxCardBlock
              data={data}
              rawJson={raw}
              onSubmitAnswers={onFormSubmit}
              renderCode={(code, codeLang) => <PlainCodeCard raw={code} lang={codeLang || 'text'} appLang={_appLang} />}
            />
          );
        case 'devx-chart':
          return <DevxChartBlock data={data} />;
        case 'devx-map':
          return <DevxMapBlock data={data} />;
        case 'devx-image':
          return <DevxImageBlock data={data} />;
        case 'devx-weather':
          return <DevxWeatherBlock data={data} />;
        case 'devx-timer':
          return <DevxTimerBlock data={data} />;
        case 'devx-checklist':
          return <DevxChecklistBlock raw={raw} data={data} />;
        case 'devx-table':
          return <DevxTableBlock data={data} />;
        case 'devx-contact':
          return <DevxContactBlock data={data} />;
        case 'devx-link':
          return <DevxLinkBlock data={data} />;
        case 'devx-apps':
          return <DevxAppsBlock data={data} />;
        case 'devx-shop':
          return <DevxShopBlock data={data} />;
        case 'devx-timeline':
          return <DevxTimelineBlock data={data} />;
        case 'devx-compare':
          return <DevxCompareBlock data={data} />;
        case 'devx-bars':
          return <DevxBarsBlock data={data} />;
        case 'devx-collapse':
          return <DevxCollapseBlock data={data} renderMd={renderMd} />;
        case 'devx-quote':
          return <DevxQuoteBlock data={data} />;
        case 'devx-reply':
          return <DevxReplyBlock data={data} onSend={onFormSubmit} />;
        case 'devx-column':
          return <DevxColumnBlock data={data} />;
        case 'devx-given':
          return <DevxGivenBlock data={data} renderMd={renderMd} />;
        case 'devx-numberline':
          return <DevxNumberlineBlock data={data} />;
        case 'devx-element':
          return <DevxElementBlock data={data} />;
        case 'devx-morpheme':
          return <DevxMorphemeBlock data={data} />;
        case 'devx-callout':
          return <DevxCalloutBlock data={data} renderMd={renderMd} />;
        case 'devx-steps':
          return <DevxStepsBlock data={data} renderMd={renderMd} />;
        case 'devx-flashcard':
          return <DevxFlashcardBlock data={data} renderMd={renderMd} />;
      }
    }
  }

  return <PlainCodeCard raw={raw} lang={lang} appLang={_appLang} />;
}

function devxUrlTransform(url: string): string {
  const trimmed = url.trim();
  if (/^file:\/\//i.test(trimmed)) return trimmed;
  return defaultUrlTransform(url);
}

export const MarkdownView = memo(function MarkdownView({
  text,
  serif = false,
  onFormSubmit,
  onOpenFile,
}: MarkdownViewProps) {
  const normalizedText = useMemo(() => preprocessDevxMarkdown(text), [text]);
  const components = useMemo(
    () => ({
      pre({ children }: any) {
        if (isValidElement(children) && children.type === 'code') {
          return (
            <div className="devx-code-wrap">
              <pre className="devx-code-pre">{children}</pre>
            </div>
          );
        }
        return <>{children}</>;
      },
      code(props: any) {
        const pos = props.node?.position;
        const multiLine = Boolean(pos && pos.start?.line !== pos.end?.line);
        return (
          <CodeBlock className={props.className} isBlockHint={multiLine} onFormSubmit={onFormSubmit}>
            {props.children}
          </CodeBlock>
        );
      },
      table({ children }: any) {
        return <MarkdownTableBlock>{children}</MarkdownTableBlock>;
      },
      span(props: any) {
        return <DevxInlineSpan {...props} />;
      },
      a(props: any) {
        const href = typeof props.href === 'string' ? props.href : undefined;
        const fileLink = onOpenFile ? parseLocalFileHref(href) : null;
        if (fileLink && onOpenFile) {
          const lineSuffix = fileLink.line
            ? `:${fileLink.line}${fileLink.endLine && fileLink.endLine !== fileLink.line ? `–${fileLink.endLine}` : ''}`
            : '';
          const childText = typeof props.children === 'string'
            ? props.children
            : Array.isArray(props.children)
              ? props.children.map((c: any) => (typeof c === 'string' ? c : '')).join('')
              : '';
          const showLineSuffix = Boolean(lineSuffix && !childText.includes(`:${fileLink.line}`) && !childText.includes(`#L${fileLink.line}`));
          return (
            <button
              type="button"
              className="devx-file-mention"
              title={fileLink.line ? `${fileLink.path}${lineSuffix}` : fileLink.path}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onOpenFile(fileLink.path, fileLink.line, fileLink.endLine);
              }}
            >
              <FileTypeIcon name={fileLink.basename} size={13.5} strokeWidth={1.8} />
              <span className="devx-file-mention-name">{props.children || fileLink.basename}</span>
              {showLineSuffix && <span className="devx-file-mention-line">{lineSuffix}</span>}
            </button>
          );
        }
        return (
          <a {...props} target="_blank" rel="noreferrer noopener">
            {props.children}
          </a>
        );
      },
      img({ src, alt }: any) {
        const cleanSrc = typeof src === 'string' ? src.trim() : '';
        if (/^https?:\/\//i.test(cleanSrc)) {
          return <WebPhotoCard item={{ src: cleanSrc, caption: alt || undefined }} single />;
        }
        return <img src={cleanSrc} alt={alt || ''} loading="lazy" />;
      },
      p({ node, children }: any) {
        const rawChildren = Array.isArray(node?.children) ? node.children : [];
        const meaningful = rawChildren.filter(
          (c: any) => !(c?.type === 'text' && typeof c.value === 'string' && !c.value.trim()),
        );
        if (meaningful.length === 1) {
          const only = meaningful[0];
          if (only?.type === 'element' && only.tagName === 'img') {
            const src = String(only.properties?.src || '').trim();
            const alt = String(only.properties?.alt || '').trim();
            if (/^https?:\/\//i.test(src)) {
              return <WebPhotoCard item={{ src, caption: alt || undefined }} single />;
            }
          }
          if (only?.type === 'element' && only.tagName === 'a') {
            const aKids = (Array.isArray(only.children) ? only.children : []).filter(
              (c: any) => !(c?.type === 'text' && typeof c.value === 'string' && !c.value.trim()),
            );
            if (aKids.length === 1 && aKids[0]?.type === 'element' && aKids[0].tagName === 'img') {
              const src = String(aKids[0].properties?.src || '').trim();
              const alt = String(aKids[0].properties?.alt || '').trim();
              const href = String(only.properties?.href || '').trim();
              if (/^https?:\/\//i.test(src)) {
                return (
                  <WebPhotoCard
                    item={{ src, caption: alt || undefined, sourceUrl: /^https?:\/\//i.test(href) ? href : undefined }}
                    single
                  />
                );
              }
            }
          }
        }
        return <p>{children}</p>;
      },
    }),
    [onFormSubmit, onOpenFile],
  );

  return (
    <div className={`devx-md ${serif ? 'devx-md-serif' : ''}`}>
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={REHYPE_PLUGINS}
        urlTransform={devxUrlTransform}
        components={components}
      >
        {normalizedText}
      </ReactMarkdown>
    </div>
  );
});

/**
 * Splits markdown on blank-line boundaries outside fenced code blocks so
 * finished leading blocks are memoized and never re-parsed during streaming.
 */
function splitCompletedMarkdownBlocks(text: string): { settled: string[]; tail: string } {
  if (!text.includes('\n\n')) return { settled: [], tail: text };
  const lines = text.split('\n');
  const settled: string[] = [];
  let buf: string[] = [];
  let fence: string | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trimStart();
    if (!fence) {
      if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
        fence = trimmed.slice(0, 3);
      }
    } else if (trimmed.startsWith(fence)) {
      fence = null;
    }

    if (!fence && line === '' && buf.length > 0 && i + 1 < lines.length) {
      const next = lines[i + 1] ?? '';
      // Avoid splitting mid-list / table / heading separation prematurely when tail continues cleanly
      if (!/^\s*([-*+]|\d+\.)\s/.test(next) && !next.trimStart().startsWith('|')) {
        settled.push(buf.join('\n'));
        buf = [];
        continue;
      }
    }
    buf.push(line);
  }

  return { settled, tail: buf.join('\n') };
}

/**
 * If [text] begins with a fenced `devx-image` block (after optional leading whitespace),
 * parses its first item so live messages can keep a single persistent shader stage alive
 * without unmounting when generation finishes.
 */
export function extractLeadingDevxImage(text: string): {
  item: RawImageItem | null;
  unclosed: boolean;
  restText: string;
} {
  if (!text) return { item: null, unclosed: false, restText: text };
  const leading = text.match(/^\s*```devx-image\b/);
  if (!leading) return { item: null, unclosed: false, restText: text };
  const closed = text.match(/^\s*```devx-image[^\n]*\n([\s\S]*?)\n```(?:[ \t]*\r?\n)?/);
  if (!closed) {
    return { item: null, unclosed: true, restText: '' };
  }
  const data = safeParseBlockJson(closed[1]);
  if (!data) {
    return { item: null, unclosed: true, restText: text.slice(closed[0].length) };
  }
  const firstRaw = Array.isArray(data.images) ? data.images[0] : data;
  if (!firstRaw || typeof firstRaw !== 'object') {
    return { item: null, unclosed: false, restText: text };
  }
  const restText = text.slice(closed[0].length).replace(/^\n+/, '');
  return {
    item: {
      src: firstRaw.src,
      status: firstRaw.status,
      jobId: firstRaw.jobId,
      caption: firstRaw.caption,
      model: firstRaw.model,
      width: firstRaw.width,
      height: firstRaw.height,
      aspectRatio: firstRaw.aspectRatio,
      error: firstRaw.error,
    },
    unclosed: false,
    restText,
  };
}

/**
 * Prevents StreamingMarkdownView from stopping inside a closed `devx-image` or `devx-file` fence,
 * eliminating partial JSON placeholder flashes while streaming.
 */
function snapPastAtomicFence(text: string, idx: number): number {
  if (idx <= 0 || idx >= text.length) return idx;
  const openRe = /(?:^|\n)```(?:devx-image|devx-file)\b[^\n]*\n/g;
  openRe.lastIndex = Math.max(0, idx - 600);
  let m: RegExpExecArray | null;
  while ((m = openRe.exec(text)) !== null) {
    const start = m.index;
    if (start >= idx) break;
    const bodyStart = start + m[0].length;
    const closeIdx = text.indexOf('\n```', bodyStart);
    if (closeIdx < 0) break;
    let fenceEnd = closeIdx + 4;
    while (fenceEnd < text.length && (text[fenceEnd] === '\r' || text[fenceEnd] === '\n')) {
      fenceEnd += 1;
    }
    if (idx > start && idx < fenceEnd) {
      return fenceEnd;
    }
    openRe.lastIndex = fenceEnd;
  }
  return idx;
}

/**
 * Snaps character cursor cleanly after UTF-16 surrogate pairs so emoji/multibyte never slice mid-point.
 */
export function snapCodePoint(text: string, idx: number): number {
  if (idx <= 0) return 0;
  if (idx >= text.length) return text.length;
  const code = text.charCodeAt(idx - 1);
  if (code >= 0xd800 && code <= 0xdbff) return idx + 1;
  return idx;
}

const SettledMarkdownBlock = memo(function SettledMarkdownBlock({
  text,
  serif,
  onFormSubmit,
  onOpenFile,
}: MarkdownViewProps) {
  return (
    <div className="devx-md-settled-block">
      <MarkdownView text={text} serif={serif} onFormSubmit={onFormSubmit} onOpenFile={onOpenFile} />
    </div>
  );
});

/**
 * Renders markdown with completed paragraph blocks memoized separately from the active tail.
 */
export const BlockCachedMarkdownView = memo(function BlockCachedMarkdownView({
  text,
  serif = false,
  streaming = false,
  onFormSubmit,
}: MarkdownViewProps & { streaming?: boolean }) {
  const { settled, tail } = useMemo(
    () => (streaming ? splitCompletedMarkdownBlocks(text) : { settled: [], tail: text }),
    [streaming, text],
  );

  if (!streaming) {
    return <MarkdownView text={text} serif={serif} onFormSubmit={onFormSubmit} />;
  }

  return (
    <div className={`devx-md-stream${serif ? ' serif' : ''}`}>
      {settled.map((block, idx) => (
        <SettledMarkdownBlock key={idx} text={block} serif={serif} onFormSubmit={onFormSubmit} />
      ))}
      {tail && (
        <div className="devx-md-live-tail">
          <MarkdownView text={tail} serif={serif} onFormSubmit={onFormSubmit} />
        </div>
      )}
    </div>
  );
});

/**
 * Closes trailing unclosed inline code backticks or bold `**` delimiters on the
 * active streaming line (outside fenced code blocks) so raw markdown tokens
 * never flash or jump horizontally while streaming.
 */
export function stabilizeStreamingTail(text: string): string {
  if (!text) return text;

  const lines = text.split('\n');
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trimStart();
    if (!fence) {
      if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
        fence = trimmed.slice(0, 3);
      }
    } else if (trimmed.startsWith(fence)) {
      fence = null;
    }
  }
  if (fence) return text;

  const lastIdx = lines.length - 1;
  let last = lines[lastIdx];

  // Count non-escaped single backticks on the active line (skipping multi-backtick runs).
  let backtickCount = 0;
  let lastBacktickPos = -1;
  for (let i = 0; i < last.length; i++) {
    const ch = last[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === '`') {
      let runEnd = i;
      while (runEnd < last.length && last[runEnd] === '`') runEnd++;
      if (runEnd - i === 1) {
        backtickCount++;
        lastBacktickPos = i;
      }
      i = runEnd - 1;
    }
  }

  let closedBacktick = false;
  if (backtickCount % 2 === 1) {
    if (lastBacktickPos === last.length - 1) {
      last = last.slice(0, -1);
    } else {
      last = `${last}\``;
      closedBacktick = true;
    }
  }

  // Only balance `**` outside inline code spans on the active line.
  if (!closedBacktick) {
    let inInlineCode = false;
    let boldCount = 0;
    let lastBoldPos = -1;
    for (let i = 0; i < last.length; i++) {
      const ch = last[i];
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === '`') {
        let runEnd = i;
        while (runEnd < last.length && last[runEnd] === '`') runEnd++;
        if (runEnd - i === 1) inInlineCode = !inInlineCode;
        i = runEnd - 1;
        continue;
      }
      if (!inInlineCode && ch === '*' && last[i + 1] === '*') {
        boldCount++;
        lastBoldPos = i;
        i++;
      }
    }
    if (boldCount % 2 === 1) {
      const afterBold = last.slice(lastBoldPos + 2);
      if (afterBold.trim().length === 0) {
        last = last.slice(0, lastBoldPos);
      } else {
        last = `${last}**`;
      }
    }
  }

  if (last === lines[lastIdx]) return text;
  lines[lastIdx] = last;
  return lines.join('\n');
}

/**
 * Smooth adaptive streaming reveal matching Android RevealPace:
 * buffers incoming token jumps and paces text smoothly at native refresh rate
 * so words flow in naturally without flashing or remounting blocks.
 */
export const StreamingMarkdownView = memo(function StreamingMarkdownView({
  text,
  streaming,
  serif = true,
  onFormSubmit,
  onOpenFile,
}: MarkdownViewProps & { streaming: boolean }) {
  const targetRef = useRef(text);
  const streamingRef = useRef(streaming);
  const hasStreamedRef = useRef(streaming);
  const shownLenRef = useRef(streaming ? 0 : text.length);
  const speedRef = useRef(110);
  const lastGrowthRef = useRef(0);
  const prevLenRef = useRef(text.length);
  const [shownLen, setShownLen] = useState(streaming ? 0 : text.length);

  targetRef.current = text;
  streamingRef.current = streaming;
  if (streaming) {
    hasStreamedRef.current = true;
  }

  if (text.length !== prevLenRef.current) {
    if (text.length < shownLenRef.current) {
      shownLenRef.current = text.length;
    }
    if (text.length > prevLenRef.current) {
      lastGrowthRef.current = performance.now();
    }
    prevLenRef.current = text.length;
  }

  const active = streaming || shownLen < text.length;

  useEffect(() => {
    if (!active) {
      if (shownLenRef.current !== targetRef.current.length) {
        shownLenRef.current = targetRef.current.length;
        setShownLen(targetRef.current.length);
      }
      return;
    }

    let raf = 0;
    let lastTick = performance.now();

    const step = (now: number) => {
      const dt = Math.min(0.08, Math.max(0.004, (now - lastTick) / 1000));
      lastTick = now;

      const targetLen = targetRef.current.length;
      const cur = shownLenRef.current;

      if (cur < targetLen) {
        const behind = targetLen - cur;
        const growing = streamingRef.current && now - lastGrowthRef.current < 400;
        const lagSec = streamingRef.current ? (growing ? 0.28 : 0.16) : 0.12;
        const maxCps = streamingRef.current ? 3200 : 6400;
        const wanted = Math.min(maxCps, Math.max(75, behind / lagSec));
        speedRef.current += (wanted - speedRef.current) * (1 - Math.exp(-dt / 0.14));

        let next = Math.min(targetLen, Math.ceil(cur + speedRef.current * dt));
        next = snapPastAtomicFence(targetRef.current, next);
        if (next !== cur) {
          shownLenRef.current = next;
          setShownLen(next);
        }
      }

      if (streamingRef.current || shownLenRef.current < targetRef.current.length) {
        raf = window.requestAnimationFrame(step);
      }
    };

    raf = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(raf);
  }, [active]);

  const activeStreaming = active;
  const keepStreamTree = activeStreaming || hasStreamedRef.current;
  const visibleText = activeStreaming
    ? text.slice(0, snapCodePoint(text, Math.min(text.length, shownLen)))
    : text;

  const { settled, tail } = useMemo(
    () => (keepStreamTree ? splitCompletedMarkdownBlocks(visibleText) : { settled: [], tail: visibleText }),
    [keepStreamTree, visibleText],
  );

  const renderedTail = useMemo(
    () => (activeStreaming && (streaming || shownLen < text.length) ? stabilizeStreamingTail(tail) : tail),
    [activeStreaming, streaming, shownLen, text.length, tail],
  );

  if (!keepStreamTree) {
    return <MarkdownView text={text} serif={serif} onFormSubmit={onFormSubmit} onOpenFile={onOpenFile} />;
  }

  return (
    <div className={`devx-md-stream${serif ? ' serif' : ''}`}>
      {settled.map((block, idx) => (
        <SettledMarkdownBlock key={idx} text={block} serif={serif} onFormSubmit={onFormSubmit} onOpenFile={onOpenFile} />
      ))}
      {renderedTail && (
        <div className="devx-md-live-tail">
          <MarkdownView text={renderedTail} serif={serif} onFormSubmit={onFormSubmit} onOpenFile={onOpenFile} />
        </div>
      )}
    </div>
  );
});
