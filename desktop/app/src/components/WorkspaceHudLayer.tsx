import { memo, useEffect, useMemo, useState } from 'react';
import { IconClock, IconCpu, IconMessage, IconSparkles } from '@tabler/icons-react';
import { tr, useAppLang } from '../i18n';
import { useWorkspaceThemeStore } from '../stores/workspaceThemeStore';
import type { WorkspaceWidgetConfig } from '../styles/themes';

export interface WorkspaceHudMetrics {
  mode: 'chat' | 'agent';
  contextUsed?: number;
  contextLimit?: number;
  promptTokens?: number;
  completionTokens?: number;
  totalCost?: number;
  modelName?: string;
  streaming?: boolean;
  messageCount?: number;
  attachmentCount?: number;
}

function fmtTok(n: number): string {
  const v = Math.max(0, Math.round(n));
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(v % 1_000_000 === 0 ? 0 : 1)}M`;
  if (v >= 1000) return `${(v / 1000).toFixed(v >= 10_000 ? 0 : 1)}K`;
  return String(v);
}

function formatClock(mode: 'clock' | 'session' | 'pomodoro', now: number, startedAt: number, pomoLeft: number): string {
  if (mode === 'clock') {
    const d = new Date(now);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  const sec = mode === 'pomodoro' ? Math.max(0, Math.floor(pomoLeft / 1000)) : Math.max(0, Math.floor((now - startedAt) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const HudWidgetItem = memo(function HudWidgetItem({
  widget,
  metrics,
  sessionStart,
}: {
  widget: WorkspaceWidgetConfig;
  metrics: WorkspaceHudMetrics;
  sessionStart: number;
}) {
  const lang = useAppLang();
  const [now, setNow] = useState(() => Date.now());
  const [pomoRunning, setPomoRunning] = useState(false);
  const [pomoLeftMs, setPomoLeftMs] = useState(25 * 60 * 1000);
  const [hoverInfo, setHoverInfo] = useState(false);

  useEffect(() => {
    if (widget.kind !== 'clock-timer') return;
    const mode = widget.mode ?? 'clock';
    if (mode === 'pomodoro') {
      if (!pomoRunning) return;
      const id = window.setInterval(() => {
        setPomoLeftMs((prev) => (prev > 1000 ? prev - 1000 : 0));
      }, 1000);
      return () => window.clearInterval(id);
    }
    const intervalMs = mode === 'clock' ? 15_000 : 1000;
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [widget.kind, widget.mode, pomoRunning]);

  const styleVariant = widget.style ?? 'pill';
  const customStyle: React.CSSProperties = {
    ...(widget.accentColor ? { ['--devx-hud-accent' as any]: widget.accentColor } : {}),
    ...(typeof widget.bgOpacity === 'number'
      ? { background: `color-mix(in srgb, var(--devx-card) ${Math.round(widget.bgOpacity * 100)}%, var(--devx-bg))` }
      : {}),
  };

  if (widget.kind === 'context-meter') {
    const used = Math.max(0, metrics.contextUsed ?? 0);
    const limit = Math.max(1, metrics.contextLimit ?? 128_000);
    const pct = Math.min(100, Math.round((used / limit) * 100));
    const warnAt = widget.warnAtPercent ?? 75;
    const warn = pct >= warnAt;
    const crit = pct >= 90;
    return (
      <div
        className={`devx-hud-item devx-hud-${styleVariant}${warn ? ' warn' : ''}${crit ? ' crit' : ''}`}
        style={customStyle}
        onMouseEnter={() => setHoverInfo(true)}
        onMouseLeave={() => setHoverInfo(false)}
      >
        <span className="devx-hud-dot" />
        <span className="devx-hud-label">{widget.label || tr(lang, 'Контекст')}</span>
        <span className="devx-hud-val">
          {fmtTok(used)} / {fmtTok(limit)}
          {widget.showPercent !== false ? ` · ${pct}%` : ''}
        </span>
        {(styleVariant === 'bar' || styleVariant === 'card') && (
          <span className="devx-hud-progress">
            <span className="devx-hud-progress-fill" style={{ width: `${pct}%` }} />
          </span>
        )}
        {hoverInfo && (
          <div className="devx-hud-tooltip" role="tooltip">
            <div>{tr(lang, 'Использовано')}: <strong>{fmtTok(used)}</strong> ({pct}%)</div>
            <div>{tr(lang, 'Свободно')}: <strong>{fmtTok(Math.max(0, limit - used))}</strong></div>
            {metrics.modelName && <div className="devx-hud-sub">{metrics.modelName}</div>}
          </div>
        )}
      </div>
    );
  }

  if (widget.kind === 'token-counter') {
    const prompt = Math.max(0, metrics.promptTokens ?? 0);
    const comp = Math.max(0, metrics.completionTokens ?? 0);
    const total = prompt + comp;
    const cost = metrics.totalCost ?? 0;
    return (
      <div
        className={`devx-hud-item devx-hud-${styleVariant}`}
        style={customStyle}
        onMouseEnter={() => setHoverInfo(true)}
        onMouseLeave={() => setHoverInfo(false)}
      >
        <IconSparkles size={12} stroke={1.9} />
        <span className="devx-hud-label">{widget.label || tr(lang, 'Токены')}</span>
        <span className="devx-hud-val">{fmtTok(total)}</span>
        {widget.showCost !== false && cost > 0 && (
          <span className="devx-hud-sub">${cost < 0.01 ? cost.toFixed(4) : cost.toFixed(2)}</span>
        )}
        {hoverInfo && (
          <div className="devx-hud-tooltip" role="tooltip">
            <div>{tr(lang, 'Вход')}: <strong>{fmtTok(prompt)}</strong></div>
            <div>{tr(lang, 'Выход')}: <strong>{fmtTok(comp)}</strong></div>
            {cost > 0 && <div>{tr(lang, 'Стоимость')}: <strong>${cost < 0.01 ? cost.toFixed(4) : cost.toFixed(2)}</strong></div>}
          </div>
        )}
      </div>
    );
  }

  if (widget.kind === 'model-pill') {
    return (
      <div className={`devx-hud-item devx-hud-${styleVariant}`} style={customStyle}>
        <IconCpu size={12} stroke={1.9} />
        <span className={`devx-hud-live${metrics.streaming ? ' active' : ''}`} />
        <span className="devx-hud-val">{metrics.modelName || widget.label || 'AI'}</span>
      </div>
    );
  }

  if (widget.kind === 'session-stats') {
    return (
      <div className={`devx-hud-item devx-hud-${styleVariant}`} style={customStyle}>
        <IconMessage size={12} stroke={1.9} />
        <span className="devx-hud-val">{metrics.messageCount ?? 0} {tr(lang, 'сообщ.')}</span>
        {(metrics.attachmentCount ?? 0) > 0 && (
          <span className="devx-hud-sub">· {metrics.attachmentCount} {tr(lang, 'файл.')}</span>
        )}
      </div>
    );
  }

  if (widget.kind === 'clock-timer') {
    const mode = widget.mode ?? 'clock';
    const text = formatClock(mode, now, sessionStart, pomoLeftMs);
    if (mode === 'pomodoro') {
      return (
        <button
          type="button"
          className={`devx-hud-item devx-hud-${styleVariant} devx-hud-interactive`}
          style={customStyle}
          onClick={() => {
            if (pomoLeftMs === 0) setPomoLeftMs(25 * 60 * 1000);
            setPomoRunning((v) => !v);
          }}
          title={pomoRunning ? tr(lang, 'Пауза Pomodoro') : tr(lang, 'Старт Pomodoro 25 мин')}
        >
          <IconClock size={12} stroke={1.9} />
          <span className="devx-hud-val" style={{ fontVariantNumeric: 'tabular-nums' }}>{text}</span>
          <span className="devx-hud-sub">{pomoRunning ? '●' : '▸'}</span>
        </button>
      );
    }
    return (
      <div
        className={`devx-hud-item devx-hud-${styleVariant}`}
        style={customStyle}
        title={widget.label || tr(lang, 'Время')}
      >
        <IconClock size={12} stroke={1.9} />
        <span className="devx-hud-val" style={{ fontVariantNumeric: 'tabular-nums' }}>{text}</span>
      </div>
    );
  }

  // custom-banner
  return (
    <div className={`devx-hud-item devx-hud-${styleVariant}`} style={customStyle}>
      {widget.icon && <span className="devx-hud-emoji">{widget.icon}</span>}
      {widget.label && <span className="devx-hud-label">{widget.label}</span>}
      {widget.text && <span className="devx-hud-val">{widget.text}</span>}
    </div>
  );
});

export const WorkspaceHudLayer = memo(function WorkspaceHudLayer({
  slot,
  metrics,
}: {
  slot: WorkspaceWidgetConfig['slot'];
  metrics: WorkspaceHudMetrics;
}) {
  const widgets = useWorkspaceThemeStore((s) => s.config.widgets);
  const [sessionStart] = useState(() => Date.now());

  const items = useMemo(() => {
    if (!Array.isArray(widgets) || widgets.length === 0) return [];
    return widgets.filter((w) => {
      if (w.enabled === false) return false;
      if (w.slot !== slot) return false;
      if (w.scope && w.scope !== 'all' && w.scope !== metrics.mode) return false;
      return true;
    });
  }, [widgets, slot, metrics.mode]);

  if (items.length === 0) return null;

  return (
    <div className={`devx-hud-slot devx-hud-slot-${slot}`}>
      {items.map((w) => (
        <HudWidgetItem key={w.id} widget={w} metrics={metrics} sessionStart={sessionStart} />
      ))}
    </div>
  );
});
