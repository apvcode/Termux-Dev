import type { DesktopCoreClient } from '../../api/coreClient';
import type { DraftAttachment } from '../chat/attachments';

const B64_CHUNK_CHARS = 262_144; // multiple of 4 -> 196,608 raw bytes per chunk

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
