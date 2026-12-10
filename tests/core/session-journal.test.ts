import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { SessionManager, sessionsDir } from '../../src/core/session.js';
import type { Message } from '../../src/core/types.js';
import { journalPathFor, mergeJournal, readJournal } from '../../src/core/session-journal.js';
import { PNG_1X1 } from '../helpers/png.js';

let root: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'devx-journal-'));
  process.env.DEVX_SESSIONS_DIR = path.join(root, 'sessions');
});

afterEach(async () => {
  delete process.env.DEVX_SESSIONS_DIR;
  await fs.rm(root, { recursive: true, force: true });
});

const user = (text: string): Message => ({ role: 'user', content: text });
const assistant = (text: string): Message => ({ role: 'assistant', content: text });

const snapshotOf = async (id: string): Promise<any> =>
  JSON.parse(await fs.readFile(path.join(sessionsDir(), `${id}.json`), 'utf8'));
const journalText = async (id: string): Promise<string> =>
  fs.readFile(journalPathFor(sessionsDir(), id), 'utf8');

describe('the journal of a chat', () => {
  it('keeps what the turn did after the snapshot, without writing the chat again', async () => {
    const m = new SessionManager('model', false);
    const id = m.getSession().id;

    const first: Message[] = [user('hello'), assistant('hi')];
    await m.save(first, 0);

    const snapshotBefore = await snapshotOf(id);
    const second = [...first, user('do the thing'), assistant('working')];
    await m.capture(second, 0.02);

    // The snapshot is untouched: the new messages went to the journal.
    expect(await snapshotOf(id)).toEqual(snapshotBefore);
    const lines = (await journalText(id)).split('\n').filter(Boolean).map((line) => JSON.parse(line));
    expect(lines.filter((line) => line.k === 'm').map((line) => line.v.content)).toEqual(['do the thing', 'working']);

    const loaded = await SessionManager.loadSession(id);
    expect(loaded?.messages.map((x) => x.content)).toEqual(['hello', 'hi', 'do the thing', 'working']);
  });

  it('drops the last line when the power went out while it was being written', async () => {
    const m = new SessionManager('model', false);
    const id = m.getSession().id;
    await m.save([user('a')], 0);
    await m.capture([user('a'), assistant('b')], 0);

    // Exactly what a write cut by a power cut leaves behind.
    await fs.appendFile(journalPathFor(sessionsDir(), id), '{"g":1,"k":"m","v":{"role":"assistant","cont');

    const loaded = await SessionManager.loadSession(id);
    expect(loaded?.messages.map((x) => x.content)).toEqual(['a', 'b']);
  });

  it('ignores a journal of an older generation: a crash between the snapshot and the cut cannot duplicate', async () => {
    const m = new SessionManager('model', false);
    const id = m.getSession().id;
    await m.save([user('one')], 0);
    await m.capture([user('one'), assistant('two')], 0);

    // The journal still says "two"; then a snapshot is written that already has both messages and
    // names the next generation, but the process died before the journal was cut.
    await m.save([user('one'), assistant('two')], 0);

    const loaded = await SessionManager.loadSession(id);
    expect(loaded?.messages.map((x) => x.content)).toEqual(['one', 'two']);
  });

  it('counts only messages the snapshot does not have yet (a journal that starts before it)', async () => {
    const snapshot = { journalGen: 4, messages: [user('a'), user('b'), user('c')] };
    const journal = {
      exists: true,
      gen: 4,
      base: 1,
      meta: {},
      messages: [user('b'), user('c'), user('d')],
    };
    expect(mergeJournal(snapshot, journal).map((x) => x.content)).toEqual(['a', 'b', 'c', 'd']);
    // Another generation is not this snapshot's journal.
    expect(mergeJournal(snapshot, { ...journal, gen: 3 }).map((x) => x.content)).toEqual(['a', 'b', 'c']);
  });

  it('writes a full snapshot when the history got shorter (compaction, rewind)', async () => {
    const m = new SessionManager('model', false);
    const id = m.getSession().id;
    const long = [user('1'), assistant('2'), user('3'), assistant('4')];
    await m.save(long, 0);
    await m.capture([...long, user('5')], 0);

    await m.capture([user('1'), user('5')], 0);
    const snapshot = await snapshotOf(id);
    expect(snapshot.messages.map((x: Message) => x.content)).toEqual(['1', '5']);
    const loaded = await SessionManager.loadSession(id);
    expect(loaded?.messages.map((x) => x.content)).toEqual(['1', '5']);
  });

  it('keeps the cost and the title of a turn that was cut off', async () => {
    const m = new SessionManager('model', false);
    const id = m.getSession().id;
    await m.save([user('a')], 0, 'model', false, false);
    m.setTitle('The name the model made');
    await m.capture([user('a'), assistant('b')], 0.31, 'model-2', true, true);

    const loaded = await SessionManager.loadSession(id);
    expect(loaded?.title).toBe('The name the model made');
    expect(loaded?.totalCost).toBe(0.31);
    expect(loaded?.model).toBe('model-2');
    expect(loaded?.planMode).toBe(true);
    expect(loaded?.costEstimated).toBe(true);
  });

  it('rebuilds a chat whose snapshot file is gone', async () => {
    const m = new SessionManager('model', false);
    const id = m.getSession().id;
    await m.save([user('before the snapshot')], 0);
    await m.capture([user('before the snapshot'), assistant('after the snapshot')], 0.05);

    await fs.rm(path.join(sessionsDir(), `${id}.json`));
    const loaded = await SessionManager.loadSession(id);
    expect(loaded?.messages.map((x) => x.content)).toEqual(['after the snapshot']);
    expect(loaded?.totalCost).toBe(0.05);
  });

  it('lists a chat with the messages of the turn that is running', async () => {
    const m = new SessionManager('model', false);
    await m.save([user('first')], 0);
    await m.capture([user('first'), assistant('second')], 0);

    const list = await SessionManager.listSessions();
    expect(list).toHaveLength(1);
    expect(list[0].messages.map((x) => x.content)).toEqual(['first', 'second']);
  });

  it('stores a picture of the running turn as a file, not as a copy inside the journal', async () => {
    const m = new SessionManager('model', false);
    const id = m.getSession().id;
    await m.save([], 0);
    const dataUrl = `data:image/png;base64,${PNG_1X1.toString('base64')}`;
    await m.capture([{ role: 'user', content: 'look', images: [{ path: 'a.png', dataUrl }] }], 0);

    const text = await journalText(id);
    expect(text).not.toContain('base64');
    expect(text).toContain('"file"');

    const loaded = await SessionManager.loadSession(id);
    expect(loaded?.messages[0].images?.[0].dataUrl).toBe(dataUrl);
  });

  it('falls back to the copy before a snapshot that cannot be read', async () => {
    const m = new SessionManager('model', false);
    const id = m.getSession().id;
    await m.save([user('first')], 0);
    await m.save([user('first'), assistant('second')], 0); // keeps the version before as .json.bak

    // A snapshot torn by a disk that failed during the write: news of it come as a new file.
    const broken = path.join(root, 'broken.tmp');
    await fs.writeFile(broken, '{"id":"' + id + '","messages":[{"role":"user"');
    await fs.rename(broken, path.join(sessionsDir(), `${id}.json`));

    const loaded = await SessionManager.loadSession(id);
    expect(loaded?.messages.map((x) => x.content)).toEqual(['first']);
  });

  it('takes the journal and the copy of a deleted chat with it', async () => {
    const m = new SessionManager('model', false);
    const id = m.getSession().id;
    await m.save([user('a')], 0);
    expect((await readJournal(journalPathFor(sessionsDir(), id))).exists).toBe(true);

    expect(await SessionManager.deleteSession(id)).toBe(true);
    expect((await readJournal(journalPathFor(sessionsDir(), id))).exists).toBe(false);
    expect(await SessionManager.loadSession(id)).toBeNull();
  });

  it('keeps the journal private to the user', async () => {
    if (process.platform === 'win32') return;
    const m = new SessionManager('model', false);
    const id = m.getSession().id;
    await m.save([user('a')], 0);
    await m.capture([user('a'), assistant('b')], 0);
    expect((await fs.stat(journalPathFor(sessionsDir(), id))).mode & 0o777).toBe(0o600);
  });

  it('writes the chat again when the journal it would append to is gone', async () => {
    const m = new SessionManager('model', false);
    const id = m.getSession().id;
    await m.save([user('a')], 0);

    // The journal was deleted (a cleanup by hand, a restored folder): its header names a generation
    // no one will see again, so appending lines into a file without one would lose them.
    await fs.rm(journalPathFor(sessionsDir(), id));

    await m.capture([user('a'), assistant('b')], 0);
    const loaded = await SessionManager.loadSession(id);
    expect(loaded?.messages.map((x) => x.content)).toEqual(['a', 'b']);
    expect((await snapshotOf(id)).messages.map((x: Message) => x.content)).toEqual(['a', 'b']);
  });

  it('offers a chat whose snapshot is gone in the list too', async () => {
    const m = new SessionManager('model', false);
    const id = m.getSession().id;
    await m.save([user('before')], 0);
    await m.capture([user('before'), assistant('after')], 0.07);
    await fs.rm(path.join(sessionsDir(), `${id}.json`));

    const list = await SessionManager.listSessions();
    expect(list.map((s) => s.id)).toContain(id);
    expect(list.find((s) => s.id === id)?.messages.map((x) => x.content)).toEqual(['after']);
  });

  it('lists a chat through the copy before a snapshot that cannot be read', async () => {
    const m = new SessionManager('model', false);
    const id = m.getSession().id;
    await m.save([user('first')], 0);
    await m.save([user('first'), assistant('second')], 0);
    await fs.writeFile(path.join(sessionsDir(), `${id}.json`), '{"id":"' + id + '","messages":[{"role"');

    const list = await SessionManager.listSessions();
    expect(list.find((s) => s.id === id)?.messages.map((x) => x.content)).toEqual(['first']);
  });

  it('deletes a chat that is only a journal, and says it worked', async () => {
    const m = new SessionManager('model', false);
    const id = m.getSession().id;
    await m.save([user('before')], 0);
    await m.capture([user('before'), assistant('after')], 0);
    await fs.rm(path.join(sessionsDir(), `${id}.json`));
    expect((await SessionManager.listSessions()).map((s) => s.id)).toContain(id);

    expect(await SessionManager.deleteSession(id)).toBe(true);
    expect(await SessionManager.loadSession(id)).toBeNull();
    expect((await SessionManager.listSessions()).map((s) => s.id)).not.toContain(id);
  });

  it('does not lay the fields of an older journal over the snapshot that replaced it', async () => {
    const m = new SessionManager('model', false);
    const id = m.getSession().id;
    await m.save([user('a')], 0.1, 'model', false, false);

    // A crash between the snapshot and the cut of the journal: the snapshot names generation 2,
    // the journal on the disk is still the one of generation 1, with the cost of that turn.
    const snapshot = await snapshotOf(id);
    snapshot.journalGen = 2;
    snapshot.totalCost = 0.5;
    await fs.writeFile(path.join(sessionsDir(), `${id}.json`), JSON.stringify(snapshot));

    expect((await SessionManager.loadSession(id))?.totalCost).toBe(0.5);
    expect((await SessionManager.listSessions())[0].totalCost).toBe(0.5);
  });

  it('does not grow when nothing changed', async () => {
    const m = new SessionManager('model', false);
    const id = m.getSession().id;
    await m.save([user('a')], 0);
    const before = await journalText(id);
    await m.capture([user('a')], 0);
    await m.capture([user('a')], 0);
    // Only the fields line, and only when they really changed: never the messages again.
    expect(await journalText(id)).toBe(before);
  });

  it('persists execMode in snapshots and journal meta', async () => {
    const m = new SessionManager('model', false);
    const id = m.getSession().id;
    m.setExecMode('yolo');
    await m.save([user('first')], 0, 'model', false, false);
    expect((await SessionManager.loadSession(id))?.execMode).toBe('yolo');

    await m.capture([user('first'), assistant('second')], 0.02, 'model', false, false, 'extra');
    expect((await SessionManager.loadSession(id))?.execMode).toBe('extra');

    m.setExecMode('agent');
    await m.capture([user('first'), assistant('second')], 0.02);
    expect((await SessionManager.loadSession(id))?.execMode).toBe('agent');
  });
});
