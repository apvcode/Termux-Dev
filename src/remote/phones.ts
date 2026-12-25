import { ControlClient } from './control.js';
import { RemoteSettings, RemoteStore } from './store.js';
import { isPcTtsReady } from './pc-tts.js';
import type { ReachabilityReport } from './phone-bridge.js';
import { runPicker } from '../cli/picker.js';
import { askConfirm } from '../cli/confirm.js';
import { renderNotice } from '../cli/ui.js';

export interface PhoneRow { did: string; name: string; addedAt: number; lastSeen: number }

interface PhonesSnapshot {
  daemonRunning: boolean;
  phones: PhoneRow[];
  settings: RemoteSettings;
  reachability: ReachabilityReport | null;
}

const CALL_DURATIONS = [60, 120, 300, 600];
const CALL_COOLDOWNS = [0, 15, 30, 60, 120];

const ago = (t: number): string => {
  if (!t) return 'never';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 90) return 'just now';
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129600) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
};

const fmtSec = (s: number): string => (s >= 60 && s % 60 === 0 ? `${s / 60}m` : `${s}s`);

const cycle = <T,>(values: T[], cur: T): T => {
  const idx = values.indexOf(cur);
  return values[(idx + 1) % values.length];
};

async function fetchSnapshot(): Promise<PhonesSnapshot> {
  const c = await ControlClient.connect();
  if (c) {
    try {
      const st = await c.call('status');
      return {
        daemonRunning: true,
        phones: (st.devices ?? []) as PhoneRow[],
        settings: st.settings as RemoteSettings,
        reachability: (st.reachability ?? null) as ReachabilityReport | null,
      };
    } catch { /* fall back to disk */ } finally { c.close(); }
  }
  const store = new RemoteStore();
  return {
    daemonRunning: false,
    phones: store.listDevices().map((d) => ({ did: d.did, name: d.name, addedAt: d.addedAt, lastSeen: d.lastSeen })),
    settings: store.settings,
    reachability: null,
  };
}

async function applySettingsPatch(patch: Partial<RemoteSettings>): Promise<void> {
  const c = await ControlClient.connect();
  if (c) {
    try {
      await c.call('patch-settings', patch);
      return;
    } catch { /* fall back to disk */ } finally { c.close(); }
  }
  const store = new RemoteStore();
  if (typeof patch.allowPhoneMessages === 'boolean') store.settings.allowPhoneMessages = patch.allowPhoneMessages;
  if (typeof patch.allowPhoneCalls === 'boolean') store.settings.allowPhoneCalls = patch.allowPhoneCalls;
  if (typeof patch.defaultPhoneDid === 'string') store.settings.defaultPhoneDid = patch.defaultPhoneDid;
  if (typeof patch.phoneCooldownSec === 'number' && Number.isFinite(patch.phoneCooldownSec)) {
    store.settings.phoneCooldownSec = Math.max(0, Math.min(600, Math.round(patch.phoneCooldownSec)));
  }
  if (typeof patch.maxCallDurationSec === 'number' && Number.isFinite(patch.maxCallDurationSec)) {
    store.settings.maxCallDurationSec = Math.max(30, Math.min(900, Math.round(patch.maxCallDurationSec)));
  }
  store.saveSettings();
}

/** The phones that are paired: asked from the running host (it knows who is connected), or read from the files. */
export async function listPhones(): Promise<PhoneRow[]> {
  return (await fetchSnapshot()).phones;
}

/** Removes a phone: it is disconnected at once and can only come back by being paired again. */
export async function removePhone(did: string): Promise<boolean> {
  const c = await ControlClient.connect();
  if (c) {
    try { await c.call('revoke', { device: did }); return true; } catch { return false; } finally { c.close(); }
  }
  return !!new RemoteStore().removeDevice(did);
}

