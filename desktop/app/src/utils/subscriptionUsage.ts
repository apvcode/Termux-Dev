export interface SubscriptionQuotaBucket {
  id: string;
  window: string;
  label: string;
  remainingPercent: number;
  resetTime?: string;
}

export interface SubscriptionQuotaGroup {
  name: string;
  models?: string;
  buckets: SubscriptionQuotaBucket[];
}

export interface SubscriptionUsageData {
  providerId: string;
  groups: SubscriptionQuotaGroup[];
  fetchedAt: number;
  error?: string;
}

export function formatQuotaWindowLabel(window: string, fallback: string, lang: string): string {
  if (window === '5h') return lang === 'ru' || lang === 'uk' ? '5ч' : '5h';
  if (window === 'weekly') return lang === 'ru' ? 'Неделя' : lang === 'uk' ? 'Тиждень' : 'Weekly';
  return fallback;
}

export function formatQuotaSummary(usage: SubscriptionUsageData | undefined, lang: string): string | null {
  const first = usage?.groups?.[0];
  if (!first || first.buckets.length === 0) return null;
  const b5h = first.buckets.find((b) => b.window === '5h');
  const bW = first.buckets.find((b) => b.window === 'weekly');
  const parts: string[] = [];
  if (b5h) parts.push(`${formatQuotaWindowLabel('5h', b5h.label, lang)} ${b5h.remainingPercent}%`);
  if (bW) parts.push(`${lang === 'ru' ? 'нед' : lang === 'uk' ? 'тиж' : 'wk'} ${bW.remainingPercent}%`);
  if (parts.length === 0 && first.buckets[0]) {
    parts.push(`${first.buckets[0].remainingPercent}%`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

export function formatQuotaReset(resetTime: string | undefined, lang: string): string | null {
  if (!resetTime) return null;
  const ms = Date.parse(resetTime) - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const totalMin = Math.ceil(ms / 60_000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (lang === 'ru') {
    if (days > 0) return `сброс ${days}д ${hours}ч`;
    if (hours > 0) return `сброс ${hours}ч ${mins}м`;
    return `сброс ${mins}м`;
  }
  if (lang === 'uk') {
    if (days > 0) return `скид ${days}д ${hours}г`;
    if (hours > 0) return `скид ${hours}г ${mins}хв`;
    return `скид ${mins}хв`;
  }
  if (days > 0) return `resets ${days}d ${hours}h`;
  if (hours > 0) return `resets ${hours}h ${mins}m`;
  return `resets ${mins}m`;
}

/** Muted theme-safe quota bar colors (no blue accent pills, no pulsing). */
export function quotaBarColor(remainingPercent: number): string {
  if (remainingPercent <= 15) return '#d46b6b';
  if (remainingPercent <= 35) return '#c9a35f';
  return 'var(--devx-text-secondary)';
}
