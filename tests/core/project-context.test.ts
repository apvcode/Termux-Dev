import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { CustomCommandManager } from '../../src/core/commands.js';
import {
  discoverInstructionFiles,
  discoverRules,
  discoverWorkflows,
  findRepoRoot,
  formatRulesForPrompt,
  isDeletableProjectRel,
  isWritableProjectRel,
  PROJECT_FILE_MAX_BYTES,
  projectInfo,
} from '../../src/core/project-context.js';

const tmpDirs: string[] = [];

function makeTempDir(prefix = 'devx-projctx-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

function writeFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('project-context instructions', () => {
  it('stops walking at repo root containing .git and deduplicates identical content', () => {
    const outer = makeTempDir('devx-outer-');
    const repo = path.join(outer, 'repo');
    const sub = path.join(repo, 'packages', 'app');
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    fs.mkdirSync(sub, { recursive: true });

    writeFile(path.join(outer, 'AGENTS.md'), 'SHOULD NOT LOAD');
    writeFile(path.join(repo, 'AGENTS.md'), 'ROOT AGENTS RULE');
    writeFile(path.join(repo, 'GEMINI.md'), 'ROOT AGENTS RULE'); // duplicate content
    writeFile(path.join(sub, 'AGENTS.md'), 'SUB AGENTS RULE');

    expect(findRepoRoot(sub)).toBe(path.resolve(repo));

    const found = discoverInstructionFiles(sub).filter((f) => f.rel !== '~/.devx/AGENTS.md');
    expect(found.map((f) => f.rel)).toEqual(['AGENTS.md', 'packages/app/AGENTS.md']);
    expect(found.some((f) => f.content.includes('SHOULD NOT LOAD'))).toBe(false);
    expect(found[0].content).toContain('ROOT AGENTS RULE');
    expect(found[1].content).toContain('SUB AGENTS RULE');
  });

  it('without .git returns only cwd and does not walk up', () => {
    const parent = makeTempDir('devx-nogit-');
    const child = path.join(parent, 'child');
    fs.mkdirSync(child, { recursive: true });

    writeFile(path.join(parent, 'AGENTS.md'), 'PARENT SHOULD NOT LOAD');
    writeFile(path.join(child, 'CLAUDE.md'), 'CHILD CLAUDE');

    expect(findRepoRoot(child)).toBe(path.resolve(child));

    const found = discoverInstructionFiles(child).filter((f) => f.rel !== '~/.devx/AGENTS.md');
    expect(found.map((f) => f.rel)).toEqual(['CLAUDE.md']);
    expect(found[0].content).toContain('CHILD CLAUDE');
  });

  it('truncates instruction files larger than 24 KB on a line boundary', () => {
    const repo = makeTempDir('devx-trunc-');
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    const lines = Array.from({ length: 800 }, (_, i) => `Line ${i}: ${'x'.repeat(50)}`);
    writeFile(path.join(repo, 'AGENTS.md'), lines.join('\n'));

    const found = discoverInstructionFiles(repo).filter((f) => f.rel !== '~/.devx/AGENTS.md');
    expect(found).toHaveLength(1);
    expect(found[0].truncated).toBe(true);
    expect(found[0].content).toContain('[truncated to');
    expect(Buffer.byteLength(found[0].content, 'utf8')).toBeLessThan(PROJECT_FILE_MAX_BYTES + 128);
  });
});

describe('project-context rules', () => {
  it('discovers rules in .agents/rules and .devx/rules and respects triggers', () => {
    const repo = makeTempDir('devx-rules-');
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });

    writeFile(path.join(repo, '.agents', 'rules', 'always-default.md'), 'Default always-on rule.');
    writeFile(
      path.join(repo, '.agents', 'rules', 'model-dec.md'),
      '---\ndescription: Use when editing SQL\ntrigger: model_decision\n---\n\nAlways parameterize queries.',
    );
    writeFile(
      path.join(repo, '.agents', 'rules', 'glob-rule.md'),
      '---\ndescription: TS style\ntrigger: glob\nglobs: "*.ts, *.tsx"\n---\n\nUse strict types.',
    );
    writeFile(
      path.join(repo, '.agents', 'rules', 'manual-rule.md'),
      '---\ndescription: Manual only\ntrigger: manual\n---\n\nNever auto inject.',
    );
    writeFile(
      path.join(repo, '.devx', 'rules', 'devx-always.md'),
      '---\ndescription: DevX rule\ntrigger: always_on\n---\n\nKeep builds low resource.',
    );

    const rules = discoverRules(repo);
    expect(rules).toHaveLength(5);

    const full = formatRulesForPrompt(rules);
    expect(full).toContain('Default always-on rule.');
    expect(full).toContain('Keep builds low resource.');
    expect(full).toContain('.agents/rules/model-dec.md: Use when editing SQL');
    expect(full).not.toContain('Always parameterize queries.');
    expect(full).toContain('.agents/rules/glob-rule.md: TS style (globs: *.ts, *.tsx)');
    expect(full).not.toContain('Use strict types.');
    expect(full).not.toContain('Never auto inject.');
    expect(full).not.toContain('manual-rule.md');

    const alwaysOnly = formatRulesForPrompt(rules, { alwaysOnOnly: true });
    expect(alwaysOnly).toContain('Default always-on rule.');
    expect(alwaysOnly).not.toContain('model-dec.md');
    expect(alwaysOnly).not.toContain('glob-rule.md');
  });
});

