import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { IconCheck, IconCopy } from '@tabler/icons-react';

interface MarkdownViewProps {
  text: string;
  serif?: boolean;
}

function CodeBlock({ className, children }: { className?: string; children?: React.ReactNode }) {
  const [copied, setCopied] = useState(false);
  const raw = String(children ?? '').replace(/\n$/, '');
  const lang = className?.replace(/^language-/, '') ?? '';
  const isBlock = Boolean(className) || raw.includes('\n');

  if (!isBlock) {
    return <code className="devx-inline-code">{children}</code>;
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
        <button type="button" className="devx-copy-btn" onClick={copy} title="Копировать">
          {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
          <span>{copied ? 'Скопировано' : 'Копировать'}</span>
        </button>
      </div>
      <pre className="devx-code-pre">
        <code>{raw}</code>
      </pre>
    </div>
  );
}

export function MarkdownView({ text, serif = false }: MarkdownViewProps) {
  return (
    <div className={`devx-md ${serif ? 'devx-md-serif' : ''}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          code(props) {
            return <CodeBlock className={props.className}>{props.children}</CodeBlock>;
          },
          a(props) {
            return (
              <a {...props} target="_blank" rel="noreferrer noopener">
                {props.children}
              </a>
            );
          },
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
