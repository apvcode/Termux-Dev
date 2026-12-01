/**
 * How long an approval card waits for an answer.
 *
 * One number for the terminal and for the phone: a card nobody answers denies itself after a
 * minute, never allows. It is a constant and not a setting on purpose: a value the user can raise
 * would make "nobody answered" and "yes" the same thing.
 *
 * It lives in its own module because `permissions/guard.ts` already imports `cli/permission.ts`;
 * a constant there would make the two modules import each other.
 */
export const PERMISSION_TIMEOUT_MS = 60_000;