describe('project-context workflows & commands', () => {
  it('loads .agents/workflows as slash commands with frontmatter description', async () => {
    const repo = makeTempDir('devx-wf-');
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    writeFile(
      path.join(repo, '.agents', 'workflows', 'deploy-check.md'),
      '---\ndescription: Verify deploy checklist\n---\n\nRun smoke checks for $ARG.',
    );

    const wfs = discoverWorkflows(repo);
    expect(wfs).toHaveLength(1);
    expect(wfs[0].name).toBe('deploy-check');
    expect(wfs[0].description).toBe('Verify deploy checklist');

    const cmds = await CustomCommandManager.listCommands(true, repo);
    const cmd = cmds.find((c) => c.name === 'deploy-check');
    expect(cmd).toBeDefined();
    expect(cmd?.cmd).toBe('/deploy-check');
    expect(cmd?.desc).toBe('Verify deploy checklist');
    expect(cmd?.promptTemplate).toContain('Run smoke checks');
  });
});

describe('project-context write whitelist', () => {
  it('allows only whitelisted relative paths and rejects traversal / invalid names', () => {
    expect(isWritableProjectRel('AGENTS.md')).toBe(true);
    expect(isWritableProjectRel('GEMINI.md')).toBe(true);
    expect(isWritableProjectRel('CLAUDE.md')).toBe(true);
    expect(isWritableProjectRel('.devx/memory.md')).toBe(true);
    expect(isWritableProjectRel('.agents/rules/style.md')).toBe(true);
    expect(isWritableProjectRel('.agents/workflows/check_1.md')).toBe(true);
    expect(isWritableProjectRel('.devx/rules/low-res.md')).toBe(true);

    expect(isWritableProjectRel('../AGENTS.md')).toBe(false);
    expect(isWritableProjectRel('/etc/passwd')).toBe(false);
    expect(isWritableProjectRel('.agents/rules/a b.md')).toBe(false);
    expect(isWritableProjectRel('.agents/rules/sub/a.md')).toBe(false);
    expect(isWritableProjectRel('.agents\\rules\\a.md')).toBe(false);
    expect(isWritableProjectRel('.devx/mcp.json')).toBe(false);

    expect(isDeletableProjectRel('.agents/rules/style.md')).toBe(true);
    expect(isDeletableProjectRel('.agents/workflows/check.md')).toBe(true);
    expect(isDeletableProjectRel('.devx/rules/a.md')).toBe(true);
    expect(isDeletableProjectRel('AGENTS.md')).toBe(false);
    expect(isDeletableProjectRel('.devx/memory.md')).toBe(false);
  });

  it('projectInfo aggregates metadata cleanly', async () => {
    const repo = makeTempDir('devx-info-');
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    writeFile(path.join(repo, 'AGENTS.md'), '# Project');
    writeFile(path.join(repo, '.agents', 'rules', 'r1.md'), 'Rule 1');
    writeFile(path.join(repo, '.agents', 'workflows', 'w1.md'), '---\ndescription: W1\n---\n\nDo w1');
    writeFile(path.join(repo, '.devx', 'memory.md'), '• remembered');

    const info = await projectInfo(repo);
    expect(info.hasAgentsDir).toBe(true);
    expect(info.hasDevxDir).toBe(true);
    expect(info.instructions.some((i) => i.rel === 'AGENTS.md')).toBe(true);
    expect(info.rules.some((r) => r.name === 'r1')).toBe(true);
    expect(info.workflows.some((w) => w.name === 'w1')).toBe(true);
    expect(info.memory.exists).toBe(true);
    expect(info.memory.text).toContain('remembered');
  });
});
