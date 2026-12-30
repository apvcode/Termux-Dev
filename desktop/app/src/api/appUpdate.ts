import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { isTauriRuntime } from './coreClient';

export type AppUpdateStatus =
  | 'idle'
  | 'checking'
  | 'up_to_date'
  | 'available'
  | 'downloading'
  | 'installing'
  | 'error';

export interface AppUpdateInfoPayload {
  available: boolean;
  currentVersion: string;
  version?: string | null;
  notes?: string | null;
  downloadUrl?: string | null;
  canAutoInstall: boolean;
}

export interface AppUpdateProgressPayload {
  downloaded: number;
  total?: number | null;
  percent?: number | null;
}

export interface AppUpdateState {
  status: AppUpdateStatus;
  currentVersion: string | null;
  version: string | null;
  notes: string | null;
  downloadUrl: string | null;
  canAutoInstall: boolean;
  progressPercent: number | null;
  error: string | null;
  checkedAt: number | null;
}

let state: AppUpdateState = {
  status: 'idle',
  currentVersion: null,
  version: null,
  notes: null,
  downloadUrl: null,
  canAutoInstall: false,
  progressPercent: null,
  error: null,
  checkedAt: null,
};

const listeners = new Set<(next: AppUpdateState) => void>();

function updateState(patch: Partial<AppUpdateState>): AppUpdateState {
  state = { ...state, ...patch };
  const snap = state;
  listeners.forEach((fn) => fn(snap));
  return snap;
}

export function subscribeAppUpdate(listener: (next: AppUpdateState) => void): () => void {
  listeners.add(listener);
  listener(state);
  return () => {
    listeners.delete(listener);
  };
}

export function useAppUpdate(): AppUpdateState {
  const [snap, setSnap] = useState<AppUpdateState>(state);
  useEffect(() => subscribeAppUpdate(setSnap), []);
  return snap;
}

export async function checkAppUpdate(opts: { silent?: boolean } = {}): Promise<AppUpdateInfoPayload | null> {
  if (!isTauriRuntime()) {
    if (!opts.silent) {
      updateState({ status: 'up_to_date', checkedAt: Date.now(), error: null });
    }
    return null;
  }

  if (state.status === 'checking' || state.status === 'downloading' || state.status === 'installing') {
    return null;
  }

  if (!opts.silent) {
    updateState({ status: 'checking', error: null });
  }

  try {
    const res = await invoke<AppUpdateInfoPayload>('check_app_update');
    updateState({
      status: res.available ? 'available' : 'up_to_date',
      currentVersion: res.currentVersion,
      version: res.version ?? null,
      notes: res.notes ?? null,
      downloadUrl: res.downloadUrl ?? null,
      canAutoInstall: Boolean(res.canAutoInstall),
      progressPercent: null,
      error: null,
      checkedAt: Date.now(),
    });
    return res;
  } catch (err: any) {
    if (!opts.silent) {
      updateState({
        status: 'error',
        error: err?.message || String(err),
        checkedAt: Date.now(),
      });
    }
    return null;
  }
}

export async function installAppUpdate(): Promise<void> {
  if (!isTauriRuntime()) return;

  if (!state.canAutoInstall) {
    const url = state.downloadUrl;
    if (url) {
      try {
        await invoke('open_external_url', { url });
      } catch {
        window.open(url, '_blank', 'noopener,noreferrer');
      }
    }
    return;
  }

  if (state.status === 'downloading' || state.status === 'installing') return;

  updateState({ status: 'downloading', progressPercent: 0, error: null });

  let unlistenProgress: UnlistenFn | null = null;
  let unlistenInstalling: UnlistenFn | null = null;
  try {
    unlistenProgress = await listen<AppUpdateProgressPayload>('app://update-progress', (ev) => {
      updateState({
        status: 'downloading',
        progressPercent: typeof ev.payload?.percent === 'number' ? ev.payload.percent : null,
      });
    });
    unlistenInstalling = await listen('app://update-installing', () => {
      updateState({ status: 'installing', progressPercent: 100 });
    });

    await invoke('install_app_update');
    updateState({ status: 'installing', progressPercent: 100 });
  } catch (err: any) {
    updateState({
      status: 'error',
      error: err?.message || String(err),
    });
  } finally {
    if (unlistenProgress) unlistenProgress();
    if (unlistenInstalling) unlistenInstalling();
  }
}
