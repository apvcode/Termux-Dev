export function formatDurationHms(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  if (safe < 60) return `${safe}s`;
  const totalMin = Math.floor(safe / 60);
  const sec = safe % 60;
  if (totalMin < 60) return `${totalMin}m ${String(sec).padStart(2, '0')}s`;
  const hr = Math.floor(totalMin / 60);
  const min = totalMin % 60;
  return `${hr}h ${String(min).padStart(2, '0')}m ${String(sec).padStart(2, '0')}s`;
}

export function formatDurationMs(ms: number): string {
  return formatDurationHms(ms / 1000);
}

export function formatCompactTokens(value: number): string {
  const safe = Math.max(0, Math.round(value));
  if (safe >= 1_000_000) return `${(safe / 1_000_000).toFixed(1)}M`;
  if (safe >= 1_000) return `${(safe / 1_000).toFixed(safe >= 100_000 ? 0 : 1)}k`;
  return String(safe);
}
