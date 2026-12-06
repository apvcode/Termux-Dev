import { isValidElement, memo, useEffect, useId, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { IconCheck, IconCode, IconCopy, IconGraph, IconSend } from '@tabler/icons-react';
import { tr, useAppLang } from '../i18n';

const REMARK_PLUGINS = [remarkGfm];

interface MarkdownViewProps {
  text: string;
  serif?: boolean;
  onFormSubmit?: (formattedAnswer: string) => void;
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
          <button type="submit" className="devx-btn-primary" disabled={submitted}>
            {submitted ? (
              <>
                <IconCheck size={15} />
                <span>{tr(lang, 'Отправлено')}</span>
              </>
            ) : (
              <>
                <IconSend size={15} />
                <span>{spec.submitLabel || tr(lang, 'Отправить')}</span>
              </>
            )}
          </button>
        </div>
      )}
    </form>
  );
}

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
  const [copied, setCopied] = useState(false);
  const raw = String(children ?? '').replace(/\n$/, '');
  const lang = className?.replace(/^language-/, '').toLowerCase() ?? '';
  const isBlock = Boolean(className) || raw.includes('\n') || Boolean(isBlockHint);

  if (!isBlock) {
    return <code className="devx-inline-code">{children}</code>;
  }

  if (lang === 'mermaid') {
    return <MermaidBlock code={raw} />;
  }

  if (lang === 'devx-form' || lang === 'form') {
    return <InlineFormBlock raw={raw} onFormSubmit={onFormSubmit} />;
  }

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
        <button type="button" className="devx-copy-btn" onClick={copy} title={tr(_appLang, 'Копировать')}>
          {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
          <span>{copied ? tr(_appLang, 'Скопировано') : tr(_appLang, 'Копировать')}</span>
        </button>
      </div>
      <pre className="devx-code-pre">
        <code>{raw}</code>
      </pre>
    </div>
  );
}

export const MarkdownView = memo(function MarkdownView({
  text,
  serif = false,
  onFormSubmit,
}: MarkdownViewProps) {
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
      a(props: any) {
        return (
          <a {...props} target="_blank" rel="noreferrer noopener">
            {props.children}
          </a>
        );
      },
    }),
    [onFormSubmit],
  );

  return (
    <div className={`devx-md ${serif ? 'devx-md-serif' : ''}`}>
      <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
