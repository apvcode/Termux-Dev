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
const platformPriority = {};
const downloadBase = `https://github.com/${repo}/releases/download/${tag}`;

const sigFiles = files.filter((f) => f.endsWith('.sig')).sort();
for (const sigFile of sigFiles) {
  const targetPath = sigFile.slice(0, -4);
  const name = path.basename(targetPath);
  const sig = fs.readFileSync(sigFile, 'utf8').trim();
  // GitHub Releases rewrites spaces in uploaded asset filenames to dots.
  const ghAssetName = name.replace(/\s+/g, '.');
  const url = `${downloadBase}/${encodeURIComponent(ghAssetName)}`;
  const isArm = /aarch64|arm64/i.test(name);

  let key = null;
  let priority = 0;
  if (name.endsWith('.AppImage.tar.gz')) {
    key = isArm ? 'linux-aarch64' : 'linux-x86_64';
    priority = 2; // Prefer tar.gz updater bundle over bare AppImage
  } else if (name.endsWith('.AppImage')) {
    key = isArm ? 'linux-aarch64' : 'linux-x86_64';
    priority = 1;
  } else if (name.endsWith('-setup.nsis.zip')) {
    key = isArm ? 'windows-aarch64' : 'windows-x86_64';
    priority = 3;
  } else if (name.endsWith('-setup.exe')) {
    key = isArm ? 'windows-aarch64' : 'windows-x86_64';
    priority = 2;
  } else if (name.endsWith('.msi.zip') || name.endsWith('.msi')) {
    key = isArm ? 'windows-aarch64' : 'windows-x86_64';
    priority = name.endsWith('.msi.zip') ? 2 : 1;
  }

  if (key && priority >= (platformPriority[key] ?? 0)) {
    platforms[key] = { url, signature: sig };
    platformPriority[key] = priority;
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
