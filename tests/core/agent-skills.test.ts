import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createAgentSkillTool,
  discoverAgentSkills,
  formatAgentSkillsCatalog,
} from '../../src/core/agent-skills.js';
import { buildSystemPrompt } from '../../src/prompts/builder.js';
import { GUIDE_INDEX } from '../../src/serve/system-prompt.js';
import { PersonalStore } from '../../src/serve/personal-store.js';
import { ChatStore } from '../../src/serve/chat-store.js';
import { NotebookStore } from '../../src/serve/notebook-store.js';

const tmpDirs: string[] = [];
afterEach(() => {
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe('agent skills & prompt cleanup', () => {
  it('discovers built-in skills and lets project .devx/skills override them', () => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-skills-'));
    tmpDirs.push(cwd);

    const skillDir = path.join(cwd, '.devx', 'skills', 'frontend-design');
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(
      path.join(skillDir, 'SKILL.md'),
      '---\nname: frontend-design\ndescription: Project custom design guide\n---\n\n# Custom Design',
      'utf8',
    );

    const found = discoverAgentSkills(cwd);
    const fe = found.find((s) => s.name === 'frontend-design');
    expect(fe?.source).toBe('project');
    expect(fe?.description).toBe('Project custom design guide');
    expect(found.some((s) => s.name === 'debugging')).toBe(true);
    expect(found.some((s) => s.name === 'code-review')).toBe(true);
  });

  it('reads built-in and disk skills safely and blocks path traversal', async () => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-skill-read-'));
    tmpDirs.push(cwd);
    const secret = path.join(cwd, 'secret.txt');
    fs.writeFileSync(secret, 'TOP_SECRET', 'utf8');

    const skillDir = path.join(cwd, '.agents', 'skills', 'custom-check');
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(
      path.join(skillDir, 'SKILL.md'),
      '---\nname: custom-check\ndescription: Custom verification\n---\n\nRun checks.',
      'utf8',
    );

    const tool = createAgentSkillTool(() => cwd);
    const builtin = await tool.execute({ name: 'debugging' }, {} as any, { cwd });
    expect(builtin).toContain('Systematic Debugging');

    const disk = await tool.execute({ name: 'custom-check' }, {} as any, { cwd });
    expect(disk).toContain('Run checks.');

    const traversal = await tool.execute({ name: 'custom-check', path: '../../../secret.txt' }, {} as any, { cwd });
    expect(traversal).toMatch(/Access denied/i);
    expect(traversal).not.toContain('TOP_SECRET');
  });

  it('injects Agent Skills after the base --- section so base prompt stays under budget', async () => {
    const prompt = await buildSystemPrompt(false);
    expect(prompt.split('--- ')[0].length).toBeLessThan(4200);
    expect(prompt).toContain('Agent Skills');
    expect(prompt).toContain('frontend-design');
    const catalog = formatAgentSkillsCatalog(discoverAgentSkills(process.cwd()));
    expect(catalog.length).toBeGreaterThan(0);
  });

  it('removes duplicate Workspace Studio and Screen Vision blocks from GUIDE_INDEX', () => {
    expect(GUIDE_INDEX).not.toContain('## Workspace Studio');
    expect(GUIDE_INDEX).not.toContain('## Screen Vision');
  });

  it('keeps Desktop Chat collectSkillsPrompt stable even when loadedSkills is passed', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-chat-skills-'));
    tmpDirs.push(dir);
    const chatStore = new ChatStore(dir);
    const notebookStore = new NotebookStore(dir, chatStore);
    const personalStore = new PersonalStore(dir, chatStore, notebookStore);

    const before = personalStore.collectSkillsPrompt('hello', null, { compact: true, loadedSkills: [] });
    const after = personalStore.collectSkillsPrompt('hello', null, { compact: true, loadedSkills: ['workspace-studio', 'docx'] });
    expect(after).toBe(before);
    expect(after).not.toContain('### Loaded Skill');
  });
});
