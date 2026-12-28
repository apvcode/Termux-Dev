import { afterEach, describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { buildSystemPrompt } from '../../src/prompts/builder.js';
import { MemoryManager } from '../../src/core/memory.js';

describe('system prompt', () => {
  for (const planMode of [false, true]) {
    const name = planMode ? 'plan' : 'agent';

    it(`tells the model to answer plainly, and a greeting directly without tools (${name} mode)`, async () => {
      const prompt = await buildSystemPrompt(planMode);
      expect(prompt).toMatch(/plainly and briefly/);
      expect(prompt).toMatch(/no tools/);
      expect(prompt).toMatch(/Never explore the project on your own initiative/);
      expect(prompt).toMatch(/Never use emoji/);
    });

    it(`stays short (${name} mode)`, async () => {
      // The prompt is sent with every request; the project memory and repo map come on top of it.
      const prompt = await buildSystemPrompt(planMode);
      const base = prompt.split('--- ')[0];
      expect(base.length).toBeLessThan(4200);
    });
  }

  it('keeps the plan headings that devx recognises and the plan_ready tool', async () => {
    const prompt = await buildSystemPrompt(true);
    expect(prompt).toContain('Цель и архитектурный обзор');
    expect(prompt).toContain('plan_ready');
  });

  it('agent mode names the tools it relies on', async () => {
    const prompt = await buildSystemPrompt(false);
    for (const tool of ['todo_list', 'diagnose_code', 'install_package', 'serve_preview', 'save_memory']) {
      expect(prompt).toContain(tool);
    }
  });
});

describe('the side question prompt (/btw)', () => {
  it('replaces the agent and plan modes with the read-only rules', async () => {
    const prompt = await buildSystemPrompt(false, undefined, 'side');
    const base = prompt.split('--- ')[0];
    expect(base).toContain('MODE: SIDE QUESTION');
    expect(base).not.toContain('MODE: AGENT');
    expect(base).not.toContain('MODE: PLAN');
    expect(base).toContain('read_file, list_dir, search, web_search, fetch_url');
    expect(base).toContain('nothing you do changes the project');
    expect(base).toContain('The main agent keeps doing the work');
  });

  it('has no instructions for tools the aside cannot call', async () => {
    const prompt = await buildSystemPrompt(false, undefined, 'side');
    const base = prompt.split('--- ')[0];
    expect(base).not.toContain('MCP (external tools)');
    expect(base).not.toContain('plan_ready');
    expect(base).not.toContain('todo_list');
    expect(base).not.toContain("'install_package'");
    expect(base).not.toContain("'ask_questions'");
  });

  it('still carries the project memory and the instructions of the project', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-btw-prompt-'));
    fs.mkdirSync(path.join(dir, '.devx'));
    fs.writeFileSync(path.join(dir, '.devx', 'memory.md'), '# Project Memory Bank\n• Use pnpm\n');
    fs.writeFileSync(path.join(dir, 'AGENTS.md'), 'Project rule: tests first.\n');
    const original = process.cwd();
    process.chdir(dir);
    try {
      const prompt = await buildSystemPrompt(false, undefined, 'side');
      expect(prompt).toContain('Use pnpm');
      expect(prompt).toContain('Project rule: tests first.');
    } finally {
      process.chdir(original);
    }
  });
});

