import type { AuditAction, BackupIdentity, Dataset, Id } from '../../domain/model';
import { identityOf, needsFileSave, sameIdentity, type BackupSession, EMPTY_BACKUP_SESSION } from './backup-identity';

// External backup status (T09; FR-08, FR-12, TECH_SPEC §2.3/§5, A03, DESIGN_SPEC §6/§7).
//
// - backupState: a download request is never verification. Only an identical
//   read-back (bookId + revision + datasetDigest) is 'verified'. Identities of
//   another book are ignored entirely, so the same revision of another book
//   never counts for this one.
// - Age reminder: due after BACKUP_REMINDER_DAYS days or BACKUP_REMINDER_COMMANDS
//   persisted financial commands since the last export. Local snapshots are
//   not an input at all, so they can never satisfy it.
// - Portable dirty: needsFileSave, unless the operator explicitly chose
//   "Buang perubahan" for exactly the current identity.
// - Persistence: one preferences record per bookId (key `backup:<bookId>`).
//   The discard choice is session-only and never persisted.

export type BackupState = 'missing' | 'stale' | 'download-requested' | 'verified';

/** Days without a new external backup before the reminder is due (T09 brief). */
export const BACKUP_REMINDER_DAYS = 7;
/** Persisted financial commands since the export before the reminder is due (T09 brief). */
export const BACKUP_REMINDER_COMMANDS = 20;
/** Audit actions that change money figures; master changes and restores do not count. */
export const FINANCIAL_ACTIONS: readonly AuditAction[] = ['post', 'correct', 'adjust_opening', 'import'];

const DAY_MS = 24 * 60 * 60 * 1000;

function ofBook(identity: BackupIdentity | null, bookId: Id): BackupIdentity | null {
  return identity?.bookId === bookId ? identity : null;
}

export function backupState(current: BackupIdentity, requested: BackupIdentity | null, verified: BackupIdentity | null): BackupState {
  const ownRequested = ofBook(requested, current.bookId);
  const ownVerified = ofBook(verified, current.bookId);
  if (ownVerified !== null && sameIdentity(current, ownVerified)) return 'verified';
  if (ownRequested !== null && sameIdentity(current, ownRequested)) return 'download-requested';
  return ownRequested !== null || ownVerified !== null ? 'stale' : 'missing';
}

/** Same as backupState for a dataset, hashing only when book and revision already match. */
export function backupStateOf(data: Dataset, session: BackupSession): BackupState {
  const quick = (identity: BackupIdentity | null) => (identity?.bookId === data.book.id && identity.revision === data.revision ? identity : null);
  const needsHash = quick(session.requested) !== null || quick(session.verified) !== null;
  const current = needsHash ? identityOf(data) : { bookId: data.book.id, revision: data.revision, datasetDigest: '' };
  return backupState(current, session.requested, session.verified);
}

export interface BackupStatusView { state: BackupState; tone: 'success' | 'warning'; text: string }

const MISSING_COPY = 'Cadangan belum pernah diuji pulih di perangkat ini.';

export function backupStatusView(session: BackupSession, data: Dataset): BackupStatusView {
  const revision = String(data.revision);
  switch (backupStateOf(data, session)) {
    case 'verified':
      return { state: 'verified', tone: 'success', text: `File cadangan versi buku ${revision} sudah diuji pulih: isinya sama dengan buku ini.` };
    case 'download-requested':
      return { state: 'download-requested', tone: 'warning', text: `Unduhan cadangan versi buku ${revision} sudah dimulai, tetapi file belum diuji. Pilih file itu di "Uji file cadangan" untuk memastikan tersimpan utuh.` };
    case 'stale':
      return { state: 'stale', tone: 'warning', text: 'Ada perubahan sejak cadangan terakhir. Simpan cadangan lagi.' };
    case 'missing':
      return { state: 'missing', tone: 'warning', text: MISSING_COPY };
  }
}

// ---- Age reminder --------------------------------------------------------

export interface BackupReminder {
  due: boolean;
  reason: 'never-exported' | 'age' | 'commands' | null;
  /** Whole days since the export; null when never exported. */
  days: number | null;
  /** Financial commands persisted after the export. */
  commands: number;
}

/** Financial audit events strictly after `since` (an ISO timestamp from the same clock). */
export function financialCommandsSince(data: Dataset, since: string): number {
  return data.auditEvents.filter((event) => FINANCIAL_ACTIONS.includes(event.action) && event.at > since).length;
}

/** The last export of this book: the download request, else the read-back of a file. */
function exportAnchor(session: BackupSession, bookId: Id): string | null {
  if (ofBook(session.requested, bookId) !== null && session.requestedAt !== null) return session.requestedAt;
  return ofBook(session.verified, bookId) !== null ? session.testedAt : null;
}

