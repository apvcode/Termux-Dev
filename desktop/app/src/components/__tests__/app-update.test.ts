import { beforeEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.fn();
const listenMock = vi.fn();
const isTauriMock = vi.fn(() => true);

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: any[]) => invokeMock(...args),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: (...args: any[]) => listenMock(...args),
}));

vi.mock('../../api/coreClient', () => ({
  isTauriRuntime: () => isTauriMock(),
}));

import {
  checkAppUpdate,
  installAppUpdate,
  subscribeAppUpdate,
  type AppUpdateState,
} from '../../api/appUpdate';

function getCurrentState(): AppUpdateState {
  let snap!: AppUpdateState;
  const unsub = subscribeAppUpdate((s) => { snap = s; });
  unsub();
  return snap;
}

describe('appUpdate state machine', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    listenMock.mockReset();
    isTauriMock.mockReturnValue(true);
  });

  it('transitions checking -> available and suppresses silent check errors', async () => {
    const states: string[] = [];
    const unsub = subscribeAppUpdate((s) => states.push(s.status));

    invokeMock.mockResolvedValueOnce({
      available: true,
      currentVersion: '3.0.0',
      version: '3.1.0',
      notes: 'Release notes',
      downloadUrl: 'https://example.invalid/setup.exe',
      canAutoInstall: false,
    });

    const res = await checkAppUpdate({ silent: false });
    expect(res?.version).toBe('3.1.0');
    expect(states).toContain('checking');
    expect(getCurrentState().status).toBe('available');
    expect(getCurrentState().downloadUrl).toBe('https://example.invalid/setup.exe');

    // Silent failure must not clobber available state into error
    invokeMock.mockRejectedValueOnce(new Error('network down'));
    const silentRes = await checkAppUpdate({ silent: true });
    expect(silentRes).toBeNull();
    expect(getCurrentState().status).toBe('available');
    unsub();
  });

  it('falls back to open_external_url when canAutoInstall is false', async () => {
    invokeMock.mockResolvedValueOnce({
      available: true,
      currentVersion: '3.0.0',
      version: '3.2.0',
      notes: null,
      downloadUrl: 'https://example.invalid/DevX.AppImage',
      canAutoInstall: false,
    });
    await checkAppUpdate();

    invokeMock.mockResolvedValueOnce(undefined);
    await installAppUpdate();
    expect(invokeMock).toHaveBeenCalledWith('open_external_url', {
      url: 'https://example.invalid/DevX.AppImage',
    });
  });

  it('listens to progress events and cleans up listeners even when install fails', async () => {
    invokeMock.mockResolvedValueOnce({
      available: true,
      currentVersion: '3.0.0',
      version: '3.3.0',
      notes: null,
      downloadUrl: 'https://example.invalid/DevX.AppImage',
      canAutoInstall: true,
    });
    await checkAppUpdate();

    const handlers = new Map<string, (ev: any) => void>();
    const unlistenProgress = vi.fn();
    const unlistenInstalling = vi.fn();

    listenMock.mockImplementation(async (event: string, cb: (ev: any) => void) => {
      handlers.set(event, cb);
      return event === 'app://update-progress' ? unlistenProgress : unlistenInstalling;
    });

    invokeMock.mockImplementationOnce(async () => {
      handlers.get('app://update-progress')?.({ payload: { downloaded: 50, total: 100, percent: 50 } });
      expect(getCurrentState().progressPercent).toBe(50);
      handlers.get('app://update-installing')?.({ payload: null });
      expect(getCurrentState().status).toBe('installing');
      throw new Error('signature mismatch');
    });

    await installAppUpdate();
    expect(getCurrentState().status).toBe('error');
    expect(getCurrentState().error).toContain('signature mismatch');
    expect(unlistenProgress).toHaveBeenCalledTimes(1);
    expect(unlistenInstalling).toHaveBeenCalledTimes(1);
  });
});
