import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction } from 'idb';
import { ok, type Result } from '../domain/errors';
import { withRevision } from '../domain/trusted';
import type { Dataset, Id, SnapshotInfo } from '../domain/model';
import { resolveDeps } from './deps';
import {
  checkReplaceOptions, checkRestoreOptions, evictedSnapshotIds, isCorruptActive, matchesBase, matchesCommitBase, newestFirst, nextRevision,
  nothingToRecover, prepareCandidate, prepareCommit, rawText, readActive, readBase, readInfo, readSnapshotDataset, recoveryCandidate,
  restoredFromSnapshot, snapshotOf, snapshotSource, staleRevision, type ActiveBase,
} from './policy';
import type { RecoveryChoice, ReplaceOptions, Repository, RepositoryDeps, RestoreSnapshotOptions } from './repository';
import { storageFailed, type StorageFailure } from './storage-errors';

// IndexedDB repository for the PWA build (TECH_SPEC §2.3, §3.1, §5, §5.1).
// Every check-then-write runs inside ONE readwrite transaction and succeeds
// only after `tx.done`; any failure aborts the transaction, so the stored
// book and snapshots stay exactly as they were. Stored values are re-read as
// `unknown` and validated, never trusted. Returned datasets are the domain's
// deep-frozen trusted objects (F2), shared by reference, never mutable copies.

// Version 2 (final fix wave F4) added the `active-meta` record next to `active`.
// Bump DB_VERSION whenever the stored shape changes: an older app version then
// cannot open the database (VersionError -> "newer version" state) and can never
// write a book without the records the current version relies on.
export const DB_VERSION = 2;
const ACTIVE_KEY = 'active';
/** {revision, bookId} of the active book, written in the same transaction by every writer (F4). */
export const ACTIVE_META_KEY = 'active-meta';

export interface MasjidDbSchema extends DBSchema {
  datasets: { key: string; value: unknown };
  snapshots: { key: string; value: unknown };
  preferences: { key: string; value: unknown };
}

export type StoreName = 'datasets' | 'snapshots' | 'preferences';
export type BookDb = IDBPDatabase<MasjidDbSchema>;
export type BookTransaction<M extends IDBTransactionMode = IDBTransactionMode> = IDBPTransaction<MasjidDbSchema, StoreName[], M>;

/** Creates a transaction. Tests inject a wrapper to force failures; production uses `db.transaction`. */
export type TransactionFactory = <M extends IDBTransactionMode>(db: BookDb, stores: StoreName[], mode: M) => BookTransaction<M>;

export interface ConnectionEvents {
  /** Our open waits for another tab to close an older version. */
  blocked(): void;
  /** Another tab wants a newer version: close so it can upgrade. */
  blocking(): void;
  /** The browser closed the connection abnormally. */
  terminated(): void;
}

export type OpenFactory = (name: string, events: ConnectionEvents) => Promise<BookDb>;

export interface IndexedRepositoryOptions extends Partial<RepositoryDeps> {
  transaction?: TransactionFactory;
  open?: OpenFactory;
}

/**
 * Opens (creating or upgrading) the book database; datasets/preferences use external keys, snapshots keyPath `id`.
 * v1 -> v2 writes the active-meta record for an existing readable active book. If that write fails (e.g. quota),
 * the versionchange transaction aborts cleanly so the database stays at v1 without losing data until space is freed.
 */
export function openBookDatabase(name: string, events: ConnectionEvents, version = DB_VERSION): Promise<BookDb> {
  return openDB<MasjidDbSchema>(name, version, {
    upgrade(db, oldVersion, _newVersion, transaction) {
      if (!db.objectStoreNames.contains('datasets')) db.createObjectStore('datasets');
      if (!db.objectStoreNames.contains('snapshots')) db.createObjectStore('snapshots', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('preferences')) db.createObjectStore('preferences');
      if (oldVersion >= 1 && oldVersion < 2 && version >= 2) {
        const datasets = transaction.objectStore('datasets');
        void datasets.get(ACTIVE_KEY).then(async (stored) => {
          const base = readBase(stored);
          if (base.ok && base.value !== null) await datasets.put(metaRecord(base.value), ACTIVE_META_KEY);
        }).catch(() => undefined);
      }
    },
    blocked: () => { events.blocked(); },
    blocking: () => { events.blocking(); },
    terminated: () => { events.terminated(); },
  });
}

const defaultTransaction: TransactionFactory = (db, stores, mode) => db.transaction(stores, mode);

interface PendingOpen { opening: Promise<BookDb | StorageFailure>; blocked: Promise<'blocked'> }

