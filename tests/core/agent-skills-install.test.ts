import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import JSZip from 'jszip';

let tmpHome = '';

vi.mock('os', async (importOriginal) => {
  const mod = await importOriginal<typeof import('os')>();
  return {
    ...mod,
    default: {
      ...mod.default,
      homedir: () => tmpHome || mod.default.homedir(),
    },
    homedir: () => tmpHome || mod.homedir(),
  };
});

import {
  discoverAgentSkills,
  installSkillsFromZipBuffer,
  installUserSkill,
} from '../../src/core/agent-skills.js';

describe('unified agent skills bridge and zip installer', () => {
  beforeEach(() => {
    tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-skills-test-'));
  });

  afterEach(() => {
    if (tmpHome) fs.rmSync(tmpHome, { recursive: true, force: true });
    tmpHome = '';
  });

  it('installs a user skill to ~/.devx/skills and mirrors it to ~/.devx/skills.json', () => {
    const res = installUserSkill({
      name: 'My Custom Skill',
      description: 'Helps test skill installation',
      instructions: '# Steps\n1. Do something useful.',
    });

    expect(fs.existsSync(path.join(res.dir, 'SKILL.md'))).toBe(true);
    const jsonPath = path.join(tmpHome, '.devx', 'skills.json');
    expect(fs.existsSync(jsonPath)).toBe(true);
    const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    expect(parsed.userSkills).toHaveLength(1);
    expect(parsed.userSkills[0].name).toBe('My Custom Skill');
    expect(parsed.userSkills[0].enabled).toBe(true);

    const discovered = discoverAgentSkills(tmpHome);
    expect(discovered.some((s) => s.name === 'My Custom Skill')).toBe(true);
  });

  it('extracts multiple skills from a zip archive and keeps extra files', async () => {
    const zip = new JSZip();
    zip.file(
      'bundle/alpha-skill/SKILL.md',
      '---\nname: alpha-skill\ndescription: "First test skill"\n---\n\n# Alpha\nUse alpha.',
    );
    zip.file('bundle/alpha-skill/helpers/note.txt', 'helper text');
    zip.file(
      'bundle/beta-skill/SKILL.md',
      '---\nname: beta-skill\ndescription: "Second test skill"\n---\n\n# Beta\nUse beta.',
    );
    const buf = await zip.generateAsync({ type: 'nodebuffer' });

    const installed = await installSkillsFromZipBuffer(buf);
    expect(installed.map((s) => s.name).sort()).toEqual(['alpha-skill', 'beta-skill']);
    expect(
      fs.existsSync(path.join(tmpHome, '.devx', 'skills', 'alpha-skill', 'helpers', 'note.txt')),
    ).toBe(true);

    const discovered = discoverAgentSkills(tmpHome);
    expect(discovered.some((s) => s.name === 'alpha-skill')).toBe(true);
    expect(discovered.some((s) => s.name === 'beta-skill')).toBe(true);
  });
});
