import { describe, expect, it, vi } from 'vitest';
import {
  cleanSpeechText,
  detectTtsLang,
  isPcTtsReady,
  synthesizePcSpeech,
} from '../src/remote/pc-tts.js';
import {
  PhoneBridge,
  type ConnectedPhoneSnapshot,
  type PhoneBridgeHost,
} from '../src/remote/phone-bridge.js';
import type { RemoteSettings } from '../src/remote/store.js';

function createMockHost(opts: {
  settings?: Partial<RemoteSettings>;
  phones?: ConnectedPhoneSnapshot[];
  wakeConfigured?: boolean;
  onRpc?: (did: string, method: string, params: any) => Promise<any>;
  onMessageReplyToSession?: (sessionId: string, text: string, meta: any) => void;
}) {
  const settings: RemoteSettings = {
    name: 'Test-PC',
    port: 47821,
    relay: true,
    brokers: [0],
    allowPhoneMessages: false,
    allowPhoneCalls: false,
    defaultPhoneDid: '',
    phoneCooldownSec: 0,
    maxCallDurationSec: 300,
    ...opts.settings,
  };
  let phones = [...(opts.phones ?? [])];
  const rpcs: Array<{ did: string; method: string; params: any }> = [];
  const globals: Array<{ did: string; event: any }> = [];
  const locals: any[] = [];
  const wakes: Array<{ kind: string; sessionId: string }> = [];

  const host: PhoneBridgeHost = {
    getSettings: () => settings,
    getPairedCount: () => phones.length,
    connectedPhoneProfiles: () => phones,
    isWakeConfigured: () => Boolean(opts.wakeConfigured),
    triggerWakePush: async (kind, sessionId) => {
      wakes.push({ kind, sessionId });
      return Boolean(opts.wakeConfigured);
    },
    waitForPhoneConnect: async () => phones[0] ?? null,
    sendPeerRpc: async (did, method, params) => {
      rpcs.push({ did, method, params });
      if (opts.onRpc) return opts.onRpc(did, method, params);
      if (method === 'phone.message') return { delivered: true, shown: true };
      if (method === 'call.start') return { ringing: true };
      if (method === 'call.turn') return { ok: true };
      if (method === 'call.end') return { ok: true };
      return {};
    },
    sendPeerGlobal: (did, event) => {
      globals.push({ did, event });
      return true;
    },
    broadcastLocal: (event) => {
      locals.push(event);
    },
    onMessageReplyToSession: opts.onMessageReplyToSession,
  };

  return { host, settings, rpcs, globals, locals, wakes, setPhones: (next: ConnectedPhoneSnapshot[]) => { phones = next; } };
}

describe('pc-tts helpers', () => {
  it('strips markdown, code blocks, inline code and URLs for natural speech', () => {
    const raw = [
      '# Title',
      'Look at [the docs](https://example.com/a) and run `npm test`.',
      '```ts',
      'console.log("ignore me");',
      '```',
      'Visit https://google.com now!',
    ].join('\n');
    expect(cleanSpeechText(raw)).toBe('Title Look at the docs and run npm test. Visit now!');
  });

  it('detects Russian vs English language', () => {
    expect(detectTtsLang('Привет, сборка упала')).toBe('ru');
    expect(detectTtsLang('Build failed on step 2')).toBe('en');
  });

  it('synthesizes real speech on host when Supertonic 3 is installed', async () => {
    if (!isPcTtsReady()) return;
    const res = await synthesizePcSpeech('Привет, это тест.', { compress: true });
    expect(res.bytes.length).toBeGreaterThan(500);
    expect(['audio/ogg', 'audio/wav']).toContain(res.mime);
  }, 45_000);
});

