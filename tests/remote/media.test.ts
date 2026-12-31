import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { mediaFromResult, readMediaChunk, publicMedia } from '../../src/remote/media.js';
import { sendFileTool } from '../../src/tools/send-file.js';
import { snapshotItems } from '../../src/remote/runtime.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devx-media-'));
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100000, 7)]);
fs.writeFileSync(path.join(dir, 'shot.png'), png);
fs.writeFileSync(path.join(dir, 'notes.zip'), Buffer.alloc(5000, 1));

describe('media for the phone', () => {
  it('finds a picture the agent looked at', () => {
    const ref = mediaFromResult('read_file', `[Image shot.png (image/png, 98 KB) is attached to this result: look at it]`, dir)!;
    expect(ref.by).toBe('look');
    expect(ref.name).toBe('shot.png');
    expect(ref.mime).toBe('image/png');
    expect(ref.size).toBe(png.length);
    expect(publicMedia(ref)).not.toHaveProperty('path');
  });

  it('finds a file that was sent, and ignores other tools and missing files', async () => {
    const result = await sendFileTool.execute({ path: path.join(dir, 'notes.zip') });
    const ref = mediaFromResult('send_file', result, dir)!;
    expect(ref.by).toBe('send');
    expect(ref.mime).toBe('application/zip');
    expect(mediaFromResult('bash', result, dir)).toBeNull();
    expect(mediaFromResult('send_file', '[File /nope/none.txt (text/plain, 4 bytes) was sent to the phone as "none.txt"]', dir)).toBeNull();
  });

  it('send_file refuses what is not a file or is empty', async () => {
    expect(await sendFileTool.execute({ path: dir })).toMatch(/not a file/);
    expect(await sendFileTool.execute({ path: path.join(dir, 'missing') })).toMatch(/no such file/);
  });

  it('reads a file in chunks that add up to the file', async () => {
    const ref = mediaFromResult('read_file', `[Image shot.png (image/png, 98 KB) is attached to this result: look at it]`, dir)!;
    const parts: Buffer[] = [];
    let offset = 0;
    while (offset < ref.size) {
      const c = await readMediaChunk(ref, offset, 32768);
      const bytes = Buffer.from(c.data, 'base64');
      expect(bytes.length).toBeLessThanOrEqual(32768);
      parts.push(bytes);
      offset += bytes.length;
    }
    expect(Buffer.concat(parts).equals(png)).toBe(true);
  });

  it('cuts a piece at one megabyte and says when the last one came', async () => {
    // A file of three megabytes: three pieces, the last one says it is the end, the pieces are read from the disk.
    const big = path.join(dir, 'big.bin');
    fs.writeFileSync(big, Buffer.alloc(3 * 1024 * 1024 + 5, 9));
    const ref = mediaFromResult('send_file', `[File ${big} (application/octet-stream, ${fs.statSync(big).size} bytes) was sent to the phone as "big.bin"]`, dir)!;
    const first = await readMediaChunk(ref, 0, 10 * 1024 * 1024);
    expect(Buffer.from(first.data, 'base64').length).toBe(1024 * 1024);
    expect(first.done).toBe(false);
    const second = await readMediaChunk(ref, 1024 * 1024, 1024 * 1024);
    expect(second.offset).toBe(1024 * 1024);
    const last = await readMediaChunk(ref, 3 * 1024 * 1024, 1024 * 1024);
    expect(Buffer.from(last.data, 'base64').length).toBe(5);
    expect(last.done).toBe(true);
    fs.rmSync(big);
  });

  it('shows media in the chat items right after the tool, for chats opened later', () => {
    const seen: string[] = [];
    const items = snapshotItems([
      { role: 'assistant', content: '', tool_calls: [{ id: 'c1', name: 'read_file', arguments: { path: 'shot.png' } }] } as any,
      { role: 'tool', tool_call_id: 'c1', name: 'read_file', content: '[Image shot.png (image/png, 98 KB) is attached to this result: look at it]' } as any,
    ], dir, (r) => seen.push(r.id));
    expect(items.map((i) => i.k)).toEqual(['tool', 'media']);
    expect(items[1].name).toBe('shot.png');
    expect(seen).toHaveLength(1);
    // Without a folder (a terminal chat) nothing is added.
    expect(snapshotItems([{ role: 'tool', tool_call_id: 'x', name: 'read_file', content: '[Image shot.png (image/png, 98 KB) is attached to this result: look at it]' } as any]).length).toBe(0);
  });

  it('converts [devx · background tasks] user messages into background note items instead of user bubbles', () => {
    const items = snapshotItems([
      { role: 'user', content: 'Run dev server' } as any,
      { role: 'user', content: '[devx · background tasks]\nTask bg1 exited with code 0' } as any,
      { role: 'assistant', content: 'Server finished.' } as any,
    ]);
    expect(items).toEqual([
      { k: 'user', text: 'Run dev server', files: [], images: 0, at: undefined },
      { k: 'note', kind: 'bg', text: 'Task bg1 exited with code 0' },
      { k: 'assistant', text: 'Server finished.' },
    ]);
  });
});

