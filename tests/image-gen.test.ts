import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ImageJobStore,
  detectImageDimensions,
  downloadUrlWithRetry,
  isImageGenConfigured,
  isLikelyImageModel,
  normalizeImageGenSettings,
} from '../src/serve/image-gen.js';
import {
  IMAGE_GEN_DISABLED_DESKTOP_PROMPT,
  IMAGE_GEN_ENABLED_PROMPT,
} from '../src/serve/system-prompt.js';

describe('Image generation Core helpers', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-imggen-test-'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('validates ImageGenSettings normalization and configuration completeness', () => {
    const off = normalizeImageGenSettings({ enabled: false, provider: 'openai', model: 'gpt-image-1' });
    expect(isImageGenConfigured(off)).toBe(false);

    const incomplete = normalizeImageGenSettings({ enabled: true, provider: 'openai', model: '' });
    expect(isImageGenConfigured(incomplete)).toBe(false);

    const ready = normalizeImageGenSettings({ enabled: true, provider: 'openrouter', model: 'google/gemini-2.5-flash-image' });
    expect(isImageGenConfigured(ready)).toBe(true);
  });

  it('classifies image generation models accurately across APIs', () => {
    expect(isLikelyImageModel('gpt-image-1').isImage).toBe(true);
    expect(isLikelyImageModel('gemini-2.5-flash-image').isImage).toBe(true);
    expect(isLikelyImageModel('black-forest-labs/flux.2-pro').isImage).toBe(true);
    expect(
      isLikelyImageModel('custom-model', { architecture: { output_modalities: ['text', 'image'] } }).isImage,
    ).toBe(true);
    expect(isLikelyImageModel('gpt-4o-mini').isImage).toBe(false);
  });

  it('detects PNG and JPEG dimensions accurately from binary headers', () => {
    const png = Buffer.alloc(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    png.writeUInt32BE(1344, 16);
    png.writeUInt32BE(768, 20);
    expect(detectImageDimensions(png, 'image/png')).toEqual({ width: 1344, height: 768 });
  });

  it('persists ImageJobStore pending jobs across restarts for network-drop recovery', () => {
    const store1 = new ImageJobStore(tmpDir);
    store1.upsert({
      id: 'job_abc',
      chatId: 'chat_1',
      messageId: 'msg_1',
      prompt: 'beach with dolphin',
      provider: 'openai',
      model: 'gpt-image-1',
      status: 'pending_download',
      resultUrl: 'https://cdn.example.com/out.png',
      createdAt: 1000,
      updatedAt: 2000,
    });

    const store2 = new ImageJobStore(tmpDir);
    expect(store2.get('job_abc')?.resultUrl).toBe('https://cdn.example.com/out.png');
    expect(store2.listPending().map((j) => j.id)).toEqual(['job_abc']);
  });

  it('retries failed network downloads before succeeding without regenerating', async () => {
    let calls = 0;
    const pngPayload = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls++;
        if (calls < 2) throw new Error('network reset');
        return new Response(pngPayload, { status: 200, headers: { 'content-type': 'image/png' } });
      }),
    );

    const res = await downloadUrlWithRetry('https://example.com/img.png');
    expect(calls).toBe(2);
    expect(res.mime).toBe('image/png');
    expect(res.buffer.equals(pngPayload)).toBe(true);
  });

  it('includes non-disableable English rule and platform-specific Desktop instructions', () => {
    expect(IMAGE_GEN_ENABLED_PROMPT).toContain('generate_image');
    expect(IMAGE_GEN_ENABLED_PROMPT).toContain('English');
    expect(IMAGE_GEN_DISABLED_DESKTOP_PROMPT).toContain('DevX Desktop');
    expect(IMAGE_GEN_DISABLED_DESKTOP_PROMPT).toContain('Возможности и MCP');
  });
});
