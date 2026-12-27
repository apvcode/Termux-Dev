import { memo, type ReactNode, useEffect, useState } from 'react';

interface SmoothCollapseProps {
  open: boolean;
  spaced?: boolean;
  className?: string;
  innerClassName?: string;
  collapseClassName?: string;
  exitMs?: number;
  children: ReactNode;
}

/**
 * Lazy-mounting CSS grid accordion: mounts children only while opening/open and
 * unmounts them after the close transition finishes so collapsed accordions
 * contribute zero hidden DOM nodes, zero layout work, and zero canvas loops.
 */
export const SmoothCollapse = memo(function SmoothCollapse({
  open,
  spaced = false,
  className = '',
  innerClassName = 'devx-ag-collapse-inner',
  collapseClassName = 'devx-ag-collapse',
  exitMs = 310,
  children,
}: SmoothCollapseProps) {
  const [mounted, setMounted] = useState(open);
  const [visualOpen, setVisualOpen] = useState(open);

  useEffect(() => {
    let raf1 = 0;
    let raf2 = 0;
    let timer = 0;

    if (open) {
      setMounted(true);
      raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          setVisualOpen(true);
        });
      });
    } else {
      setVisualOpen(false);
      timer = window.setTimeout(() => {
        setMounted(false);
      }, exitMs);
    }

    return () => {
      if (raf1) window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
      if (timer) window.clearTimeout(timer);
    };
  }, [open, exitMs]);

  const cls = [
    collapseClassName,
    spaced ? 'spaced' : '',
    visualOpen ? 'open' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={cls}>
      <div className={innerClassName}>{mounted ? children : null}</div>
    </div>
  );
});
