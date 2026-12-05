import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(desktopDir, '..');
const outDir = path.join(desktopDir, 'src-tauri', 'resources', 'core');

fs.mkdirSync(outDir, { recursive: true });

const banner = [
  "import { createRequire as __devxCreateRequire } from 'node:module';",
  'const require = __devxCreateRequire(import.meta.url);',
].join('\n');

const common = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  minify: true,
  sourcemap: false,
  logLevel: 'info',
  banner: { js: banner },
};

await esbuild.build({
  ...common,
  entryPoints: [path.join(repoRoot, 'src', 'serve', 'entry.ts')],
  outfile: path.join(outDir, 'serve.mjs'),
});

await esbuild.build({
  ...common,
  entryPoints: [path.join(repoRoot, 'src', 'remote', 'worker-main.ts')],
  outfile: path.join(outDir, 'worker.mjs'),
});

const catalogs = [
  'model-limits.json',
  'price-catalog.json',
  'vision-catalog.json',
  'reasoning-catalog.json',
];

for (const name of catalogs) {
  const src = path.join(repoRoot, 'src', 'core', name);
  const dst = path.join(outDir, name);
  fs.copyFileSync(src, dst);
}

console.log(`Built sidecar bundles and copied ${catalogs.length} catalogs to ${outDir}`);
