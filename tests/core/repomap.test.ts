import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { REPO_MAP_CHAR_BUDGET, REPO_MAP_MAX_FILES, RepoMapGenerator, rankFiles, scorePath } from '../../src/core/repomap.js';
import { isIgnored, listProjectFiles, parseDevxIgnore } from '../../src/core/file-list.js';

const original = process.cwd();
const made: string[] = [];

function project(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-repomap-'));
  made.push(dir);
  return dir;
}

function write(root: string, rel: string, content = ''): void {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

/**
 * `write` for a folder that takes thousands of files: the folder is made once and the files go
 * into it. One `mkdir` per file costs little on Linux and a lot on Windows, where the 9000 files
 * of the walk test spent the whole default timeout before the walk even started.
 */
function writeMany(root: string, dir: string, name: (i: number) => string, count: number, content = ''): void {
  const full = path.join(root, dir);
  fs.mkdirSync(full, { recursive: true });
  for (let i = 0; i < count; i++) fs.writeFileSync(path.join(full, name(i)), content);
}

function git(root: string): void {
  execFileSync('git', ['init', '-q'], { cwd: root });
}

afterEach(() => {
  process.chdir(original);
  RepoMapGenerator.clearCache();
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('ranking the files', () => {
  it('puts the project code above generated material and tests', () => {
    expect(scorePath('src/core/engine.ts')).toBeGreaterThan(scorePath('assets/skills/foo/bar.py'));
    expect(scorePath('src/cli/index.ts')).toBeGreaterThan(scorePath('tests/core/engine.test.ts'));
    expect(scorePath('src/app.ts')).toBeGreaterThan(scorePath('vendor/lib/app.js'));
    expect(scorePath('lib/util.ts')).toBeGreaterThan(scorePath('a/b/c/d/e/f/deep.ts'));
    expect(scorePath('package.json')).toBeGreaterThan(scorePath('assets/readme.txt'));
  });

  it('leaves out what is not code at all', () => {
    expect(rankFiles(['README.md', 'logo.png', 'src/a.ts'])).toEqual(['src/a.ts']);
  });

  it('is not influenced by the order the file system returns', () => {
    const files = ['assets/a.py', 'src/b.ts', 'src/a.ts', 'tests/a.test.ts', 'src/main.ts'];
    expect(rankFiles(files)).toEqual(rankFiles([...files].reverse()));
  });
});

describe('the file list', () => {
  it('follows .gitignore through git and keeps the untracked code that is not ignored', async () => {
    const root = project();
    git(root);
    write(root, '.gitignore', 'build/\n*.log\n');
    write(root, 'src/app.ts', 'export const x = 1;\n');
    write(root, 'build/out.ts', 'export const junk = 1;\n');
    write(root, 'run.log', 'noise\n');
    write(root, '__pycache__/mod.pyc', '');
    write(root, 'tools/new.ts', 'export const fresh = 1;\n'); // untracked, not ignored: wanted

    const files = await listProjectFiles(root);
    expect(files).toContain('src/app.ts');
    expect(files).toContain('tools/new.ts');
    expect(files.some((f) => f.startsWith('build/'))).toBe(false);
    expect(files).not.toContain('run.log');
  });

  it('applies .devxignore on top: folder/, *.ext and a bare name', async () => {
    const root = project();
    write(root, '.devxignore', '# generated\nassets/\n*.min.js\nsecret.txt\n');
    write(root, 'src/a.ts', '');
    write(root, 'assets/skills/s.py', '');
    write(root, 'src/b.min.js', '');
    write(root, 'secret.txt', '');
    write(root, 'src/c.js', '');

    const files = await listProjectFiles(root);
    expect(files).toContain('src/a.ts');
    expect(files).toContain('src/c.js');
    expect(files).not.toContain('assets/skills/s.py');
    expect(files).not.toContain('src/b.min.js');
    expect(files).not.toContain('secret.txt');
  });

  it('a folder with no git still works, and skips dependences and caches', async () => {
    const root = project();
    write(root, 'src/main.ts', '');
    write(root, 'node_modules/pkg/index.js', '');
    write(root, 'target/debug/thing.rs', '');
    write(root, '__pycache__/x.py', '');
    write(root, 'venv/lib/mod.py', '');

    const files = await listProjectFiles(root);
    expect(files).toContain('src/main.ts');
    expect(files.some((f) => f.includes('node_modules'))).toBe(false);
    expect(files.some((f) => f.startsWith('target/'))).toBe(false);
    expect(files.some((f) => f.includes('__pycache__'))).toBe(false);
    expect(files.some((f) => f.startsWith('venv/'))).toBe(false);
  });

  it('one huge tree does not take the walk from the projects next to it', async () => {
    const root = project();
    // A home directory: a huge data folder and a real project that the walk reaches later.
    writeMany(root, 'BigData/share', (i) => `part${i}.h`, 9000, 'int x;\n');
    write(root, 'Projects/app/src/engine.ts', 'export function run() {}\n');

    const files = await listProjectFiles(root);
    expect(files).toContain('Projects/app/src/engine.ts');
    expect(files.length).toBeLessThan(25000);
    // The big folder is capped rather than walked to the end.
    expect(files.filter((f) => f.startsWith('BigData/')).length).toBeLessThan(9000);
    // Windows makes 9000 files in about ten seconds, and the runner is slower still.
  }, 60000);

  it('skips an SDK or a toolchain tree without git telling it what to ignore', async () => {
    const root = project();
    write(root, 'Android/Sdk/include/a.h', 'int x;\n');
    write(root, 'Android/emulator/bin/b.h', 'int x;\n');
    write(root, 'src/engine.ts', 'export function run() {}\n');

    const files = await listProjectFiles(root);
    expect(files).toContain('src/engine.ts');
    expect(files.some((f) => f.startsWith('Android/'))).toBe(false);
  });

  it('a headers-only tree ranks below the project code', () => {
    expect(scorePath('src/engine.ts')).toBeGreaterThan(scorePath('include/deep/thing.h'));
    expect(scorePath('src/engine.c')).toBeGreaterThan(scorePath('src/engine.h'));
  });

  it('parses rules the way a .gitignore reader would expect', () => {
    const rules = parseDevxIgnore('assets/\n*.map\n# a comment\n!keep.ts\nunused.ts\n');
    expect(isIgnored('assets/x/y.ts', rules)).toBe(true);
    expect(isIgnored('src/app.js.map', rules)).toBe(true);
    expect(isIgnored('src/unused.ts', rules)).toBe(true);
    expect(isIgnored('src/keep.ts', rules)).toBe(false);
    expect(isIgnored('src/app.ts', rules)).toBe(false);
  });
});

describe('the map itself', () => {
  it('shows the code of the project, not the generated junk', async () => {
    const root = project();
    git(root);
    write(root, '.gitignore', 'node_modules/\n');
    write(root, 'src/api/server.ts', 'export class Server {}\nexport function start() {}\n');
    write(root, 'src/core/engine.ts', 'export function run() {}\nexport const LIMIT = 3;\n');
    for (let i = 0; i < 80; i++) write(root, `assets/skills/tool${i}.py`, `def tool_${i}():\n  pass\n`);
    for (let i = 0; i < 40; i++) write(root, `node_modules/pkg${i}/index.js`, 'export const x = 1;\n');

    const map = await RepoMapGenerator.generate(root);
    expect(map).toContain('Project Structure & Key Symbols (Repo Map):');
    expect(map).toContain('src/api/server.ts');
    expect(map).toContain('src/core/engine.ts');
    expect(map).toContain('class Server');
    expect(map).toContain('fn run');
    expect(map).not.toContain('node_modules');
    const lines = map.split('\n').filter((l) => l.startsWith('•'));
    const junk = lines.filter((l) => l.includes('assets/skills'));
    // Two files of real code, eighty scripts of generated material: the junk must not take over.
    expect(junk.length).toBeLessThanOrEqual(5);
    expect(lines.length).toBeLessThanOrEqual(REPO_MAP_MAX_FILES);
  });

  it('stays within the character budget and does not depend on when it is built', async () => {
    const root = project();
    write(root, '.devxignore', 'assets/\n');
    for (let i = 0; i < 300; i++) write(root, `src/module${i}/feature${i}.ts`, `export function feature${i}() {}\n`);

    const first = await RepoMapGenerator.generate(root);
    const second = await RepoMapGenerator.generate(root);
    expect(first).toBe(second);
    expect(first.length).toBeLessThanOrEqual(REPO_MAP_CHAR_BUDGET);
    expect(first.split('\n').length - 1).toBeLessThanOrEqual(REPO_MAP_MAX_FILES);

    const small = await RepoMapGenerator.generate(root, 300);
    expect(small.length).toBeLessThanOrEqual(300);
    expect(small.length).toBeGreaterThan(0);
  });

  it('an empty folder gives no map, and a broken one does not throw', async () => {
    const root = project();
    expect(await RepoMapGenerator.generate(root)).toBe('');
    expect(await RepoMapGenerator.generate(path.join(root, 'does-not-exist'))).toBe('');
    fs.mkdirSync(path.join(root, 'empty'));
    expect(await RepoMapGenerator.generate(path.join(root, 'empty'))).toBe('');
  });

  it('cuts the very first line rather than returning only the header', async () => {
    const root = project();
    write(root, 'src/very/deep/folder/with/a/long/name/engine.ts', 'export function run() {}\n');
    const map = await RepoMapGenerator.generate(root, 120);
    expect(map).toContain('Project Structure & Key Symbols (Repo Map):');
    expect(map.split('\n').length).toBe(2);
    expect(map.length).toBeLessThanOrEqual(120);
  });

  it('caches the file list and re-reads it when HEAD moves', async () => {
    const root = project();
    git(root);
    write(root, 'src/a.ts', 'export const a = 1;\n');
    expect(await RepoMapGenerator.generate(root)).toContain('src/a.ts');

    // A new file without a commit is not in the cache yet (the list is reused for a minute)...
    write(root, 'src/b.ts', 'export const b = 1;\n');
    expect(await RepoMapGenerator.generate(root)).not.toContain('src/b.ts');
    // ...but clearing it, or a new commit, brings the list up to date.
    RepoMapGenerator.clearCache();
    expect(await RepoMapGenerator.generate(root)).toContain('src/b.ts');
  });
});
