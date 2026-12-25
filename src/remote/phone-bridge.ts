import crypto from 'crypto';
import { plainLine } from '../core/plain-text.js';
import { RELAY_MEDIA_CHUNK_BYTES } from './media.js';
import { cleanSpeechText, isPcTtsReady, PcTtsResult, synthesizePcSpeech } from './pc-tts.js';
import type { RemoteSettings } from './store.js';

export type CallState =
  | 'preparing_audio'
  | 'waking'
  | 'ringing'
  | 'active'
  | 'listening'
  | 'thinking'
  | 'ended';

export interface PhoneProfileInfo {
  name?: string;
  memory?: boolean;
  allowMessages?: boolean;
  allowCalls?: boolean;
  asrReady?: boolean;
  wakeConfigured?: boolean;
  ttsCodec?: string;
  protocolVersion?: number;
}

export interface ConnectedPhoneSnapshot {
  did: string;
  name: string;
  via: string;
  lastSeen: number;
  profile: PhoneProfileInfo;
}

export interface PhoneBridgeHost {
  getSettings(): RemoteSettings;
  getPairedCount(): number;
  connectedPhoneProfiles(): ConnectedPhoneSnapshot[];
  isWakeConfigured(): boolean;
  triggerWakePush(kind: 'call' | 'message', sessionId: string): Promise<boolean>;
  waitForPhoneConnect(targetDid?: string, timeoutMs?: number): Promise<ConnectedPhoneSnapshot | null>;
  sendPeerRpc(did: string, method: string, params: any, timeoutMs?: number): Promise<any>;
  sendPeerGlobal(did: string, event: any): boolean;
  broadcastLocal(event: any): void;
  onMessageReplyToSession?: (sessionId: string, text: string, meta: { msgId: string; actionId?: string; fromDid: string }) => void;
  onCallTranscript?: (sessionId: string, entry: { callId: string; speaker: 'agent' | 'user' | 'system'; text: string; reason?: string }) => void;
}

export interface ReachabilityReport {
  pcMessagesEnabled: boolean;
  pcCallsEnabled: boolean;
  ttsReady: boolean;
  pairedCount: number;
  connectedPhones: Array<{
    did: string;
    name: string;
    via: string;
    allowMessages: boolean;
    allowCalls: boolean;
    asrReady: boolean;
    wakeConfigured: boolean;
  }>;
  wakeConfigured: boolean;
  canMessage: boolean;
  canCall: boolean;
  targetDid: string | null;
  reason?: string;
}

export interface SendMessageParams {
  text: string;
  priority?: 'normal' | 'high';
  replyHint?: string;
  actions?: Array<{ id: string; label: string }>;
  did?: string;
  waitForReplySec?: number;
}

export interface CallPhoneParams {
  text: string;
  reason?: string;
  did?: string;
  callId?: string;
  endAfter?: boolean;
  expectReply?: boolean;
}

interface StoredAudio {
  bytes: Buffer;
  mime: 'audio/ogg' | 'audio/wav';
  codec: 'opus' | 'wav';
  sampleRate: number;
}

interface ActiveCall {
  callId: string;
  sessionId: string;
  did: string;
  phoneName: string;
  via: string;
  state: CallState;
  summary: string;
  turnId: string;
  turnSeq: number;
  spokenByTurn: Map<string, string>;
  startedAt: number;
  maxDurationSec: number;
  audioByTurn: Map<string, StoredAudio>;
  ringTimer: NodeJS.Timeout | null;
  maxTimer: NodeJS.Timeout | null;
  endTimer?: NodeJS.Timeout | null;
  disconnectTimer?: NodeJS.Timeout | null;
  synthAbort?: AbortController | null;
  waiter: {
    resolve: (res: any) => void;
    timer: NodeJS.Timeout;
  } | null;
  accepted: boolean;
  inlinedCurrentTurn: boolean;
  audioStreamed: boolean;
}

const INLINE_AUDIO_MAX_BYTES = 180_000;
const DIRECT_CHUNK_BYTES = 256 * 1024;
const RELAY_CHUNK_BYTES = Math.min(64 * 1024, RELAY_MEDIA_CHUNK_BYTES);
const RING_TIMEOUT_MS = 45_000;
const WAKE_WAIT_MS = 20_000;
const MSG_RATE_LIMIT = 5;
const MSG_RATE_WINDOW_MS = 60_000;
const MAX_TRANSCRIPT_CHARS = 4000;
const DEFAULT_CALL_REPLY_TIMEOUT_MS = 75_000;

