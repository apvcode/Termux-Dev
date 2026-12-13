import { useState } from 'react';
import { IconBrain, IconChevronRight } from '@tabler/icons-react';
import { tr, useAppLang } from '../i18n';

interface ReasoningBlockProps {
  text: string;
  sec?: string;
  streaming?: boolean;
}

export function ReasoningBlock({ text, sec, streaming = false }: ReasoningBlockProps) {
  const lang = useAppLang();
  const [open, setOpen] = useState(false);

  return (
    <div className={`devx-thought${open ? ' open' : ''}`}>
      <button
        type="button"
        className="devx-thought-toggle"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <IconChevronRight size={15} className={`devx-tool-chev${open ? ' rot' : ''}`} />
        <IconBrain size={15} />
        <span>{streaming ? tr(lang, 'Рассуждает…') : tr(lang, 'Рассуждения')}</span>
        {sec && <span className="devx-thought-sec">{sec}</span>}
        {streaming && <span className="devx-pulse-dot" />}
      </button>
      <div className={`devx-ag-collapse${open ? ' open' : ''}`}>
        <div className="devx-ag-collapse-inner">
          <pre className="devx-thought-body">{text}</pre>
        </div>
      </div>
    </div>
  );
}
