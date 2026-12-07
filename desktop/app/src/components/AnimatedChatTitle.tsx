import { memo, useEffect, useMemo, useRef, useState } from 'react';

interface AnimatedChatTitleProps {
  title: string;
  naming?: boolean;
  className?: string;
}

/**
 * Animated chat title matching devx-android's AnimatedChatTitle:
 * - While naming=true: gentle 1.5s horizontal shimmer sweep across the placeholder title.
 * - When the generated title arrives: letter-by-letter reveal with a 5-char soft alpha front.
 * - Manual renames without naming=true update immediately without animation.
 */
export const AnimatedChatTitle = memo(function AnimatedChatTitle({
  title,
  naming = false,
  className = 'devx-chat-row-title',
}: AnimatedChatTitleProps) {
  const [shown, setShown] = useState(title);
  const [reveal, setReveal] = useState(1);
  const sawNamingRef = useRef(naming);

  useEffect(() => {
    if (naming) sawNamingRef.current = true;
  }, [naming]);

  useEffect(() => {
    if (title === shown) return;
    if (!sawNamingRef.current) {
      setShown(title);
      setReveal(1);
      return;
    }

    setShown(title);
    setReveal(0);
    const charsCount = Array.from(title).length;
    const duration = Math.min(1500, Math.max(520, charsCount * 42));
    const start = performance.now();
    let raf = 0;

    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      setReveal(p);
      if (p < 1) {
        raf = window.requestAnimationFrame(tick);
      } else {
        sawNamingRef.current = false;
      }
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [title, shown]);

  useEffect(() => {
    if (!naming && sawNamingRef.current && title === shown) {
      const id = window.setTimeout(() => {
        if (!naming && title === shown) sawNamingRef.current = false;
      }, 900);
      return () => window.clearTimeout(id);
    }
  }, [naming, title, shown]);

  const chars = useMemo(() => Array.from(shown), [shown]);

  if (reveal < 1) {
    const front = reveal * (chars.length + 5);
    return (
      <span className={className} aria-label={shown}>
        {chars.map((ch, i) => {
          const alpha = Math.max(0, Math.min(1, (front - i) / 5));
          return (
            <span key={i} style={{ opacity: alpha }}>
              {ch}
            </span>
          );
        })}
      </span>
    );
  }

  return (
    <span className={`${className}${naming ? ' naming' : ''}`}>
      {shown}
    </span>
  );
});