export interface PhoneBridgeOptions {
  synthesize?: (text: string, signal?: AbortSignal) => Promise<PcTtsResult>;
  ttsReady?: () => boolean;
  ringTimeoutMs?: number;
  wakeWaitMs?: number;
  replyTimeoutMs?: number;
}

export class PhoneBridge {
  private host: PhoneBridgeHost;
  private synthesizeFn: (text: string, signal?: AbortSignal) => Promise<PcTtsResult>;
  private ttsReadyFn: () => boolean;
  private ringTimeoutMs: number;
  private wakeWaitMs: number;
  private replyTimeoutMs: number;

  private activeCall: ActiveCall | null = null;
  private lastEndedCall: { callId: string; sessionId: string; at: number } | null = null;
  private lastCallEndedAt = 0;
  private messageTimestamps: number[] = [];
  private pendingMessages = new Map<string, {
    sessionId: string;
    resolve: (val: { text: string; actionId?: string; fromDid: string }) => void;
    timer: NodeJS.Timeout;
  }>();

  constructor(host: PhoneBridgeHost, opts: PhoneBridgeOptions = {}) {
    this.host = host;
    this.synthesizeFn = opts.synthesize ?? ((text, signal) => synthesizePcSpeech(text, { compress: true, signal }));
    this.ttsReadyFn = opts.ttsReady ?? isPcTtsReady;
    this.ringTimeoutMs = opts.ringTimeoutMs ?? RING_TIMEOUT_MS;
    this.wakeWaitMs = opts.wakeWaitMs ?? WAKE_WAIT_MS;
    this.replyTimeoutMs = opts.replyTimeoutMs ?? DEFAULT_CALL_REPLY_TIMEOUT_MS;
  }

  private pickTarget(
    phones: ConnectedPhoneSnapshot[],
    preferredDid: string | undefined,
    predicate: (p: ConnectedPhoneSnapshot) => boolean,
  ): ConnectedPhoneSnapshot | null {
    const eligible = phones.filter(predicate);
    if (eligible.length === 0) return null;
    if (preferredDid) {
      const exact = eligible.find((p) => p.did === preferredDid);
      if (exact) return exact;
    }
    const defaultDid = this.host.getSettings().defaultPhoneDid?.trim();
    if (defaultDid) {
      const def = eligible.find((p) => p.did === defaultDid);
      if (def) return def;
    }
    return [...eligible].sort((a, b) => b.lastSeen - a.lastSeen)[0];
  }

  checkReachability(targetDid?: string): ReachabilityReport {
    const settings = this.host.getSettings();
    const pcMessagesEnabled = settings.allowPhoneMessages === true;
    const pcCallsEnabled = settings.allowPhoneCalls === true;
    const ttsReady = this.ttsReadyFn();
    const pairedCount = this.host.getPairedCount();
    const wakeConfigured = this.host.isWakeConfigured();
    const rawPhones = this.host.connectedPhoneProfiles();

    const connectedPhones = rawPhones.map((p) => ({
      did: p.did,
      name: p.name,
      via: p.via,
      allowMessages: p.profile.allowMessages === true,
      allowCalls: p.profile.allowCalls === true,
      asrReady: p.profile.asrReady === true,
      wakeConfigured: p.profile.wakeConfigured === true,
    }));

    const msgTarget = this.pickTarget(rawPhones, targetDid, (p) => p.profile.allowMessages === true);
    const callTarget = this.pickTarget(
      rawPhones,
      targetDid,
      (p) => p.profile.allowCalls === true && p.profile.asrReady === true,
    );

    const canMessage = pcMessagesEnabled && Boolean(msgTarget);
    const canCall = pcCallsEnabled && Boolean(callTarget);

    let reason: string | undefined;
    if (!pcMessagesEnabled && !pcCallsEnabled) {
      reason = 'pc_disabled';
    } else if (pairedCount === 0) {
      reason = 'no_paired_phones';
    } else if (rawPhones.length === 0) {
      reason = wakeConfigured ? 'sleeping_wake_available' : 'offline';
    } else if (pcCallsEnabled && !callTarget) {
      const anyCallsAllowed = rawPhones.some((p) => p.profile.allowCalls === true);
      reason = anyCallsAllowed ? 'asr_not_ready' : 'phone_disabled';
    } else if (pcMessagesEnabled && !msgTarget && !canCall) {
      reason = 'phone_disabled';
    }

    return {
      pcMessagesEnabled,
      pcCallsEnabled,
      ttsReady,
      pairedCount,
      connectedPhones,
      wakeConfigured,
      canMessage,
      canCall,
      targetDid: callTarget?.did ?? msgTarget?.did ?? rawPhones[0]?.did ?? null,
      reason,
    };
  }

