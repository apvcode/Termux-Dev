import { useEffect, useId, useRef, useState } from 'react';
import { IconMessageOff } from '@tabler/icons-react';
import { tr, useAppLang } from '../i18n';

export interface ConfirmDeleteTarget {
  ids: string[];
  title?: string;
  permanent?: boolean;
}

export interface ConfirmDeleteModalProps {
  target: ConfirmDeleteTarget | null;
  onCancel: () => void;
  onConfirm: (ids: string[]) => void;
}

const LEAVE_MS = 180;

/**
 * Android-style animated confirmation dialog before moving one or more chats to Trash.
 */
export function ConfirmDeleteModal({ target, onCancel, onConfirm }: ConfirmDeleteModalProps) {
  const lang = useAppLang();
  const titleId = useId();
  const descId = useId();
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const leaveTimerRef = useRef<number | null>(null);

  const [rendered, setRendered] = useState<ConfirmDeleteTarget | null>(target);
  const [phase, setPhase] = useState<'in' | 'out'>('in');

  useEffect(() => {
    if (leaveTimerRef.current !== null) {
      window.clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }

    if (target && target.ids.length > 0) {
      setRendered(target);
      setPhase('in');
      const raf = window.requestAnimationFrame(() => cancelRef.current?.focus());
      return () => window.cancelAnimationFrame(raf);
    }

    if (rendered) {
      const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
      if (reduceMotion) {
        setRendered(null);
        return;
      }
      setPhase('out');
      leaveTimerRef.current = window.setTimeout(() => {
        leaveTimerRef.current = null;
        setRendered(null);
      }, LEAVE_MS);
    }
    return undefined;
  }, [target, rendered]);

  useEffect(() => {
    if (!rendered || phase !== 'in') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onCancel, phase, rendered]);

  if (!rendered) return null;

  const count = rendered.ids.length;
  const isMulti = count > 1;
  const heading = isMulti ? tr(lang, 'Удалить чаты?') : tr(lang, 'Удалить чат?');
  const body = rendered.permanent
    ? isMulti
      ? tr(lang, 'Выбранные чаты ({0}) будут удалены навсегда. Отменить нельзя.').replace('{0}', String(count))
      : rendered.title?.trim()
        ? `${rendered.title.trim()} — ${tr(lang, 'будет удалён навсегда.')}`
        : tr(lang, 'Чат будет удалён навсегда.')
    : isMulti
      ? tr(lang, 'Чатов уйдёт в корзину: {0}. Их можно вернуть оттуда в течение 30 дней.').replace(
          '{0}',
          String(count),
        )
      : rendered.title?.trim() || tr(lang, 'Новый чат');

  return (
    <div
      className="devx-modal-backdrop devx-delete-backdrop"
      data-phase={phase}
      onClick={() => {
        if (phase === 'in') onCancel();
      }}
    >
      <div
        className="devx-delete-dialog"
        data-phase={phase}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="devx-delete-icon-wrap" aria-hidden="true">
          <div className="devx-delete-icon-halo" />
          <IconMessageOff size={32} stroke={1.8} />
        </div>

        <h2 id={titleId} className="devx-delete-title">
          {heading}
        </h2>

        <p id={descId} className="devx-delete-body">
          {body}
        </p>

        <div className="devx-delete-actions">
          <button
            ref={cancelRef}
            type="button"
            className="devx-delete-btn devx-delete-btn-cancel"
            onClick={onCancel}
            disabled={phase !== 'in'}
          >
            {tr(lang, 'Отмена')}
          </button>
          <button
            type="button"
            className="devx-delete-btn devx-delete-btn-danger"
            onClick={() => onConfirm(rendered.ids)}
            disabled={phase !== 'in'}
          >
            {tr(lang, 'Удалить')}
          </button>
        </div>
      </div>
    </div>
  );
}