describe('project memory in the prompt', () => {
  const original = process.cwd();
  afterEach(() => {
    process.chdir(original);
    MemoryManager.enabled = true;
  });

  const projectWithMemory = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-mem-'));
    fs.mkdirSync(path.join(dir, '.devx'));
    fs.writeFileSync(path.join(dir, '.devx', 'memory.md'), '# Project Memory Bank\n• Use pnpm, not npm\n');
    return dir;
  };

  it('puts the saved rules into the prompt', async () => {
    process.chdir(projectWithMemory());
    const prompt = await buildSystemPrompt(false);
    expect(prompt).toContain('Project Knowledge & Memory Bank');
    expect(prompt).toContain('Use pnpm, not npm');
    expect(await buildSystemPrompt(true)).toContain('Use pnpm, not npm');
  });

  it('a rule added with addFact is in the next prompt, and gone after clear', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-mem-'));
    process.chdir(dir);
    expect(await buildSystemPrompt(false)).not.toContain('Memory Bank');
    await MemoryManager.addFact('Tests live in tests/');
    await MemoryManager.addFact('Tests live in tests/');
    const prompt = await buildSystemPrompt(false);
    expect(prompt).toContain('Tests live in tests/');
    expect(prompt.split('Tests live in tests/').length - 1).toBe(1);
    await MemoryManager.clearMemory();
    expect(await buildSystemPrompt(false)).not.toContain('Memory Bank');
  });

  it('leaves the memory out when the settings switch is off, and does not ask the model to save', async () => {
    const dir = projectWithMemory();
    process.chdir(dir);
    expect(await buildSystemPrompt(false)).toContain('Use pnpm, not npm');   // on: it is there
    MemoryManager.enabled = false;
    const prompt = await buildSystemPrompt(false);
    expect(prompt).not.toContain('Memory Bank');
    expect(prompt).not.toContain('Use pnpm');
    expect(prompt).not.toContain('save_memory');
  });

  it('keeps asking for save_memory while the switch is on', async () => {
    MemoryManager.enabled = true;
    expect(await buildSystemPrompt(false)).toContain('save_memory');
  });
});

describe('rules in the prompt', () => {
  it('both modes forbid reading secrets and say what to do after a denial or a failure', async () => {
    for (const planMode of [false, true]) {
      const prompt = await buildSystemPrompt(planMode);
      expect(prompt).toContain('Never read, print or copy secrets');
      expect(prompt).toContain('~/.devxrc.json');
      expect(prompt).toContain('Action denied by user');
      expect(prompt).toContain('try one different approach at most');
    }
  });

  it('agent mode has the rules for editing and for long commands, plan mode does not need them', async () => {
    const agent = await buildSystemPrompt(false);
    expect(agent).toContain('Read a file before you edit it');
    expect(agent).toContain('120 s');
    expect(await buildSystemPrompt(true)).not.toContain('Read a file before you edit it');
  });
});

describe('codebase map switch in the prompt', () => {
  const original = process.cwd();
  afterEach(() => {
    process.chdir(original);
    MemoryManager.enabled = true;
  });

  const projectWithCode = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-map-'));
    fs.mkdirSync(path.join(dir, 'src'));
    fs.writeFileSync(path.join(dir, 'src', 'engine.ts'), 'export function runEngine() {}\n');
    return dir;
  };

  it('is there when nothing says otherwise', async () => {
    process.chdir(projectWithCode());
    const prompt = await buildSystemPrompt(false);
    expect(prompt).toContain('Codebase Map & Exported Symbols');
    expect(prompt).toContain('src/engine.ts');
    expect(await buildSystemPrompt(false, {})).toContain('src/engine.ts');
    expect(await buildSystemPrompt(false, { codebaseMap: true })).toContain('src/engine.ts');
  });

  it('is gone with codebaseMap: false', async () => {
    process.chdir(projectWithCode());
    const prompt = await buildSystemPrompt(false, { codebaseMap: false });
    expect(prompt).not.toContain('Codebase Map & Exported Symbols');
    expect(prompt).not.toContain('src/engine.ts');
  });

  it('understands the grouped form from the issue: context.codebaseMap', async () => {
    process.chdir(projectWithCode());
    expect(await buildSystemPrompt(false, { context: { codebaseMap: false } })).not.toContain('Codebase Map');
    expect(await buildSystemPrompt(true, { context: { codebaseMap: false } })).not.toContain('Codebase Map');
    expect(await buildSystemPrompt(false, { context: { codebaseMap: true } })).toContain('src/engine.ts');
  });

  it('the project file can switch it off, and a plain boolean is not a config', async () => {
    process.chdir(projectWithCode());
    const { applyLocalConfig, codebaseMapEnabled } = await import('../../src/core/local-config.js');
    const config: any = {};
    applyLocalConfig(config, { codebaseMap: false }, false);
    expect(codebaseMapEnabled(config)).toBe(false);
    // A boolean in .devx.json (`context: false`) means "no project context", not "map off".
    expect(codebaseMapEnabled({ context: false })).toBe(true);
    expect(codebaseMapEnabled(undefined)).toBe(true);
  });

  it('the grouped form in .devx.json also wins over a global "on"', async () => {
    process.chdir(projectWithCode());
    const { applyLocalConfig, codebaseMapEnabled } = await import('../../src/core/local-config.js');
    // The user's own file says on, the repository says off in the form the issue asks for.
    const config: any = { codebaseMap: true };
    applyLocalConfig(config, { context: { codebaseMap: false } }, true);
    expect(codebaseMapEnabled(config)).toBe(false);
    expect(await buildSystemPrompt(false, config)).not.toContain('Codebase Map');
    // An unrelated `context` block changes nothing.
    const other: any = {};
    applyLocalConfig(other, { context: { files: ['src'] } }, true);
    expect(codebaseMapEnabled(other)).toBe(true);
  });
});