  private checkMessageRateLimit(): boolean {
    const now = Date.now();
    this.messageTimestamps = this.messageTimestamps.filter((t) => now - t < MSG_RATE_WINDOW_MS);
    if (this.messageTimestamps.length >= MSG_RATE_LIMIT) return false;
    this.messageTimestamps.push(now);
    return true;
  }

  async sendMessage(sessionId: string, params: SendMessageParams): Promise<any> {
    const settings = this.host.getSettings();
    if (!settings.allowPhoneMessages) {
      return { ok: false, reason: 'pc_disabled', error: 'Agent phone messages are disabled in PC settings.' };
    }
    const text = String(params.text ?? '').trim().slice(0, 2000);
    if (!text) {
      return { ok: false, reason: 'empty_text', error: 'Message text is empty.' };
    }
    const nowCheck = Date.now();
    this.messageTimestamps = this.messageTimestamps.filter((t) => nowCheck - t < MSG_RATE_WINDOW_MS);
    if (this.messageTimestamps.length >= MSG_RATE_LIMIT) {
      return { ok: false, reason: 'rate_limited', error: 'Too many phone messages in the last minute.' };
    }

    let phones = this.host.connectedPhoneProfiles();
    let target = this.pickTarget(phones, params.did, (p) => p.profile.allowMessages === true);

    if (!target && (phones.length === 0 || (params.did && !phones.some((p) => p.did === params.did)))) {
      if (this.host.isWakeConfigured()) {
        await this.host.triggerWakePush('message', sessionId);
      }
      const waitMs = this.host.isWakeConfigured()
        ? Math.min(this.wakeWaitMs, 15_000)
        : Math.min(this.wakeWaitMs, 5_000);
      const woke = await this.host.waitForPhoneConnect(params.did, waitMs);
      if (woke && woke.profile.allowMessages === true) {
        target = woke;
      } else {
        phones = this.host.connectedPhoneProfiles();
        target = this.pickTarget(phones, params.did, (p) => p.profile.allowMessages === true);
      }
    }

    if (!target) {
      const targetMissing = phones.length === 0 || (params.did && !phones.some((p) => p.did === params.did));
      const reason = targetMissing ? 'offline' : 'phone_disabled';
      return { ok: false, reason, error: reason === 'offline' ? 'No paired phone is connected.' : 'Phone has not enabled messages from the PC agent.' };
    }

    const msgId = crypto.randomBytes(4).toString('hex');
    this.messageTimestamps.push(Date.now());
    const actions = Array.isArray(params.actions)
      ? params.actions.slice(0, 3).map((a) => ({ id: plainLine(a.id, 32), label: plainLine(a.label, 40) })).filter((a) => a.id && a.label)
      : undefined;

    try {
      const ack = await this.host.sendPeerRpc(target.did, 'phone.message', {
        msgId,
        sessionId,
        text,
        priority: params.priority === 'high' ? 'high' : 'normal',
        replyHint: params.replyHint ? plainLine(params.replyHint, 120) : undefined,
        actions,
        at: Date.now(),
      }, 15_000);

      const waitSec = Math.max(0, Math.min(180, Number(params.waitForReplySec ?? 0)));
      if (waitSec > 0) {
        const reply = await new Promise<{ text: string; actionId?: string; fromDid: string } | null>((resolve) => {
          const timer = setTimeout(() => {
            this.pendingMessages.delete(msgId);
            resolve(null);
          }, waitSec * 1000);
          timer.unref?.();
          this.pendingMessages.set(msgId, { sessionId, resolve, timer });
        });
        if (reply) {
          return {
            ok: true,
            msgId,
            delivered: ack?.delivered !== false,
            phoneName: target.name,
            reply: reply.text,
            actionId: reply.actionId,
          };
        }
        return {
          ok: true,
          msgId,
          delivered: ack?.delivered !== false,
          phoneName: target.name,
          reply: null,
          timedOut: true,
        };
      }

      return { ok: true, msgId, delivered: ack?.delivered !== false, phoneName: target.name };
    } catch (err: any) {
      return { ok: false, reason: 'rpc_failed', error: err?.message ?? 'Failed to send message to phone.' };
    }
  }

