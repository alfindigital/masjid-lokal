import { checkCandidateBytes, serializedByteLength } from '../domain/capacity';
import { auditFor } from '../domain/command-support';
import { fail, ok, type Result } from '../domain/errors';
import type { Dataset, Id, SnapshotInfo } from '../domain/model';
import { isTrustedDataset } from '../domain/trusted';
import { isUtcTimestamp, isUuidV4, validateDataset } from '../domain/validate';
import {
  SNAPSHOT_MAX_COUNT, SNAPSHOT_MAX_TOTAL_BYTES, type RecoveryChoice, type ReplaceOptions, type RepositoryDeps, type RestoreSnapshotOptions,
  type SnapshotRecord,
} from './repository';

// Storage policy shared by both adapters: validation before write, the
// compare-and-swap rule, snapshot records and retention (TECH_SPEC §2.3,
// §3.1, §5.1). Pure functions; the adapters only add transactions.

/** Revision and book identity of the active book, the two parts of the CAS. */
export interface ActiveBase { revision: number; bookId: Id }

export function staleRevision<T>(): Result<T> {
  return fail('STALE_REVISION', 'Buku berubah di tab lain. Muat ulang untuk melihat versi terbaru; isian formulir tetap bisa disalin.');
}

export function snapshotNotFound<T>(): Result<T> {
  return fail('SNAPSHOT_NOT_FOUND', 'Snapshot tidak ditemukan. Mungkin sudah terhapus oleh retensi tiga snapshot terbaru.');
}

export function corruptSnapshot<T>(): Result<T> {
  return fail('INVALID_BACKUP', 'Snapshot rusak dan tidak dapat dipulihkan. Buku aktif tidak diubah.');
}

export function corruptActive<T>(): Result<T> {
  return fail('INVALID_BACKUP', 'Buku tersimpan di browser ini rusak. Buku aktif tidak diubah; pulihkan dari file cadangan.');
}

/**
 * Validated write candidate within the 20 MiB budget, or the first problem.
 * F2: a dataset branded by the domain validator (deep-frozen, src/domain/trusted.ts)
 * is returned as is without re-validation; any other value (a file, an import, a
 * structuredClone, a spread copy, a forged object) is validated in full first.
 */
export function prepareCandidate(next: unknown): Result<Dataset> {
  const valid = isTrustedDataset(next) ? ok(next) : validateDataset(next);
  if (!valid.ok) return valid;
  const bytes = checkCandidateBytes(valid.value, 'write');
  return bytes.ok ? valid : bytes;
}

/** A commit candidate must carry the revision it was built from (0 for a new book). */
export function prepareCommit(expectedRevision: number | null, next: Dataset): Result<Dataset> {
  const prepared = prepareCandidate(next);
  if (!prepared.ok) return prepared;
  if (prepared.value.revision !== (expectedRevision ?? 0)) {
    return fail('VALIDATION_ERROR', 'Revision kandidat tidak sesuai revision dasar.', { revision: 'Revision kandidat harus sama dengan revision yang dimuat.' });
  }
  return prepared;
}

/** Reads the CAS fields of a stored value without validating the whole dataset. */
export function readBase(stored: unknown): Result<ActiveBase | null> {
  if (stored === undefined || stored === null) return ok(null);
  if (typeof stored !== 'object') return corruptActive();
  const { revision, book } = stored as { revision?: unknown; book?: unknown };
  const bookId = typeof book === 'object' && book !== null ? (book as { id?: unknown }).id : undefined;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || typeof bookId !== 'string') return corruptActive();
  return ok({ revision, bookId });
}

/** Validates a stored active book; undefined means an empty store. */
export function readActive(stored: unknown): Result<Dataset | null> {
  if (stored === undefined) return ok(null);
  const valid = validateDataset(stored);
  return valid.ok ? valid : corruptActive();
}

/**
 * The compare-and-swap rule (§3.1, §5.1, SECURITY): the stored revision must
 * equal `expectedRevision` AND the stored book id must equal `expectedBookId`;
 * null on either side means an empty store. There is no revision-only mode.
 */