/** One lazily (re)opened connection; closed on versionchange so other tabs can upgrade. */
function createConnection(name: string, open: OpenFactory) {
  let db: BookDb | null = null;
  let pending: PendingOpen | null = null;

  function drop(): void {
    const current = db;
    db = null;
    pending = null;
    current?.close();
  }

  function start(): PendingOpen {
    let markBlocked: () => void = () => undefined;
    const blocked = new Promise<'blocked'>((resolve) => { markBlocked = () => { resolve('blocked'); }; });
    const events: ConnectionEvents = { blocked: markBlocked, blocking: drop, terminated: drop };
    const opening = Promise.resolve()
      .then(() => open(name, events))
      .then((opened) => { db = opened; return opened; }, (error: unknown) => {
        pending = null;
        return { failure: error } satisfies StorageFailure;
      });
    return { opening, blocked };
  }

  return {
    drop,
    async get(): Promise<Result<BookDb>> {
      if (db !== null) return ok(db);
      pending ??= start();
      const outcome = await Promise.race([pending.opening, pending.blocked]);
      if (outcome === 'blocked') return storageFailed('blocked');
      return 'failure' in outcome ? storageFailed(outcome.failure) : ok(outcome);
    },
  };
}

function abortQuietly(tx: BookTransaction): void {
  try {
    tx.abort();
  } catch {
    // Already finished or aborted: nothing left to roll back.
  }
}

function metaRecord(base: ActiveBase): ActiveBase {
  return { revision: base.revision, bookId: base.bookId };
}

/** The meta record when well-formed; null (fall back to the full active record) otherwise. */
function readMeta(stored: unknown): ActiveBase | null {
  if (typeof stored !== 'object' || stored === null) return null;
  const { revision, bookId } = stored as { revision?: unknown; bookId?: unknown };
  return typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 0 && typeof bookId === 'string'
    ? { revision, bookId }
    : null;
}

/** Writes meta, then the active book, in the caller's transaction (both or neither persist). */
async function putActive(tx: BookTransaction<'readwrite'>, saved: Dataset): Promise<void> {
  const datasets = tx.objectStore('datasets');
  await datasets.put(metaRecord({ revision: saved.revision, bookId: saved.book.id }), ACTIVE_META_KEY);
  await datasets.put(saved, ACTIVE_KEY);
}

async function deleteActive(tx: BookTransaction<'readwrite'>): Promise<void> {
  const datasets = tx.objectStore('datasets');
  await datasets.delete(ACTIVE_META_KEY);
  await datasets.delete(ACTIVE_KEY);
}

/**
 * Minor 4 (TECH_SPEC §5): the raw active value of a database created by a newer app version.
 * Opens it at its own version (no upgrade, no downgrade), reads only, closes at once.
 */
async function exportFromNewerDatabase(name: string): Promise<Result<string | null>> {
  try {
    const db = await openDB<MasjidDbSchema>(name);
    try {
      if (!db.objectStoreNames.contains('datasets')) return ok(null);
      return rawText(await db.get('datasets', ACTIVE_KEY));
    } finally {
      db.close();
    }
  } catch (error) {
    return storageFailed(error);
  }
}

