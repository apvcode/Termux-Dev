import { useEffect, useState } from 'react';
import { IconAlertTriangle, IconCheck, IconHelp, IconListCheck, IconX } from '@tabler/icons-react';
import { FileTypeIcon } from '../../components/FileTypeIcon';
import { MarkdownView } from '../../components/MarkdownView';
import type { AskEvent, PermEvent, PlanEvent } from '../../stores/agentStore';
import { tr, useAppLang } from '../../i18n';

export function PermCard({
  perm,
  onAnswer,
}: {
  perm: PermEvent;
  onAnswer: (id: string, answer: 'allow' | 'session' | 'always' | 'deny') => void;
}) {
  const lang = useAppLang();
  const [secsLeft, setSecsLeft] = useState<number | null>(() =>
    perm.deadline ? Math.max(0, Math.ceil((perm.deadline - Date.now()) / 1000)) : null,
  );

  useEffect(() => {
    if (!perm.deadline) {
      setSecsLeft(null);
      return;
    }
    const tick = () => setSecsLeft(Math.max(0, Math.ceil((perm.deadline! - Date.now()) / 1000)));
    tick();
    const t = window.setInterval(tick, 1000);
    return () => window.clearInterval(t);
  }, [perm.id, perm.deadline]);

  return (
    <div className={`devx-action-card devx-ag-card-in ${perm.danger ? 'danger' : ''}`}>
      <div className="devx-action-head">
        <span className="devx-action-title">
          <IconAlertTriangle size={17} style={{ color: perm.danger ? 'var(--devx-danger)' : 'var(--devx-warning)' }} />
          <span>{perm.title}</span>
        </span>
        {secsLeft !== null && <span className="devx-badge">{tr(lang, '{0} с', secsLeft)}</span>}
      </div>

      {perm.lines.length > 0 && <pre className="devx-tool-pre">{perm.lines.join('\n')}</pre>}

      {perm.notes.length > 0 && (
        <ul className="devx-action-notes">
          {perm.notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}

      <div className="devx-action-buttons">
        <button type="button" className="devx-btn primary" onClick={() => onAnswer(perm.id, 'allow')}>
          <IconCheck size={15} />
          {tr(lang, 'Разрешить')} </button>
        {perm.offer?.session && (
          <button type="button" className="devx-btn" onClick={() => onAnswer(perm.id, 'session')}>
            {tr(lang, 'На сессию')} </button>
        )}
        {perm.offer?.always && (
          <button type="button" className="devx-btn" onClick={() => onAnswer(perm.id, 'always')}>
            {tr(lang, 'Всегда')} </button>
        )}
        <button type="button" className="devx-btn danger" onClick={() => onAnswer(perm.id, 'deny')}>
          <IconX size={15} />
          {tr(lang, 'Отклонить')} </button>
      </div>
    </div>
  );
}

export function PlanCard({
  plan,
  onDecide,
}: {
  plan: PlanEvent;
  onDecide: (id: string, choice: 'go' | 'compact' | 'edit', note?: string) => void;
}) {
  const lang = useAppLang();
  const [note, setNote] = useState('');
  useEffect(() => {
    setNote('');
  }, [plan.id]);
  const trimmedNote = note.trim();
  return (
    <div className="devx-action-card plan devx-ag-plan-card devx-ag-card-in">
      <div className="devx-action-head">
        <span className="devx-action-title">
          <IconListCheck size={17} style={{ color: 'var(--devx-text)' }} />
          <span>{plan.title || tr(lang, 'План готов к утверждению')}</span>
        </span>
        <span className="devx-ag-plan-status">{tr(lang, 'Ожидает подтверждения')}</span>
      </div>

      {plan.summary && (
        <div className="devx-plan-summary devx-ag-plan-md">
          <MarkdownView text={plan.summary} serif={false} />
        </div>
      )}

      {plan.files.length > 0 && (
        <div className="devx-plan-section">
          <div className="devx-tool-label">{tr(lang, 'Файлы')}</div>
          <div className="devx-plan-files">
            {plan.files.map((f, i) => (
              <span key={i} className="devx-file-chip devx-ag-plan-file">
                <FileTypeIcon name={f} size={14} strokeWidth={1.8} />
                <span>{f}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {plan.steps.length > 0 && (
        <div className="devx-plan-section">
          <div className="devx-tool-label">{tr(lang, 'Шаги')}</div>
          <ol className="devx-plan-steps">
            {plan.steps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
        </div>
      )}

      <input
        type="text"
        className="devx-input"
        placeholder={tr(lang, 'Комментарий или правки (необязательно)…')}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />

      <div className="devx-action-buttons">
        <button type="button" className="devx-btn primary" onClick={() => onDecide(plan.id, 'go', trimmedNote || undefined)}>
          <IconCheck size={15} />
          <span>{tr(lang, 'Подтвердить и выполнить')}</span>
        </button>
        <button type="button" className="devx-btn" onClick={() => onDecide(plan.id, 'compact', trimmedNote || undefined)}>
          {tr(lang, 'Сжать и выполнить')}
        </button>
        <button type="button" className="devx-btn" onClick={() => onDecide(plan.id, 'edit', trimmedNote || undefined)}>
          {tr(lang, 'Внести правки')}
        </button>
      </div>
    </div>
  );
}

export function AskCard({
  ask,
  onAnswer,
}: {
  ask: AskEvent;
  onAnswer: (id: string, answers: Array<string | null>) => void;
}) {
  const lang = useAppLang();
  const [selectedOptions, setSelectedOptions] = useState<Array<string[]>>(() =>
    ask.questions.map(() => []),
  );
  const [customAnswers, setCustomAnswers] = useState<Array<string>>(() =>
    ask.questions.map(() => ''),
  );

  useEffect(() => {
    setSelectedOptions(ask.questions.map(() => []));
    setCustomAnswers(ask.questions.map(() => ''));
  }, [ask.id, ask.questions]);

  const selectOptionAt = (idx: number, opt: string, multi: boolean) => {
    setSelectedOptions((prev) =>
      prev.map((cur, i) => {
        if (i !== idx) return cur;
        if (multi) {
          return cur.includes(opt) ? cur.filter((x) => x !== opt) : [...cur, opt];
        }
        return cur.length === 1 && cur[0] === opt ? [] : [opt];
      }),
    );
    if (!multi) {
      setCustomAnswers((prev) => prev.map((v, i) => (i === idx ? '' : v)));
    }
  };

  const setCustomAt = (idx: number, val: string, multi: boolean) => {
    setCustomAnswers((prev) => prev.map((v, i) => (i === idx ? val : v)));
    if (!multi && val.length > 0) {
      setSelectedOptions((prev) => prev.map((v, i) => (i === idx ? [] : v)));
    }
  };

  return (
    <div className="devx-action-card devx-ag-card-in">
      <div className="devx-action-head">
        <span className="devx-action-title">
          <IconHelp size={17} style={{ color: 'var(--devx-accent)' }} />
          <span>{tr(lang, 'Вопросы агента')}</span>
        </span>
      </div>

      <div className="devx-ask-list">
        {ask.questions.map((q, idx) => (
          <div key={idx} className="devx-ask-item">
            <div className="devx-ask-q">{q.question}</div>
            {q.options?.length > 0 && (
              <div className="devx-ask-opts">
                {q.options.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    className={`devx-opt-chip ${(selectedOptions[idx] ?? []).includes(opt) ? 'selected' : ''}`}
                    onClick={() => selectOptionAt(idx, opt, Boolean(q.multi))}
                  >
                    {opt}
                  </button>
                ))}
              </div>
            )}
            {(q.allowCustom !== false || !q.options?.length) && (
              <input
                type="text"
                className="devx-input"
                placeholder={tr(lang, 'Свой ответ (необязательно)…')}
                value={customAnswers[idx] ?? ''}
                onChange={(e) => setCustomAt(idx, e.target.value, Boolean(q.multi))}
              />
            )}
          </div>
        ))}
      </div>

      <div className="devx-action-buttons">
        <button
          type="button"
          className="devx-btn primary"
          onClick={() =>
            onAnswer(
              ask.id,
              ask.questions.map((q, idx) => {
                const custom = (customAnswers[idx] ?? '').trim();
                const chosen = selectedOptions[idx] ?? [];
                if (q.multi) {
                  const parts = [...chosen, ...(custom ? [custom] : [])];
                  return parts.length > 0 ? parts.join(', ') : null;
                }
                return custom || chosen[0] || null;
              }),
            )
          }
        >
          {tr(lang, 'Отправить ответы')} </button>
        <button
          type="button"
          className="devx-btn"
          onClick={() => onAnswer(ask.id, ask.questions.map(() => null))}
        >
          {tr(lang, 'Пропустить')} </button>
      </div>
    </div>
  );
}
