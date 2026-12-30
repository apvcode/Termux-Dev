import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import JSZip from 'jszip';
import type { Tool, ToolExecutionContext } from './types.js';
import { isPathInsideRoot } from './win-proc.js';

export interface AgentSkill {
  name: string;
  description: string;
  source: 'project' | 'user' | 'builtin';
  dir?: string;
  body?: string;
}

const MAX_SKILLS_IN_CATALOG = 40;
const MAX_DESC_CHARS = 180;
const MAX_SKILL_OUTPUT_CHARS = 24_000;
const MAX_SKILL_READ_BYTES = 1_000_000;
const MAX_SKILL_ZIP_BYTES = 25 * 1024 * 1024;
const MAX_SKILL_EXTRA_BYTES = 2 * 1024 * 1024;
const MAX_SKILL_ZIP_FILES = 200;

export function slugifySkillName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  if (slug) return slug;
  const hash = crypto.createHash('sha1').update(name).digest('hex').slice(0, 8);
  return `skill-${hash}`;
}

export function formatSkillMarkdown(name: string, description: string, instructions: string): string {
  const cleanName = name.replace(/[\r\n]+/g, ' ').trim();
  const cleanDesc = (description || cleanName)
    .replace(/\s+/g, ' ')
    .replace(/"/g, "'")
    .trim()
    .slice(0, 500);
  const body = instructions.trim();
  return `---\nname: ${cleanName}\ndescription: "${cleanDesc}"\n---\n\n${body}\n`;
}

function stripFrontmatterBody(text: string): string {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) return normalized.trim();
  const rest = normalized.slice(4);
  const endMatch = /\n---[ \t]*(?:\n|$)/.exec(rest);
  if (!endMatch) return normalized.trim();
  return rest.slice(endMatch.index + endMatch[0].length).trim();
}

export function getUserSkillsDir(): string {
  return path.join(os.homedir(), '.devx', 'skills');
}

function getSkillsJsonPath(): string {
  return path.join(os.homedir(), '.devx', 'skills.json');
}

