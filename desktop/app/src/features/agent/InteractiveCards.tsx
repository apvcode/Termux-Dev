import { useEffect, useState } from 'react';
import { IconAlertTriangle, IconCheck, IconFileCode, IconHelp, IconListCheck, IconX } from '@tabler/icons-react';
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
    <div className={`devx-action-card ${perm.danger ? 'danger' : ''}`}>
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
  onDecide: (id: string, choice: 'go' | 'compact' | 'edit') => void;
}) {
  const lang = useAppLang();
  return (
    <div className="devx-action-card plan">
      <div className="devx-action-head">
        <span className="devx-action-title">
          <IconListCheck size={17} style={{ color: 'var(--devx-accent)' }} />
          <span>{tr(lang, 'План готов к утверждению')}</span>
        </span>
      </div>

      {plan.summary && <div className="devx-plan-summary">{plan.summary}</div>}

      {plan.files.length > 0 && (
        <div className="devx-plan-section">
          <div className="devx-tool-label">{tr(lang, 'Файлы')}</div>
          <div className="devx-plan-files">
            {plan.files.map((f, i) => (
              <span key={i} className="devx-file-chip">
                <IconFileCode size={13} />
                {f}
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

      <div className="devx-action-buttons">
        <button type="button" className="devx-btn primary" onClick={() => onDecide(plan.id, 'go')}>
          {tr(lang, 'Выполнить')} </button>
        <button type="button" className="devx-btn" onClick={() => onDecide(plan.id, 'compact')}>
          {tr(lang, 'Сжать и выполнить')} </button>
        <button type="button" className="devx-btn" onClick={() => onDecide(plan.id, 'edit')}>
          {tr(lang, 'Править')} </button>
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
  const [answers, setAnswers] = useState<Array<string>>(() => ask.questions.map(() => ''));

  useEffect(() => {
    setAnswers(ask.questions.map(() => ''));
  }, [ask.id, ask.questions]);

  const setAt = (idx: number, val: string) => {
    setAnswers((prev) => prev.map((v, i) => (i === idx ? val : v)));
  };

  return (
    <div className="devx-action-card">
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
                    className={`devx-opt-chip ${answers[idx] === opt ? 'selected' : ''}`}
                    onClick={() => setAt(idx, answers[idx] === opt ? '' : opt)}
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
                value={answers[idx] ?? ''}
                onChange={(e) => setAt(idx, e.target.value)}
              />
            )}
          </div>
        ))}
      </div>

      <div className="devx-action-buttons">
        <button
          type="button"
          className="devx-btn primary"
          onClick={() => onAnswer(ask.id, answers.map((a) => (a.trim() ? a.trim() : null)))}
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
