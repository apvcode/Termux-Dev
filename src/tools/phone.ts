import fs from 'fs';
import path from 'path';
import type { Tool } from '../core/types.js';
import { remoteDir } from '../remote/store.js';

export type PhoneToolMethod = 'phone_check' | 'phone_message' | 'phone_call' | 'phone_call_end';

export const PHONE_CONTACT_PROMPT =
  `\n\nPHONE CONTACT (MESSAGES & CALLS)\n` +
  `You have tools to check, message, and call the user's paired phone: phone_check, phone_message, phone_call, phone_call_end.\n` +
  `- Only message or call the phone when the user explicitly allowed it (e.g. "можешь звонить если что", "напиши на телефон") or left the computer and an important blocker/question occurred.\n` +
  `- Call phone_check first if you are unsure whether a phone is connected and has messages/calls enabled.\n` +
  `- For phone_call: write short, natural spoken sentences with no markdown, code blocks, or URLs. The PC synthesizes your words into audio and plays them on the phone; the user replies by voice and you receive recognized text. You can pass the same callId to continue the conversation or endAfter:true on your final sentence. When a call is active, respond IMMEDIATELY with the next phone_call (keep it fast and concise — avoid long reasoning or extra tool calls while the user is waiting on the line).\n` +
  `- Never rely on voice transcripts alone for dangerous permission approvals; let explicit approval cards handle those.`;

/**
 * Shared tool definitions for `phone_check`, `phone_message`, `phone_call`, `phone_call_end`.
 * Consumed by both `SessionRuntime` (DevX Remote workers) and standalone `devx` CLI.
 */
export function createPhoneTools(
  invoke: (method: PhoneToolMethod, args: any, signal?: AbortSignal) => Promise<any>,
): Tool[] {
  return [
    {
      name: 'phone_check',
      definition: {
        name: 'phone_check',
        description: "Checks whether the user's paired phone is reachable and allows messages or voice calls from the PC agent.",
        parameters: {
          type: 'object',
          properties: { did: { type: 'string', description: 'Optional specific paired phone DID' } },
        },
      },
      validateArgs() {},
      execute: async (args: any, _config: any, context?: any) => {
        try {
          const res = await invoke('phone_check', { did: args?.did }, context?.signal);
          return JSON.stringify(res);
        } catch (err: any) {
          return JSON.stringify({ ok: false, error: err?.message ?? String(err) });
        }
      },
    },
    {
      name: 'phone_message',
      definition: {
        name: 'phone_message',
        description: "Sends a notification message to the user's paired phone with optional inline reply and quick action buttons.",
        parameters: {
          type: 'object',
          properties: {
            text: { type: 'string', description: 'Short message text for the phone notification' },
            priority: { type: 'string', enum: ['normal', 'high'] },
            replyHint: { type: 'string', description: 'Optional placeholder hint for inline reply' },
            actions: {
              type: 'array',
              description: 'Optional quick action buttons (up to 3)',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  label: { type: 'string' },
                },
                required: ['id', 'label'],
              },
            },
            waitForReplySec: { type: 'number', description: 'Optional seconds to wait for a reply (0..180)' },
            did: { type: 'string', description: 'Optional specific phone DID' },
          },
          required: ['text'],
        },
      },
      validateArgs(args: any) {
        if (!args || typeof args.text !== 'string' || !args.text.trim()) throw new Error('text is required');
      },
      execute: async (args: any, _config: any, context?: any) => {
        try {
          const res = await invoke('phone_message', args ?? {}, context?.signal);
          return JSON.stringify(res);
        } catch (err: any) {
          return JSON.stringify({ ok: false, error: err?.message ?? String(err) });
        }
      },
    },
    {
      name: 'phone_call',
      definition: {
        name: 'phone_call',
        description: "Calls the user's paired phone with PC-synthesized TTS audio. Use short natural spoken sentences without markdown or code. Pass callId to continue an active call, or endAfter:true on the final sentence.",
        parameters: {
          type: 'object',
          properties: {
            text: { type: 'string', description: 'What to say on the phone (plain spoken text, no markdown/code/URLs)' },
            reason: { type: 'string', description: 'Short call summary shown on the incoming call screen' },
            callId: { type: 'string', description: 'Active callId to speak a follow-up turn' },
            endAfter: { type: 'boolean', description: 'Hang up after playing this utterance' },
            expectReply: { type: 'boolean', description: 'Wait for the user to reply by voice (default true)' },
            did: { type: 'string', description: 'Optional specific phone DID' },
          },
          required: ['text'],
        },
      },
      validateArgs(args: any) {
        if (!args || typeof args.text !== 'string' || !args.text.trim()) throw new Error('text is required');
      },
      execute: async (args: any, _config: any, context?: any) => {
        try {
          const res = await invoke('phone_call', args ?? {}, context?.signal);
          return JSON.stringify(res);
        } catch (err: any) {
          return JSON.stringify({ ok: false, error: err?.message ?? String(err) });
        }
      },
    },
    {
      name: 'phone_call_end',
      definition: {
        name: 'phone_call_end',
        description: 'Ends the active agent phone call.',
        parameters: {
          type: 'object',
          properties: {
            callId: { type: 'string', description: 'Optional callId' },
            reason: { type: 'string', description: 'Optional end reason' },
          },
        },
      },
      validateArgs() {},
      execute: async (args: any, _config: any, context?: any) => {
        try {
          const res = await invoke('phone_call_end', args ?? {}, context?.signal);
          return JSON.stringify(res);
        } catch (err: any) {
          return JSON.stringify({ ok: false, error: err?.message ?? String(err) });
        }
      },
    },
  ];
}

