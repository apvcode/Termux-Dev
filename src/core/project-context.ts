import fs from 'fs';
import fsPromises from 'fs/promises';
import os from 'os';
import path from 'path';
import { discoverAgentSkills } from './agent-skills.js';
import { MemoryManager } from './memory.js';

export type RuleTrigger = 'always_on' | 'model_decision' | 'glob' | 'manual';

export interface InstructionFile {
  path: string;
  rel: string;
  content: string;
  truncated: boolean;
}

export interface ProjectRule {
  name: string;
  path: string;
  rel: string;
  description: string;
  trigger: RuleTrigger;
  globs: string;
  body: string;
  source: '.agents' | '.agent' | '_agents' | '.devx';
}

export interface ProjectWorkflow {
  name: string;
  path: string;
  rel: string;
  description: string;
  source: '.agents' | '.agent' | '.devx';
}

export interface ProjectInfoPayload {
  root: string;
  repoRoot: string;
  instructions: Array<{ path: string; rel: string; size: number; kind: string }>;
  rules: Array<{
    name: string;
    rel: string;
    path: string;
    description: string;
    trigger: RuleTrigger;
    globs: string;
    source: string;
  }>;
  workflows: Array<{
    name: string;
    rel: string;
    path: string;
    description: string;
    source: string;
  }>;
  skills: Array<{
    name: string;
    description: string;
    path: string;
  }>;
  memory: {
    path: string;
    exists: boolean;
    text: string;
  };
  hasAgentsDir: boolean;
  hasDevxDir: boolean;
  mcp: {
    path: string;
    exists: boolean;
  };
}

export const PROJECT_FILE_MAX_BYTES = 24_000;
export const PROJECT_TOTAL_MAX_CHARS = 60_000;
export const PROJECT_WRITE_MAX_BYTES = 200 * 1024;

const INSTRUCTION_FILENAMES = ['AGENTS.md', 'GEMINI.md', 'CLAUDE.md'] as const;
const RULE_DIRS: Array<{ rel: string; source: ProjectRule['source'] }> = [
  { rel: path.join('.agents', 'rules'), source: '.agents' },
  { rel: path.join('.agent', 'rules'), source: '.agent' },
  { rel: path.join('_agents', 'rules'), source: '_agents' },
  { rel: path.join('.devx', 'rules'), source: '.devx' },
];
const WORKFLOW_DIRS: Array<{ rel: string; source: ProjectWorkflow['source'] }> = [
  { rel: path.join('.agents', 'workflows'), source: '.agents' },
  { rel: path.join('.agent', 'workflows'), source: '.agent' },
  { rel: path.join('.devx', 'workflows'), source: '.devx' },
];

const SLUG_FILE_RE = /^[a-z0-9][a-z0-9._-]{0,63}\.md$/i;
const FIXED_WRITABLE_RELS = new Set([
  'AGENTS.md',
  'GEMINI.md',
  'CLAUDE.md',
  '.devx/memory.md',
]);

/**
 * Validates that a relative path is safe to read/write inside a project root.
 * Rejects `..`, absolute paths, backslashes, and anything outside the whitelist.
 */
export function isWritableProjectRel(rawRel: string): boolean {
  if (typeof rawRel !== 'string') return false;
  const rel = rawRel.trim();
  if (!rel || rel.includes('\\') || rel.includes('\0') || path.isAbsolute(rel)) return false;
  if (rel.startsWith('/') || rel.startsWith('./') || rel.includes('..')) return false;
  if (FIXED_WRITABLE_RELS.has(rel)) return true;
  return isDeletableProjectRel(rel);
}

/**
 * Validates that a relative path points to a deletable project rule or workflow.
 */
export function isDeletableProjectRel(rawRel: string): boolean {
  if (typeof rawRel !== 'string') return false;
  const rel = rawRel.trim();
  if (!rel || rel.includes('\\') || rel.includes('\0') || path.isAbsolute(rel)) return false;
  if (rel.startsWith('/') || rel.startsWith('./') || rel.includes('..')) return false;
  const prefixes = ['.agents/rules/', '.agents/workflows/', '.devx/rules/'];
  for (const prefix of prefixes) {
    if (rel.startsWith(prefix)) {
      const rest = rel.slice(prefix.length);
      if (!rest.includes('/') && SLUG_FILE_RE.test(rest)) return true;
    }
  }
  return false;
}