export function matchesBase(base: ActiveBase | null, expectedRevision: number | null, expectedBookId: Id | null): boolean {
  return (base?.revision ?? null) === expectedRevision && (base?.bookId ?? null) === expectedBookId;
}

function unbound<T>(field: string, message: string): Result<T> {
  return fail('VALIDATION_ERROR', 'Penulisan buku wajib terikat pada buku dan revisi pratinjau.', { [field]: message });
}

/** Runtime guard for untyped callers: the book binding and trigger of replace are mandatory. */
export function checkReplaceOptions(options: unknown): Result<ReplaceOptions> {
  const value = (typeof options === 'object' && options !== null ? options : {}) as Record<string, unknown>;
  const { expectedBookId, trigger } = value;
  if (expectedBookId !== null && typeof expectedBookId !== 'string') return unbound('expectedBookId', 'Wajib berisi ID buku pratinjau, atau null bila penyimpanan kosong.');
  if (trigger !== 'import' && trigger !== 'restore') return unbound('trigger', 'Pemicu harus import atau restore.');
  return ok({ expectedBookId, trigger });
}

/** Runtime guard for untyped callers: restoreSnapshot must name the active book it was confirmed for. */
export function checkRestoreOptions(options: unknown): Result<RestoreSnapshotOptions> {
  const expectedBookId = typeof options === 'object' && options !== null ? (options as Record<string, unknown>)['expectedBookId'] : undefined;
  if (typeof expectedBookId !== 'string') return unbound('expectedBookId', 'Wajib berisi ID buku aktif yang dikonfirmasi.');
  return ok({ expectedBookId });
}

/** Revision persisted by the next successful write. */
export function nextRevision(base: ActiveBase | null): number {
  return (base?.revision ?? 0) + 1;
}

export function snapshotOf(dataset: Dataset, trigger: SnapshotInfo['trigger'], deps: RepositoryDeps): SnapshotRecord {
  return {
    id: deps.uuid(), bookId: dataset.book.id, bookName: dataset.book.name, sourceRevision: dataset.revision,
    createdAt: deps.now(), trigger, entryCount: dataset.entries.length, byteLength: serializedByteLength(dataset),
    dataset,
  };
}

export function infoOf(record: SnapshotInfo): SnapshotInfo {
  const { id, bookId, bookName, sourceRevision, createdAt, trigger, entryCount, byteLength } = record;
  return { id, bookId, bookName, sourceRevision, createdAt, trigger, entryCount, byteLength };
}

const TRIGGERS: readonly unknown[] = ['import', 'restore', 'restore_snapshot'];
const isCount = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Snapshot metadata of a stored record, or null when the metadata is unreadable. */
export function readInfo(stored: unknown): SnapshotInfo | null {
  if (typeof stored !== 'object' || stored === null) return null;
  const value = stored as Record<string, unknown>;
  const { id, bookId, bookName, createdAt } = value;
  const readable = typeof id === 'string' && isUuidV4(id) && typeof bookId === 'string' && typeof bookName === 'string'
    && typeof createdAt === 'string' && isUtcTimestamp(createdAt) && TRIGGERS.includes(value['trigger'])
    && isCount(value['sourceRevision']) && isCount(value['entryCount']) && isCount(value['byteLength']);
  return readable ? infoOf(value as unknown as SnapshotInfo) : null;
}

/** Validated dataset of a stored snapshot record: missing → SNAPSHOT_NOT_FOUND, corrupt → INVALID_BACKUP. */
export function readSnapshotDataset(stored: unknown): Result<Dataset> {
  if (stored === undefined) return snapshotNotFound();
  const info = readInfo(stored);
  if (info === null) return corruptSnapshot();
  // A memory-adapter record holds the domain's frozen trusted dataset; an IndexedDB record is always re-validated.
  const dataset = (stored as { dataset?: unknown }).dataset;
  const valid = isTrustedDataset(dataset) ? ok(dataset) : validateDataset(dataset);
  if (!valid.ok || valid.value.book.id !== info.bookId) return corruptSnapshot();
  return valid;
}