describe('pictures named by path in an answer', () => {
  it('registers a real file and refuses folders, missing and empty files', async () => {
    const { mediaForPath } = await import('../../src/remote/media.js');
    expect(mediaForPath('shot.png', dir)?.mime).toBe('image/png');
    expect(mediaForPath('nope.png', dir)).toBeNull();
    expect(mediaForPath('.', dir)).toBeNull();
    fs.writeFileSync(path.join(dir, 'empty.png'), '');
    expect(mediaForPath('empty.png', dir)).toBeNull();
  });
});

describe('runtime clientType gating for PHONE CHAT and send_file', () => {
  it('excludes PHONE CHAT and send_file for desktop clients and includes them for phone clients', async () => {
    const cfgPath = path.join(dir, 'devxrc.json');
    fs.writeFileSync(cfgPath, JSON.stringify({ provider: 'fake', model: 'm1', baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'k', maxContextTokens: 50000 }));
    const prevConfigPath = process.env.DEVX_CONFIG_PATH;
    process.env.DEVX_CONFIG_PATH = cfgPath;

    try {
      const { SessionRuntime } = await import('../../src/remote/runtime.js');
      const { isPhoneAttached } = await import('../../src/tools/send-file.js');

      let capturedPrompt = '';
      let capturedTools: string[] = [];
      const providerFactory = () => ({
        id: 'fake',
        chat: async (req: any) => {
          const sys = req.messages.find((m: any) => m.role === 'system');
          capturedPrompt = typeof sys?.content === 'string' ? sys.content : '';
          capturedTools = (req.tools ?? []).map((t: any) => t.name ?? t.function?.name);
          return { content: 'ok', usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } };
        },
      });

      let desktopDone!: () => void;
      const desktopEnded = new Promise<void>((r) => { desktopDone = r; });
      const desktopRt = new SessionRuntime({
        cwd: dir,
        clientType: 'desktop',
        emit: (e) => { if (e.e === 'turn_end') desktopDone(); },
        rpc: async () => '',
        providerFactory,
      });
      await desktopRt.init();
      desktopRt.setProfile({ name: 'Илья', memory: true, clientType: 'desktop', phone: false });
      await new Promise((r) => setTimeout(r, 50));
      await desktopRt.send('hello');
      await desktopEnded;
      expect(isPhoneAttached()).toBe(false);
      expect(capturedPrompt).not.toContain('PHONE CHAT');
      expect(capturedPrompt).toContain('in DevX Desktop on their computer');
      expect(capturedPrompt).not.toContain('through the devx app on their phone');
      expect(capturedTools).not.toContain('send_file');
      expect(capturedTools).not.toContain('phone_memory');
      await desktopRt.close();

      let phoneDone!: () => void;
      const phoneEnded = new Promise<void>((r) => { phoneDone = r; });
      const phoneRt = new SessionRuntime({
        cwd: dir,
        clientType: 'phone',
        emit: (e) => { if (e.e === 'turn_end') phoneDone(); },
        rpc: async () => '',
        providerFactory,
      });
      await phoneRt.init();
      phoneRt.setProfile({ name: 'Илья', memory: true, clientType: 'phone', phone: true });
      await new Promise((r) => setTimeout(r, 50));
      await phoneRt.send('hello');
      await phoneEnded;
      expect(isPhoneAttached()).toBe(true);
      expect(capturedPrompt).toContain('PHONE CHAT');
      expect(capturedPrompt).toContain('through the devx app on their phone');
      expect(capturedTools).toContain('send_file');
      expect(capturedTools).toContain('phone_memory');
      await phoneRt.close();
    } finally {
      if (prevConfigPath === undefined) delete process.env.DEVX_CONFIG_PATH;
      else process.env.DEVX_CONFIG_PATH = prevConfigPath;
    }
  });
});
