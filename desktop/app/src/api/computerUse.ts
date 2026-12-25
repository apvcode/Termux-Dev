import { invoke } from '@tauri-apps/api/core';

export interface ComputerUseCapabilities {
  os: string;
  displayServer: string;
  canScreenshot: boolean;
  canListWindows: boolean;
  canFocusWindow: boolean;
  canControlInput: boolean;
  screenshotBackend: string;
  inputBackend: string;
  missingTools: string[];
}

export interface ComputerUseBridgeInfo {
  url: string;
  token: string;
  capabilities: ComputerUseCapabilities;
}

export interface ComputerUseScreenshotResult {
  dataUrl: string;
  mime: string;
  imageWidth: number;
  imageHeight: number;
  screenWidth: number;
  screenHeight: number;
  originX: number;
  originY: number;
  regionLabel: string;
}

export interface ComputerUseWindowInfo {
  id: string;
  title: string;
  app: string;
  x: number;
  y: number;
  width: number;
  height: number;
  isFocused: boolean;
  isSelf: boolean;
}

export interface ComputerUseLiveState {
  active: boolean;
  paused: boolean;
  pinned?: boolean;
  action: string;
  detail: string;
}

function isTauri(): boolean {
  return typeof window !== 'undefined' && Boolean((window as any).__TAURI_INTERNALS__);
}

export function isComputerUseSupported(): boolean {
  return isTauri();
}

export async function getComputerBridgeInfo(): Promise<ComputerUseBridgeInfo | null> {
  if (!isTauri()) return null;
  try {
    return await invoke<ComputerUseBridgeInfo>('computer_use_bridge_info');
  } catch {
    return null;
  }
}

export async function captureDesktopScreen(opts?: {
  window?: string;
  monitor?: number;
  maxDim?: number;
  png?: boolean;
  grid?: boolean;
  gridSpacing?: number;
  cursor?: boolean;
}): Promise<ComputerUseScreenshotResult> {
  if (!isTauri()) {
    throw new Error('Screen capture is only available inside DevX Desktop.');
  }
  return invoke<ComputerUseScreenshotResult>('computer_use_screenshot', {
    window: opts?.window ?? null,
    monitor: opts?.monitor ?? null,
    maxDim: opts?.maxDim ?? 1280,
    png: opts?.png ?? false,
    ...(opts?.grid !== undefined ? { grid: opts.grid } : {}),
    ...(opts?.gridSpacing !== undefined ? { gridSpacing: opts.gridSpacing } : {}),
    ...(opts?.cursor !== undefined ? { cursor: opts.cursor } : {}),
  });
}

export async function listDesktopWindows(): Promise<ComputerUseWindowInfo[]> {
  if (!isTauri()) return [];
  return invoke<ComputerUseWindowInfo[]>('computer_use_list_windows');
}

export async function pauseComputerUse(): Promise<void> {
  if (!isTauri()) return;
  await invoke('computer_use_pause');
}

export async function stopComputerUse(): Promise<void> {
  if (!isTauri()) return;
  await invoke('computer_use_stop');
}

export async function resumeComputerUse(): Promise<void> {
  if (!isTauri()) return;
  await invoke('computer_use_resume');
}

export async function getComputerUseState(): Promise<ComputerUseLiveState | null> {
  if (!isTauri()) return null;
  try {
    return await invoke<ComputerUseLiveState>('computer_use_get_state');
  } catch {
    return null;
  }
}

export async function dismissComputerUseOverlay(): Promise<void> {
  if (!isTauri()) return;
  await invoke('computer_use_dismiss_overlay');
}

export async function setComputerUseOverlayPinned(pinned: boolean): Promise<void> {
  if (!isTauri()) return;
  await invoke('computer_use_set_overlay_pinned', { pinned });
}

export async function endComputerUseOverlay(): Promise<void> {
  if (!isTauri()) return;
  await invoke('computer_use_end_overlay');
}