/** `/phones`: interactive settings for PC-to-phone messages, voice calls, TTS readiness, and paired phones. */
export async function runPhones(): Promise<void> {
  for (;;) {
    const snap = await fetchSnapshot();
    const s = snap.settings;
    const ttsReady = snap.reachability?.ttsReady ?? isPcTtsReady();
    const connected = snap.reachability?.connectedPhones ?? [];
    const curDefault = s.defaultPhoneDid || '';
    const defaultName = curDefault
      ? (snap.phones.find((p) => p.did === curDefault)?.name ?? curDefault.slice(0, 8))
      : 'Auto (most recent)';

    const statusNotes: string[] = [
      `Host: ${snap.daemonRunning ? '● running' : '○ stopped (start with: devx remote start)'}  ·  PC TTS: ${ttsReady ? '● Supertonic 3 ready' : '○ not installed (text fallback)'}`,
    ];
    if (connected.length > 0) {
      const p = connected[0];
      const caps = [
        p.allowMessages ? 'msg' : null,
        p.allowCalls ? 'call' : null,
        p.asrReady ? 'ASR' : null,
      ].filter(Boolean).join(', ') || 'disabled on phone';
      statusNotes.push(`Online: ${p.name} via ${p.via} (${caps})`);
    } else if (snap.phones.length === 0) {
      statusNotes.push('No phones paired yet. Add one with: devx remote pair');
    } else {
      statusNotes.push('No paired phone is connected right now.');
    }
    statusNotes.push('Enter toggles/cycles a setting or manages a phone. Changes apply live without restart.');

    const items: Array<{ value: string; label: string; detail: string }> = [
      {
        value: 'toggle:calls',
        label: `Voice calls`,
        detail: s.allowPhoneCalls ? '● on' : '○ off',
      },
      {
        value: 'toggle:messages',
        label: `Phone messages`,
        detail: s.allowPhoneMessages ? '● on' : '○ off',
      },
    ];
    if (s.allowPhoneCalls) {
      items.push(
        {
          value: 'cycle:maxDuration',
          label: 'Max call duration',
          detail: fmtSec(s.maxCallDurationSec ?? 60),
        },
        {
          value: 'cycle:cooldown',
          label: 'Call cooldown',
          detail: fmtSec(s.phoneCooldownSec ?? 30),
        },
      );
    }
    if (snap.phones.length > 0) {
      items.push({
        value: 'cycle:default',
        label: 'Default phone',
        detail: defaultName,
      });
      for (const p of snap.phones) {
        const live = connected.find((c) => c.did === p.did);
        const def = curDefault === p.did ? ' · default' : '';
        const state = live ? `● online (${live.via})` : `last seen ${ago(p.lastSeen)}`;
        items.push({
          value: `phone:${p.did}`,
          label: `Phone: ${p.name}`,
          detail: `${state}${def}`,
        });
      }
    }

    const picked = await runPicker<string>({
      title: 'Phones & Calls',
      subtitle: 'devx Remote',
      items,
      notes: statusNotes,
    });
    if (!picked) return;

    if (picked === 'toggle:calls') {
      await applySettingsPatch({ allowPhoneCalls: !s.allowPhoneCalls });
    } else if (picked === 'toggle:messages') {
      await applySettingsPatch({ allowPhoneMessages: !s.allowPhoneMessages });
    } else if (picked === 'cycle:maxDuration') {
      await applySettingsPatch({ maxCallDurationSec: cycle(CALL_DURATIONS, s.maxCallDurationSec ?? 60) });
    } else if (picked === 'cycle:cooldown') {
      await applySettingsPatch({ phoneCooldownSec: cycle(CALL_COOLDOWNS, s.phoneCooldownSec ?? 30) });
    } else if (picked === 'cycle:default') {
      const choices = ['', ...snap.phones.map((p) => p.did)];
      await applySettingsPatch({ defaultPhoneDid: cycle(choices, curDefault) });
    } else if (picked.startsWith('phone:')) {
      const did = picked.slice('phone:'.length);
      const phone = snap.phones.find((p) => p.did === did);
      if (!phone) continue;
      const action = await runPicker<'default' | 'auto' | 'remove'>({
        title: phone.name,
        subtitle: 'Phone actions',
        items: [
          curDefault === did
            ? { value: 'auto', label: 'Clear default (use most recent)', detail: 'defaultPhoneDid = ""' }
            : { value: 'default', label: 'Set as default phone', detail: 'preferred for calls & messages' },
          { value: 'remove', label: 'Remove phone', detail: 'disconnects and revokes pairing' },
        ],
      });
      if (action === 'default') {
        await applySettingsPatch({ defaultPhoneDid: did });
        console.log(renderNotice('ok', `"${phone.name}" is now the default phone.`));
      } else if (action === 'auto') {
        await applySettingsPatch({ defaultPhoneDid: '' });
      } else if (action === 'remove') {
        const yes = await askConfirm({
          title: 'remove phone',
          question: `Remove "${phone.name}"?`,
          details: ['It is disconnected now and cannot connect to this computer again until you pair it with: devx remote pair'],
          yes: 'Remove',
          no: 'Keep',
          record: false,
        });
        if (!yes) continue;
        const ok = await removePhone(did);
        console.log(renderNotice(ok ? 'ok' : 'warn', ok ? `"${phone.name}" was removed and disconnected.` : 'The phone could not be removed.'));
      }
    }
  }
}