describe('subagent prompt, lazy capabilities, and stable repoMapOverride', () => {
  it('builds a lean subagent prompt without lead/UI bloat', async () => {
    const ro = await buildSystemPrompt(false, undefined, 'subagent', undefined, {
      subagent: { id: 'sub_1', role: 'Auditor', mode: 'read_only', cwd: '/tmp/proj' },
    });
    expect(ro).toContain('sub_1: Auditor');
    expect(ro).toContain('READ-ONLY');
    expect(ro).toContain('Never read, print or copy secrets');
    expect(ro).not.toContain('todo_list');
    expect(ro).not.toContain('plan_ready');
    expect(ro).not.toContain('serve_preview');
    expect(ro).not.toContain('mcp_manage');
    expect(ro).not.toContain('Workspace Studio');
    expect(ro).not.toContain('Computer Use');

    const full = await buildSystemPrompt(false, undefined, 'subagent', undefined, {
      subagent: { id: 'sub_2', role: 'Implementer', mode: 'full', cwd: '/tmp/proj' },
    });
    expect(full).toContain('FULL EXECUTION');
    expect(full).toContain('diagnose_code');
    expect(full).toContain('edits[]');
    expect(full).not.toContain('todo_list');
    expect(full.length).toBeLessThan(2000);
  });

  it('uses repoMapOverride verbatim when supplied and skips map when empty string', async () => {
    const injected = await buildSystemPrompt(false, undefined, 'main', undefined, {
      repoMapOverride: '• src/custom.ts (hello)',
    });
    expect(injected).toContain('src/custom.ts (hello)');

    const skipped = await buildSystemPrompt(false, undefined, 'main', undefined, {
      repoMapOverride: '',
    });
    expect(skipped).not.toContain('Codebase Map & Exported Symbols');
  });

  it('mentions load_capability instead of full Workspace Studio/Computer Use guides when lazyCapabilities is true', async () => {
    const { registerComputerUseBridge } = await import('../../src/tools/computer-use.js');
    registerComputerUseBridge({
      isConnected: () => true,
      isControlEnabled: () => true,
      isChatVisionEnabled: () => true,
      getCapabilities: () => undefined,
      call: async () => ({ ok: true }),
    });
    try {
      const lazyPrompt = await buildSystemPrompt(false, undefined, 'main', undefined, {
        lazyCapabilities: true,
        repoMapOverride: '',
      });
      expect(lazyPrompt).toContain('load_capability');
      expect(lazyPrompt).toContain('computer_use');
      expect(lazyPrompt).not.toContain('computer_draw_svg');
    } finally {
      registerComputerUseBridge(null);
    }
  });
});
