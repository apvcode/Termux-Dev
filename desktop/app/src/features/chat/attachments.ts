export interface DraftAttachment {
  id: string;
  name: string;
  mime: string;
  size: number;
  dataBase64: string;
  isImage: boolean;
  previewUrl?: string;
}

const MAX_FILE_BYTES = 10 * 1024 * 1024;

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

export async function filesToDraftAttachments(files: FileList | File[]): Promise<DraftAttachment[]> {
  const arr = Array.from(files);
  const out: DraftAttachment[] = [];
  for (const file of arr) {
    if (file.size > MAX_FILE_BYTES) continue;
    const dataBase64 = await readFileAsBase64(file);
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