function syncSkillToPersonalStoreJson(skill: {
  name: string;
  description: string;
  instructionsMarkdown: string;
}): void {
  const filePath = getSkillsJsonPath();
  let raw: any = {};
  try {
    if (fs.existsSync(filePath)) {
      raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  } catch {
    raw = {};
  }
  const userSkills: any[] = Array.isArray(raw)
    ? raw
    : Array.isArray(raw?.userSkills)
      ? raw.userSkills
      : [];
  const builtinOverrides: Record<string, boolean> =
    !Array.isArray(raw) && raw?.builtinOverrides && typeof raw.builtinOverrides === 'object'
      ? raw.builtinOverrides
      : {};

  const slug = slugifySkillName(skill.name);
  const now = Date.now();
  const existingIdx = userSkills.findIndex(
    (s) => !s?.builtin && (String(s?.slug || '').toLowerCase() === slug || String(s?.name || '').toLowerCase() === skill.name.toLowerCase()),
  );

  if (existingIdx >= 0) {
    const prev = userSkills[existingIdx];
    userSkills[existingIdx] = {
      ...prev,
      name: skill.name,
      slug,
      description: skill.description || skill.name,
      instructionsMarkdown: skill.instructionsMarkdown,
      enabled: true,
      deletedAt: null,
      updatedAt: now,
    };
  } else {
    userSkills.push({
      schemaVersion: 1,
      type: 'Skill',
      id: crypto.randomUUID(),
      name: skill.name,
      slug,
      description: skill.description || skill.name,
      slashCommand: null,
      builtin: false,
      enabled: true,
      scope: 'user',
      projectId: null,
      instructionsMarkdown: skill.instructionsMarkdown,
      files: [],
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });
  }

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ userSkills, builtinOverrides }, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

export function installUserSkill(input: {
  name: string;
  description: string;
  instructions: string;
  extraFiles?: Array<{ relPath: string; content: Buffer }>;
}): { name: string; slug: string; dir: string } {
  const name = String(input.name ?? '').trim().slice(0, 80);
  if (!name) throw new Error('Skill name is required');
  const description = String(input.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 500) || name;
  const instructions = String(input.instructions ?? '').trim();
  if (!instructions) throw new Error('Skill instructions are required');

  const slug = slugifySkillName(name);
  const skillsRoot = getUserSkillsDir();
  const skillDir = path.join(skillsRoot, slug);
  fs.mkdirSync(skillDir, { recursive: true });

  const skillMd = formatSkillMarkdown(name, description, instructions);
  fs.writeFileSync(path.join(skillDir, 'SKILL.md'), skillMd, 'utf8');

  if (Array.isArray(input.extraFiles)) {
    const realRoot = fs.realpathSync(skillDir);
    for (const f of input.extraFiles) {
      const rel = String(f.relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
      if (!rel || rel === 'SKILL.md' || rel.includes('\0') || rel.split('/').some((seg) => seg === '..')) {
        continue;
      }
      if (f.content.length > MAX_SKILL_EXTRA_BYTES) continue;
      const dest = path.resolve(realRoot, rel);
      if (!isPathInsideRoot(realRoot, dest)) continue;
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, f.content);
    }
  }

  try {
    syncSkillToPersonalStoreJson({ name, description, instructionsMarkdown: instructions });
  } catch {
    // Best-effort bridge sync.
  }

  return { name, slug, dir: skillDir };
}

export async function installSkillsFromZipBuffer(
  buf: Buffer,
): Promise<Array<{ name: string; slug: string; dir: string }>> {
  if (buf.length > MAX_SKILL_ZIP_BYTES) {
    throw new Error('Zip archive is too large (max 25 MB).');
  }
  const zip = await JSZip.loadAsync(buf);
  const entries = Object.values(zip.files).filter(
    (e) => !e.dir && !e.name.startsWith('__MACOSX/') && !e.name.includes('/__MACOSX/'),
  );
  const skillEntries = entries
    .filter((e) => {
      const norm = e.name.replace(/\\/g, '/');
      return norm === 'SKILL.md' || norm.endsWith('/SKILL.md');
    })
    .sort((a, b) => a.name.length - b.name.length);

  if (skillEntries.length === 0) {
    throw new Error('No SKILL.md files found inside the archive.');
  }

  const installed: Array<{ name: string; slug: string; dir: string }> = [];
  const usedPrefixes: string[] = [];
  let totalFiles = 0;

  for (const skillEntry of skillEntries) {
    const normPath = skillEntry.name.replace(/\\/g, '/');
    const prefix = normPath === 'SKILL.md' ? '' : normPath.slice(0, -'SKILL.md'.length);
    if (usedPrefixes.some((p) => p && prefix.startsWith(p))) continue;

    const raw = await skillEntry.async('string');
    const header = parseSkillFrontmatter(raw);
    if (!header) continue;
    const body = stripFrontmatterBody(raw);
    if (!body) continue;

    const extraFiles: Array<{ relPath: string; content: Buffer }> = [];
    for (const ent of entries) {
      if (totalFiles >= MAX_SKILL_ZIP_FILES) break;
      const entNorm = ent.name.replace(/\\/g, '/');
      if (prefix && !entNorm.startsWith(prefix)) continue;
      if (entNorm === normPath) continue;
      const relPath = prefix ? entNorm.slice(prefix.length) : entNorm;
      if (!relPath || relPath.startsWith('/') || relPath.split('/').some((seg) => seg === '..')) continue;
      const data = await ent.async('nodebuffer');
      if (data.length > MAX_SKILL_EXTRA_BYTES) continue;
      extraFiles.push({ relPath, content: data });
      totalFiles++;
    }

    const res = installUserSkill({
      name: header.name,
      description: header.description,
      instructions: body,
      extraFiles,
    });
    installed.push(res);
    usedPrefixes.push(prefix);
  }

  if (installed.length === 0) {
    throw new Error('Archive contained SKILL.md files without valid YAML frontmatter (name + description).');
  }
  return installed;
}

export const BUILTIN_AGENT_SKILLS: AgentSkill[] = [
  {
    name: 'frontend-design',
    description: 'Design and build clean, cohesive, responsive UI with strong visual hierarchy, spacing, typography, and real interactive states.',
    source: 'builtin',
    body: `# Frontend Design

- **Inspect existing design system first**: reuse the project's CSS variables, spacing scale, typography, and icon library instead of inventing conflicting colors or styles.
- **Visual hierarchy**: establish clear focal points via size, weight, and spacing contrast — not noisy borders or rainbow badges.
- **Spacing & alignment**: keep consistent padding/gap rhythm (e.g. 4/8/12/16/24px), align baselines and edges precisely, and prevent text overlap or clipping across viewport widths.
- **Color discipline**: keep surfaces calm and monochrome with at most 1-2 purposeful accents; verify text contrast for both dark and light themes.
- **Complete interactive states**: always handle hover, focus-visible, active, disabled, loading, empty, and error states.
- **Performance**: avoid stacking heavy backdrop-filter blur on large or animated layers; prefer transform/opacity transitions over layout-thrashing properties.
- **Verify visually/structurally**: run typecheck/build and inspect layout constraints before finishing.`,
  },
  {
    name: 'debugging',
    description: 'Systematic bug isolation and root-cause debugging: reproduce reliably, trace full errors, form falsifiable hypotheses, and add regression tests.',
    source: 'builtin',
    body: `# Systematic Debugging

- **Read the full error**: inspect the complete stack trace, exit code, and surrounding code before proposing a fix. Never patch blindly from a truncated line.
- **Reproduce first**: confirm the failing behavior with the smallest command or test that triggers it.
- **Find the root cause**: trace data flow backwards from the symptom to the first invalid state or contract mismatch. Do not silence exceptions with empty try/catch blocks or speculative fallbacks.
- **One clean hypothesis at a time**: test the simplest explanation first. If two attempts fail, pause and re-check your assumptions instead of repeating variations.
- **Fix the minimal scope**: change only what resolves the cause, keeping surrounding behavior intact.
- **Prevent regressions**: add or update a focused test when feasible, then re-run the failing repro plus related tests and build checks.`,
  },
  {
    name: 'code-review',
    description: 'Structured review checklist for security, concurrency, error handling, edge cases, contract mismatches, resource leaks, and test gaps.',
    source: 'builtin',
    body: `# Code Review Checklist

- **Correctness & edge cases**: empty/null/undefined inputs, off-by-one bounds, CRLF vs LF, Unicode, large inputs, and partial failures.
- **Security**: path traversal (resolve + containment + symlinks), command/flag/SQL/HTML injection, secret leakage into logs or prompts, auth/permission bypasses.
- **Concurrency & lifecycle**: race conditions, stale closures, uncancelled timers/listeners/streams, duplicate event emission, and proper cleanup on abort or shutdown.
- **Error handling**: explicit propagation of real failures, no swallowed errors, atomic writes/rollbacks for multi-step mutations.
- **Contracts & compatibility**: verify callers, serialized formats, and API signatures match across module boundaries.
- **Tests & verification**: confirm changed behavior is covered by focused assertions and actually passes build/test checks.
- **Report format**: list concrete findings with exact file paths, line numbers, severity, and minimal suggested fixes.`,
  },
];

export function parseSkillFrontmatter(text: string): { name: string; description: string } | null {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n') && normalized !== '---') return null;
  const rest = normalized.slice(3);
  const endMatch = /\n---[ \t]*(?:\n|$)/.exec(rest);
  if (!endMatch || endMatch.index <= 0) return null;
  const lines = rest.slice(0, endMatch.index).split('\n');
  const map: Record<string, string> = {};
  const keyRe = /^([A-Za-z_][A-Za-z0-9_-]*):\s*(.*)$/;
  for (let i = 0; i < lines.length; i++) {
    const m = keyRe.exec(lines[i]);
    if (!m) continue;
    const key = m[1];
    let val = m[2].trim();
    if (val.startsWith('|') || val.startsWith('>')) {
      const folded = val.startsWith('>');
      const block: string[] = [];
      while (i + 1 < lines.length && (lines[i + 1].trim() === '' || /^[ \t]/.test(lines[i + 1]))) {
        block.push(lines[++i].trim());
      }
      val = block.join(folded ? ' ' : '\n').trim();
    } else if (val === '') {
      while (i + 1 < lines.length && /^[ \t-]/.test(lines[i + 1])) i++;
    } else {
      val = val.replace(/^["'](.*)["']$/, '$1').trim();
    }
    map[key] = val;
  }
  const name = (map.name || '').trim();
  const description = (map.description || '').replace(/\s+/g, ' ').trim();
  if (!name || !description) return null;
  return { name, description };
}

function scanSkillsDir(dir: string, source: 'project' | 'user'): AgentSkill[] {
  const found: AgentSkill[] = [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) continue;
    const skillDir = path.join(dir, entry.name);
    const skillFile = path.join(skillDir, 'SKILL.md');
    try {
      const realRoot = fs.realpathSync(skillDir);
      const realFile = fs.realpathSync(skillFile);
      if (!isPathInsideRoot(realRoot, realFile)) continue;
      const stat = fs.statSync(realFile);
      if (!stat.isFile() || stat.size > MAX_SKILL_READ_BYTES) continue;
      const raw = fs.readFileSync(realFile, 'utf8');
      const header = parseSkillFrontmatter(raw);
      if (!header) continue;
      found.push({
        name: header.name,
        description: header.description,
        source,
        dir: skillDir,
      });
    } catch {
      // Ignore unreadable or malformed skill folders.
    }
  }
  return found;
}

/**
 * Discovers available skills for Agent mode.
 * Priority: <cwd>/.devx/skills -> <cwd>/.agents/skills -> <cwd>/.agent/skills -> ~/.devx/skills -> built-ins.
 */
export function discoverAgentSkills(cwd: string): AgentSkill[] {
  const byKey = new Map<string, AgentSkill>();
  const add = (skill: AgentSkill) => {
    const key = skill.name.toLowerCase();
    if (!byKey.has(key)) byKey.set(key, skill);
  };

  for (const s of scanSkillsDir(path.join(cwd, '.devx', 'skills'), 'project')) add(s);
  for (const s of scanSkillsDir(path.join(cwd, '.agents', 'skills'), 'project')) add(s);
  for (const s of scanSkillsDir(path.join(cwd, '.agent', 'skills'), 'project')) add(s);
  for (const s of scanSkillsDir(getUserSkillsDir(), 'user')) add(s);
  try {
    const jsonPath = getSkillsJsonPath();
    if (fs.existsSync(jsonPath)) {
      const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
      const list: any[] = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.userSkills)
          ? parsed.userSkills
          : [];
      for (const rec of list) {
        if (!rec || rec.deletedAt || rec.builtin || rec.enabled === false) continue;
        const name = String(rec.name || '').trim();
        const body = String(rec.instructionsMarkdown || '').trim();
        if (!name || !body) continue;
        add({
          name,
          description: String(rec.description || name).trim(),
          source: 'user',
          body,
        });
      }
    }
  } catch {
    // Ignore unreadable skills.json bridge file.
  }
  for (const s of BUILTIN_AGENT_SKILLS) add(s);

  return Array.from(byKey.values());
}

export function formatAgentSkillsCatalog(skills: AgentSkill[]): string {
  if (skills.length === 0) return '';
  return skills
    .slice(0, MAX_SKILLS_IN_CATALOG)
    .map((s) => {
      const clean = s.description.replace(/\s+/g, ' ').trim();
      const desc = clean.length > MAX_DESC_CHARS ? `${clean.slice(0, MAX_DESC_CHARS)}...` : clean;
      return `- ${s.name}: ${desc}`;
    })
    .join('\n');
}

function listSkillFiles(rootDir: string): string[] {
  const out: string[] = [];
  const walk = (dir: string, relBase: string, depth: number) => {
    if (depth > 3 || out.length >= 40) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= 40 || e.name.startsWith('.')) continue;
      const rel = relBase ? `${relBase}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(dir, e.name), rel, depth + 1);
      else if (e.isFile() && rel !== 'SKILL.md') out.push(rel);
    }
  };
  walk(rootDir, '', 0);
  return out;
}

export function createInstallSkillTool(getCwd: () => string = () => process.cwd()): Tool {
  return {
    name: 'skill_install',
    definition: {
      name: 'skill_install',
      description:
        'Install or update reusable user skills globally (available in CLI, Agent, Chat, and synced devices). Either pass zip_path to a .zip/.skill archive containing one or more SKILL.md folders, or pass name, description, and instructions to create a skill directly.',
      parameters: {
        type: 'object',
        properties: {
          zip_path: {
            type: 'string',
            description: 'Optional path to a .zip or .skill archive containing one or more SKILL.md folders.',
          },
          name: { type: 'string', description: 'Skill name (required when zip_path is omitted).' },
          description: { type: 'string', description: 'Short description of when to use this skill.' },
          instructions: { type: 'string', description: 'Full Markdown instructions for the skill.' },
        },
      },
    },
    validateArgs(args: any) {
      const hasZip = typeof args?.zip_path === 'string' && args.zip_path.trim().length > 0;
      if (hasZip) return;
      if (!args?.name || typeof args.name !== 'string' || !args.name.trim()) {
        throw new Error('Either zip_path or name + instructions is required');
      }
      if (!args?.instructions || typeof args.instructions !== 'string' || !args.instructions.trim()) {
        throw new Error('instructions is required when zip_path is omitted');
      }
    },
    async execute(args: any, _config?: any, context?: ToolExecutionContext) {
      const cwd = context?.cwd || getCwd();
      const zipPath = typeof args?.zip_path === 'string' ? args.zip_path.trim() : '';
      if (zipPath) {
        const resolved = path.isAbsolute(zipPath) ? zipPath : path.resolve(cwd, zipPath);
        if (!fs.existsSync(resolved)) {
          return `Archive not found: ${resolved}`;
        }
        const stat = fs.statSync(resolved);
        if (!stat.isFile()) return `Not a file: ${resolved}`;
        if (stat.size > MAX_SKILL_ZIP_BYTES) {
          return `Archive is too large (${Math.round(stat.size / (1024 * 1024))} MB, max 25 MB).`;
        }
        const buf = fs.readFileSync(resolved);
        const installed = await installSkillsFromZipBuffer(buf);
        const names = installed.map((s) => s.name).join(', ');
        return `Installed ${installed.length} skill(s) globally (CLI, Agent, Chat, Sync): ${names}.`;
      }
      const res = installUserSkill({
        name: String(args.name),
        description: String(args.description || args.name),
        instructions: String(args.instructions),
      });
      return `Installed skill "${res.name}" (${res.slug}) globally for CLI, Agent, Chat, and Sync at ${res.dir}.`;
    },
  };
}

export function createAgentSkillTool(getCwd: () => string = () => process.cwd()): Tool {
  return {
    name: 'skill_read',
    definition: {
      name: 'skill_read',
      description:
        'Load a SKILL.md guide by name from the Agent Skills catalog (or read a relative text file inside that skill directory). Call only when a task matches the skill description.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Skill name from the Agent Skills catalog.' },
          path: { type: 'string', description: 'Optional relative file inside the skill directory (default: SKILL.md).' },
        },
        required: ['name'],
      },
    },
    validateArgs(args: any) {
      if (!args?.name || typeof args.name !== 'string' || !args.name.trim()) {
        throw new Error('name is required');
      }
      if (args.path !== undefined && typeof args.path !== 'string') {
        throw new Error('path must be a string');
      }
    },
    async execute(args: any, _config?: any, context?: ToolExecutionContext) {
      const cwd = context?.cwd || getCwd();
      const skills = discoverAgentSkills(cwd);
      const requested = args.name.trim().toLowerCase();
      const skill = skills.find((s) => s.name.toLowerCase() === requested);
      if (!skill) {
        const names = skills.map((s) => s.name).join(', ');
        return `Skill "${args.name}" not found. Available skills: ${names || 'none'}.`;
      }

      const relPath = typeof args.path === 'string' && args.path.trim() ? args.path.trim() : 'SKILL.md';
      if (!skill.dir) {
        if (relPath !== 'SKILL.md') {
          return `Built-in skill "${skill.name}" has only SKILL.md (no extra file "${relPath}").`;
        }
        return `[Skill "${skill.name}"]\n\n${skill.body || ''}`;
      }

      if (path.isAbsolute(relPath) || relPath.includes('\0')) {
        return `Invalid skill file path "${relPath}".`;
      }

      let realRoot: string;
      try {
        realRoot = fs.realpathSync(skill.dir);
      } catch {
        return `Skill directory for "${skill.name}" is unavailable.`;
      }

      const candidate = path.resolve(realRoot, relPath);
      if (candidate !== realRoot && !isPathInsideRoot(realRoot, candidate)) {
        return `Access denied: "${relPath}" escapes skill directory.`;
      }

      let realTarget: string;
      try {
        realTarget = fs.realpathSync(candidate);
      } catch {
        return `File "${relPath}" not found in skill "${skill.name}".`;
      }

      if (realTarget === realRoot) {
        return `Path "${relPath}" is the skill directory, not a file.`;
      }
      if (!isPathInsideRoot(realRoot, realTarget)) {
        return `Access denied: "${relPath}" escapes skill directory.`;
      }

      let buf: Buffer;
      try {
        const stat = fs.statSync(realTarget);
        if (!stat.isFile()) {
          return `Path "${relPath}" in skill "${skill.name}" is not a regular file.`;
        }
        if (stat.size > MAX_SKILL_READ_BYTES) {
          return `File "${relPath}" in skill "${skill.name}" is too large (${Math.round(stat.size / 1024)} KB).`;
        }
        buf = fs.readFileSync(realTarget);
      } catch (err: any) {
        return `Failed to read "${relPath}" in skill "${skill.name}": ${err?.message ?? err}`;
      }

      if (buf.subarray(0, 2000).includes(0)) {
        return `File "${relPath}" in skill "${skill.name}" is binary and cannot be shown.`;
      }

      const raw = buf.toString('utf8');
      const truncated = raw.length > MAX_SKILL_OUTPUT_CHARS;
      const body = truncated ? `${raw.slice(0, MAX_SKILL_OUTPUT_CHARS)}\n\n[... truncated]` : raw;
      const extras = relPath === 'SKILL.md' ? listSkillFiles(realRoot) : [];
      const footer = extras.length > 0 ? `\n\n[Other files in this skill: ${extras.join(', ')}]` : '';
      return `[Skill "${skill.name}", ${relPath}]\n\n${body}${footer}`;
    },
  };
}
