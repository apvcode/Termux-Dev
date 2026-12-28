import type { SessionListItem } from '../../../api/coreClient';
import type { AgentProjectsPrefs } from '../../../stores/agentProjectsStore';

export const NO_PROJECT_KEY = '__none__';

export interface ProjectGroup {
  key: string;
  path: string | null;
  name: string;
  sessions: SessionListItem[];
  running: boolean;
  updatedAt: number;
  pinned: boolean;
  hidden: boolean;
}

/**
 * Strips trailing slashes/backslashes while preserving case.
 * Preserves root "/" or drive root "C:\".
 */
export function normalizeProjectPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^[a-zA-Z]:[\\/]?$/.test(trimmed)) return trimmed;
  const stripped = trimmed.replace(/[\\/]+$/, '');
  return stripped || '/';
}

function basenameOf(p: string): string {
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : p;
}

function isNoProjectPath(normalized: string, normalizedHome: string): boolean {
  if (!normalized) return true;
  if (normalizedHome && normalized === normalizedHome) return true;
  if (normalized === '/tmp' || normalized.startsWith('/tmp/')) return true;
  return false;
}

export function groupSessionsByProject(
  sessions: SessionListItem[],
  prefs: Pick<AgentProjectsPrefs, 'aliases' | 'pinned' | 'hidden' | 'showHidden'>,
  homeDir: string | null,
): { groups: ProjectGroup[]; hiddenCount: number } {
  const normalizedHome = homeDir ? normalizeProjectPath(homeDir) : '';
  const pinnedSet = new Set(prefs.pinned);
  const hiddenSet = new Set(prefs.hidden);

  const byKey = new Map<string, ProjectGroup>();

  for (const s of sessions) {
    const rawCwd = typeof s.cwd === 'string' ? s.cwd : '';
    const norm = rawCwd ? normalizeProjectPath(rawCwd) : '';
    const isNone = isNoProjectPath(norm, normalizedHome);
    const key = isNone ? NO_PROJECT_KEY : norm;

    let group = byKey.get(key);
    if (!group) {
      const alias = prefs.aliases[key]?.trim();
      group = {
        key,
        path: isNone ? null : norm,
        name: alias || (isNone ? 'Без проекта' : basenameOf(norm)),
        sessions: [],
        running: false,
        updatedAt: 0,
        pinned: pinnedSet.has(key),
        hidden: !isNone && hiddenSet.has(key),
      };
      byKey.set(key, group);
    }

    group.sessions.push(s);
    if (s.running) group.running = true;
    if ((s.updatedAt ?? 0) > group.updatedAt) {
      group.updatedAt = s.updatedAt ?? 0;
    }
  }

  let hiddenCount = 0;
  const visible: ProjectGroup[] = [];
  for (const g of byKey.values()) {
    if (g.hidden) {
      hiddenCount += 1;
      if (!prefs.showHidden) continue;
    }
    visible.push(g);
  }

  visible.sort((a, b) => {
    const aNone = a.key === NO_PROJECT_KEY;
    const bNone = b.key === NO_PROJECT_KEY;
    if (aNone !== bNone) return aNone ? 1 : -1;
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt - a.updatedAt;
  });

  return { groups: visible, hiddenCount };
}