export function backupReminder(session: BackupSession, data: Dataset, now: string): BackupReminder {
  const anchor = exportAnchor(session, data.book.id);
  if (anchor === null) return { due: true, reason: 'never-exported', days: null, commands: 0 };
  const elapsed = Date.parse(now) - Date.parse(anchor);
  const days = Math.max(0, Math.floor(elapsed / DAY_MS));
  const commands = financialCommandsSince(data, anchor);
  if (backupStateOf(data, session) === 'verified') return { due: false, reason: null, days, commands };
  if (commands >= BACKUP_REMINDER_COMMANDS) return { due: true, reason: 'commands', days, commands };
  if (elapsed >= BACKUP_REMINDER_DAYS * DAY_MS) return { due: true, reason: 'age', days, commands };
  return { due: false, reason: null, days, commands };
}

export function reminderCopy(reminder: BackupReminder): string | null {
  if (!reminder.due) return null;
  switch (reminder.reason) {
    case 'never-exported': return 'Belum ada cadangan file untuk buku ini. Simpan cadangan dan uji filenya.';
    case 'age': return `Cadangan file terakhir dibuat ${String(reminder.days)} hari lalu. Simpan cadangan baru dan uji filenya.`;
    case 'commands': return `Ada ${String(reminder.commands)} perubahan keuangan sejak cadangan file terakhir. Simpan cadangan baru dan uji filenya.`;
    case null: return null;
  }
}

// ---- Portable dirty, discard and the unload guard -------------------------

/** "Buang perubahan": the operator accepts losing the session's unsaved changes for this identity. */
export function discardChanges(session: BackupSession, identity: BackupIdentity): BackupSession {
  return { ...session, discarded: identity };
}

/** Portable needs-file-save: true unless verified by an identical read-back or explicitly discarded. */
export function portableDirty(data: Dataset, session: BackupSession): boolean {
  const quick = session.verified?.bookId === data.book.id && session.verified.revision === data.revision;
  const discardedHere = session.discarded?.bookId === data.book.id && session.discarded.revision === data.revision;
  if (!quick && !discardedHere) return true;
  const current = identityOf(data);
  if (!needsFileSave(current, session.verified)) return false;
  return session.discarded === null || !sameIdentity(current, session.discarded);
}

/** TECH_SPEC §5: the closing prompt uses editorDirty OR needsFileSave; a read-back never clears a form draft. */
export function shouldGuardUnload({ editorDirty, needsFileSave: fileSave }: { editorDirty: boolean; needsFileSave: boolean }): boolean {
  return editorDirty || fileSave;
}

// ---- Persisted record (preferences store) ----------------------------------

/** Field names follow TECH_SPEC §2.3 preferences; one record per book. */
export interface BackupRecord {
  bookId: Id;
  backupRequestedIdentity: BackupIdentity | null;
  backupVerifiedIdentity: BackupIdentity | null;
  lastDownloadRequestedAt: string | null;
  lastRestoreTestedAt: string | null;
}

export function backupRecordKey(bookId: Id): string {
  return `backup:${bookId}`;
}

export function toBackupRecord(bookId: Id, session: BackupSession): BackupRecord {
  return {
    bookId,
    backupRequestedIdentity: session.requested,
    backupVerifiedIdentity: session.verified,
    lastDownloadRequestedAt: session.requestedAt,
    lastRestoreTestedAt: session.testedAt,
  };
}

function readIdentity(value: unknown, bookId: Id): BackupIdentity | null {
  if (typeof value !== 'object' || value === null) return null;
  const { bookId: id, revision, datasetDigest } = value as Record<string, unknown>;
  const valid = id === bookId && typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 0
    && typeof datasetDigest === 'string' && /^[0-9a-f]{64}$/.test(datasetDigest);
  return valid ? { bookId, revision, datasetDigest } : null;
}

function readTime(value: unknown): string | null {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : null;
}

/** Stored values are untrusted: anything malformed, or about another book, is dropped. */
export function sessionFromRecord(value: unknown, bookId: Id): BackupSession {
  if (typeof value !== 'object' || value === null || (value as { bookId?: unknown }).bookId !== bookId) return EMPTY_BACKUP_SESSION;
  const record = value as Record<string, unknown>;
  const requested = readIdentity(record['backupRequestedIdentity'], bookId);
  const verified = readIdentity(record['backupVerifiedIdentity'], bookId);
  return {
    requested, requestedAt: requested === null ? null : readTime(record['lastDownloadRequestedAt']),
    verified, testedAt: verified === null ? null : readTime(record['lastRestoreTestedAt']),
    discarded: null,
  };
}