function truncateToBytesOnLineBoundary(text: string, maxBytes: number): { content: string; truncated: boolean } {
  const buf = Buffer.from(text, 'utf8');
  if (buf.byteLength <= maxBytes) {
    return { content: text, truncated: false };
  }
  const lines = text.split('\n');
  const kept: string[] = [];
  let used = 0;
  for (const line of lines) {
    const cost = Buffer.byteLength(line, 'utf8') + (kept.length > 0 ? 1 : 0);
    if (used + cost > maxBytes && kept.length > 0) break;
    if (used + cost > maxBytes) {
      // Single very long line: hard-slice safely.
      kept.push(buf.subarray(0, maxBytes).toString('utf8'));
      break;
    }
    kept.push(line);
    used += cost;
  }
  return { content: `${kept.join('\n')}\n... [truncated to ${maxBytes} bytes]`, truncated: true };
}

function normalizeTrigger(raw?: string): RuleTrigger {
  const val = (raw || '').trim().toLowerCase().replace(/-/g, '_');
  if (val === 'model_decision') return 'model_decision';
  if (val === 'glob' || val === 'globs') return 'glob';
  if (val === 'manual') return 'manual';
  return 'always_on';
}

export function parseSimpleFrontmatter(raw: string): {
  meta: Record<string, string>;
  body: string;
} {
  const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) {
    return { meta: {}, body: normalized };
  }
  const rest = normalized.slice(4);
  const endMatch = /^---[ \t]*(?:\n|$)/m.exec(rest);
  if (!endMatch) {
    return { meta: {}, body: normalized };
  }
  const headerText = rest.slice(0, endMatch.index);
  const body = rest.slice(endMatch.index + endMatch[0].length);
  const meta: Record<string, string> = {};
  const lines = headerText.split('\n');
  const keyRe = /^([A-Za-z_][A-Za-z0-9_-]*):\s*(.*)$/;
  for (let i = 0; i < lines.length; i++) {
    const m = keyRe.exec(lines[i]);
    if (!m) continue;
    const key = m[1].toLowerCase();
    let val = m[2].trim();
    if (val === '|' || val === '>') {
      const folded = val === '>';
      const block: string[] = [];
      while (i + 1 < lines.length && (lines[i + 1].trim() === '' || /^[ \t]/.test(lines[i + 1]))) {
        block.push(lines[++i].trim());
      }
      val = block.join(folded ? ' ' : '\n').trim();
    } else if (val === '') {
      const items: string[] = [];
      while (i + 1 < lines.length && /^[ \t]+/.test(lines[i + 1])) {
        const line = lines[++i].trim();
        if (line.startsWith('- ')) items.push(line.slice(2).trim().replace(/^["'](.*)["']$/, '$1'));
      }
      if (items.length > 0) val = items.join(', ');
    } else {
      val = val.replace(/^["'](.*)["']$/, '$1').trim();
    }
    meta[key] = val;
  }
  return { meta, body };
}

/**
 * Walks up from `cwd` until a directory containing `.git` is found.
 * Never walks above `os.homedir()` or the filesystem root.
 * If no `.git` is found, returns `cwd` itself (so an unrelated `~/AGENTS.md` is not picked up).
 */
import { isPathInsideRoot, normalizePathForCompare } from './win-proc.js';

export function findRepoRoot(cwd: string): string {
  const start = path.resolve(cwd);
  const home = path.resolve(os.homedir());
  const startNorm = normalizePathForCompare(start);
  const homeNorm = normalizePathForCompare(home);
  let dir = start;

  // If cwd itself is home or outside home, still check .git along the way, stopping at home when inside it.
  const insideHome = isPathInsideRoot(home, start);

  while (true) {
    if (fs.existsSync(path.join(dir, '.git'))) {
      return dir;
    }
    if (insideHome && normalizePathForCompare(dir) === homeNorm) {
      return start;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      return start;
    }
    dir = parent;
  }
}

/**
 * Returns directories from repo root down to `cwd` inclusive.
 */
export function dirsFromRootToCwd(cwd: string): string[] {
  const resolved = path.resolve(cwd);
  const root = findRepoRoot(resolved);
  const dirs: string[] = [];
  let cur = resolved;
  while (true) {
    dirs.unshift(cur);
    if (cur === root) break;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return dirs;
}

/**
 * Discovers AGENTS.md, GEMINI.md, CLAUDE.md from global ~/.devx/AGENTS.md,
 * then repo root down to cwd (more specific files come later).
 * Deduplicates by realpath and identical content.
 */
export function discoverInstructionFiles(cwd: string): InstructionFile[] {
  const out: InstructionFile[] = [];
  const seenPaths = new Set<string>();
  const seenContent = new Set<string>();
  let totalChars = 0;

  const repoRoot = findRepoRoot(cwd);

  const tryAdd = (filePath: string, relLabel: string) => {
    if (totalChars >= PROJECT_TOTAL_MAX_CHARS) return;
    let real: string;
    try {
      const stat = fs.statSync(filePath);
      if (!stat.isFile()) return;
      real = fs.realpathSync(filePath);
    } catch {
      return;
    }
    if (seenPaths.has(real)) return;
    let raw: string;
    try {
      raw = fs.readFileSync(real, 'utf8');
    } catch {
      return;
    }
    const trimmed = raw.trim();
    if (!trimmed) return;
    seenPaths.add(real);
    if (seenContent.has(trimmed)) return;
    seenContent.add(trimmed);

    const { content, truncated } = truncateToBytesOnLineBoundary(trimmed, PROJECT_FILE_MAX_BYTES);
    const remaining = PROJECT_TOTAL_MAX_CHARS - totalChars;
    const finalContent =
      content.length <= remaining
        ? content
        : `${content.slice(0, Math.max(0, remaining))}\n... [truncated to project budget]`;
    const wasTruncated = truncated || finalContent.length < content.length;
    totalChars += finalContent.length;
    out.push({
      path: filePath,
      rel: relLabel,
      content: finalContent,
      truncated: wasTruncated,
    });
  };

  // Global user instructions first
  const globalAgents = path.join(os.homedir(), '.devx', 'AGENTS.md');
  tryAdd(globalAgents, '~/.devx/AGENTS.md');

  // Repo root -> cwd
  for (const dir of dirsFromRootToCwd(cwd)) {
    for (const filename of INSTRUCTION_FILENAMES) {
      const full = path.join(dir, filename);
      const relFromRepo = path.relative(repoRoot, full).replace(/\\/g, '/');
      tryAdd(full, relFromRepo || filename);
    }
  }

  return out;
}

/**
 * Discovers rule markdown files from `.agents/rules`, `.agent/rules`, `_agents/rules`, `.devx/rules`
 * walking from repo root down to `cwd`.
 */
export function discoverRules(cwd: string): ProjectRule[] {
  const out: ProjectRule[] = [];
  const seenPaths = new Set<string>();
  const repoRoot = findRepoRoot(cwd);

  for (const dir of dirsFromRootToCwd(cwd)) {
    for (const entryDef of RULE_DIRS) {
      const rulesDir = path.join(dir, entryDef.rel);
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(rulesDir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue;
        const full = path.join(rulesDir, entry.name);
        let real: string;
        try {
          real = fs.realpathSync(full);
          if (seenPaths.has(real)) continue;
          const stat = fs.statSync(real);
          if (!stat.isFile()) continue;
        } catch {
          continue;
        }
        let raw: string;
        try {
          raw = fs.readFileSync(real, 'utf8');
        } catch {
          continue;
        }
        seenPaths.add(real);
        const { meta, body } = parseSimpleFrontmatter(raw);
        const trigger = normalizeTrigger(meta.trigger);
        const globs = (meta.globs || meta.glob || '').trim();
        const name = entry.name.replace(/\.md$/i, '');
        const description = (meta.description || meta.summary || '').replace(/\s+/g, ' ').trim();
        const rel = path.relative(repoRoot, full).replace(/\\/g, '/');
        out.push({
          name,
          path: full,
          rel: rel || `${entryDef.rel.replace(/\\/g, '/')}/${entry.name}`,
          description,
          trigger,
          globs,
          body: body.trim(),
          source: entryDef.source,
        });
      }
    }
  }

  return out;
}

/**
 * Formats discovered rules for inclusion in the system prompt.
 * - `always_on`: inlined in full (24 KB per file, ~60,000 chars total; overflow demoted to pointer).
 * - `model_decision` / `glob`: listed as catalog pointers (read on demand with read_file).
 * - `manual`: skipped.
 */
export function formatRulesForPrompt(
  rules: ProjectRule[],
  options: { alwaysOnOnly?: boolean } = {},
): string {
  const inlineParts: string[] = [];
  const catalogParts: string[] = [];
  let usedChars = 0;

  for (const rule of rules) {
    if (rule.trigger === 'manual') continue;
    if (rule.trigger === 'always_on') {
      if (!rule.body) continue;
      const { content } = truncateToBytesOnLineBoundary(rule.body, PROJECT_FILE_MAX_BYTES);
      if (usedChars + content.length <= PROJECT_TOTAL_MAX_CHARS) {
        usedChars += content.length;
        inlineParts.push(`### ${rule.rel}\n${content}`);
      } else {
        const desc = rule.description || 'project rule';
        catalogParts.push(`- ${rule.rel}: ${desc} (read with read_file when relevant)`);
      }
    } else if (!options.alwaysOnOnly) {
      const desc = rule.description || rule.name;
      const globSuffix = rule.globs ? ` (globs: ${rule.globs})` : '';
      catalogParts.push(`- ${rule.rel}: ${desc}${globSuffix}`);
    }
  }

  const sections: string[] = [];
  if (inlineParts.length > 0) {
    sections.push(inlineParts.join('\n\n'));
  }
  if (catalogParts.length > 0) {
    sections.push(
      `Additional rules (read with read_file when relevant to the task):\n${catalogParts.join('\n')}`,
    );
  }
  return sections.join('\n\n');
}

/**
 * Discovers workflow markdown files from `.agents/workflows`, `.agent/workflows`, `.devx/workflows`.
 */
export function discoverWorkflows(cwd: string): ProjectWorkflow[] {
  const out: ProjectWorkflow[] = [];
  const seenPaths = new Set<string>();
  const resolved = path.resolve(cwd);

  for (const entryDef of WORKFLOW_DIRS) {
    const dir = path.join(resolved, entryDef.rel);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue;
      const full = path.join(dir, entry.name);
      let real: string;
      try {
        real = fs.realpathSync(full);
        if (seenPaths.has(real)) continue;
      } catch {
        continue;
      }
      let raw: string;
      try {
        raw = fs.readFileSync(real, 'utf8');
      } catch {
        continue;
      }
      seenPaths.add(real);
      const { meta, body } = parseSimpleFrontmatter(raw);
      let description = (meta.description || meta.summary || '').replace(/\s+/g, ' ').trim();
      if (!description) {
        const heading = body.split('\n').find((l) => l.trim().startsWith('# '));
        if (heading) description = heading.replace(/^#\s*/, '').trim();
      }
      const name = entry.name.replace(/\.md$/i, '');
      out.push({
        name,
        path: full,
        rel: `${entryDef.rel.replace(/\\/g, '/')}/${entry.name}`,
        description,
        source: entryDef.source,
      });
    }
  }

  return out;
}

/**
 * Returns full project metadata for the Desktop Agent Project Page.
 */
export async function projectInfo(dir: string): Promise<ProjectInfoPayload> {
  const root = path.resolve(dir);
  const repoRoot = findRepoRoot(root);

  const instructions = discoverInstructionFiles(root).map((f) => {
    let size = Buffer.byteLength(f.content, 'utf8');
    try {
      size = fs.statSync(f.path).size;
    } catch {}
    return {
      path: f.path,
      rel: f.rel,
      size,
      kind: path.basename(f.path),
    };
  });

  const rules = discoverRules(root).map((r) => ({
    name: r.name,
    rel: r.rel,
    path: r.path,
    description: r.description,
    trigger: r.trigger,
    globs: r.globs,
    source: r.source,
  }));

  const workflows = discoverWorkflows(root).map((w) => ({
    name: w.name,
    rel: w.rel,
    path: w.path,
    description: w.description,
    source: w.source,
  }));

  const skills = discoverAgentSkills(root)
    .filter((s) => s.source === 'project')
    .map((s) => ({
      name: s.name,
      description: s.description,
      path: s.dir ? path.join(s.dir, 'SKILL.md') : '',
    }));

  const memoryPath = path.join(root, '.devx', 'memory.md');
  const memoryExists = fs.existsSync(memoryPath);
  const memoryText = memoryExists ? await MemoryManager.loadMemory(root) : '';

  const mcpPath = path.join(root, '.devx', 'mcp.json');
  const mcpExists = fs.existsSync(mcpPath);

  const hasAgentsDir =
    fs.existsSync(path.join(root, '.agents')) || fs.existsSync(path.join(root, '.agent'));
  const hasDevxDir = fs.existsSync(path.join(root, '.devx'));

  return {
    root,
    repoRoot,
    instructions,
    rules,
    workflows,
    skills,
    memory: {
      path: memoryPath,
      exists: memoryExists,
      text: memoryText,
    },
    hasAgentsDir,
    hasDevxDir,
    mcp: {
      path: mcpPath,
      exists: mcpExists,
    },
  };
}

export async function readProjectFile(root: string, rel: string): Promise<{ text: string; exists: boolean }> {
  if (!isWritableProjectRel(rel)) {
    throw new Error(`Disallowed project file path: ${rel}`);
  }
  const full = path.resolve(root, rel);
  if (!isPathInsideRoot(root, full)) {
    throw new Error(`Path escapes project root: ${rel}`);
  }
  try {
    const text = await fsPromises.readFile(full, 'utf8');
    return { text, exists: true };
  } catch (err: any) {
    if (err?.code === 'ENOENT') return { text: '', exists: false };
    throw err;
  }
}
