import crypto from 'crypto';

const TAURI_ORIGINS = new Set([
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
  'http://127.0.0.1:1420',
  'http://localhost:1420',
]);

/** Generates a 256-bit cryptographically random hex token for `devx serve` local auth. */
export function generateToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

/** Constant-time comparison of the local access token. */
export function verifyToken(expected: string, actual: unknown): boolean {
  if (typeof actual !== 'string' || expected.length === 0) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/** Restricts `Host` header strictly to loopback IP/localhost with the exact listening port (DNS-rebinding defense). */
export function isAllowedLocalHost(hostHeader: string | undefined, port: number): boolean {
  if (!hostHeader || !Number.isInteger(port) || port <= 0) return false;
  const normalized = hostHeader.trim().toLowerCase();
  return (
    normalized === `127.0.0.1:${port}` ||
    normalized === `localhost:${port}` ||
    normalized === `[::1]:${port}`
  );
}

/** Restricts WebSocket `Origin` to empty (CLI/Rust), Tauri WebView origins, or an explicit dev origin. */
export function isAllowedOrigin(origin: string | undefined, devOrigin?: string): boolean {
  if (origin === undefined || origin === '') return true;
  if (TAURI_ORIGINS.has(origin)) return true;
  if (devOrigin && origin === devOrigin) return true;
  return false;
}

/** Extracts a bearer token from an HTTP `Authorization` header. */
export function extractBearerToken(authHeader: string | undefined): string | null {
  if (typeof authHeader !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  return match ? match[1].trim() || null : null;
}
