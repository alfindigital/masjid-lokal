import type { Result } from '../domain/errors';
import type { Dataset, Id, SnapshotInfo } from '../domain/model';

// Repository contract, TECH_SPEC §3.1 and §5.1. Both adapters (IndexedDB for
// the PWA build, memory for the portable build) implement it with the same
// semantics; the build constant chooses one (src/storage/select.ts).
//
// The third arguments extend the §3.1 signatures and are REQUIRED: SECURITY and
// §5.1 bind every replace/restore to the book a preview was built from
// (baseBookId) as well as its revision. There is no revision-only fallback; an
// untyped caller that omits the binding gets VALIDATION_ERROR.

export type ReplaceTrigger = 'import' | 'restore';

export interface ReplaceOptions {
  /** Book id the preview was built from; null only when the preview saw an empty store. */
  expectedBookId: Id | null;
  /** Recorded on the snapshot of the replaced book. */
  trigger: ReplaceTrigger;
}

export interface RestoreSnapshotOptions {
  /** Book id shown in the restore confirmation (§5.1 baseBookId); the active book must be this one. */
  expectedBookId: Id;
}

export interface Repository {
  /** The active book as a fresh copy, or null when nothing is stored. */
  load(): Promise<Result<Dataset | null>>;
  /**
   * Same-book write, bound to `next.book.id` and `expectedRevision`.
   * `next.revision` must equal the revision it was built from (`expectedRevision`,
   * or 0 for a new book). Creates only when the store is empty and
   * `expectedRevision` is null. Persists revision current+1.
   */
  commit(expectedRevision: number | null, next: Dataset): Promise<Result<Dataset>>;
  /**
   * Replaces the active book (restore/import), snapshotting the old one in the
   * same transaction. The incoming revision is ignored: the result has the local
   * revision current+1, or 1 when the store was empty.
   */
  replace(expectedRevision: number | null, next: Dataset, options: ReplaceOptions): Promise<Result<Dataset>>;
  /** Snapshot metadata, newest first. */
  listSnapshots(): Promise<Result<SnapshotInfo[]>>;
  /** A validated copy of one snapshot's dataset; never mutates. */
  readSnapshot(id: Id): Promise<Result<Dataset>>;
  /** validate → CAS → snapshot active → replace → audit restore_snapshot, in one transaction. */
  restoreSnapshot(id: Id, expectedRevision: number, options: RestoreSnapshotOptions): Promise<Result<Dataset>>;
  /**
   * T09 reset of a valid book (TECH_SPEC §5): CAS on book + revision, then deletes the
   * active book only. Snapshots are kept. A corrupt store is refused (INVALID_BACKUP).
   */
  clearActive(expectedRevision: number, options: RestoreSnapshotOptions): Promise<Result<null>>;
  /** T09: the stored active value as JSON text, never validated (export before recovery); null when empty. */
  exportActiveRaw(): Promise<Result<string | null>>;
  /**
   * T09 corrupt-store recovery (TECH_SPEC §5), one transaction: only when the stored
   * active book fails validation (a valid or empty store is STALE_REVISION). Snapshots are kept.
   */
  recoverCorrupt(choice: RecoveryChoice): Promise<Result<Dataset | null>>;
  /** T09: one installation preference (TECH_SPEC §2.3 preferences store); undefined when absent. */
  loadPreference(key: string): Promise<Result<unknown>>;
  /** T09: writes only the preferences store, so a failure can never touch the ledger. */
  savePreference(key: string, value: unknown): Promise<Result<null>>;
}

/** What replaces a corrupt active book: nothing (reset), a validated dataset, or a stored snapshot. */
export type RecoveryChoice =
  | { kind: 'reset' }
  | { kind: 'dataset'; dataset: Dataset }
  | { kind: 'snapshot'; id: Id };

/** Clock and id source, injected so tests are deterministic (TECH_SPEC §3.2). */
export interface RepositoryDeps {
  /** UTC timestamp in `Date.prototype.toISOString` form. */
  now(): string;
  /** Lowercase UUID v4. */
  uuid(): Id;
}

/** Stored snapshot: SnapshotInfo fields next to the dataset, keyed by UUID `id` (§2.3). */
export interface SnapshotRecord extends SnapshotInfo {
  dataset: Dataset;
}

/** Retention policy of §2.3: three newest snapshots, 60 MiB in total. */
export const SNAPSHOT_MAX_COUNT = 3;
export const SNAPSHOT_MAX_TOTAL_BYTES = 60 * 1024 * 1024;
