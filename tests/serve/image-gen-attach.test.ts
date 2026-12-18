import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ChatStore, type MessageRecord } from '../../src/serve/chat-store.js';
import {
  resolveLatestChatAttachedImages,
  resolveSourceImagesForChat,
  resolveTurnAttachedImages,
} from '../../src/serve/image-gen.js';

const tmpDirs: string[] = [];

function makeTempStore(): { dir: string; store: ChatStore } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-imggen-test-'));
  tmpDirs.push(dir);
  return { dir, store: new ChatStore(dir) };
}

function makeUserMsg(chatId: string, id: string, content: string, parentId: string | null = null, attachmentIds: string[] = []): MessageRecord {
  const now = Date.now();
  return {
    schemaVersion: 1,
    type: 'Message',
    id,
    chatId,
    parentId,
    role: 'user',
    content,
    attachmentIds,
    status: 'complete',
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop()!;
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('image generation source attachment resolution', () => {
  it('resolves quoted, uppercase, basename, and stem references case-insensitively', () => {
    const { store } = makeTempStore();
    const chat = store.createChat({ title: 'Photo edit test' });
    const msg1 = makeUserMsg(chat.id, 'u1', 'Enhance this photo');
    store.appendMessage(chat.id, msg1);
    const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    store.saveAttachments(chat.id, msg1.id, [
      {
        name: 'My_Sunset_Photo.PNG',
        mime: 'image/png',
        dataBase64: fakePng.toString('base64'),
      },
    ]);

    for (const ref of [
      'My_Sunset_Photo.PNG',
      '"my_sunset_photo.png"',
      '`/tmp/some/dir/my_sunset_photo.png`',
      '[my_sunset_photo]',
    ]) {
      const resolved = resolveSourceImagesForChat({ refs: [ref], chatId: chat.id, chatStore: store });
      expect(resolved).toHaveLength(1);
      expect(resolved[0].name).toBe('My_Sunset_Photo.PNG');
      expect(resolved[0].buffer.equals(fakePng)).toBe(true);
    }
  });

  it('auto-resolves attached images for the triggering user turn and falls back to latest image turn', () => {
    const { store } = makeTempStore();
    const chat = store.createChat({ title: 'Auto attach test' });
    const imgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46]);
    const msg1 = makeUserMsg(chat.id, 'u1', 'First with photo');
    store.appendMessage(chat.id, msg1);
    const saved = store.saveAttachments(chat.id, msg1.id, [
      {
        name: 'portrait.jpg',
        mime: 'image/jpeg',
        dataBase64: imgBytes.toString('base64'),
      },
    ]);
    store.updateMessage(chat.id, msg1.id, (m) => ({
      ...m,
      attachmentIds: saved.map((a) => a.id),
    }));
    const msg2 = makeUserMsg(chat.id, 'u2', 'Now improve it', msg1.id);
    store.appendMessage(chat.id, msg2);

    const turn1 = resolveTurnAttachedImages({ chatId: chat.id, userMessageId: msg1.id, chatStore: store });
    expect(turn1).toHaveLength(1);
    expect(turn1[0].name).toBe('portrait.jpg');

    const turn2 = resolveTurnAttachedImages({ chatId: chat.id, userMessageId: msg2.id, chatStore: store });
    expect(turn2).toHaveLength(0);

    const latest = resolveLatestChatAttachedImages({ chatId: chat.id, chatStore: store });
    expect(latest).toHaveLength(1);
    expect(latest[0].name).toBe('portrait.jpg');
  });
});
