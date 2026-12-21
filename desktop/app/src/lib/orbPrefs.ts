import { useEffect, useState } from 'react';

export type OrbStyleMode = 'kinetic' | 'single' | 'classic';

export type OrbKind =
  | 'working'
  | 'composing'
  | 'planning'
  | 'connecting'
  | 'listening'
  | 'solving'
  | 'thinking'
  | 'searching';

export interface OrbPrefs {
  mode: OrbStyleMode;
  singleKind: OrbKind;
  cursorGravity: boolean;
}

export interface OrbCatalogEntry {
  id: OrbKind;
  labelRu: string;
  labelEn: string;
  actionRu: string;
  actionEn: string;
}

export const ORB_CATALOG: OrbCatalogEntry[] = [
  { id: 'thinking',   labelRu: 'Думаю',        labelEn: 'Thinking',   actionRu: 'Думаю…',        actionEn: 'Thinking…' },
  { id: 'searching',  labelRu: 'Ищу',          labelEn: 'Searching',  actionRu: 'Ищу…',          actionEn: 'Searching…' },
  { id: 'solving',    labelRu: 'Решаю',        labelEn: 'Solving',    actionRu: 'Выполняю…',     actionEn: 'Solving…' },
  { id: 'composing',  labelRu: 'Пишу',         labelEn: 'Composing',  actionRu: 'Составляю…',    actionEn: 'Composing…' },
  { id: 'planning',   labelRu: 'Планирую',     labelEn: 'Planning',   actionRu: 'Планирую…',     actionEn: 'Planning…' },
  { id: 'connecting', labelRu: 'Связь',        labelEn: 'Connecting', actionRu: 'Подключаюсь…',  actionEn: 'Connecting…' },
  { id: 'listening',  labelRu: 'Слушаю',       labelEn: 'Listening',  actionRu: 'Слушаю…',       actionEn: 'Listening…' },
  { id: 'working',    labelRu: 'Работаю',      labelEn: 'Working',    actionRu: 'Работаю…',      actionEn: 'Working…' },
];

const STORAGE_KEY = 'devx.orbPrefs';
const EVENT_NAME = 'devx:orb-prefs-changed';

const DEFAULT_ORB_PREFS: OrbPrefs = {
  mode: 'kinetic',
  singleKind: 'thinking',
  cursorGravity: true,
};

const VALID_MODES = new Set<OrbStyleMode>(['kinetic', 'single', 'classic']);
const VALID_KINDS = new Set<OrbKind>(ORB_CATALOG.map((e) => e.id));

export function getOrbPrefs(): OrbPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_ORB_PREFS;
    const parsed = JSON.parse(raw);
    const mode: OrbStyleMode = VALID_MODES.has(parsed?.mode) ? parsed.mode : 'kinetic';
    const singleKind: OrbKind = VALID_KINDS.has(parsed?.singleKind) ? parsed.singleKind : 'thinking';
    const cursorGravity = typeof parsed?.cursorGravity === 'boolean' ? parsed.cursorGravity : true;
    return { mode, singleKind, cursorGravity };
  } catch {
    return DEFAULT_ORB_PREFS;
  }
}

export function setOrbPrefs(patch: Partial<OrbPrefs>): OrbPrefs {
  const next: OrbPrefs = { ...getOrbPrefs(), ...patch };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {}
  try {
    window.dispatchEvent(new Event(EVENT_NAME));
  } catch {}
  return next;
}

export function useOrbPrefs(): OrbPrefs {
  const [prefs, setPrefs] = useState<OrbPrefs>(() => getOrbPrefs());
  useEffect(() => {
    const sync = () => setPrefs(getOrbPrefs());
    window.addEventListener(EVENT_NAME, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(EVENT_NAME, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  return prefs;
}

export function resolveActiveOrbKind(semantic: OrbKind, prefs: OrbPrefs): OrbKind | null {
  if (prefs.mode === 'classic') return null;
  if (prefs.mode === 'single') return prefs.singleKind;
  return semantic;
}

export function orbKindForAgentTool(toolName?: string, hasReasoning?: boolean, planMode?: boolean): OrbKind {
  if (toolName) {
    const n = toolName.toLowerCase();
    if (
      n === 'spawn_subagent' ||
      n === 'spawn_swarm' ||
      n === 'wait_subagents' ||
      n === 'send_to_subagent' ||
      n.includes('mcp')
    ) {
      return 'connecting';
    }
    if (n === 'todo_list' || n.includes('plan')) return 'planning';
    if (n.includes('bash') || n.includes('exec') || n.includes('run') || n.includes('shell')) return 'solving';
    if (n.includes('edit') || n.includes('write') || n.includes('patch') || n.includes('replace')) return 'composing';
    if (n.includes('search') || n.includes('grep') || n.includes('find') || n.includes('web')) return 'searching';
    if (n.includes('read') || n.includes('view') || n.includes('list')) return 'working';
  }
  if (planMode) return 'planning';
  if (hasReasoning) return 'thinking';
  return 'working';
}

export function orbKindForChatTool(kind?: string, rawLabel?: string): OrbKind {
  const k = (kind || '').toLowerCase();
  if (k === 'search' || k === 'read' || k === 'history') return 'searching';
  if (k === 'terminal') return 'solving';
  if (k === 'mcp') return 'connecting';
  if (k === 'skill' || k === 'memory') return 'planning';
  if (k === 'image_gen') return 'composing';
  if (k === 'file') return 'working';

  const s = (rawLabel || '').toLowerCase();
  if (s.includes('web_search') || s.includes('search') || s.includes('поиск') || s.includes('fetch_url') || s.includes('сайт')) return 'searching';
  if (s.includes('terminal') || s.includes('python') || s.includes('bash') || s.includes('терминал')) return 'solving';
  if (s.includes('mcp')) return 'connecting';
  if (s.includes('skill') || s.includes('навык') || s.includes('memory') || s.includes('памят')) return 'planning';
  if (s.includes('generate_image') || s.includes('изображ')) return 'composing';
  return 'working';
}
