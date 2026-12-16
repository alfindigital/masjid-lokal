import { adjustOpening } from '../domain/adjustments';
import { isCommandUsed } from '../domain/command-support';
import { correctEntry, createDataset, postEntry, postOpening } from '../domain/commands';
import { fail, ok, type Result } from '../domain/errors';
import { addMaster, archiveMaster, type AddMasterInput, type ArchiveMasterInput } from '../domain/masters';
import type {
  AdjustOpeningInput, CorrectInput, Dataset, Id, OpeningInput, PostInput, SnapshotInfo, TimeZone,
} from '../domain/model';
import { confirmedCandidate, containsRestore, restoreBackup, type RestoreStamp } from '../features/backup/restore';
import { commitImport, containsImport, type ImportPreview } from '../features/import/preview';
import type { BackupSession } from '../features/status/backup-identity';
import { backupRecordKey, sessionFromRecord, toBackupRecord } from '../features/status/backup-status';
import type { RecoveryChoice, Repository } from '../storage/repository';
import { storageFailed } from '../storage/storage-errors';

// Application facade (TECH_SPEC §1.3, §3, §3.3, §5.1). The UI calls only this;
// it never touches the repository or builds candidates against storage itself.
//
// - Every write names the Basis (bookId + revision) the form or preview was
//   built from. If the facade's current book differs, the write is refused with
//   STALE_REVISION; an old candidate is never re-applied on a newer revision.
// - The facade never reloads on its own. A STALE_REVISION from the repository
//   (another tab committed) leaves `current` as it was; the UI offers reload.
// - An idempotent retry (the domain returns the same object) is not committed
//   again. Calls are serialized, so a double submit sees the first result.
// - Ids and timestamps are created by the UI boundary and passed in.
// - Restore (backup file or snapshot) is bound to the Basis captured with its
//   preview; null only when the preview saw no book (TECH_SPEC §5.1).
// - A CSV import commits its preview's candidate bound to the preview's book
//   and revision (features/import/preview.ts commitImport); warnings about
//   similar rows must be confirmed explicitly (FLOW-05).
// - T09: the backup status is persisted per bookId in the preferences store;
//   a failed preference write returns STORAGE_FAILED and never touches the
//   ledger. Reset is bound to the Basis; a corrupt store is recovered only
//   through recoverCorrupt (raw export first, then reset/backup/snapshot).

export interface Basis { bookId: Id; revision: number }

export interface Application {
  load(): Promise<Result<Dataset | null>>;
  createBook(data: Dataset): Promise<Result<Dataset>>;
  post(input: PostInput, basis: Basis): Promise<Result<Dataset>>;
  correct(input: CorrectInput, basis: Basis): Promise<Result<Dataset>>;
  adjustOpening(input: AdjustOpeningInput, basis: Basis): Promise<Result<Dataset>>;
  postOpening(input: OpeningInput, basis: Basis): Promise<Result<Dataset>>;
  addMaster(input: AddMasterInput, basis: Basis): Promise<Result<Dataset>>;
  archiveMaster(input: ArchiveMasterInput, basis: Basis): Promise<Result<Dataset>>;
  /**
   * Replaces the active book with a backup file (features/backup/restore.ts); basis null = empty store.
   * `candidateDigest` is the preview's digest of the file dataset; a different candidate is refused.
   */
  restoreBackup(text: string, basis: Basis | null, stamp: RestoreStamp, candidateDigest: string): Promise<Result<Dataset>>;
  listSnapshots(): Promise<Result<SnapshotInfo[]>>;
  readSnapshot(id: Id): Promise<Result<Dataset>>;
  restoreSnapshot(id: Id, basis: Basis): Promise<Result<Dataset>>;
  /**
   * Commits a CSV import preview (FR-07). `basis` is the book the preview was built from and must equal
   * both the facade's book and the preview base; a preview with warnings needs `warningsConfirmed`.
   */
  importCsv(preview: ImportPreview, basis: Basis, confirmation: ImportConfirmation): Promise<Result<Dataset>>;
  /** T09: the persisted backup status of one book; malformed or foreign records read as empty. */
  loadBackupSession(bookId: Id): Promise<Result<BackupSession>>;
  /** T09: writes only the preferences store; a failure never changes the ledger. */
  saveBackupSession(bookId: Id, session: BackupSession): Promise<Result<null>>;
  /** T09 reset (TECH_SPEC §5): deletes the active book bound to `basis`; snapshots are kept. */
  resetBook(basis: Basis): Promise<Result<null>>;
  /** T09: the stored active value as JSON text (export before recovering a corrupt store). */
  exportStoredRaw(): Promise<Result<string | null>>;
  /** T09: replaces a corrupt active book (reset, backup file confirmed from its preview, or a snapshot). */
  recoverCorrupt(choice: CorruptRecovery): Promise<Result<Dataset | null>>;
}

