import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { imageMimeForPath } from '../core/images.js';

/**
 * Pictures and files that go from the computer to the phone's chat: the pictures the agent looked at (read_file on an
 * image) and the files it was asked to hand over (send_file). They are found again from the text a tool returned, so a
 * chat that is opened later shows them too, and the phone fetches the bytes in chunks (file.get).
 */
export interface MediaRef {
  id: string;
  name: string;
  mime: string;
  size: number;
  /** Absolute path on this computer (never sent to the phone). */
  path: string;
  by: 'look' | 'send';
}

/** The largest file that goes to the phone (or comes from it): five gigabytes, not a mail attachment. */
export const MAX_MEDIA_BYTES = 5 * 1024 * 1024 * 1024;

/** A piece of a file on the wire: a megabyte, which is about 1.4 MB as base64 — well inside the 4 MB a WebSocket message takes. */
export const MEDIA_CHUNK_BYTES = 1024 * 1024;

/** Smaller chunk size for the public MQTT relay (about 340 KB base64 / ~29 chunks of 12 KB, well under the 400-chunk cap). */
export const RELAY_MEDIA_CHUNK_BYTES = 256 * 1024;

const MIMES: Record<string, string> = {
  '.pdf': 'application/pdf', '.zip': 'application/zip', '.gz': 'application/gzip', '.tgz': 'application/gzip', '.tar': 'application/x-tar',
  '.7z': 'application/x-7z-compressed', '.rar': 'application/vnd.rar', '.apk': 'application/vnd.android.package-archive',
  '.txt': 'text/plain', '.md': 'text/markdown', '.csv': 'text/csv', '.json': 'application/json', '.html': 'text/html', '.xml': 'application/xml',
  '.js': 'text/javascript', '.ts': 'text/plain', '.py': 'text/x-python', '.log': 'text/plain',
  '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
  '.svg': 'image/svg+xml', '.bmp': 'image/bmp',
};

export function mimeFor(file: string): string {
  return imageMimeForPath(file) ?? MIMES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
}

export function mediaId(abs: string, size: number, mtimeMs = 0): string {
  return crypto.createHash('sha1').update(`${abs}:${size}:${Math.floor(mtimeMs)}`).digest('hex').slice(0, 12);
}

const LOOKED = /^\[Image (.+?) \((image\/[a-z0-9.+-]+), [\d.]+ KB\) is attached to this result/;
const SENT = /^\[File (.+?) \(([^,()]+), (\d+) bytes\) was sent to the phone/;

/** The picture or file that a tool's result is about, when it is one (and still on the disk). */
export function mediaFromResult(toolName: string, result: string, cwd: string): MediaRef | null {
  const first = result.split('\n', 1)[0] ?? '';
  let by: MediaRef['by'];
  let file: string;
  let mime: string | undefined;
  const sent = toolName === 'send_file' ? SENT.exec(first) : null;
  const looked = sent ? null : LOOKED.exec(first);
  if (sent) { by = 'send'; file = sent[1]; mime = sent[2]; }
  else if (looked) { by = 'look'; file = looked[1]; mime = looked[2]; }
  else return null;
  const abs = path.resolve(cwd, file);
  let size: number;
  let mtimeMs: number;
  try {
    const st = fs.statSync(abs);
    if (!st.isFile() || st.size > MAX_MEDIA_BYTES) return null;
    size = st.size;
    mtimeMs = st.mtimeMs;
  } catch { return null; }
  return { id: mediaId(abs, size, mtimeMs), name: path.basename(abs), mime: mime ?? mimeFor(abs), size, path: abs, by };
}

import { expandTilde } from '../core/win-proc.js';

/** A file by its path (an agent's picture in an answer): the same reference as a tool result gives, or null when it is not a file that can go. */
export function mediaForPath(file: string, cwd: string, by: MediaRef['by'] = 'look'): MediaRef | null {
  const abs = path.resolve(cwd, expandTilde(file));
  try {
    const st = fs.statSync(abs);
    if (!st.isFile() || st.size === 0 || st.size > MAX_MEDIA_BYTES) return null;
    return { id: mediaId(abs, st.size, st.mtimeMs), name: path.basename(abs), mime: mimeFor(abs), size: st.size, path: abs, by };
  } catch { return null; }
}

/** What the phone is told about a file (not where it is on the computer). */
export function publicMedia(m: MediaRef) {
  return { id: m.id, name: m.name, mime: m.mime, size: m.size, by: m.by };
}

/**
 * A piece of a file as base64, for the phone. `len` is cut to one megabyte, and the piece is read from the disk at that
 * offset: nothing is loaded whole, so a five gigabyte file is as cheap as a small one. `done` says whether this was the end.
 */
export async function readMediaChunk(m: MediaRef, offset: number, len: number): Promise<{ id: string; name: string; mime: string; size: number; offset: number; data: string; done: boolean }> {
  const fd = await fs.promises.open(m.path, 'r');
  try {
    const size = (await fd.stat()).size;
    const start = Math.max(0, Math.min(Math.floor(offset) || 0, size));
    const n = Math.max(0, Math.min(Math.floor(len) || MEDIA_CHUNK_BYTES, MEDIA_CHUNK_BYTES, size - start));
    const buf = Buffer.alloc(n);
    // A read may come back short (a network disk, a signal): ask again for the rest.
    let got = 0;
    while (got < n) {
      const { bytesRead } = await fd.read(buf, got, n - got, start + got);
      if (bytesRead <= 0) break;
      got += bytesRead;
    }
    return {
      id: m.id,
      name: m.name,
      mime: m.mime,
      size,
      offset: start,
      data: buf.subarray(0, got).toString('base64'),
      done: start + got >= size,
    };
  } finally {
    await fd.close();
  }
}
