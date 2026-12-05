import fs from 'fs';
import path from 'path';

function usage() {
  console.error('Usage: node make-latest-json.mjs --version <semver> --tag <desktop-vX.Y.Z> --artifacts <dir> --out <file>');
  process.exit(1);
}

const args = process.argv.slice(2);
const getArg = (k) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};

const version = getArg('--version');
const tag = getArg('--tag');
const artifactsDir = getArg('--artifacts');
const outFile = getArg('--out');
const repo = getArg('--repo') || 'apvcode/Termux-Dev';

if (!version || !tag || !artifactsDir || !outFile) usage();

const files = [];
function walk(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full);
    else files.push(full);
  }
}
walk(artifactsDir);

const platforms = {};
const downloadBase = `https://github.com/${repo}/releases/download/${tag}`;

for (const sigFile of files.filter((f) => f.endsWith('.sig'))) {
  const targetPath = sigFile.slice(0, -4);
  const name = path.basename(targetPath);
  const sig = fs.readFileSync(sigFile, 'utf8').trim();
  const url = `${downloadBase}/${encodeURIComponent(name)}`;

  if (name.endsWith('.AppImage') || name.endsWith('.AppImage.tar.gz')) {
    if (name.includes('aarch64') || name.includes('arm64')) {
      platforms['linux-aarch64'] = { url, signature: sig };
    } else {
      platforms['linux-x86_64'] = { url, signature: sig };
    }
  } else if (name.endsWith('-setup.exe') || name.endsWith('-setup.nsis.zip')) {
    platforms['windows-x86_64'] = { url, signature: sig };
  }
}

const manifest = {
  version: version.replace(/^v/, ''),
  notes: `DevX Desktop ${version}`,
  pub_date: new Date().toISOString(),
  platforms,
};

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(manifest, null, 2));
console.log(`Generated ${outFile} for platforms: ${Object.keys(platforms).join(', ') || 'none'}`);
