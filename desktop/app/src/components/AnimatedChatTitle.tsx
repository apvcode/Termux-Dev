import { memo, useEffect, useMemo, useRef, useState } from 'react';

interface AnimatedChatTitleProps {
  title: string;
  naming?: boolean;
  className?: string;
}

/**
 * Animated chat title matching devx-android's AnimatedChatTitle:
 * - While naming=true: gentle horizontal light wave across visible letters (WebKitGTK-safe).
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
  const shownRef = useRef(title);
  const sawNamingRef = useRef(naming);

  useEffect(() => {
    if (naming) sawNamingRef.current = true;
  }, [naming]);

  useEffect(() => {
    if (title === shownRef.current) return;
    shownRef.current = title;
    setShown(title);

    if (!sawNamingRef.current) {
      setReveal(1);
      return;
    }

    setReveal(0.08);
    const charsCount = Array.from(title).length;
    const duration = Math.min(1500, Math.max(520, charsCount * 42));
    const start = performance.now();
    let raf = 0;

    const tick = (now: number) => {
      const p = Math.min(1, 0.08 + ((now - start) / duration) * 0.92);
      setReveal(p);
      if (p < 1) {
        raf = window.requestAnimationFrame(tick);
      } else {
        sawNamingRef.current = false;
      }
    };
    raf = window.requestAnimationFrame(tick);
    const safety = window.setTimeout(() => {
      setReveal(1);
      sawNamingRef.current = false;
    }, duration + 150);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(safety);
    };
  }, [title]);

  useEffect(() => {
    if (!naming && sawNamingRef.current && title === shownRef.current) {
      const id = window.setTimeout(() => {
        if (!naming && title === shownRef.current) sawNamingRef.current = false;
      }, 900);
      return () => window.clearTimeout(id);
    }
  }, [naming, title]);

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

  if (naming) {
    return (
      <span className={`${className} naming`} aria-label={shown}>
        {chars.map((ch, i) => (
          <span
            key={i}
            className="devx-title-wave-ch"
            style={{ animationDelay: `${Math.min(i * 45, 700)}ms` }}
          >
            {ch}
          </span>
        ))}
      </span>
    );
  }

  return <span className={className}>{shown}</span>;
});
