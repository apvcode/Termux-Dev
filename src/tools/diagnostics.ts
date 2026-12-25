import fsSync from 'fs';
import path from 'path';
import { Tool } from '../core/types.js';
import { runShell } from './bash.js';

const DIAGNOSE_TIMEOUT_SECONDS = 180;

// The file name ends up inside a quoted shell argument, so only plain path
// characters are accepted. Anything else (quotes, $, `, ;, &, |, <, >, %, ^,
// newlines, backslashes...) is rejected instead of being escaped.
const SAFE_PATH = /^[\w\-./@+ ]+$/;

/**
 * Validates the user/model supplied file and returns a cwd-relative POSIX path.
 * Throws if it is unsafe to place on a command line or escapes the project.
 */
export function resolveDiagnoseFile(file: string, baseCwd: string = process.cwd()): string {
  const cwd = baseCwd;
  const absolute = path.resolve(cwd, file);
  const rel = path.relative(cwd, absolute);
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
    throw new Error(`File must be inside the project directory: ${file}`);
  }
  const posix = rel.split(path.sep).join('/');
  if (posix.startsWith('-')) {
    throw new Error(`Invalid file name: ${file}`);
  }
  if (!SAFE_PATH.test(posix)) {
    throw new Error(`Invalid file name (unsupported characters): ${file}`);
  }
  if (!fsSync.existsSync(absolute)) {
    throw new Error(`File not found: ${file}`);
  }
  return posix;
}

function pickCommand(file?: string, cwd: string = process.cwd()): string | null {
  if (file) {
    const quoted = `"${file}"`;
    if (file.endsWith('.ts') || file.endsWith('.tsx')) {
      if (fsSync.existsSync(path.join(cwd, 'tsconfig.json'))) return 'npx --no-install tsc --noEmit';
      return 'echo "node --check does not work for TypeScript. Please use tsc or tsx."';
    }
    if (file.endsWith('.js') || file.endsWith('.mjs') || file.endsWith('.cjs')) return `node --check ${quoted}`;
    if (file.endsWith('.py')) return `python -m py_compile ${quoted}`;
    if (file.endsWith('.rs')) return 'cargo check';
    if (file.endsWith('.go')) return 'go build ./...';
    if (file.endsWith('.kt') || file.endsWith('.kts') || file.endsWith('.java')) {
      const isWin = process.platform === 'win32';
      const wrapper = isWin
        ? (fsSync.existsSync(path.join(cwd, 'gradlew.bat')) ? '.\\gradlew.bat' : fsSync.existsSync(path.join(cwd, 'gradlew')) ? './gradlew' : null)
        : (fsSync.existsSync(path.join(cwd, 'gradlew')) ? './gradlew' : null);
      if (wrapper) {
        return fsSync.existsSync(path.join(cwd, 'app'))
          ? `${wrapper} :app:compileDebugKotlin --no-daemon`
          : `${wrapper} compileKotlin --no-daemon`;
      }
    }
  }

  if (fsSync.existsSync(path.join(cwd, 'tsconfig.json'))) return 'npx --no-install tsc --noEmit';
  if (fsSync.existsSync(path.join(cwd, 'Cargo.toml'))) return 'cargo check';
  if (fsSync.existsSync(path.join(cwd, 'go.mod'))) return 'go build ./...';
  if (fsSync.existsSync(path.join(cwd, 'build.gradle.kts')) || fsSync.existsSync(path.join(cwd, 'build.gradle'))) {
    const isWin = process.platform === 'win32';
    const wrapper = isWin
      ? (fsSync.existsSync(path.join(cwd, 'gradlew.bat')) ? '.\\gradlew.bat' : fsSync.existsSync(path.join(cwd, 'gradlew')) ? './gradlew' : null)
      : (fsSync.existsSync(path.join(cwd, 'gradlew')) ? './gradlew' : null);
    if (wrapper) {
      return fsSync.existsSync(path.join(cwd, 'app'))
        ? `${wrapper} :app:compileDebugKotlin --no-daemon`
        : `${wrapper} compileKotlin --no-daemon`;
    }
  }
  const pkgPath = path.join(cwd, 'package.json');
  if (fsSync.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fsSync.readFileSync(pkgPath, 'utf8'));
      const scripts = pkg?.scripts ?? {};
      if (typeof scripts.typecheck === 'string') return 'npm run typecheck';
      if (typeof scripts.lint === 'string') return 'npm run lint';
      if (typeof scripts.build === 'string') return 'npm run build';
    } catch {}
    return 'npm test';
  }
  return null;
}

export const diagnoseCodeTool: Tool = {
  name: 'diagnose_code',
  definition: {
    name: 'diagnose_code',
    description: 'Diagnose and verify code for syntax, type errors, or lint issues across the project. Use after modifying code to ensure everything compiles cleanly and without errors.',
    parameters: {
      type: 'object',
      properties: {
        file: { type: 'string', description: 'Optional specific file to check (checks whole project if omitted)' }
      }
    }
  },
  validateArgs(args: any) {
    if (args?.file !== undefined && args.file !== null && args.file !== '') {
      if (typeof args.file !== 'string') throw new Error('file must be a string');
      resolveDiagnoseFile(args.file);
    }
  },
  async execute(args: { file?: string }, _config, context) {
    const baseCwd = context?.cwd || process.cwd();
    const file = args?.file ? resolveDiagnoseFile(args.file, baseCwd) : undefined;
    const cmd = pickCommand(file, baseCwd);
    if (!cmd) {
      return 'No automated checker found for this workspace (unverified).';
    }

    const { output, code, stopReason } = await runShell(cmd, {
      signal: context?.signal,
      timeoutSeconds: DIAGNOSE_TIMEOUT_SECONDS,
      cwd: context?.cwd,
    });

    if (stopReason) {
      return `Diagnostics did not finish: ${stopReason}\n${output.trim().slice(-3000)}`;
    }
    if (code === 0) {
      return 'Diagnostics passed with 0 errors. Code is clean and valid.';
    }
    return `Diagnostic errors found:\n${output.trim().slice(-3000)}`;
  }
};
