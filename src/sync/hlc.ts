export type RecordType =
  | 'Chat'
  | 'Message'
  | 'Project'
  | 'Notebook'
  | 'Source'
  | 'Flashcard'
  | 'ConceptMap'
  | 'LibraryFile'
  | 'MemoryNote'
  | 'Skill'
  | 'Persona'
  | 'Provider'
  | 'Settings'
  | 'CardState';

export interface SyncEnvelope {
  id: string;
  type: RecordType;
  hlc: string;
  deviceId: string;
  deleted: boolean;
  deletedAt?: number;
  schemaVersion: 1;
  payload: Record<string, any> | null;
}

export interface HlcParts {
  pt: number;
  lc: number;
  deviceId: string;
}

const MAX_DRIFT_MS = 600_000;
const HLC_RE = /^([0-9a-f]{12})-([0-9a-f]{4})-([0-9a-f]{32})$/;

export function normalizeDeviceId(deviceId: string): string {
  const cleaned = String(deviceId || '').toLowerCase().replace(/[^0-9a-f]/g, '');
  if (cleaned.length >= 32) return cleaned.slice(0, 32);
  return cleaned.padEnd(32, '0');
}

export function formatHlc(pt: number, lc: number, deviceId: string): string {
  const safePt = Math.max(0, Math.min(0xffff_ffff_ffff, Math.floor(pt)));
  const safeLc = Math.max(0, Math.min(0xffff, Math.floor(lc)));
  return `${safePt.toString(16).padStart(12, '0')}-${safeLc.toString(16).padStart(4, '0')}-${normalizeDeviceId(deviceId)}`;
}

export function parseHlc(str: string): HlcParts {
  const match = HLC_RE.exec(String(str || '').trim());
  if (!match) throw new Error(`Invalid HLC string: ${str}`);
  return {
    pt: Number.parseInt(match[1], 16),
    lc: Number.parseInt(match[2], 16),
    deviceId: match[3],
  };
}