  handleMessageReply(fromDid: string, p: any): { ok: boolean } {
    const msgId = String(p?.msgId ?? '').trim();
    const sessionId = String(p?.sessionId ?? '').trim();
    const text = String(p?.text ?? '').trim().slice(0, MAX_TRANSCRIPT_CHARS);
    const actionId = typeof p?.actionId === 'string' && p.actionId.trim() ? plainLine(p.actionId, 32) : undefined;
    if (!text && !actionId) return { ok: false };

    const pending = msgId ? this.pendingMessages.get(msgId) : undefined;
    if (pending) {
      this.pendingMessages.delete(msgId);
      clearTimeout(pending.timer);
      pending.resolve({ text, actionId, fromDid });
    } else if (sessionId && this.host.onMessageReplyToSession) {
      this.host.onMessageReplyToSession(sessionId, text || actionId || '', { msgId, actionId, fromDid });
    }

    this.host.broadcastLocal({
      e: 'phone.message.replied',
      msgId,
      sessionId,
      fromDid,
      text,
      actionId,
      at: Date.now(),
    });
    return { ok: true };
  }

  private emitCallState(call: ActiveCall, extra?: Record<string, any>): void {
    this.host.broadcastLocal({
      e: 'call.state',
      callId: call.callId,
      sessionId: call.sessionId,
      state: call.state,
      phoneName: call.phoneName,
      did: call.did,
      summary: call.summary,
      at: Date.now(),
      ...extra,
    });
  }

  private audioMetaFor(callId: string, turnId: string, audio: StoredAudio | null): { meta: any; inlined: boolean } {
    if (!audio) return { meta: null, inlined: false };
    const inline = audio.bytes.length <= INLINE_AUDIO_MAX_BYTES;
    return {
      meta: {
        codec: audio.codec,
        mime: audio.mime,
        sampleRate: audio.sampleRate,
        totalBytes: audio.bytes.length,
        ...(inline ? { inlineBase64: audio.bytes.toString('base64') } : {}),
      },
      inlined: inline,
    };
  }

  private streamAudioChunks(call: ActiveCall, turnId: string): boolean {
    const audio = call.audioByTurn.get(turnId);
    if (!audio) return false;
    const livePhone = this.host.connectedPhoneProfiles().find((p) => p.did === call.did);
    if (livePhone) call.via = livePhone.via;
    const chunkSize = call.via === 'relay' ? RELAY_CHUNK_BYTES : DIRECT_CHUNK_BYTES;
    let offset = 0;
    let index = 0;
    let allSent = true;
    while (offset < audio.bytes.length) {
      const end = Math.min(offset + chunkSize, audio.bytes.length);
      const slice = audio.bytes.subarray(offset, end);
      const sent = this.host.sendPeerGlobal(call.did, {
        e: 'call.audio.chunk',
        callId: call.callId,
        turnId,
        index,
        data: slice.toString('base64'),
        done: end >= audio.bytes.length,
      });
      if (!sent) allSent = false;
      offset = end;
      index += 1;
    }
    return allSent;
  }

