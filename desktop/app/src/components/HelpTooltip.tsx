import { type FocusEvent, type MouseEvent, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { tr, useAppLang } from '../i18n';

export interface HelpTooltipProps {
  text: string;
  title?: string;
  ariaLabel?: string;
}

const GAP = 14;
const EDGE = 12;

export function HelpTooltip({ text, title, ariaLabel }: HelpTooltipProps) {
  const lang = useAppLang();
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (!open || !popupRef.current) {
      setPos(null);
      return;
    }
    const rect = popupRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = anchor.x + GAP;
    if (left + rect.width > vw - EDGE) {
      left = anchor.x - rect.width - GAP;
    }
    left = Math.max(EDGE, Math.min(vw - rect.width - EDGE, left));

    let top = anchor.y - 10;
    if (top + rect.height > vh - EDGE) {
      top = anchor.y - rect.height - GAP;
    }
    top = Math.max(EDGE, Math.min(vh - rect.height - EDGE, top));

    setPos({ left, top });
  }, [open, anchor]);

  const handleMouseEnter = (e: MouseEvent<HTMLSpanElement>) => {
    setAnchor({ x: e.clientX, y: e.clientY });
    setOpen(true);
  };

  const handleMouseMove = (e: MouseEvent<HTMLSpanElement>) => {
    setAnchor({ x: e.clientX, y: e.clientY });
  };

  const handleMouseLeave = () => {
    setOpen(false);
  };

  const handleFocus = (e: FocusEvent<HTMLSpanElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setAnchor({ x: r.right, y: r.top + r.height / 2 });
    setOpen(true);
  };

  const handleBlur = () => {
    setOpen(false);
  };

  return (
    <>
      <span
        role="button"
        tabIndex={0}
        className="devx-help-tip-trigger"
        aria-label={ariaLabel || title || tr(lang, 'Подсказка')}
        onMouseEnter={handleMouseEnter}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onClick={(e) => {
          e.stopPropagation();
        }}
        onMouseDown={(e) => {
          e.stopPropagation();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') {
            e.stopPropagation();
            if (e.key === 'Escape') setOpen(false);
          }
        }}
      >
        ?
      </span>
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popupRef}
            role="tooltip"
            className="devx-help-tip-popup"
            style={{
              left: pos ? pos.left : anchor.x + GAP,
              top: pos ? pos.top : anchor.y - 10,
              visibility: pos ? 'visible' : 'hidden',
            }}
          >
            {title && <div className="devx-help-tip-title">{title}</div>}
            <div className="devx-help-tip-body">{text}</div>
          </div>,
          document.body,
        )}
    </>
  );
}
