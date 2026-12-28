import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DesktopCoreClient } from '../api/coreClient';
import { tr, useAppLang } from '../i18n';
import {
  formatQuotaReset,
  formatQuotaWindowLabel,
  quotaBarColor,
  type SubscriptionQuotaGroup,
  type SubscriptionUsageData,
} from '../utils/subscriptionUsage';

const OUTER_R = 7.8;
const OUTER_C = 2 * Math.PI * OUTER_R;
const INNER_R = 4.6;
const INNER_C = 2 * Math.PI * INNER_R;

function pickActiveGroup(
  groups: SubscriptionQuotaGroup[] | undefined,
  modelId: string | undefined,
): SubscriptionQuotaGroup | null {
  if (!groups || groups.length === 0) return null;
  const m = (modelId || '').toLowerCase();
  if (m.includes('claude') || m.includes('gpt') || m.includes('opus') || m.includes('sonnet')) {
    const match = groups.find(
      (g) => /claude|gpt|anthropic|3p/i.test(g.name) || /claude|gpt/i.test(g.models || ''),
    );
    if (match) return match;
  }
  return groups[0];
}

export const SubscriptionQuotaRing = memo(function SubscriptionQuotaRing({
  client,
  providerId,
  modelId,
  providerName,
}: {
  client: DesktopCoreClient | null;
  providerId?: string;
  modelId?: string;
  providerName?: string;
}) {
  const lang = useAppLang();
  const visible = Boolean(providerId && providerId.startsWith('acp:'));
  const [usage, setUsage] = useState<SubscriptionUsageData | null>(null);
  const [loading, setLoading] = useState(false);
  const [justUpdated, setJustUpdated] = useState(false);
  const [open, setOpen] = useState(false);
  const closeTimerRef = useRef<number | null>(null);
  const updatedTimerRef = useRef<number | null>(null);
  const lastProviderRef = useRef<string | undefined>(undefined);
  const lastFetchAtRef = useRef<number>(0);
  const inFlightRef = useRef<boolean>(false);

  const cancelClose = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const clearUpdatedTimer = () => {
    if (updatedTimerRef.current !== null) {
      window.clearTimeout(updatedTimerRef.current);
      updatedTimerRef.current = null;
    }
  };

  useEffect(
    () => () => {
      cancelClose();
      clearUpdatedTimer();
    },
    [],
  );

  const fetchUsage = useCallback(
    async (force = false, opts?: { bypassCooldown?: boolean }) => {
      if (!client || !providerId || !providerId.startsWith('acp:')) return;
      if (inFlightRef.current) return;
      if (force && !opts?.bypassCooldown && Date.now() - lastFetchAtRef.current < 3000) {
        return;
      }
      inFlightRef.current = true;
      clearUpdatedTimer();
      setJustUpdated(false);
      setLoading(true);
      try {
        const res = await client.call<{ usage?: Record<string, SubscriptionUsageData> }>(
          'subscriptions.usage',
          force ? { provider: providerId, force: true } : { provider: providerId },
        );
        const item = res?.usage?.[providerId];
        if (item) {
          setUsage(item);
          setJustUpdated(true);
          updatedTimerRef.current = window.setTimeout(() => {
            updatedTimerRef.current = null;
            setJustUpdated(false);
          }, 900);
        }
      } catch {
        // Ignore transient errors
      } finally {
        lastFetchAtRef.current = Date.now();
        inFlightRef.current = false;
        setLoading(false);
      }
    },
    [client, providerId],
  );

  const handleEnter = () => {
    cancelClose();
    setOpen(true);
    if (visible) {
      void fetchUsage(true);
    }
  };

  const handleLeave = () => {
    cancelClose();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setOpen(false);
    }, 150);
  };

  useEffect(() => {
    if (!visible) {
      setOpen(false);
      return;
    }
    if (lastProviderRef.current !== providerId) {
      lastProviderRef.current = providerId;
      lastFetchAtRef.current = 0;
      setUsage(null);
    }
    void fetchUsage(false);
  }, [visible, providerId, fetchUsage]);

  const activeGroup = useMemo(() => pickActiveGroup(usage?.groups, modelId), [usage, modelId]);
  const bucket5h = activeGroup?.buckets.find((b) => b.window === '5h');
  const bucketWeekly = activeGroup?.buckets.find((b) => b.window === 'weekly');

  const outerPct = bucket5h ? bucket5h.remainingPercent : bucketWeekly ? bucketWeekly.remainingPercent : 100;
  const innerPct = bucketWeekly ? bucketWeekly.remainingPercent : outerPct;
  const outerOffset = OUTER_C * (1 - outerPct / 100);
  const innerOffset = INNER_C * (1 - innerPct / 100);
  const outerColor = usage ? quotaBarColor(outerPct) : 'var(--devx-text-secondary)';
  const innerColor = usage ? quotaBarColor(innerPct) : 'var(--devx-text-secondary)';

  const title = providerName || (providerId === 'acp:antigravity' ? 'Antigravity' : providerId || '');

  return (
    <div
      className={`devx-quota-ring-slot${visible ? ' visible' : ''}`}
      onMouseEnter={visible ? handleEnter : undefined}
      onMouseLeave={visible ? handleLeave : undefined}
    >
      <button
        type="button"
        className={`devx-quota-ring-btn${open ? ' active' : ''}`}
        aria-label={tr(lang, 'Лимиты подписки')}
        aria-expanded={open}
        tabIndex={visible ? 0 : -1}
        onClick={() => {
          cancelClose();
          setOpen((v) => {
            const next = !v;
            if (next) void fetchUsage(true);
            return next;
          });
        }}
      >
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
          <circle
            cx="10"
            cy="10"
            r={OUTER_R}
            fill="none"
            stroke="color-mix(in srgb, var(--devx-outline) 75%, transparent)"
            strokeWidth="2.1"
          />
          <circle
            cx="10"
            cy="10"
            r={OUTER_R}
            fill="none"
            stroke={outerColor}
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeDasharray={OUTER_C}
            strokeDashoffset={outerOffset}
            transform="rotate(-90 10 10)"
            className="devx-quota-ring-arc"
          />
          <circle
            cx="10"
            cy="10"
            r={INNER_R}
            fill="none"
            stroke="color-mix(in srgb, var(--devx-outline) 55%, transparent)"
            strokeWidth="1.8"
          />
          <circle
            cx="10"
            cy="10"
            r={INNER_R}
            fill="none"
            stroke={innerColor}
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeDasharray={INNER_C}
            strokeDashoffset={innerOffset}
            transform="rotate(-90 10 10)"
            opacity="0.72"
            className="devx-quota-ring-arc"
          />
        </svg>
      </button>

      {visible && (
        <div
          className={`devx-quota-popover${open ? ' open' : ''}`}
          role="tooltip"
          onMouseEnter={handleEnter}
          onMouseLeave={handleLeave}
        >
          <div className="devx-quota-popover-head">
            <span className="devx-quota-popover-title">{title}</span>
            <button
              type="button"
              className={`devx-quota-refresh-btn${loading ? ' is-loading' : justUpdated ? ' is-done' : ''}`}
              title={tr(lang, 'Обновить лимиты')}
              aria-label={tr(lang, 'Обновить лимиты')}
              aria-busy={loading}
              disabled={loading}
              onClick={() => void fetchUsage(true, { bypassCooldown: true })}
            >
              <svg
                className="devx-quota-refresh-svg"
                viewBox="0 0 16 16"
                width="15"
                height="15"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path
                  className="devx-quota-refresh-arc"
                  d="M 13.2 8 A 5.2 5.2 0 1 1 11.68 4.32"
                />
                <path d="M 11.7 2.2 V 4.7 H 9.2" />
              </svg>
              <svg
                className="devx-quota-check-svg"
                viewBox="0 0 16 16"
                width="14"
                height="14"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path className="devx-quota-check-path" d="M 3.6 8.3 L 6.6 11.2 L 12.6 5.2" />
              </svg>
            </button>
          </div>

          {!usage || usage.groups.length === 0 ? (
            <div className="devx-quota-empty">
              {loading
                ? tr(lang, 'Обновление лимитов…')
                : usage?.error
                  ? usage.error
                  : tr(lang, 'Нет данных о лимитах')}
            </div>
          ) : (
            <div className="devx-quota-groups">
              {usage.groups.map((g) => (
                <div key={g.name} className="devx-quota-group">
                  <div className="devx-quota-group-name">{g.name}</div>
                  {g.models && <div className="devx-quota-group-models">{g.models}</div>}
                  <div className="devx-quota-rows">
                    {g.buckets.map((b) => {
                      const reset = formatQuotaReset(b.resetTime, lang);
                      return (
                        <div key={b.id} className="devx-quota-row">
                          <span className="devx-quota-row-label">
                            {formatQuotaWindowLabel(b.window, b.label, lang)}
                          </span>
                          <div className="devx-quota-bar">
                            <div
                              className="devx-quota-bar-fill"
                              style={{
                                width: `${b.remainingPercent}%`,
                                background: quotaBarColor(b.remainingPercent),
                              }}
                            />
                          </div>
                          <span className="devx-quota-row-pct">{b.remainingPercent}%</span>
                          <span className="devx-quota-row-reset">{reset || ''}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
});