  async callPhone(sessionId: string, params: CallPhoneParams): Promise<any> {
    const settings = this.host.getSettings();
    if (!settings.allowPhoneCalls) {
      return { ok: false, reason: 'pc_disabled', error: 'Agent phone calls are disabled in PC settings.' };
    }

    const spokenText = cleanSpeechText(params.text ?? '', 1200);
    if (!spokenText) {
      return { ok: false, reason: 'empty_text', error: 'Call speech text is empty.' };
    }

    // Follow-up turn on an already active call
    if (params.callId && this.activeCall && this.activeCall.callId === params.callId) {
      return this.continueCall(this.activeCall, spokenText, Boolean(params.endAfter), params.expectReply !== false);
    }

    if (this.activeCall) {
      return { ok: false, reason: 'busy', error: 'Another phone call is already active.' };
    }

    const cooldownMs = Math.max(0, Number(settings.phoneCooldownSec ?? 30)) * 1000;
    if (cooldownMs > 0 && this.lastCallEndedAt > 0 && Date.now() - this.lastCallEndedAt < cooldownMs) {
      const waitSec = Math.ceil((cooldownMs - (Date.now() - this.lastCallEndedAt)) / 1000);
      return { ok: false, reason: 'cooldown', error: `Please wait ${waitSec}s before calling again.` };
    }

    const summary = plainLine(params.reason || spokenText, 120);
    const callId = crypto.randomBytes(4).toString('hex');
    const turnId = `t1`;
    const maxDurationSec = Math.max(30, Math.min(900, Number(settings.maxCallDurationSec ?? 60)));

    // Reserve activeCall immediately so concurrent calls/cancellations cannot race during wake/TTS
    const call: ActiveCall = {
      callId,
      sessionId,
      did: params.did ?? '',
      phoneName: '',
      via: 'direct',
      state: 'waking',
      summary,
      turnId,
      turnSeq: 1,
      spokenByTurn: new Map([[turnId, spokenText]]),
      startedAt: Date.now(),
      maxDurationSec,
      audioByTurn: new Map(),
      ringTimer: null,
      maxTimer: null,
      synthAbort: new AbortController(),
      waiter: null,
      accepted: false,
      inlinedCurrentTurn: false,
      audioStreamed: false,
    };
    this.activeCall = call;

    // 1. Check / wake phone
    let phones = this.host.connectedPhoneProfiles();
    let target = this.pickTarget(phones, params.did, (p) => p.profile.allowCalls === true);

    if (!target && (phones.length === 0 || (params.did && !phones.some((p) => p.did === params.did)))) {
      const wakeConfigured = this.host.isWakeConfigured();
      if (wakeConfigured) {
        this.emitCallState(call);
        await this.host.triggerWakePush('call', sessionId);
        if (this.activeCall?.callId !== callId) {
          return { ok: false, callId, reason: 'cancelled', callActive: false };
        }
      }
      const waitMs = wakeConfigured ? this.wakeWaitMs : Math.min(this.wakeWaitMs, 5_000);
      const woke = await this.host.waitForPhoneConnect(params.did, waitMs);
      if (this.activeCall?.callId !== callId) {
        return { ok: false, callId, reason: 'cancelled', callActive: false };
      }
      if (woke && woke.profile.allowCalls === true) {
        target = woke;
      } else {
        phones = this.host.connectedPhoneProfiles();
        target = this.pickTarget(phones, params.did, (p) => p.profile.allowCalls === true);
      }
    }

    if (!target) {
      this.cleanupCall(call, 'offline');
      const targetMissing = phones.length === 0 || (params.did && !phones.some((p) => p.did === params.did));
      const reason = targetMissing ? 'offline' : 'phone_disabled';
      return {
        ok: false,
        reason,
        error: reason === 'offline' ? 'No paired phone is connected.' : 'Phone has not enabled calls from the PC agent.',
      };
    }

    if (target.profile.asrReady !== true) {
      this.cleanupCall(call, 'asr_not_ready');
      return { ok: false, reason: 'asr_not_ready', error: 'Phone speech recognition (ASR) is not ready.' };
    }

    call.did = target.did;
    call.phoneName = target.name;
    call.via = target.via;
    call.state = 'preparing_audio';
    this.emitCallState(call);

    // 2. Synthesize TTS on PC (fallback cleanly to text if TTS fails)
    let storedAudio: StoredAudio | null = null;
    let ttsFallback = false;
    try {
      const ttsRes = await this.synthesizeFn(spokenText, call.synthAbort?.signal);
      storedAudio = {
        bytes: ttsRes.bytes,
        mime: ttsRes.mime,
        codec: ttsRes.codec,
        sampleRate: ttsRes.sampleRate,
      };
    } catch {
      ttsFallback = true;
    }

    if (this.activeCall?.callId !== callId) {
      return { ok: false, callId, reason: 'cancelled', callActive: false };
    }

    call.state = 'ringing';
    call.startedAt = Date.now();
    if (storedAudio) call.audioByTurn.set(turnId, storedAudio);

    const { meta: audioMeta, inlined } = this.audioMetaFor(callId, turnId, storedAudio);
    call.inlinedCurrentTurn = inlined;

    try {
      await this.host.sendPeerRpc(target.did, 'call.start', {
        callId,
        sessionId,
        summary,
        turnId,
        audio: audioMeta,
        fallbackText: spokenText,
        maxDurationSec,
        endAfter: Boolean(params.endAfter),
        ttsFallback,
      }, 15_000);
    } catch (err: any) {
      this.cleanupCall(call, 'error');
      return { ok: false, reason: 'rpc_failed', error: err?.message ?? 'Failed to ring phone.' };
    }

    if (this.activeCall?.callId !== callId) {
      return { ok: false, callId, reason: 'cancelled', callActive: false };
    }

    this.emitCallState(call, { ttsFallback });
    // Pre-stream audio chunks right away so playback starts immediately when user taps Answer
    if (storedAudio && !inlined) {
      call.audioStreamed = this.streamAudioChunks(call, turnId);
    }

    // Start ring timeout & hard max call duration cap
    call.ringTimer = setTimeout(() => {
      if (this.activeCall?.callId === callId && !call.accepted) {
        void this.endCallInternal(call, 'ring_timeout', true);
      }
    }, this.ringTimeoutMs);
    call.ringTimer.unref?.();

    call.maxTimer = setTimeout(() => {
      if (this.activeCall?.callId === callId) {
        void this.endCallInternal(call, 'max_duration', true);
      }
    }, maxDurationSec * 1000);
    call.maxTimer.unref?.();

    // Wait for answer + transcript (or decline/timeout/end)
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (this.activeCall?.callId === callId) {
          void this.endCallInternal(call, 'no_answer', true);
        } else {
          resolve({ ok: false, callId, reason: 'ended', callActive: false });
        }
      }, this.ringTimeoutMs + this.replyTimeoutMs);
      timer.unref?.();
      call.waiter = { resolve, timer };
    });
  }

  private async continueCall(call: ActiveCall, spokenText: string, endAfter: boolean, expectReply: boolean): Promise<any> {
    if (this.activeCall?.callId !== call.callId) {
      return { ok: false, callId: call.callId, reason: 'ended', callActive: false };
    }
    call.turnSeq += 1;
    const turnId = `t${call.turnSeq}`;
    call.turnId = turnId;
    call.spokenByTurn.set(turnId, spokenText);
    call.state = 'preparing_audio';
    call.synthAbort = new AbortController();
    this.emitCallState(call);

    let storedAudio: StoredAudio | null = null;
    let ttsFallback = false;
    try {
      const ttsRes = await this.synthesizeFn(spokenText, call.synthAbort.signal);
      storedAudio = {
        bytes: ttsRes.bytes,
        mime: ttsRes.mime,
        codec: ttsRes.codec,
        sampleRate: ttsRes.sampleRate,
      };
    } catch {
      ttsFallback = true;
    }

    if (this.activeCall?.callId !== call.callId) {
      return { ok: false, callId: call.callId, reason: 'ended', callActive: false };
    }
    if (storedAudio) call.audioByTurn.set(turnId, storedAudio);

    const { meta: audioMeta, inlined } = this.audioMetaFor(call.callId, turnId, storedAudio);
    call.inlinedCurrentTurn = inlined;
    call.audioStreamed = false;

    try {
      await this.host.sendPeerRpc(call.did, 'call.turn', {
        callId: call.callId,
        turnId,
        text: spokenText,
        audio: audioMeta,
        fallbackText: spokenText,
        endAfter,
        ttsFallback,
      }, 15_000);
    } catch (err: any) {
      this.cleanupCall(call, 'error');
      return { ok: false, reason: 'rpc_failed', error: err?.message ?? 'Failed to send call turn.' };
    }

    if (this.activeCall?.callId !== call.callId) {
      return { ok: false, callId: call.callId, reason: 'ended', callActive: false };
    }

    call.state = 'active';
    this.emitCallState(call, { turnId, ttsFallback });
    this.host.onCallTranscript?.(call.sessionId, {
      callId: call.callId,
      speaker: 'agent',
      text: spokenText,
    });

    if (storedAudio && !inlined) {
      call.audioStreamed = this.streamAudioChunks(call, turnId);
    }

    if (endAfter || !expectReply) {
      if (endAfter) {
        // Scale final playback grace timer by text length (15s..90s)
        const graceMs = Math.max(15_000, Math.min(90_000, spokenText.length * 80 + 10_000));
        if (call.endTimer) clearTimeout(call.endTimer);
        call.endTimer = setTimeout(() => {
          if (this.activeCall?.callId === call.callId) {
            void this.endCallInternal(call, 'agent_done', true);
          }
        }, graceMs);
        call.endTimer.unref?.();
      }
      return { ok: true, callId: call.callId, status: 'sent', callActive: !endAfter };
    }

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (this.activeCall?.callId === call.callId) {
          void this.endCallInternal(call, 'reply_timeout', true);
        } else {
          resolve({ ok: false, callId: call.callId, reason: 'ended', callActive: false });
        }
      }, this.replyTimeoutMs);
      timer.unref?.();
      call.waiter = { resolve, timer };
    });
  }

  handleCallAccept(p: any): { ok: boolean } {
    const call = this.activeCall;
    if (!call || call.callId !== String(p?.callId ?? '')) return { ok: false };
    call.accepted = true;
    if (call.ringTimer) {
      clearTimeout(call.ringTimer);
      call.ringTimer = null;
    }
    call.state = 'active';
    this.emitCallState(call);
    const firstText = call.spokenByTurn.get(call.turnId);
    if (firstText) {
      this.host.onCallTranscript?.(call.sessionId, {
        callId: call.callId,
        speaker: 'agent',
        text: firstText,
      });
    }

    if (!call.inlinedCurrentTurn && !call.audioStreamed) {
      call.audioStreamed = this.streamAudioChunks(call, call.turnId);
    }
    return { ok: true };
  }

  handleCallDecline(p: any): { ok: boolean } {
    const call = this.activeCall;
    if (!call || call.callId !== String(p?.callId ?? '')) return { ok: false };
    const reason = typeof p?.reason === 'string' ? plainLine(p.reason, 40) : 'declined';
    this.cleanupCall(call, reason, { ok: false, callId: call.callId, reason: 'declined' });
    return { ok: true };
  }

  handleCallPlaybackDone(p: any): { ok: boolean } {
    const call = this.activeCall;
    if (!call || call.callId !== String(p?.callId ?? '')) return { ok: false };
    call.state = 'listening';
    this.emitCallState(call);
    return { ok: true };
  }

  handleCallTranscript(p: any): { ok: boolean } {
    const callId = String(p?.callId ?? '');
    const text = String(p?.text ?? '').trim().slice(0, MAX_TRANSCRIPT_CHARS);
    const call = this.activeCall;
    if (!call || call.callId !== callId) {
      // Retain late user transcripts briefly after call.end arrives
      if (this.lastEndedCall && this.lastEndedCall.callId === callId && Date.now() - this.lastEndedCall.at < 10_000 && text) {
        this.host.onCallTranscript?.(this.lastEndedCall.sessionId, {
          callId,
          speaker: 'user',
          text,
        });
      }
      return { ok: false };
    }
    call.state = 'thinking';
    this.emitCallState(call, { lastTranscript: text });
    this.host.onCallTranscript?.(call.sessionId, {
      callId: call.callId,
      speaker: 'user',
      text: text || '(нет ответа)',
    });

    if (call.waiter) {
      const waiter = call.waiter;
      call.waiter = null;
      clearTimeout(waiter.timer);
      waiter.resolve({
        ok: true,
        callId: call.callId,
        status: 'answered',
        userReply: text,
        callActive: true,
      });
    }
    return { ok: true };
  }

  handleCallEndFromPhone(p: any): { ok: boolean } {
    const call = this.activeCall;
    if (!call || call.callId !== String(p?.callId ?? '')) return { ok: false };
    const reason = typeof p?.reason === 'string' ? plainLine(p.reason, 40) : 'user_hangup';
    this.cleanupCall(call, reason, {
      ok: call.accepted,
      callId: call.callId,
      status: call.accepted ? 'ended' : 'declined',
      reason,
      callActive: false,
    });
    return { ok: true };
  }

  getCallAudioChunk(p: any, isRelay: boolean): { ok: boolean; callId: string; turnId: string; offset: number; data: string; totalBytes: number; done: boolean } {
    const call = this.activeCall;
    const callId = String(p?.callId ?? '');
    const turnId = String(p?.turnId ?? '');
    if (!call || call.callId !== callId) {
      throw new Error('Call is not active.');
    }
    const audio = call.audioByTurn.get(turnId);
    if (!audio) {
      throw new Error('Call audio not found.');
    }
    const rawOffset = Number(p?.offset ?? 0);
    const offset = Number.isFinite(rawOffset) ? Math.max(0, rawOffset) : 0;
    const maxLen = isRelay ? RELAY_CHUNK_BYTES : DIRECT_CHUNK_BYTES;
    const rawLen = Number(p?.len ?? maxLen);
    const len = Number.isFinite(rawLen) ? Math.max(1, Math.min(maxLen, rawLen)) : maxLen;
    const end = Math.min(offset + len, audio.bytes.length);
    const slice = audio.bytes.subarray(offset, end);
    return {
      ok: true,
      callId,
      turnId,
      offset,
      data: slice.toString('base64'),
      totalBytes: audio.bytes.length,
      done: end >= audio.bytes.length,
    };
  }

  async endCall(callId?: string, reason = 'agent_done'): Promise<{ ok: boolean }> {
    const call = this.activeCall;
    if (!call) return { ok: false };
    if (callId && call.callId !== callId) return { ok: false };
    await this.endCallInternal(call, reason, true);
    return { ok: true };
  }

  cancelCallForSession(sessionId: string, reason = 'cancelled_by_pc'): void {
    const call = this.activeCall;
    if (!call || call.sessionId !== sessionId) return;
    void this.endCallInternal(call, reason, true);
  }

  handlePhoneDisconnected(did: string): void {
    const call = this.activeCall;
    if (!call || call.did !== did) return;
    if (call.disconnectTimer) clearTimeout(call.disconnectTimer);
    call.disconnectTimer = setTimeout(() => {
      if (this.activeCall?.callId === call.callId && !this.host.connectedPhoneProfiles().some((p) => p.did === did)) {
        this.cleanupCall(call, 'phone_disconnected', {
          ok: false,
          callId: call.callId,
          reason: 'phone_disconnected',
          callActive: false,
        });
      }
    }, 5_000);
    call.disconnectTimer.unref?.();
  }

  cancelAll(reason = 'reset'): void {
    const call = this.activeCall;
    if (call) this.cleanupCall(call, reason);
    for (const [, p] of this.pendingMessages) {
      clearTimeout(p.timer);
      p.resolve({ text: '', fromDid: '' });
    }
    this.pendingMessages.clear();
  }

  private async endCallInternal(call: ActiveCall, reason: string, notifyPhone: boolean): Promise<void> {
    if (this.activeCall?.callId !== call.callId || call.state === 'ended') return;
    const shouldFallbackMsg = (reason === 'ring_timeout' || reason === 'no_answer') && this.host.getSettings().allowPhoneMessages;
    this.cleanupCall(call, reason, {
      ok: false,
      callId: call.callId,
      reason: reason === 'ring_timeout' ? 'no_answer' : reason,
      callActive: false,
    });
    if (notifyPhone && call.did) {
      await this.host.sendPeerRpc(call.did, 'call.end', { callId: call.callId, reason }, 5_000).catch(() => {});
    }
    if (shouldFallbackMsg && call.did) {
      void this.sendMessage(call.sessionId, {
        text: `Пропущенный звонок от агента: ${call.summary}`,
        priority: 'normal',
        did: call.did,
      }).catch(() => {});
    }
  }

  private cleanupCall(call: ActiveCall, reason: string, resolvePayload?: any): void {
    if (call.state === 'ended') return;
    const wasAccepted = call.accepted;
    const wasActive = this.activeCall?.callId === call.callId;
    if (wasActive) {
      this.activeCall = null;
      this.lastCallEndedAt = Date.now();
    }
    this.lastEndedCall = { callId: call.callId, sessionId: call.sessionId, at: Date.now() };
    try { call.synthAbort?.abort(); } catch {}
    call.synthAbort = null;
    if (call.ringTimer) { clearTimeout(call.ringTimer); call.ringTimer = null; }
    if (call.endTimer) { clearTimeout(call.endTimer); call.endTimer = null; }
    if (call.disconnectTimer) { clearTimeout(call.disconnectTimer); call.disconnectTimer = null; }
    if (call.maxTimer) { clearTimeout(call.maxTimer); call.maxTimer = null; }
    call.audioByTurn.clear();
    call.spokenByTurn.clear();
    call.state = 'ended';
    this.emitCallState(call, { reason });
    if (wasAccepted || reason === 'declined' || reason === 'ring_timeout' || reason === 'no_answer' || reason === 'reply_timeout' || reason === 'phone_disconnected' || reason === 'max_duration') {
      const endLabel =
        reason === 'declined' ? 'Звонок отклонён'
          : reason === 'ring_timeout' || reason === 'no_answer' ? 'Нет ответа'
            : reason === 'reply_timeout' ? 'Звонок завершён (таймаут ожидания ответа)'
              : reason === 'phone_disconnected' ? 'Звонок прерван (связь с телефоном потеряна)'
                : reason === 'max_duration' ? 'Звонок завершён (лимит времени)'
                  : 'Звонок завершён';
      this.host.onCallTranscript?.(call.sessionId, {
        callId: call.callId,
        speaker: 'system',
        text: endLabel,
        reason,
      });
    }

    if (call.waiter) {
      const waiter = call.waiter;
      call.waiter = null;
      clearTimeout(waiter.timer);
      waiter.resolve(resolvePayload ?? { ok: false, callId: call.callId, reason, callActive: false });
    }
  }
}
