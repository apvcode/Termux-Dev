import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconArrowLeft, IconCheck, IconMinus, IconPlus, IconX } from '@tabler/icons-react';
import { tr, useAppLang } from '../../i18n';

export function AndroidSwitch({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`devx-switch ${checked ? 'on' : ''}`}
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) onChange(!checked);
      }}
    >
      <span className="devx-switch-thumb" />
    </button>
  );
}

export function PillButton({
  children,
  variant = 'primary',
  fullWidth = false,
  disabled,
  onClick,
  type = 'button',
  title,
  style,
}: {
  children: React.ReactNode;
  variant?: 'primary' | 'outline' | 'danger' | 'ghost';
  fullWidth?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  type?: 'button' | 'submit';
  title?: string;
  style?: React.CSSProperties;
}) {
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      title={title}
      style={style}
      className={`devx-pill-btn ${variant}${fullWidth ? ' full' : ''}`}
    >
      {children}
    </button>
  );
}

export function DevxField({
  label,
  value,
  onChange,
  placeholder,
  type = 'text',
  multiline = false,
  rows = 4,
  maxChars,
  readOnly = false,
  autoFocus = false,
  onKeyDown,
  rightAction,
}: {
  label?: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: 'text' | 'password';
  multiline?: boolean;
  rows?: number;
  maxChars?: number;
  readOnly?: boolean;
  autoFocus?: boolean;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement | HTMLTextAreaElement>;
  rightAction?: React.ReactNode;
}) {
  const showCount = typeof maxChars === 'number' && maxChars > 0 && value.length > maxChars * 0.7;
  const nearLimit = typeof maxChars === 'number' && value.length >= maxChars;

  return (
    <div className="devx-field">
      {label && <div className="devx-field-label">{label}</div>}
      <div className="devx-field-row">
        {multiline ? (
          <textarea
            className="devx-field-input devx-field-textarea"
            rows={rows}
            value={value}
            readOnly={readOnly}
            autoFocus={autoFocus}
            placeholder={placeholder}
            maxLength={maxChars}
            onChange={(e) => {
              const v = e.target.value;
              onChange(maxChars ? v.slice(0, maxChars) : v);
            }}
            onKeyDown={onKeyDown}
          />
        ) : (
          <input
            type={type}
            className="devx-field-input"
            value={value}
            readOnly={readOnly}
            autoFocus={autoFocus}
            placeholder={placeholder}
            maxLength={maxChars}
            onChange={(e) => {
              const v = e.target.value;
              onChange(maxChars ? v.slice(0, maxChars) : v);
            }}
            onKeyDown={onKeyDown}
          />
        )}
        {rightAction}
      </div>
      {showCount && (
        <div className={`devx-field-count${nearLimit ? ' limit' : ''}`}>
          {value.length} / {maxChars}
        </div>
      )}
    </div>
  );
}

export function SubScreenHeader({
  title,
  subtitle,
  onBack,
  isClose = false,
  backDisabled = false,
  right,
}: {
  title: string;
  subtitle?: string | null;
  onBack: () => void;
  isClose?: boolean;
  backDisabled?: boolean;
  right?: React.ReactNode;
}) {
  const lang = useAppLang();
  return (
    <div className="devx-subhead">
      <button
        type="button"
        className="devx-round-action"
        disabled={backDisabled}
        onClick={onBack}
        aria-label={isClose ? tr(lang, 'Закрыть') : tr(lang, 'Назад')}
        title={isClose ? tr(lang, 'Закрыть') : tr(lang, 'Назад')}
      >
        {isClose ? <IconX size={20} stroke={1.9} /> : <IconArrowLeft size={20} stroke={1.9} />}
      </button>
      <div className="devx-subhead-mid">
        <h2 className="devx-settings-page-title">{title}</h2>
        {subtitle && (
          <div key={subtitle} className="devx-subhead-sub">
            {subtitle}
          </div>
        )}
      </div>
      <div className="devx-subhead-right">{right}</div>
    </div>
  );
}

export function Stepper({
  value,
  min,
  max,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (next: number) => void;
}) {
  const lang = useAppLang();
  return (
    <div className="devx-stepper">
      <button
        type="button"
        className="devx-stepper-btn"
        disabled={value <= min}
        onClick={() => onChange(Math.max(min, value - 1))}
        aria-label={tr(lang, 'Уменьшить')}
      >
        <IconMinus size={16} stroke={2} />
      </button>
      <span className="devx-stepper-val">{value}</span>
      <button
        type="button"
        className="devx-stepper-btn"
        disabled={value >= max}
        onClick={() => onChange(Math.min(max, value + 1))}
        aria-label={tr(lang, 'Увеличить')}
      >
        <IconPlus size={16} stroke={2} />
      </button>
    </div>
  );
}

export function AndroidModal({
  open,
  title,
  onClose,
  children,
  width = 440,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  width?: number;
}) {
  const lang = useAppLang();
  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="devx-modal-backdrop devx-android-modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="devx-android-modal" style={{ width: `min(${width}px, 92vw)` }}>
        <div className="devx-android-modal-head">
          <div className="devx-android-modal-title">{title}</div>
          <button
            type="button"
            className="devx-icon-btn"
            onClick={onClose}
            aria-label={tr(lang, 'Закрыть')}
          >
            <IconX size={18} stroke={1.9} />
          </button>
        </div>
        <div className="devx-android-modal-body">{children}</div>
      </div>
    </div>
  );
}

export function ChoiceModal<T extends string>({
  open,
  title,
  options,
  selected,
  onSelect,
  onClose,
}: {
  open: boolean;
  title: string;
  options: Array<{ id: T; label: string; subtitle?: string }>;
  selected: T;
  onSelect: (id: T) => void;
  onClose: () => void;
}) {
  return (
    <AndroidModal open={open} title={title} onClose={onClose} width={400}>
      <div className="devx-choice-list">
        {options.map((opt) => {
          const isSel = opt.id === selected;
          return (
            <button
              key={opt.id}
              type="button"
              className={`devx-choice-row${isSel ? ' selected' : ''}`}
              onClick={() => {
                onSelect(opt.id);
                onClose();
              }}
            >
              <div className="devx-choice-text">
                <span>{opt.label}</span>
                {opt.subtitle && <span className="devx-session-meta">{opt.subtitle}</span>}
              </div>
              {isSel && <IconCheck size={18} stroke={2.2} />}
            </button>
          );
        })}
      </div>
    </AndroidModal>
  );
}

export function SettingsToast({
  message,
  kind = 'info',
  onClear,
}: {
  message: string | null;
  kind?: 'info' | 'error';
  onClear: () => void;
}) {
  const [visibleMsg, setVisibleMsg] = useState<string | null>(message);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (!message) {
      if (visibleMsg) {
        setLeaving(true);
        const t = window.setTimeout(() => {
          setVisibleMsg(null);
          setLeaving(false);
        }, 180);
        return () => window.clearTimeout(t);
      }
      return;
    }
    setLeaving(false);
    setVisibleMsg(message);
    const hideTimer = window.setTimeout(() => {
      onClear();
    }, 2600);
    return () => window.clearTimeout(hideTimer);
  }, [message]);

  if (!visibleMsg) return null;

  const toastEl = (
    <div
      className={`devx-toast ${kind}${leaving ? ' leaving' : ''}`}
      role="status"
      aria-live="polite"
      onClick={onClear}
    >
      <span>{visibleMsg}</span>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(toastEl, document.body) : toastEl;
}
