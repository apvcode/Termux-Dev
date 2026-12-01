/**
 * Writing ~/.devxrc.json.
 *
 * The work is done by the atomic writer in core/atomic-file.ts, which the chat snapshots use as
 * well (see session.ts); this module keeps the names the config code and its tests were written
 * against, and says what a config save has to survive:
 *
 *  - a rename that fails with EPERM or EBUSY on Windows, where a virus scanner, a synced folder
 *    (OneDrive, Dropbox) or the process being killed holds the file for a moment: retried;
 *  - a window closed while the write was running: the previous version is kept as `.bak`, so the
 *    next start has something to fall back on;
 *  - a write that "succeeded" but did not (a redirected path, a disk that failed quietly):
 *    the file is read again and compared.
 */

export {
  RETRY_CODES,
  describeWriteError,
  backupPathFor,
  writeFileAtomic as writeConfigAtomic,
  writeFileAtomicSync as writeConfigAtomicSync,
} from '../core/atomic-file.js';

export type { WriteResult, WriteOptions } from '../core/atomic-file.js';
