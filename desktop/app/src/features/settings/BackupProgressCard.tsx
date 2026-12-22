import { useEffect, useMemo, useRef, useState } from 'react';
import { tr, useAppLang } from '../../i18n';

export type BackupProgressMode = 'export' | 'inspect' | 'restore';

export interface BackupProgressState {
  mode: BackupProgressMode;
  phase: 'inspect' | 'pack' | 'unpack' | 'secrets' | 'apply' | 'done' | string;
  doneFiles: number;
  totalFiles: number;
  doneBytes: number;
  totalBytes: number;
}

function formatMb(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb < 10 ? mb.toFixed(1) : Math.round(mb).toString();
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number): { x: number; y: number } {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArc(cx: number, cy: number, r: number, startAngle: number, sweepAngle: number): string {
  const clampedSweep = Math.max(0.5, Math.min(359.9, sweepAngle));
  const start = polarToCartesian(cx, cy, r, startAngle + clampedSweep);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArc = clampedSweep <= 180 ? '0' : '1';
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 0 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

/**
 * 1:1 port of Android's BackupProgressCard + BackupMetricTile (DataScreen.kt).
 */
export function BackupProgressCard({
  progress,
  mode,
  startedAt,
}: {
  progress: BackupProgressState | null;
  mode: BackupProgressMode;
  startedAt: number;
}) {
  const lang = useAppLang();
  const phase = progress?.phase ?? (mode === 'inspect' ? 'inspect' : mode === 'export' ? 'pack' : 'unpack');
  const doneFiles = progress?.doneFiles ?? 0;
  const totalFiles = progress?.totalFiles ?? 0;
  const doneBytes = progress?.doneBytes ?? 0;
  const totalBytes = progress?.totalBytes ?? 0;

  const rawFraction = useMemo(() => {
    if (phase === 'done') return 1;
    if (phase === 'apply' && totalFiles > 0) {
      return 0.85 + 0.15 * Math.min(1, Math.max(0, doneFiles / totalFiles));
    }
    if (phase === 'secrets') {
      return mode === 'restore' ? 0.85 : 0.96;
    }
    if (totalBytes > 0 && mode !== 'restore') {
      return Math.min(1, Math.max(0, doneBytes / totalBytes));
    }
    if (totalBytes > 0 && mode === 'restore') {
      return 0.82 * Math.min(1, Math.max(0, doneBytes / totalBytes));
    }
    return -1;
  }, [phase, mode, doneFiles, totalFiles, doneBytes, totalBytes]);

  // Smooth 220ms tween matching Compose animateFloatAsState(tween(220))
  const [animFraction, setAnimFraction] = useState(rawFraction < 0 ? 0 : rawFraction);
  const animRef = useRef(animFraction);
  useEffect(() => {
    if (rawFraction < 0) return;
    const from = animRef.current;
    const to = rawFraction;
    if (Math.abs(to - from) < 0.001) {
      animRef.current = to;
      setAnimFraction(to);
      return;
    }
    const start = performance.now();
    const duration = 220;
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      // FastOutSlowIn cubic-bezier approximation
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const val = from + (to - from) * eased;
      animRef.current = val;
      setAnimFraction(val);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [rawFraction]);

  // Continuous 1600ms linear orbit angle matching rememberInfiniteTransition
  const [orbitAngle, setOrbitAngle] = useState(0);
  useEffect(() => {
    let raf = 0;
    const origin = performance.now();
    const tick = (now: number) => {
      const deg = (((now - origin) % 1600) / 1600) * 360;
      setOrbitAngle(deg);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const elapsedSec = Math.max(0.1, (Date.now() - startedAt) / 1000);
  const speedMb = doneBytes > 0 ? doneBytes / (1024 * 1024) / elapsedSec : 0;
  const etaSec =
    rawFraction >= 0.03 && rawFraction <= 0.98
      ? Math.max(1, Math.round((elapsedSec * (1 - rawFraction)) / rawFraction))
      : null;

  const phaseLabel =
    phase === 'inspect'
      ? tr(lang, 'Сканирование архива')
      : phase === 'pack'
        ? tr(lang, 'Упаковка файлов')
        : phase === 'unpack'
          ? tr(lang, 'Распаковка архива')
          : phase === 'secrets'
            ? mode === 'export'
              ? tr(lang, 'Шифрование ключей')
              : tr(lang, 'Расшифровка ключей')
            : phase === 'apply'
              ? tr(lang, 'Перенос данных')
              : phase === 'done'
                ? mode === 'export'
                  ? tr(lang, 'Копия готова!')
                  : tr(lang, 'Готово! Перезапуск…')
                : tr(lang, 'Обработка…');

  const stageNames =
    mode === 'export'
      ? [tr(lang, 'Файлы'), tr(lang, 'Ключи'), tr(lang, 'Готово')]
      : [tr(lang, 'Архив'), tr(lang, 'Ключи'), tr(lang, 'Запись')];

  const activeStage = phase === 'secrets' ? 1 : phase === 'apply' || phase === 'done' ? 2 : 0;

  const sizeValue =
    totalBytes > 0
      ? `${formatMb(doneBytes)} ${tr(lang, 'МБ')} / ${formatMb(totalBytes)} ${tr(lang, 'МБ')}`
      : `${formatMb(doneBytes)} ${tr(lang, 'МБ')}`;
  const speedValue = speedMb >= 0.1 ? `${speedMb.toFixed(1)} ${tr(lang, 'МБ/с')}` : '—';
  const filesValue = totalFiles > 0 ? `${doneFiles} / ${totalFiles}` : `${doneFiles}`;
  const etaValue =
    etaSec !== null ? `~${etaSec} ${tr(lang, 'сек')}` : mode === 'inspect' ? tr(lang, 'Проверка') : '…';

  const footerHint =
    mode === 'inspect'
      ? tr(lang, 'Проверка целостности архива…')
      : mode === 'export'
        ? tr(lang, 'Не закрывайте приложение до сохранения')
        : tr(lang, 'После завершения приложение перезапустится');

  const centerText = rawFraction < 0 ? '•••' : `${Math.round(animFraction * 100)}%`;
  const sweepDeg = Math.min(360, Math.max(4, animFraction * 360));
  const r = 42.5;
  const cx = 46;
  const cy = 46;

  return (
    <div
      style={{
        borderRadius: 20,
        background: 'var(--devx-card-inner, #111111)',
        border: '1px solid var(--devx-outline, #3a3a3a)',
        padding: 16,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 14,
      }}
    >
      {/* 92x92 Ring Canvas */}
      <div style={{ position: 'relative', width: 92, height: 92 }}>
        <svg width="92" height="92" viewBox="0 0 92 92" style={{ display: 'block' }}>
          {/* Track */}
          <circle
            cx={cx}
            cy={cy}
            r={r}
            fill="none"
            stroke="var(--devx-outline, #3a3a3a)"
            strokeWidth="7"
          />
          {rawFraction < 0 ? (
            /* Indeterminate arc: 110° rotating */
            <path
              d={describeArc(cx, cy, r, orbitAngle, 110)}
              fill="none"
              stroke="var(--devx-accent, #ffffff)"
              strokeWidth="7"
              strokeLinecap="round"
            />
          ) : (
            <>
              {/* Determinate arc */}
              {sweepDeg >= 359.5 ? (
                <circle
                  cx={cx}
                  cy={cy}
                  r={r}
                  fill="none"
                  stroke="var(--devx-accent, #ffffff)"
                  strokeWidth="7"
                />
              ) : (
                <path
                  d={describeArc(cx, cy, r, 0, sweepDeg)}
                  fill="none"
                  stroke="var(--devx-accent, #ffffff)"
                  strokeWidth="7"
                  strokeLinecap="round"
                />
              )}
              {/* Orbit shimmer arc: 48° at 28% alpha */}
              <path
                d={describeArc(cx, cy, r, orbitAngle, 48)}
                fill="none"
                stroke="var(--devx-accent, #ffffff)"
                strokeOpacity="0.28"
                strokeWidth="3"
                strokeLinecap="round"
              />
            </>
          )}
        </svg>
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 20,
            fontWeight: 600,
            fontVariantNumeric: 'tabular-nums',
            color: 'var(--devx-text-primary, #f2f2f2)',
            userSelect: 'none',
          }}
        >
          {centerText}
        </div>
      </div>

      {/* Phase Status Label */}
      <div
        style={{
          fontSize: 16,
          fontWeight: 500,
          color: 'var(--devx-text-primary, #f2f2f2)',
          textAlign: 'center',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          maxWidth: '100%',
        }}
      >
        {phaseLabel}
      </div>

      {/* 3-Stage Pill Bar */}
      {mode !== 'inspect' && (
        <div style={{ display: 'flex', width: '100%', gap: 6 }}>
          {stageNames.map((label, idx) => {
            const reached = idx <= activeStage;
            const current = idx === activeStage;
            return (
              <div
                key={label}
                style={{
                  flex: 1,
                  borderRadius: 10,
                  padding: '6px 4px',
                  textAlign: 'center',
                  fontSize: 11.5,
                  fontWeight: current ? 500 : 400,
                  color: reached ? 'var(--devx-text-primary, #f2f2f2)' : 'var(--devx-text-secondary, #9a9a9a)',
                  background: current
                    ? 'color-mix(in srgb, var(--devx-accent, #ffffff) 16%, transparent)'
                    : 'var(--devx-card, #2a2a2a)',
                  border: `1px solid ${
                    reached
                      ? 'color-mix(in srgb, var(--devx-accent, #ffffff) 55%, transparent)'
                      : 'var(--devx-outline, #3a3a3a)'
                  }`,
                  transition: 'background 180ms ease, border-color 180ms ease, color 180ms ease',
                }}
              >
                {label}
              </div>
            );
          })}
        </div>
      )}

      {/* 2x2 Telemetry Tiles */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: 8,
          width: '100%',
        }}
      >
        <BackupMetricTile label={tr(lang, 'Объём')} value={sizeValue} />
        <BackupMetricTile label={tr(lang, 'Скорость')} value={speedValue} />
        <BackupMetricTile label={tr(lang, 'Файлы')} value={filesValue} />
        <BackupMetricTile label={tr(lang, 'Осталось')} value={etaValue} />
      </div>

      {/* Footer Hint */}
      <div
        style={{
          fontSize: 13,
          color: 'var(--devx-text-secondary, #9a9a9a)',
          textAlign: 'center',
        }}
      >
        {footerHint}
      </div>
    </div>
  );
}

function BackupMetricTile({ label, value }: { label: string; value: string }) {
  return (
    <div
      style={{
        borderRadius: 12,
        background: 'var(--devx-card, #2a2a2a)',
        border: '1px solid var(--devx-outline, #3a3a3a)',
        padding: '8px 10px',
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
      }}
    >
      <span style={{ fontSize: 11, color: 'var(--devx-text-secondary, #9a9a9a)' }}>{label}</span>
      <span
        style={{
          fontSize: 13,
          fontWeight: 500,
          fontVariantNumeric: 'tabular-nums',
          color: 'var(--devx-text-primary, #f2f2f2)',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {value}
      </span>
    </div>
  );
}