export async function createIndexedRepository(name: string, options: IndexedRepositoryOptions = {}): Promise<Repository> {
  const deps = resolveDeps(options);
  const transaction = options.transaction ?? defaultTransaction;
  const connection = createConnection(name, options.open ?? openBookDatabase);

  /** Runs `work` in one transaction; success only after `tx.done`, any failure aborts it. */
  async function inTransaction<T, M extends IDBTransactionMode>(stores: StoreName[], mode: M, work: (tx: BookTransaction<M>) => Promise<Result<T>>): Promise<Result<T>> {
    const db = await connection.get();
    if (!db.ok) return db;
    let tx: BookTransaction<M>;
    try {
      tx = transaction(db.value, stores, mode);
    } catch (error) {
      connection.drop();
      return storageFailed(error);
    }
    const done = tx.done.then(() => null, (error: unknown) => ({ failure: error }));
    try {
      const result = await work(tx);
      if (!result.ok) abortQuietly(tx);
      const finished = await done;
      if (!result.ok) return result;
      return finished === null ? result : storageFailed(finished.failure);
    } catch (error) {
      abortQuietly(tx);
      await done;
      return storageFailed(error);
    }
  }

  /** Puts the old book's snapshot, applies retention and puts the new book, all in `tx`. */
  async function swap(tx: BookTransaction<'readwrite'>, old: Dataset | null, saved: Dataset, trigger: SnapshotInfo['trigger']): Promise<void> {
    if (old !== null) {
      const snapshots = tx.objectStore('snapshots');
      await snapshots.put(snapshotOf(old, trigger, deps));
      for (const id of evictedSnapshotIds(await snapshots.getAll())) await snapshots.delete(id);
    }
    await putActive(tx, saved);
  }

  function commit(expectedRevision: number | null, next: Dataset): Promise<Result<Dataset>> {
    const prepared = prepareCommit(expectedRevision, next);
    if (!prepared.ok) return Promise.resolve(prepared);
    return inTransaction(['datasets'], 'readwrite', async (tx) => {
      const datasets = tx.objectStore('datasets');
      // F4: the CAS reads the small meta record; only a missing/malformed meta reads the whole book.
      const meta = readMeta(await datasets.get(ACTIVE_META_KEY));
      const base = meta === null ? readBase(await datasets.get(ACTIVE_KEY)) : ok(meta);
      if (!base.ok) return base;
      if (!matchesCommitBase(base.value, expectedRevision, prepared.value)) return staleRevision();
      const saved = withRevision(prepared.value, nextRevision(base.value));
      await putActive(tx, saved);
      return ok(saved);
    });
  }

  function replace(expectedRevision: number | null, next: Dataset, options: ReplaceOptions): Promise<Result<Dataset>> {
    const binding = checkReplaceOptions(options);
    if (!binding.ok) return Promise.resolve(binding);
    const { expectedBookId, trigger } = binding.value;
    const prepared = prepareCandidate(next);
    if (!prepared.ok) return Promise.resolve(prepared);
    return inTransaction(['datasets', 'snapshots'], 'readwrite', async (tx) => {
      const active = readActive(await tx.objectStore('datasets').get(ACTIVE_KEY));
      if (!active.ok) return active;
      const base = active.value === null ? null : { revision: active.value.revision, bookId: active.value.book.id };
      if (!matchesBase(base, expectedRevision, expectedBookId)) return staleRevision();
      const saved = withRevision(prepared.value, nextRevision(base));
      await swap(tx, active.value, saved, trigger);
      return ok(saved);
    });
  }

  function restoreSnapshot(id: Id, expectedRevision: number, options: RestoreSnapshotOptions): Promise<Result<Dataset>> {
    const binding = checkRestoreOptions(options);
    if (!binding.ok) return Promise.resolve(binding);
    return inTransaction(['datasets', 'snapshots'], 'readwrite', async (tx) => {
      const record: unknown = await tx.objectStore('snapshots').get(id);
      const source = snapshotSource(record);
      if (!source.ok) return source;
      const active = readActive(await tx.objectStore('datasets').get(ACTIVE_KEY));
      if (!active.ok) return active;
      const current = active.value;
      if (current === null) return staleRevision();
      const base = { revision: current.revision, bookId: current.book.id };
      if (!matchesBase(base, expectedRevision, binding.value.expectedBookId)) return staleRevision();
      const restored = restoredFromSnapshot(source.value.dataset, source.value.info, nextRevision(base), deps);
      if (!restored.ok) return restored;
      await swap(tx, current, restored.value, 'restore_snapshot');
      return restored;
    });
  }

  function clearActive(expectedRevision: number, options: RestoreSnapshotOptions): Promise<Result<null>> {
    const binding = checkRestoreOptions(options);
    if (!binding.ok) return Promise.resolve(binding);
    return inTransaction(['datasets'], 'readwrite', async (tx) => {
      const datasets = tx.objectStore('datasets');
      const active = readActive(await datasets.get(ACTIVE_KEY));
      if (!active.ok) return active;
      const current = active.value;
      if (current === null || !matchesBase({ revision: current.revision, bookId: current.book.id }, expectedRevision, binding.value.expectedBookId)) return staleRevision();
      await deleteActive(tx);
      return ok(null);
    });
  }

  function recoverCorrupt(choice: RecoveryChoice): Promise<Result<Dataset | null>> {
    return inTransaction(['datasets', 'snapshots'], 'readwrite', async (tx) => {
      const datasets = tx.objectStore('datasets');
      if (!isCorruptActive(await datasets.get(ACTIVE_KEY))) return nothingToRecover();
      const record: unknown = choice.kind === 'snapshot' ? await tx.objectStore('snapshots').get(choice.id) : undefined;
      const next = recoveryCandidate(choice, record, deps);
      if (!next.ok) return next;
      if (next.value === null) await deleteActive(tx);
      else await putActive(tx, next.value);
      return next;
    });
  }

  const repository: Repository = {
    load: () => inTransaction(['datasets'], 'readonly', async (tx) => readActive(await tx.objectStore('datasets').get(ACTIVE_KEY))),
    commit,
    replace,
    listSnapshots: () => inTransaction(['snapshots'], 'readonly', async (tx) => {
      const infos = (await tx.objectStore('snapshots').getAll()).map(readInfo);
      return ok(newestFirst(infos.filter((info) => info !== null)));
    }),
    readSnapshot: (id) => inTransaction(['snapshots'], 'readonly', async (tx) => readSnapshotDataset(await tx.objectStore('snapshots').get(id))),
    restoreSnapshot,
    clearActive,
    exportActiveRaw: async () => {
      const raw = await inTransaction(['datasets'], 'readonly', async (tx) => rawText(await tx.objectStore('datasets').get(ACTIVE_KEY)));
      return !raw.ok && raw.error.fields?.['storage'] === 'newer' ? exportFromNewerDatabase(name) : raw;
    },
    recoverCorrupt,
    loadPreference: (key) => inTransaction(['preferences'], 'readonly', async (tx) => ok<unknown>(await tx.objectStore('preferences').get(key))),
    savePreference: (key, value) => inTransaction(['preferences'], 'readwrite', async (tx) => {
      await tx.objectStore('preferences').put(value, key);
      return ok(null);
    }),
  };
  // Open eagerly so the first call is fast; a failure here is retried by the next call.
  await connection.get();
  return repository;
}
