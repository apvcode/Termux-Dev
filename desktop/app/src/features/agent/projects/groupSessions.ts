import { trStatic } from '../../../i18n';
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
 * Normalizes a project path while preserving display case.
 * Unifies Windows `/` -> `\`, preserves root "/" and drive root "C:\".
 */
export function normalizeProjectPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^[a-zA-Z]:[\\/]*$/.test(trimmed)) {
    return `${trimmed[0].toUpperCase()}:\\`;
  }
  const isWinPath = /^[a-zA-Z]:[\\/]/.test(trimmed);
  if (isWinPath) {
    return trimmed.replace(/\//g, '\\').replace(/\\+$/, '');
  }
  const stripped = trimmed.replace(/[\\/]+$/, '');
  return stripped || '/';
}

/**
 * Case-insensitive comparison key for project paths (safe for Windows drive casing & slashes).
 */
export function projectPathKey(raw: string): string {
  const norm = normalizeProjectPath(raw);
  if (!norm) return '';
  if (/^[a-zA-Z]:\\/.test(norm)) {
    return norm.toLowerCase();
  }
  return norm;
}

function basenameOf(p: string): string {
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : p;
}

export function isTempProjectPath(raw: string): boolean {
  const norm = normalizeProjectPath(raw).replace(/\\/g, '/').toLowerCase();
  if (!norm) return false;
  return (
    norm === '/tmp' ||
    norm.startsWith('/tmp/') ||
    norm === '/private/tmp' ||
    norm.startsWith('/private/tmp/') ||
    norm.includes('/appdata/local/temp') ||
    /^[a-z]:\/windows\/temp(?:\/|$)/.test(norm) ||
    norm.includes('devx-media-')
  );
}

function isNoProjectPath(normalized: string, homeKey: string): boolean {
  if (!normalized) return true;
  if (homeKey && projectPathKey(normalized) === homeKey) return true;
  if (isTempProjectPath(normalized)) return true;
  return false;
}

export function groupSessionsByProject(
  sessions: SessionListItem[],
  prefs: Pick<AgentProjectsPrefs, 'aliases' | 'pinned' | 'hidden' | 'showHidden'>,
  homeDir: string | null,
): { groups: ProjectGroup[]; hiddenCount: number } {
  const homeKey = homeDir ? projectPathKey(homeDir) : '';
  const pinnedSet = new Set(prefs.pinned.map((k) => (k === NO_PROJECT_KEY ? k : projectPathKey(k))));
  const hiddenSet = new Set(prefs.hidden.map((k) => (k === NO_PROJECT_KEY ? k : projectPathKey(k))));

  const byKey = new Map<string, ProjectGroup>();

  for (const s of sessions) {
    const rawCwd = typeof s.cwd === 'string' ? s.cwd : '';
    const norm = rawCwd ? normalizeProjectPath(rawCwd) : '';
    const isNone = isNoProjectPath(norm, homeKey);
    const key = isNone ? NO_PROJECT_KEY : norm;
    const cmpKey = isNone ? NO_PROJECT_KEY : projectPathKey(norm);

    let group = byKey.get(cmpKey);
    if (!group) {
      const alias = prefs.aliases[key]?.trim() || prefs.aliases[cmpKey]?.trim();
      group = {
        key,
        path: isNone ? null : norm,
        name: alias || (isNone ? trStatic('Без проекта') : basenameOf(norm)),
        sessions: [],
        running: false,
        updatedAt: 0,
        pinned: pinnedSet.has(cmpKey),
        hidden: !isNone && hiddenSet.has(cmpKey),
      };
      byKey.set(cmpKey, group);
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