/** The operator's choice on the corrupt-store screen; `backup` carries the preview's digest and stamp. */
export type CorruptRecovery =
  | { kind: 'reset' }
  | { kind: 'backup'; text: string; stamp: RestoreStamp; candidateDigest: string }
  | { kind: 'snapshot'; id: Id };

/** The operator's answer to the preview's warnings (similar rows, future dates). */
export interface ImportConfirmation { warningsConfirmed: boolean }

export function basisOf(data: Dataset): Basis {
  return { bookId: data.book.id, revision: data.revision };
}

function staleRevision<T>(): Result<T> {
  return fail('STALE_REVISION', 'Buku berubah di tab lain. Salin catatan ini, lalu muat ulang.');
}

function sameBasis(data: Dataset | null, basis: Basis | null): boolean {
  if (data === null || basis === null) return data === null && basis === null;
  return data.book.id === basis.bookId && data.revision === basis.revision;
}

function createCommandOf(data: Dataset): string | undefined {
  return data.auditEvents.find((event) => event.action === 'create_book')?.commandId;
}

/** Runs repository calls one at a time and turns a rejected promise into STORAGE_FAILED. */
function serializer() {
  let queue: Promise<unknown> = Promise.resolve();
  return function serial<T>(task: () => Promise<Result<T>>): Promise<Result<T>> {
    const guarded = async (): Promise<Result<T>> => {
      try {
        return await task();
      } catch (error: unknown) {
        return storageFailed(error);
      }
    };
    const run = queue.then(guarded, guarded);
    queue = run;
    return run;
  };
}

function recoveryChoice(choice: CorruptRecovery): Result<RecoveryChoice> {
  if (choice.kind !== 'backup') return ok(choice);
  const candidate = confirmedCandidate(choice.text, choice.candidateDigest, choice.stamp);
  return candidate.ok ? ok({ kind: 'dataset', dataset: candidate.value }) : candidate;
}

export function createApplication(repository: Repository): Application {
  const serial = serializer();
  let current: Dataset | null = null;

  async function commitFrom(base: Dataset | null, candidate: Dataset): Promise<Result<Dataset>> {
    const saved = await repository.commit(base === null ? null : base.revision, candidate);
    if (saved.ok) current = saved.value;
    return saved;
  }

  /**
   * Minor 5: idempotent retry first, then the basis, then the command. Only a command id
   * already stored in the book can be a retry; for it the domain returns the same book
   * (or DUPLICATE_COMMAND) before any validation. A stale basis never runs the command.
   */
  function write(basis: Basis, commandId: string, apply: (data: Dataset) => Result<Dataset>): Promise<Result<Dataset>> {
    return serial(async () => {
      const base = current;
      if (base === null) return staleRevision();
      const prior = isCommandUsed(base, commandId) ? apply(base) : null;
      if (prior !== null && prior.ok && prior.value === base) return ok(base);
      if (basis.bookId !== base.book.id || basis.revision !== base.revision) return staleRevision();
      const candidate = prior ?? apply(base);
      if (!candidate.ok) return candidate;
      return commitFrom(base, candidate.value);
    });
  }

  return {
    load: () => serial(async () => {
      const loaded = await repository.load();
      if (loaded.ok) current = loaded.value;
      return loaded;
    }),
    createBook: (data) => serial(async () => {
      const base = current;
      if (base === null) return commitFrom(null, data);
      const same = base.book.id === data.book.id && createCommandOf(base) === createCommandOf(data);
      return same ? ok(base) : staleRevision();
    }),
    post: (input, basis) => write(basis, input.commandId, (data) => postEntry(data, input)),
    correct: (input, basis) => write(basis, input.commandId, (data) => correctEntry(data, input)),
    adjustOpening: (input, basis) => write(basis, input.commandId, (data) => adjustOpening(data, input)),
    postOpening: (input, basis) => write(basis, input.commandId, (data) => postOpening(data, input)),
    addMaster: (input, basis) => write(basis, input.commandId, (data) => addMaster(data, input)),
    archiveMaster: (input, basis) => write(basis, input.commandId, (data) => archiveMaster(data, input)),
    restoreBackup: (text, basis, stamp, candidateDigest) => serial(async () => {
      const base = current;
      // A retry of a confirmation that already succeeded: its audit event is in the active book.
      if (base !== null && containsRestore(base, stamp)) return ok(base);
      if (!sameBasis(base, basis)) return staleRevision();
      const restoreBase = { bookId: basis?.bookId ?? null, revision: basis?.revision ?? null, candidateDigest };
      const restored = await restoreBackup(repository, text, restoreBase, stamp);
      if (restored.ok) current = restored.value;
      return restored;
    }),
    listSnapshots: () => serial(() => repository.listSnapshots()),
    readSnapshot: (id) => serial(() => repository.readSnapshot(id)),
    restoreSnapshot: (id, basis) => serial(async () => {
      if (!sameBasis(current, basis)) return staleRevision();
      const restored = await repository.restoreSnapshot(id, basis.revision, { expectedBookId: basis.bookId });
      if (restored.ok) current = restored.value;
      return restored;
    }),
    importCsv: (preview, basis, confirmation) => serial(async () => {
      const base = current;
      // A retry of a confirmation that already succeeded: its import audit event is in the active book.
      if (base !== null && containsImport(base, preview)) return ok(base);
      if (!sameBasis(base, basis) || basis.bookId !== preview.baseBookId || basis.revision !== preview.baseRevision) return staleRevision();
      if (preview.warnings.length > 0 && !confirmation.warningsConfirmed) {
        return fail('VALIDATION_ERROR', 'Periksa peringatan pada pratinjau lalu centang konfirmasi sebelum mengimpor.', { warnings: 'Peringatan belum dikonfirmasi.' });
      }
      const saved = await commitImport(repository, preview, basis.revision);
      if (saved.ok) current = saved.value;
      return saved;
    }),
    loadBackupSession: (bookId) => serial(async () => {
      const stored = await repository.loadPreference(backupRecordKey(bookId));
      return stored.ok ? ok(sessionFromRecord(stored.value, bookId)) : stored;
    }),
    saveBackupSession: (bookId, session) => serial(() => repository.savePreference(backupRecordKey(bookId), toBackupRecord(bookId, session))),
    resetBook: (basis) => serial(async () => {
      if (!sameBasis(current, basis)) return staleRevision();
      const cleared = await repository.clearActive(basis.revision, { expectedBookId: basis.bookId });
      if (cleared.ok) current = null;
      return cleared;
    }),
    exportStoredRaw: () => serial(() => repository.exportActiveRaw()),
    recoverCorrupt: (choice) => serial(async () => {
      if (choice.kind === 'backup' && current !== null && containsRestore(current, choice.stamp)) return ok(current);
      const next = recoveryChoice(choice);
      if (!next.ok) return next;
      const recovered = await repository.recoverCorrupt(next.value);
      if (recovered.ok) current = recovered.value;
      return recovered;
    }),
  };
}

