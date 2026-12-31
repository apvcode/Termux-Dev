import fs from 'fs';
import os from 'os';
import path from 'path';
import JSZip from 'jszip';
import { afterEach, describe, expect, it } from 'vitest';
import { installSkillsFromZipBuffer, parseSkillFrontmatter } from '../../src/core/agent-skills.js';

const tmpDirs: string[] = [];
afterEach(() => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop()!;
    try { fs.rmSync(d, { recursive: true, force: true }); } catch {}
  }
});

describe('agent-skills zip import & frontmatter security', () => {
  it('installs multiple skills from a zip and blocks Zip Slip entries', async () => {
    const prevHome = process.env.DEVX_HOME;
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-skills-sec-'));
    tmpDirs.push(tmpHome);
    process.env.DEVX_HOME = tmpHome;

    try {
      const zip = new JSZip();
      zip.file('alpha/SKILL.md', '---\nname: alpha-skill\ndescription: First test skill\n---\n# Alpha\nDo alpha.');
      zip.file('alpha/helper.txt', 'alpha helper');
      zip.file('alpha/../../evil-outside.txt', 'pwned');
      zip.file('beta/SKILL.md', '---\nname: beta-skill\ndescription: Second test skill\n---\n# Beta\nDo beta.');
      zip.file('/abs-evil.txt', 'abs pwned');

      const buf = await zip.generateAsync({ type: 'nodebuffer' });
      const installed = await installSkillsFromZipBuffer(buf);

      const slugs = installed.map((s) => s.slug).sort();
      expect(slugs).toEqual(['alpha-skill', 'beta-skill']);

      const alphaDir = installed.find((s) => s.slug === 'alpha-skill')!.dir;
      expect(fs.existsSync(path.join(alphaDir, 'SKILL.md'))).toBe(true);
      expect(fs.existsSync(path.join(alphaDir, 'helper.txt'))).toBe(true);
      expect(fs.existsSync(path.join(tmpHome, 'evil-outside.txt'))).toBe(false);
      expect(fs.existsSync(path.join(alphaDir, 'evil-outside.txt'))).toBe(false);
      expect(fs.existsSync(path.join(tmpHome, 'skills', 'evil-outside.txt'))).toBe(false);
      expect(fs.existsSync(path.join(alphaDir, 'abs-evil.txt'))).toBe(false);
    } finally {
      if (prevHome === undefined) delete process.env.DEVX_HOME;
      else process.env.DEVX_HOME = prevHome;
    }
  });

  it('validates SKILL.md YAML frontmatter strictly', () => {
    expect(parseSkillFrontmatter('---\nname: my-skill\ndescription: Useful skill\n---\nBody')).toEqual({
      name: 'my-skill',
      description: 'Useful skill',
    });
    expect(parseSkillFrontmatter('---\nname: only-name\n---\nBody')).toBeNull();
    expect(parseSkillFrontmatter('---\ndescription: only desc\n---\nBody')).toBeNull();
    expect(parseSkillFrontmatter('# No frontmatter at all')).toBeNull();
  });
});
