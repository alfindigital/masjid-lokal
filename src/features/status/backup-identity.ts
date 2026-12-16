import { canonicalJson, sha256Hex } from '../../domain/digest';
import type { BackupIdentity, Dataset } from '../../domain/model';
import { memoByDataset } from '../ledger/ledger-view';

// Backup identity (A03, TECH_SPEC §3.2/§5, FR-08). A file is "verified" only
// when reading it back gives the same bookId, revision AND datasetDigest as the
// current book. A download request is recorded separately and never clears
// the need to save; cancelling or failing a download sends no event at all.
// Restore, reset or a book switch start from EMPTY_BACKUP_SESSION.
// T09 persists requested/verified per bookId (features/status/backup-status.ts)
// and adds the age reminder and the portable "Buang perubahan" choice.

/** SHA-256 of the canonical dataset (sorted keys, array order kept). Content identity, not authentication. */
export function datasetDigest(data: Dataset): string {
  return sha256Hex(canonicalJson(data));
}

export function backupIdentity(data: Dataset): BackupIdentity {
  return { bookId: data.book.id, revision: data.revision, datasetDigest: datasetDigest(data) };
}

/** Memoized per dataset object (datasets are immutable), so re-renders do not re-hash. */
export const identityOf = memoByDataset(backupIdentity);

export function sameIdentity(a: BackupIdentity, b: BackupIdentity): boolean {
  return a.bookId === b.bookId && a.revision === b.revision && a.datasetDigest === b.datasetDigest;
}

/** True unless the verified (read-back) identity equals the current one in all three parts. */
export function needsFileSave(current: BackupIdentity, verified: BackupIdentity | null): boolean {
  return verified === null || !sameIdentity(current, verified);
}

/** Cheap form for the UI: hashes only when book and revision already match the verified file. */
export function datasetNeedsFileSave(data: Dataset, verified: BackupIdentity | null): boolean {
  if (verified?.bookId !== data.book.id || verified.revision !== data.revision) return true;
  return needsFileSave(identityOf(data), verified);
}

export interface BackupSession {
  /** Identity of the last download request: "unduhan dimulai", never proof of a saved file. */
  requested: BackupIdentity | null;
  requestedAt: string | null;
  /** Identity proven by reading a chosen file back. */
  verified: BackupIdentity | null;
  testedAt: string | null;
  /**
   * Portable only, never persisted: the identity the operator explicitly chose not to save
   * ("Buang perubahan"). It silences the dirty banner/guard for that identity; it verifies nothing.
   */
  discarded: BackupIdentity | null;
}

export const EMPTY_BACKUP_SESSION: BackupSession = { requested: null, requestedAt: null, verified: null, testedAt: null, discarded: null };

export function downloadRequested(session: BackupSession, identity: BackupIdentity, at: string): BackupSession {
  return { ...session, requested: identity, requestedAt: at };
}

export function readBackSucceeded(session: BackupSession, identity: BackupIdentity, at: string): BackupSession {
  return { ...session, verified: identity, testedAt: at };
}

/** After restore, reset or a book switch no earlier request or verification applies. */
export function invalidated(): BackupSession {
  return EMPTY_BACKUP_SESSION;
}