// ---- New book (FR-01) ---------------------------------------------------

export interface NewBookForm {
  name: string; startDate: string; timeZone: TimeZone;
  /** Signed opening of the operational fund / cash account; zero is valid. */
  openingAmount: number;
}

/** Ids and the timestamp for one book creation, generated once per submission by the UI. */
export interface NewBookIds {
  bookId: Id; commandId: Id; fundId: Id; cashId: Id; bankId: Id;
  donationId: Id; maintenanceId: Id; openingId: Id; openingCommandId: Id; createdAt: string;
}

/** Strips the `book.` prefix so errors land on the setup form fields. */
function bookFields<T>(result: Result<T>): Result<T> {
  if (result.ok || result.error.fields === undefined) return result;
  const fields: Record<string, string> = {};
  for (const [path, message] of Object.entries(result.error.fields)) {
    fields[path.startsWith('book.') ? path.slice(5) : path] = message;
  }
  return fail(result.error.code, result.error.message, fields);
}

/** Default masters (Operasional; Kas, Bank; Donasi, Pemeliharaan) and the opening balance, revision 0. */
export function draftNewBook(form: NewBookForm, ids: NewBookIds): Result<Dataset> {
  const created = bookFields(createDataset({
    commandId: ids.commandId,
    book: { id: ids.bookId, name: form.name.trim(), startDate: form.startDate, timeZone: form.timeZone, createdAt: ids.createdAt },
    funds: [{ id: ids.fundId, name: 'Operasional', archived: false }],
    accounts: [{ id: ids.cashId, name: 'Kas', archived: false }, { id: ids.bankId, name: 'Bank', archived: false }],
    categories: [
      { id: ids.donationId, name: 'Donasi', archived: false, kind: 'income' },
      { id: ids.maintenanceId, name: 'Pemeliharaan', archived: false, kind: 'expense' },
    ],
  }));
  if (!created.ok) return created;
  const opening = postOpening(created.value, {
    id: ids.openingId, commandId: ids.openingCommandId, fundId: ids.fundId, accountId: ids.cashId,
    amount: form.openingAmount, createdAt: ids.createdAt,
  });
  if (opening.ok || opening.error.fields === undefined) return opening;
  return fail(opening.error.code, opening.error.message, { openingAmount: opening.error.message });
}
