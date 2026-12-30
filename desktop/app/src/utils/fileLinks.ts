export interface ParsedFileLink {
  path: string;
  line?: number;
  endLine?: number;
  basename: string;
}

const NON_FILE_SCHEMES = /^(https?:|mailto:|tel:|javascript:|data:|blob:)/i;

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function basenameOf(filePath: string): string {
  const clean = filePath.replace(/[\\/]+$/, '');
  const parts = clean.split(/[\\/]/);
  return parts[parts.length - 1] || clean;
}

export function parseLocalFileHref(href: string | undefined): ParsedFileLink | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith('#') || NON_FILE_SCHEMES.test(trimmed)) {
    return null;
  }

  let raw = trimmed;
  let isFileUri = false;
  if (/^file:\/\//i.test(raw)) {
    isFileUri = true;
    raw = raw.replace(/^file:\/\/(?:localhost)?/i, '');
  }

  let line: number | undefined;
  let endLine: number | undefined;

  const hashIdx = raw.indexOf('#');
  if (hashIdx >= 0) {
    const hash = raw.slice(hashIdx + 1);
    raw = raw.slice(0, hashIdx);
    const m = /^L(\d+)(?:-L?(\d+))?$/i.exec(hash);
    if (m) {
      line = Number(m[1]);
      if (m[2]) endLine = Number(m[2]);
    }
  } else {
    const colonMatch = /:(\d+)(?:-(\d+))?(?::\d+)?$/.exec(raw);
    if (colonMatch) {
      // Avoid stripping Windows drive letter like C:
      const prefix = raw.slice(0, colonMatch.index);
      if (prefix.length > 1) {
        line = Number(colonMatch[1]);
        if (colonMatch[2]) endLine = Number(colonMatch[2]);
        raw = prefix;
      }
    }
  }

  let filePath = safeDecode(raw).trim();
  if (!filePath) return null;

  // file:///C:/foo/bar.ts -> C:/foo/bar.ts
  if (/^\/[a-zA-Z]:[\\/]/.test(filePath)) {
    filePath = filePath.slice(1);
  }

  // Only treat non-file:// hrefs as file links if they look like a real path with an extension
  if (!isFileUri) {
    const base = basenameOf(filePath);
    if (!base.includes('.') || /\s/.test(base) || /^[a-z]+:/i.test(filePath) && !/^[a-zA-Z]:[\\/]/.test(filePath)) {
      return null;
    }
  }

  const basename = basenameOf(filePath);
  if (!basename) return null;
  return {
    path: filePath,
    ...(line && Number.isFinite(line) && line > 0 ? { line } : {}),
    ...(endLine && Number.isFinite(endLine) && endLine > 0 ? { endLine } : {}),
    basename,
  };
}

function normalizeSlashes(p: string): string {
  const s = p.replace(/\\/g, '/');
  if (/^[a-zA-Z]:\/$/.test(s)) return s;
  return s.replace(/\/+$/, '');
}

export function resolveFileOpenTarget(rawPath: string, cwd: string): { root: string; rel: string } {
  const normRaw = normalizeSlashes(rawPath);
  const normCwd = normalizeSlashes(cwd || '');
  const isWinDrive = /^[a-zA-Z]:\//.test(normRaw) || /^[a-zA-Z]:\//.test(normCwd);
  const isAbs = normRaw.startsWith('/') || /^[a-zA-Z]:\//.test(normRaw);

  if (!isAbs) {
    return { root: cwd, rel: normRaw.replace(/^\.\//, '') };
  }

  if (normCwd) {
    const cmpRaw = isWinDrive ? normRaw.toLowerCase() : normRaw;
    const cmpCwd = isWinDrive ? normCwd.toLowerCase() : normCwd;
    const prefix = cmpCwd.endsWith('/') ? cmpCwd : `${cmpCwd}/`;
    if (cmpRaw.startsWith(prefix)) {
      return { root: cwd, rel: normRaw.slice(prefix.length) };
    }
  }

  const lastSlash = normRaw.lastIndexOf('/');
  if (lastSlash > 0) {
    const parent = normRaw.slice(0, lastSlash);
    const name = normRaw.slice(lastSlash + 1);
    return { root: parent, rel: name };
  }
  return { root: '/', rel: normRaw.replace(/^\/+/, '') };
}

export function parentDirOf(filePath: string): string {
  const norm = filePath.replace(/\\/g, '/').replace(/\/+$/, '');
  const idx = norm.lastIndexOf('/');
  if (idx <= 0) return norm.startsWith('/') ? '/' : norm;
  const parent = norm.slice(0, idx);
  if (/^[a-zA-Z]:$/.test(parent)) return `${parent}/`;
  return parent;
}
