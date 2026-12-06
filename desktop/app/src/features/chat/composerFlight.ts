export interface SendFlightRect {
  top: number;
  left: number;
  width: number;
  at: number;
}

let glidePendingAt = 0;
let pendingFlight: SendFlightRect | null = null;

export function markComposerGlide(): void {
  glidePendingAt = performance.now();
}

export function consumeComposerGlide(): boolean {
  if (!glidePendingAt) return false;
  const fresh = performance.now() - glidePendingAt < 1800;
  glidePendingAt = 0;
  return fresh;
}

export function markSendFlight(rect: { top: number; left: number; width: number }): void {
  pendingFlight = {
    top: rect.top,
    left: rect.left,
    width: rect.width,
    at: performance.now(),
  };
}

export function consumeSendFlight(): SendFlightRect | null {
  if (!pendingFlight) return null;
  const age = performance.now() - pendingFlight.at;
  const rect = age < 1600 ? pendingFlight : null;
  pendingFlight = null;
  return rect;
}
