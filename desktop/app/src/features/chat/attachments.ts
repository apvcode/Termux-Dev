import type { DesktopCoreClient } from '../../api/coreClient';

export interface DraftAttachment {
  id: string;
  name: string;
  mime: string;
  size: number;
  dataBase64: string;
  isImage: boolean;
  previewUrl?: string;
}

export const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_INLINE_DRAFT_BYTES = 64 * 1024 * 1024;
const UPLOAD_CHUNK_BYTES = 2 * 1024 * 1024;

function readBlobAsBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read file'));
    reader.readAsDataURL(blob);
  });
}

export async function uploadBlobChunked(
  client: DesktopCoreClient,
  file: File,
): Promise<{ hash: string; size: number }> {
  if (file.size > MAX_FILE_BYTES) {
    throw new Error(`File ${file.name} exceeds 2 GB limit`);
  }
  const { uploadId } = await client.call<{ uploadId: string }>('blob.upload.begin', {});
  for (let offset = 0; offset < file.size; offset += UPLOAD_CHUNK_BYTES) {
    const slice = file.slice(offset, Math.min(file.size, offset + UPLOAD_CHUNK_BYTES));
    const dataBase64 = await readBlobAsBase64(slice);
    await client.call('blob.upload.chunk', { uploadId, dataBase64 });
  }
  return client.call<{ hash: string; size: number }>('blob.upload.finish', { uploadId });
}

export async function filesToDraftAttachments(files: FileList | File[]): Promise<DraftAttachment[]> {
  const arr = Array.from(files);
  const out: DraftAttachment[] = [];
  for (const file of arr) {
    if (file.size > MAX_INLINE_DRAFT_BYTES) continue;
    const dataBase64 = await readBlobAsBase64(file);
    const mime = file.type || 'application/octet-stream';
    const isImage = mime.startsWith('image/');
    out.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: file.name || (isImage ? 'image.png' : 'file'),
      mime,
      size: file.size,
      dataBase64,
      isImage,
      previewUrl: isImage ? `data:${mime};base64,${dataBase64}` : undefined,
    });
  }
  return out;
}