/**
 * A stored snapshot for restore: its validated dataset and readable metadata (Minor 2).
 * Missing → SNAPSHOT_NOT_FOUND; corrupt dataset, other book or unreadable metadata → INVALID_BACKUP.
 * Never returns ok without metadata.
 */
export function snapshotSource(stored: unknown): Result<{ dataset: Dataset; info: SnapshotInfo }> {
  const source = readSnapshotDataset(stored);
  if (!source.ok) return source;
  const info = readInfo(stored);
  return info === null ? corruptSnapshot() : ok({ dataset: source.value, info });
}

/** Newest first. sourceRevision grows with every snapshot taken, so it orders creation even if the clock moves back. */
export function newestFirst<T extends SnapshotInfo>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => b.sourceRevision - a.sourceRevision
    || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
}

/**
 * Ids to delete so that at most three snapshots and 60 MiB remain (§2.3).
 * The newest snapshot is always kept; unreadable records are evicted first.
 */
export function evictedSnapshotIds(stored: readonly unknown[]): Id[] {
  const readable: SnapshotInfo[] = [];
  const evicted: Id[] = [];
  for (const item of stored) {
    const info = readInfo(item);
    if (info !== null) readable.push(info);
    else if (typeof item === 'object' && item !== null && typeof (item as { id?: unknown }).id === 'string') evicted.push((item as { id: string }).id);
  }
  let total = 0;
  newestFirst(readable).forEach((info, index) => {
    total += info.byteLength;
    const keep = index === 0 || (index < SNAPSHOT_MAX_COUNT && total <= SNAPSHOT_MAX_TOTAL_BYTES);
    if (!keep) evicted.push(info.id);
  });
  return evicted;
}

/** The snapshot's dataset as the new active book: local revision, plus a restore_snapshot audit event. */
export function restoredFromSnapshot(dataset: Dataset, info: SnapshotInfo, revision: number, deps: RepositoryDeps): Result<Dataset> {
  const reason = `Pulihkan snapshot ${info.createdAt} (revisi sumber ${String(info.sourceRevision)})`;
  const audit = auditFor('restore_snapshot', deps.uuid(), deps.now(), [], reason, deps.uuid());
  return prepareCandidate({ ...dataset, revision, auditEvents: [...dataset.auditEvents, audit] });
}

/** Commit is a same-book write: bound to the candidate's book, or to an empty store when creating. */
export function matchesCommitBase(base: ActiveBase | null, expectedRevision: number | null, next: Dataset): boolean {
  return matchesBase(base, expectedRevision, expectedRevision === null ? null : next.book.id);
}

// ---- T09: corrupt-store recovery (TECH_SPEC §5) -------------------------

/** A stored active value that exists but fails validation. */
export function isCorruptActive(stored: unknown): boolean {
  return stored !== undefined && !validateDataset(stored).ok;
}

/** The corrupt-store path found a valid or empty book: another tab (or a retry) already recovered it. */
export function nothingToRecover<T>(): Result<T> {
  return fail('STALE_REVISION', 'Data buku di perangkat ini tidak rusak lagi; mungkin sudah dipulihkan di tab lain. Muat ulang halaman.');
}

/** JSON text of a stored value for export before recovery; null when nothing is stored. Never validates. */
export function rawText(stored: unknown): Result<string | null> {
  if (stored === undefined) return ok(null);
  try {
    return ok(JSON.stringify(stored, null, 2));
  } catch {
    return fail('INVALID_BACKUP', 'Data tersimpan tidak dapat diubah menjadi file. Lanjutkan dengan pulihkan dari cadangan atau kosongkan buku.');
  }
}

/** What replaces the corrupt book: null (reset), a validated dataset, or a snapshot, all at local revision 1. */
export function recoveryCandidate(choice: RecoveryChoice, snapshotRecord: unknown, deps: RepositoryDeps): Result<Dataset | null> {
  switch (choice.kind) {
    case 'reset':
      return ok(null);
    case 'dataset':
      return prepareCandidate({ ...choice.dataset, revision: 1 });
    case 'snapshot': {
      const source = snapshotSource(snapshotRecord);
      if (!source.ok) return source;
      return restoredFromSnapshot(source.value.dataset, source.value.info, 1, deps);
    }
  }
}
