import { ok, type Result } from '../domain/errors';
import { withRevision } from '../domain/trusted';
import type { Dataset, Id, SnapshotInfo } from '../domain/model';
import { resolveDeps } from './deps';
import {
  checkReplaceOptions, checkRestoreOptions, evictedSnapshotIds, infoOf, matchesBase, matchesCommitBase, newestFirst, nextRevision, prepareCandidate,
  nothingToRecover, prepareCommit, rawText, readSnapshotDataset, restoredFromSnapshot, snapshotOf, snapshotSource, staleRevision, type ActiveBase,
} from './policy';
import type { ReplaceOptions, Repository, RepositoryDeps, RestoreSnapshotOptions, SnapshotRecord } from './repository';

// Memory repository for the portable build (TECH_SPEC §1.2): same CAS and
// snapshot semantics as IndexedDB, but everything ends with the session.
// Each method checks and writes without an await in between, so concurrent
// calls are serialized by the event loop. Stored and returned datasets are the
// domain's deep-frozen trusted objects (F2): sharing them is safe because nobody
// can change them; an unbranded input is validated in full before it is kept.

export function createMemoryRepository(deps: Partial<RepositoryDeps> = {}): Repository {
  const resolved = resolveDeps(deps);
  let active: Dataset | null = null;
  let snapshots: SnapshotRecord[] = [];
  const preferences = new Map<string, unknown>();

  const base = (): ActiveBase | null => (active === null ? null : { revision: active.revision, bookId: active.book.id });

  /** Swaps in the new book and the old one's snapshot together, applying retention. */
  function swap(saved: Dataset, trigger: SnapshotInfo['trigger']): void {
    if (active !== null) {
      const next = [...snapshots, snapshotOf(active, trigger, resolved)];
      const evicted = new Set(evictedSnapshotIds(next));
      snapshots = next.filter((record) => !evicted.has(record.id));
    }
    active = saved;
  }

  function commit(expectedRevision: number | null, next: Dataset): Result<Dataset> {
    const prepared = prepareCommit(expectedRevision, next);
    if (!prepared.ok) return prepared;
    const current = base();
    if (!matchesCommitBase(current, expectedRevision, prepared.value)) return staleRevision();
    active = withRevision(prepared.value, nextRevision(current));
    return ok(active);
  }

  function replace(expectedRevision: number | null, next: Dataset, options: ReplaceOptions): Result<Dataset> {
    const binding = checkReplaceOptions(options);
    if (!binding.ok) return binding;
    const prepared = prepareCandidate(next);
    if (!prepared.ok) return prepared;
    const current = base();
    if (!matchesBase(current, expectedRevision, binding.value.expectedBookId)) return staleRevision();
    const saved = withRevision(prepared.value, nextRevision(current));
    swap(saved, binding.value.trigger);
    return ok(saved);
  }

  function restoreSnapshot(id: Id, expectedRevision: number, options: RestoreSnapshotOptions): Result<Dataset> {
    const binding = checkRestoreOptions(options);
    if (!binding.ok) return binding;
    const record = snapshots.find((item) => item.id === id);
    const source = snapshotSource(record);
    if (!source.ok) return source;
    const current = base();
    if (current === null || !matchesBase(current, expectedRevision, binding.value.expectedBookId)) return staleRevision();
    const restored = restoredFromSnapshot(source.value.dataset, source.value.info, nextRevision(current), resolved);
    if (!restored.ok) return restored;
    swap(restored.value, 'restore_snapshot');
    return restored;
  }

  function clearActive(expectedRevision: number, options: RestoreSnapshotOptions): Result<null> {
    const binding = checkRestoreOptions(options);
    if (!binding.ok) return binding;
    const current = base();
    if (current === null || !matchesBase(current, expectedRevision, binding.value.expectedBookId)) return staleRevision();
    active = null;
    return ok(null);
  }

  return {
    load: () => Promise.resolve(ok(active)),
    commit: (expectedRevision, next) => Promise.resolve(commit(expectedRevision, next)),
    replace: (expectedRevision, next, options) => Promise.resolve(replace(expectedRevision, next, options)),
    listSnapshots: () => Promise.resolve(ok(newestFirst(snapshots.map(infoOf)))),
    readSnapshot: (id) => Promise.resolve(readSnapshotDataset(snapshots.find((item) => item.id === id))),
    restoreSnapshot: (id, expectedRevision, options) => Promise.resolve(restoreSnapshot(id, expectedRevision, options)),
    clearActive: (expectedRevision, options) => Promise.resolve(clearActive(expectedRevision, options)),
    exportActiveRaw: () => Promise.resolve(rawText(active ?? undefined)),
    // Only validated datasets ever enter the session, so there is never a corrupt book to recover.
    recoverCorrupt: () => Promise.resolve(nothingToRecover()),
    loadPreference: (key) => Promise.resolve(ok<unknown>(structuredClone(preferences.get(key)))),
    savePreference: (key, value) => {
      preferences.set(key, structuredClone(value));
      return Promise.resolve(ok(null));
    },
  };
}