describe('PhoneBridge', () => {
  const readyPhone: ConnectedPhoneSnapshot = {
    did: 'phone-1',
    name: 'Pixel',
    via: 'direct',
    lastSeen: 2000,
    profile: {
      name: 'Alex',
      allowMessages: true,
      allowCalls: true,
      asrReady: true,
      wakeConfigured: false,
    },
  };

  it('enforces dual-side consent and reports reachability reasons', () => {
    const m1 = createMockHost({ settings: { allowPhoneMessages: false, allowPhoneCalls: false }, phones: [readyPhone] });
    const b1 = new PhoneBridge(m1.host, { ttsReady: () => true });
    expect(b1.checkReachability()).toMatchObject({
      canMessage: false,
      canCall: false,
      reason: 'pc_disabled',
    });

    const disabledPhone: ConnectedPhoneSnapshot = {
      ...readyPhone,
      profile: { allowMessages: false, allowCalls: false, asrReady: true },
    };
    const m2 = createMockHost({ settings: { allowPhoneMessages: true, allowPhoneCalls: true }, phones: [disabledPhone] });
    const b2 = new PhoneBridge(m2.host, { ttsReady: () => true });
    expect(b2.checkReachability()).toMatchObject({
      canMessage: false,
      canCall: false,
      reason: 'phone_disabled',
    });

    const noAsrPhone: ConnectedPhoneSnapshot = {
      ...readyPhone,
      profile: { allowMessages: true, allowCalls: true, asrReady: false },
    };
    const m3 = createMockHost({ settings: { allowPhoneMessages: true, allowPhoneCalls: true }, phones: [noAsrPhone] });
    const b3 = new PhoneBridge(m3.host, { ttsReady: () => true });
    expect(b3.checkReachability()).toMatchObject({
      canMessage: true,
      canCall: false,
      reason: 'asr_not_ready',
    });
  });

  it('prioritizes explicit did, then defaultPhoneDid, then most recent phone', () => {
    const older: ConnectedPhoneSnapshot = { ...readyPhone, did: 'p-old', name: 'Old', lastSeen: 1000 };
    const newer: ConnectedPhoneSnapshot = { ...readyPhone, did: 'p-new', name: 'New', lastSeen: 5000 };
    const m = createMockHost({
      settings: { allowPhoneMessages: true, allowPhoneCalls: true, defaultPhoneDid: 'p-old' },
      phones: [older, newer],
    });
    const bridge = new PhoneBridge(m.host, { ttsReady: () => true });
    expect(bridge.checkReachability().targetDid).toBe('p-old');
    expect(bridge.checkReachability('p-new').targetDid).toBe('p-new');

    m.settings.defaultPhoneDid = '';
    expect(bridge.checkReachability().targetDid).toBe('p-new');
  });

  it('delivers message_phone and resolves inline reply waiter and unsolicited replies', async () => {
    const sessionReplies: Array<{ sessionId: string; text: string }> = [];
    const m = createMockHost({
      settings: { allowPhoneMessages: true },
      phones: [readyPhone],
      onMessageReplyToSession: (sessionId, text) => {
        sessionReplies.push({ sessionId, text });
      },
    });
    const bridge = new PhoneBridge(m.host);

    const p = bridge.sendMessage('s1', { text: 'Need approval?', waitForReplySec: 5 });
    await vi.waitFor(() => expect(m.rpcs.length).toBe(1));
    const msgId = m.rpcs[0].params.msgId;
    bridge.handleMessageReply('phone-1', { msgId, sessionId: 's1', text: 'Yes, go ahead' });

    const res = await p;
    expect(res).toMatchObject({ ok: true, delivered: true, reply: 'Yes, go ahead' });

    // Unsolicited reply routes directly to session callback
    bridge.handleMessageReply('phone-1', { msgId: 'untracked', sessionId: 's1', text: 'Check logs' });
    expect(sessionReplies).toEqual([{ sessionId: 's1', text: 'Check logs' }]);
  });

  it('runs a full multi-turn call lifecycle with inline audio and follow-up hangup', async () => {
    const m = createMockHost({
      settings: { allowPhoneCalls: true, allowPhoneMessages: true, phoneCooldownSec: 0 },
      phones: [readyPhone],
    });
    const bridge = new PhoneBridge(m.host, {
      ttsReady: () => true,
      synthesize: async () => ({
        bytes: Buffer.from('tiny-opus'),
        mime: 'audio/ogg',
        codec: 'opus',
        sampleRate: 48_000,
      }),
    });

    const callPromise = bridge.callPhone('s1', { text: 'Сборка упала. Перезапустить?', reason: 'Ошибка сборки' });
    await vi.waitFor(() => expect(m.rpcs.find((r) => r.method === 'call.start')).toBeDefined());
    const startRpc = m.rpcs.find((r) => r.method === 'call.start')!;
    expect(startRpc.params.audio.inlineBase64).toBe(Buffer.from('tiny-opus').toString('base64'));
    const callId = startRpc.params.callId;

    bridge.handleCallAccept({ callId });
    bridge.handleCallPlaybackDone({ callId });
    bridge.handleCallTranscript({ callId, text: 'Да, перезапусти' });

    const firstTurn = await callPromise;
    expect(firstTurn).toMatchObject({ ok: true, callId, status: 'answered', userReply: 'Да, перезапусти', callActive: true });

    // Follow-up turn ending the call
    const followUp = await bridge.callPhone('s1', { callId, text: 'Понял, запускаю.', endAfter: true });
    expect(followUp).toMatchObject({ ok: true, callId, callActive: false });
    expect(m.rpcs.find((r) => r.method === 'call.turn')?.params.endAfter).toBe(true);

    bridge.handleCallEndFromPhone({ callId, reason: 'agent_done' });
  });

  it('streams chunks for large audio (>180KB) before accept without duplicating', async () => {
    const bigAudio = Buffer.alloc(220_000, 7);
    const m = createMockHost({
      settings: { allowPhoneCalls: true, phoneCooldownSec: 0 },
      phones: [{ ...readyPhone, via: 'relay' }],
    });
    const bridge = new PhoneBridge(m.host, {
      ttsReady: () => true,
      synthesize: async () => ({ bytes: bigAudio, mime: 'audio/ogg', codec: 'opus', sampleRate: 48_000 }),
    });

    const callPromise = bridge.callPhone('s1', { text: 'Long speech test' });
    await vi.waitFor(() => expect(m.rpcs.find((r) => r.method === 'call.start')).toBeDefined());
    const startRpc = m.rpcs.find((r) => r.method === 'call.start')!;
    expect(startRpc.params.audio.inlineBase64).toBeUndefined();
    const callId = startRpc.params.callId;

    const chunksBeforeAccept = m.globals.filter((g) => g.event.e === 'call.audio.chunk').length;
    expect(chunksBeforeAccept).toBeGreaterThanOrEqual(4);
    expect(m.globals[m.globals.length - 1].event.done).toBe(true);

    bridge.handleCallAccept({ callId });
    expect(m.globals.filter((g) => g.event.e === 'call.audio.chunk').length).toBe(chunksBeforeAccept);

    bridge.handleCallEndFromPhone({ callId, reason: 'user_hangup' });
    await callPromise;
  });

  it('handles ring timeout with missed-call message fallback, cooldown, and TTS failure fallback', async () => {
    const m = createMockHost({
      settings: { allowPhoneCalls: true, allowPhoneMessages: true, phoneCooldownSec: 60 },
      phones: [readyPhone],
    });
    const bridge = new PhoneBridge(m.host, {
      ttsReady: () => false,
      ringTimeoutMs: 40,
      synthesize: async () => { throw new Error('TTS unavailable'); },
    });

    const res = await bridge.callPhone('s1', { text: 'Нужно подтверждение' });
    expect(res).toMatchObject({ ok: false, reason: 'no_answer' });
    const startRpc = m.rpcs.find((r) => r.method === 'call.start')!;
    expect(startRpc.params.audio).toBeNull();
    expect(startRpc.params.ttsFallback).toBe(true);

    // Missed-call fallback message sent
    await vi.waitFor(() => expect(m.rpcs.find((r) => r.method === 'phone.message')).toBeDefined());

    // Cooldown prevents immediate retry
    const second = await bridge.callPhone('s1', { text: 'Повтор' });
    expect(second).toMatchObject({ ok: false, reason: 'cooldown' });
  });

  it('cancels ringing call when PC user replies in same session', async () => {
    const m = createMockHost({
      settings: { allowPhoneCalls: true, phoneCooldownSec: 0 },
      phones: [readyPhone],
    });
    const bridge = new PhoneBridge(m.host, {
      ttsReady: () => true,
      synthesize: async () => ({ bytes: Buffer.from('ok'), mime: 'audio/ogg', codec: 'opus', sampleRate: 48_000 }),
    });

    const p = bridge.callPhone('session-x', { text: 'Ты тут?' });
    await vi.waitFor(() => expect(m.rpcs.find((r) => r.method === 'call.start')).toBeDefined());
    bridge.cancelCallForSession('session-x', 'cancelled_by_pc');
    const res = await p;
    expect(res).toMatchObject({ ok: false, reason: 'cancelled_by_pc' });
    expect(m.rpcs.find((r) => r.method === 'call.end')?.params.reason).toBe('cancelled_by_pc');
  });

  it('absorbs a transient reconnect blip in sendMessage even without wakeConfigured', async () => {
    const m = createMockHost({
      settings: { allowPhoneMessages: true },
      phones: [],
      wakeConfigured: false,
    });
    m.host.waitForPhoneConnect = async () => {
      m.setPhones([readyPhone]);
      return readyPhone;
    };
    const bridge = new PhoneBridge(m.host, { ttsReady: () => true });
    const res = await bridge.sendMessage('s1', { text: 'Привет после реконнекта' });
    expect(res).toMatchObject({ ok: true, delivered: true, phoneName: 'Pixel' });
    expect(m.wakes).toHaveLength(0);
    expect(m.rpcs.some((r) => r.method === 'phone.message')).toBe(true);
  });
});