export function compareHlc(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export function maxHlc(a: string, b: string): string {
  return compareHlc(a, b) >= 0 ? a : b;
}

export class HlcClock {
  private pt: number;
  private lc: number;
  readonly deviceId: string;

  constructor(deviceId: string, initial?: { pt?: number; lc?: number } | string) {
    this.deviceId = normalizeDeviceId(deviceId);
    if (typeof initial === 'string' && HLC_RE.test(initial)) {
      const parsed = parseHlc(initial);
      this.pt = parsed.pt;
      this.lc = parsed.lc;
    } else if (initial && typeof initial === 'object') {
      this.pt = Math.max(0, Number(initial.pt) || 0);
      this.lc = Math.max(0, Number(initial.lc) || 0);
    } else {
      this.pt = 0;
      this.lc = 0;
    }
  }

  tick(wallNowMs = Date.now()): string {
    const prevPt = this.pt;
    this.pt = Math.max(prevPt, Math.floor(wallNowMs));
    if (this.pt === prevPt) {
      this.lc += 1;
      if (this.lc > 0xffff) {
        this.pt += 1;
        this.lc = 0;
      }
    } else {
      this.lc = 0;
    }
    return this.current();
  }

  recv(remoteHlc: string, wallNowMs = Date.now()): { hlc: string; driftClamped: boolean } {
    const remote = parseHlc(remoteHlc);
    const now = Math.floor(wallNowMs);
    let driftClamped = false;
    let remotePt = remote.pt;
    let remoteLc = remote.lc;
    if (remotePt - now > MAX_DRIFT_MS) {
      remotePt = now + MAX_DRIFT_MS;
      remoteLc = 0;
      driftClamped = true;
    }

    const nextPt = Math.max(this.pt, remotePt, now);
    if (nextPt === this.pt && nextPt === remotePt) {
      this.lc = Math.max(this.lc, remoteLc) + 1;
    } else if (nextPt === this.pt) {
      this.lc = this.lc + 1;
    } else if (nextPt === remotePt) {
      this.lc = remoteLc + 1;
    } else {
      this.lc = 0;
    }
    if (this.lc > 0xffff) {
      this.pt = nextPt + 1;
      this.lc = 0;
    } else {
      this.pt = nextPt;
    }
    return { hlc: this.current(), driftClamped };
  }

  current(): string {
    return formatHlc(this.pt, this.lc, this.deviceId);
  }

  exportState(): { pt: number; lc: number; str: string } {
    return { pt: this.pt, lc: this.lc, str: this.current() };
  }
}

function mergeSelectedChildren(
  localMap: Record<string, string>,
  remoteMap: Record<string, string>,
  localFh: Record<string, string>,
  remoteFh: Record<string, string>,
  localDefaultHlc: string,
  remoteDefaultHlc: string,
  outFh: Record<string, string>,
): Record<string, string> {
  const keys = new Set([...Object.keys(localMap || {}), ...Object.keys(remoteMap || {})]);
  const out: Record<string, string> = {};
  for (const k of keys) {
    const fhKey = `selectedChildren.${k}`;
    const hasL = Object.prototype.hasOwnProperty.call(localMap || {}, k);
    const hasR = Object.prototype.hasOwnProperty.call(remoteMap || {}, k);
    const hlcL = localFh[fhKey] || localDefaultHlc;
    const hlcR = remoteFh[fhKey] || remoteDefaultHlc;
    if (hasL && hasR) {
      if (compareHlc(hlcR, hlcL) > 0) {
        out[k] = remoteMap[k];
        outFh[fhKey] = hlcR;
      } else {
        out[k] = localMap[k];
        outFh[fhKey] = hlcL;
      }
    } else if (hasR) {
      out[k] = remoteMap[k];
      outFh[fhKey] = hlcR;
    } else if (hasL) {
      out[k] = localMap[k];
      outFh[fhKey] = hlcL;
    }
  }
  return out;
}

function mergeHiddenTimestampMap(
  localMap: Record<string, any>,
  remoteMap: Record<string, any>,
): Record<string, number> {
  const out: Record<string, number> = {};
  const keys = new Set([...Object.keys(localMap || {}), ...Object.keys(remoteMap || {})]);
  for (const k of keys) {
    const lTs = typeof localMap?.[k] === 'number' && Number.isFinite(localMap[k]) ? localMap[k] : 0;
    const rTs = typeof remoteMap?.[k] === 'number' && Number.isFinite(remoteMap[k]) ? remoteMap[k] : 0;
    const maxTs = Math.max(lTs, rTs);
    if (maxTs > 0) out[k] = maxTs;
  }
  return out;
}

/** Deterministic per-field HLC + structural merge between two envelopes of the same (type, id). */
export function mergeEnvelope(local: SyncEnvelope, remote: SyncEnvelope): SyncEnvelope {
  if (local.deleted || remote.deleted) {
    if (local.deleted && !remote.deleted) {
      return compareHlc(local.hlc, remote.hlc) >= 0 ? local : remote;
    }
    if (!local.deleted && remote.deleted) {
      return compareHlc(remote.hlc, local.hlc) >= 0 ? remote : local;
    }
    return compareHlc(remote.hlc, local.hlc) > 0 ? remote : local;
  }

  const localPayload = local.payload || {};
  const remotePayload = remote.payload || {};
  const localFh: Record<string, string> = localPayload._fh || {};
  const remoteFh: Record<string, string> = remotePayload._fh || {};

  const keys = new Set([
    ...Object.keys(localPayload).filter((k) => k !== '_fh'),
    ...Object.keys(remotePayload).filter((k) => k !== '_fh'),
  ]);

  const mergedPayload: Record<string, any> = {};
  const mergedFh: Record<string, string> = {};

  for (const k of keys) {
    if (local.type === 'Chat' && k === 'selectedChildren') {
      mergedPayload.selectedChildren = mergeSelectedChildren(
        localPayload.selectedChildren || {},
        remotePayload.selectedChildren || {},
        localFh,
        remoteFh,
        local.hlc,
        remote.hlc,
        mergedFh,
      );
      continue;
    }

    if (local.type === 'LibraryFile' && local.id === '__hidden__' && (k === 'ids' || k === 'blobs')) {
      const hlcL = localFh[k] || local.hlc;
      const hlcR = remoteFh[k] || remote.hlc;
      mergedPayload[k] = mergeHiddenTimestampMap(
        localPayload[k] && typeof localPayload[k] === 'object' ? localPayload[k] : {},
        remotePayload[k] && typeof remotePayload[k] === 'object' ? remotePayload[k] : {},
      );
      mergedFh[k] = compareHlc(hlcR, hlcL) > 0 ? hlcR : hlcL;
      continue;
    }

    const hasL = Object.prototype.hasOwnProperty.call(localPayload, k);
    const hasR = Object.prototype.hasOwnProperty.call(remotePayload, k);
    const hlcL = localFh[k] || local.hlc;
    const hlcR = remoteFh[k] || remote.hlc;

    if (local.type === 'Message' && k === 'status' && hasL && hasR) {
      if (localPayload.status === 'complete' && remotePayload.status === 'inflight') {
        mergedPayload.status = 'complete';
        mergedFh.status = hlcL;
        continue;
      }
      if (remotePayload.status === 'complete' && localPayload.status === 'inflight') {
        mergedPayload.status = 'complete';
        mergedFh.status = hlcR;
        continue;
      }
    }

    if (hasL && hasR) {
      if (compareHlc(hlcR, hlcL) > 0) {
        mergedPayload[k] = remotePayload[k];
        mergedFh[k] = hlcR;
      } else {
        mergedPayload[k] = localPayload[k];
        mergedFh[k] = hlcL;
      }
    } else if (hasR) {
      mergedPayload[k] = remotePayload[k];
      mergedFh[k] = hlcR;
    } else if (hasL) {
      mergedPayload[k] = localPayload[k];
      mergedFh[k] = hlcL;
    }
  }

  mergedPayload._fh = mergedFh;
  const remoteNewer = compareHlc(remote.hlc, local.hlc) > 0;

  return {
    id: local.id,
    type: local.type,
    hlc: remoteNewer ? remote.hlc : local.hlc,
    deviceId: remoteNewer ? remote.deviceId : local.deviceId,
    deleted: false,
    schemaVersion: 1,
    payload: mergedPayload,
  };
}
