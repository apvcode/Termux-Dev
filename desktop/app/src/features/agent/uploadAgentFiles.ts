import { invoke } from '@tauri-apps/api/core';
import type { DesktopCoreClient } from '../../api/coreClient';
import { bytesToBase64, type DraftAttachment } from '../chat/attachments';

const B64_CHUNK_CHARS = 262_144; // multiple of 4 -> 196,608 raw bytes per chunk
const DISK_CHUNK_BYTES = Math.floor((2 * 1024 * 1024) / 3) * 3; // ~2 MB, exact multiple of 3

function cleanBase64(b64: string): string {
  return b64.replace(/\s+/g, '');
}

export function decodedBase64ByteLength(rawB64: string): number {
  const b64 = cleanBase64(rawB64);
  if (!b64) return 0;
  let padding = 0;
  if (b64.endsWith('==')) padding = 2;
  else if (b64.endsWith('=')) padding = 1;
  return Math.floor((b64.length * 3) / 4) - padding;
}

/** Uploads draft attachments in chunks to `devx serve` and returns their upload IDs. */
export async function uploadFilesToCore(
  client: DesktopCoreClient,
  files: DraftAttachment[],
): Promise<string[]> {
  const uids: string[] = [];
  for (const file of files) {
    if (file.diskPath) {
      const diskPath = file.diskPath;
      try {
        const begin = await client.call<{ uid: string; got?: number }>('upload.begin', {
          name: file.name,
          mime: file.mime,
          size: file.size,
        });
        const uid = begin.uid;
        let offset = Number(begin.got ?? 0);
        if (offset < 0 || offset > file.size) offset = 0;

        while (offset < file.size) {
          const length = Math.min(DISK_CHUNK_BYTES, file.size - offset);
          const buf = await invoke<ArrayBuffer>('read_dropped_file_chunk', {
            path: diskPath,
            offset,
            length,
          });
          const bytes = new Uint8Array(buf);
          if (bytes.byteLength === 0) break;
          const res = await client.call<{ got: number }>('upload.chunk', {
            uid,
            data: bytesToBase64(bytes),
            offset,
          });
          offset = Number(res?.got ?? offset + bytes.byteLength);
        }

        await client.call('upload.end', { uid });
        uids.push(uid);
      } finally {
        await invoke('release_dropped_file', { path: diskPath }).catch(() => {});
      }
      continue;
    }

    const b64 = cleanBase64(file.dataBase64);
    const totalBytes = decodedBase64ByteLength(b64);
    const begin = await client.call<{ uid: string; got?: number }>('upload.begin', {
      name: file.name,
      mime: file.mime,
      size: totalBytes,
    });
    const uid = begin.uid;
    let offset = Number(begin.got ?? 0);

    // Advance character cursor to match resumed byte offset (each 4 b64 chars = 3 bytes).
    let charPos = Math.floor(offset / 3) * 4;
    if (offset % 3 !== 0) {
      // Restart from 0 cleanly if a partial triad occurred.
      charPos = 0;
      offset = 0;
    }

    while (charPos < b64.length) {
      const slice = b64.slice(charPos, charPos + B64_CHUNK_CHARS);
      const sliceBytes = decodedBase64ByteLength(slice);
      const res = await client.call<{ got: number }>('upload.chunk', {
        uid,
        data: slice,
        offset,
      });
      charPos += slice.length;
      offset = Number(res?.got ?? offset + sliceBytes);
    }

    await client.call('upload.end', { uid });
    uids.push(uid);
  }
  return uids;
}