/** Reads `~/.devx/remote/settings.json` directly (fast, zero IPC) to check if phone tools are enabled. */
export function isCliPhoneToolsEnabled(dir = remoteDir()): boolean {
  try {
    const file = path.join(dir, 'settings.json');
    if (!fs.existsSync(file)) return false;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return raw?.allowPhoneMessages === true || raw?.allowPhoneCalls === true;
  } catch {
    return false;
  }
}

/**
 * Standalone CLI phone tools backed by the running `devx remote` daemon over `control.sock`.
 * Dynamically imports `control.ts` to avoid circular dependencies at module load time.
 */
export function createCliPhoneTools(getSessionId: () => string): Tool[] {
  return createPhoneTools(async (method, args, signal) => {
    const { ControlClient } = await import('../remote/control.js');
    const client = await ControlClient.connect();
    if (!client) {
      return {
        ok: false,
        reason: 'daemon_not_running',
        error: 'devx remote daemon is not running. Start it with: devx remote start',
      };
    }
    const sessionId = getSessionId() || 'cli';
    const onAbort = () => {
      if (method === 'phone_call') {
        void ControlClient.connect().then(async (c) => {
          if (!c) return;
          try {
            await c.call('phone-call-cancel', { sessionId, reason: 'cancelled_by_pc' }, 5_000);
          } catch {}
          finally { c.close(); }
        });
      }
    };
    if (signal) {
      if (signal.aborted) {
        onAbort();
        client.close();
        return { ok: false, reason: 'cancelled', error: 'Cancelled' };
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      switch (method) {
        case 'phone_check':
          return await client.call('phone-check', { did: args?.did }, 15_000, signal);
        case 'phone_message': {
          const rawWait = Number(args?.waitForReplySec);
          const waitSec = Number.isFinite(rawWait) ? Math.max(0, Math.min(180, rawWait)) : 0;
          const timeoutMs = Math.max(45_000, waitSec * 1000 + 45_000);
          return await client.call('phone-message', { sessionId, params: args ?? {} }, timeoutMs, signal);
        }
        case 'phone_call':
          return await client.call('phone-call', { sessionId, params: args ?? {} }, 240_000, signal);
        case 'phone_call_end':
          return await client.call('phone-call-end', { callId: args?.callId, reason: args?.reason || 'agent_done' }, 15_000, signal);
      }
    } finally {
      signal?.removeEventListener('abort', onAbort);
      client.close();
    }
  });
}
