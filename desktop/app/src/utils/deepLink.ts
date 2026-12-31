export type ParsedDeepLink =
  | { kind: 'open-cwd'; cwd: string }
  | { kind: 'screen'; screen: 'settings' }
  | { kind: 'mode'; mode: 'agent' | 'chat' };

export function parseDeepLink(raw: string): ParsedDeepLink | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'devx:') return null;

  const target = (url.hostname || url.pathname.replace(/^\/+/, '').split('/')[0] || '').toLowerCase();
  if (target === 'open') {
    const cwd = (url.searchParams.get('cwd') || url.searchParams.get('path') || '').trim();
    if (!cwd) return null;
    return { kind: 'open-cwd', cwd };
  }
  if (target === 'settings') {
    return { kind: 'screen', screen: 'settings' };
  }
  if (target === 'agent' || target === 'chat') {
    return { kind: 'mode', mode: target };
  }
  return null;
}
