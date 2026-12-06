export interface SendFlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
  fromHome?: boolean;
  at: number;
}

let glidePendingAt = 0;
let pendingFlight: SendFlightRect | null = null;
let pendingPinAt = 0;

export function markComposerGlide(): void {
  glidePendingAt = performance.now();
}

export function consumeComposerGlide(): boolean {
  if (!glidePendingAt) return false;
  const fresh = performance.now() - glidePendingAt < 2000;
  glidePendingAt = 0;
  return fresh;
}

export function markSendFlight(rect: {
  top: number;
  left: number;
  width: number;
  height?: number;
  fromHome?: boolean;
}): void {
  const now = performance.now();
  pendingFlight = {
    top: rect.top,
    left: rect.left,
    width: rect.width,
    height: rect.height ?? 28,
    fromHome: rect.fromHome,
    at: now,
  };
  pendingPinAt = now;
}

export function consumeSendFlight(): SendFlightRect | null {
  if (!pendingFlight) return null;
  const age = performance.now() - pendingFlight.at;
  const rect = age < 2000 ? pendingFlight : null;
  pendingFlight = null;
  return rect;
}

export function consumeFreshSendPin(): boolean {
  if (!pendingPinAt) return false;
  const fresh = performance.now() - pendingPinAt < 2500;
  pendingPinAt = 0;
  return fresh;
}
