import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs/promises';
import path from 'path';
import { FakeProvider, KEY, Sandbox, canRunE2E, makeSandbox, runDevx, startFakeProvider } from './helpers.js';

const sessionsOf = (box: Sandbox) => path.join(box.home, '.devx', 'sessions');

/** A command in small pieces: one big chunk is taken for a paste by the line under the prompt. */
const typed = (text: string, ms = 40) =>
  Array.from(text).reduce<string[]>((parts, ch, i) => { if (i % 4 === 0) parts.push(''); parts[parts.length - 1] += ch; return parts; }, []).map((send) => ({ ms, send }));

// The power goes out while the model is thinking: the question is already on the disk, and the next
// start finds it (see core/session-journal.ts).
describe.skipIf(!canRunE2E)('a chat that is cut off in the middle of a turn', () => {
  let provider: FakeProvider;
  let box: Sandbox;
  // The fake model waits, so the turn is still open when the process is killed.
  beforeEach(async () => { provider = await startFakeProvider(2500); box = await makeSandbox(provider); });
  afterEach(async () => { await provider.close(); await box.cleanup(); });

  it('keeps the question, and /resume brings the chat back', async () => {
    const text = 'remember this question';
    await runDevx(box, [
      { wait: 'Ask or describe', timeout: 40 },
      { ms: 400, send: text },
      { ms: 200, send: KEY.enter },
      { ms: 1200 },
      { kill: 'SIGKILL' },
    ], { exitWait: 3 });

    // The first capture writes the chat, the journal then takes the rest of the turn.
    const files = await fs.readdir(sessionsOf(box));
    const snapshotFile = files.find((f) => f.endsWith('.json'));
    const journal = files.find((f) => f.endsWith('.jsonl'));
    expect(snapshotFile).toBeTruthy();
    expect(journal).toBeTruthy();
    const snapshot = JSON.parse(await fs.readFile(path.join(sessionsOf(box), snapshotFile!), 'utf8'));
    const lines = (await fs.readFile(path.join(sessionsOf(box), journal!), 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
    expect(snapshot.messages.filter((m: any) => m.role !== 'system').map((m: any) => m.content)).toEqual([text]);
    // The journal knows which snapshot it continues: that is what keeps a crash between the two writes honest.
    expect(lines[0]).toMatchObject({ k: 'h', b: snapshot.messages.length });
    expect(lines[0].g).toBe(snapshot.journalGen);

    const again = await runDevx(box, [
      { wait: 'Ask or describe', timeout: 40 },
      ...typed('/resume'),
      { ms: 300, send: KEY.enter },
      { wait: 'type to filter', timeout: 20 },
      { ms: 200, send: KEY.enter },
      { wait: 'resumed', timeout: 20 },
      { ms: 300, send: KEY.ctrlC },
      { wait: 'Exit devx', timeout: 10, send: KEY.up },
      { ms: 200, send: KEY.enter },
    ], { exitWait: 8 });
    expect(again.plain).toContain(text);
    expect(again.plain).toContain('resumed');
  }, 120000);
});
