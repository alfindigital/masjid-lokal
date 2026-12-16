import 'fake-indexeddb/auto';
import { describe, expect, test } from 'vitest';
import type { Dataset } from '../../src/domain/model';
import {
  ACTIVE_META_KEY, DB_VERSION, createIndexedRepository, openBookDatabase, type BookTransaction, type ConnectionEvents, type StoreName,
  type TransactionFactory,
} from '../../src/storage/indexed-db';
import type { Repository } from '../../src/storage/repository';
import { BOOK_ID, makeBook, unwrap } from '../fixtures/book';
import { abortAfterWrite } from '../fixtures/idb-faults';
import { IMPLEMENTATIONS, OTHER_BOOK_ID, atRevision, otherBook, uniqueDbName, withIncome } from '../fixtures/repository';

// F4 (final fix wave, NFR-02): a small `active-meta` record {revision, bookId} is
// written in the SAME transaction as the active book by every writer, so commit's
// compare-and-swap reads ~60 bytes instead of deserializing the whole book.
// A missing or malformed meta falls back to the full record (CAS unchanged).

const noEvents: ConnectionEvents = { blocked: () => undefined, blocking: () => undefined, terminated: () => undefined };
const aborted = () => new DOMException('injected abort', 'AbortError');

async function raw(name: string, key: string): Promise<unknown> {
  const db = await openBookDatabase(name, noEvents);
  const value: unknown = await db.get('datasets', key);
  db.close();
  return value;
}

async function rawPut(name: string, key: string, value: unknown): Promise<void> {
  const db = await openBookDatabase(name, noEvents);
  await db.put('datasets', value, key);
  db.close();
}

async function rawDelete(name: string, key: string): Promise<void> {
  const db = await openBookDatabase(name, noEvents);
  await db.delete('datasets', key);
  db.close();
}

const metaOf = (data: Dataset) => ({ revision: data.revision, bookId: data.book.id });

/** Records the keys read from the datasets store through each transaction. */
function recordingGets(log: unknown[]): TransactionFactory {
  return <M extends IDBTransactionMode>(db: Parameters<TransactionFactory>[0], stores: StoreName[], mode: M) => {
    const tx = db.transaction(stores, mode);
    return new Proxy(tx, {
      get(target, prop) {
        if (prop === 'objectStore') {
          return (name: StoreName) => {
            const store = target.objectStore(name);
            return new Proxy(store, {
              get(inner, key) {
                const value: unknown = Reflect.get(inner, key, inner);
                if (typeof value !== 'function') return value;
                const method = (value as (...args: unknown[]) => unknown).bind(inner);
                if (name !== 'datasets' || key !== 'get') return method;
                return (...args: unknown[]) => { log.push(args[0]); return method(...args); };
              },
            });
          };
        }
        const value: unknown = Reflect.get(target, prop, target);
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    }) as BookTransaction<M>;
  };
}

describe('indexeddb: active-meta record', () => {
  test('the stored schema version is 2 (meta record introduced)', () => {
    expect(DB_VERSION).toBe(2);
  });

  test('commit reads only the meta record, never the whole active book', async () => {
    const name = uniqueDbName('meta-only');
    const log: unknown[] = [];
    const repo = await createIndexedRepository(name, { transaction: recordingGets(log) });
    const base = unwrap(await repo.commit(null, makeBook()));
    log.length = 0;
    unwrap(await repo.commit(1, withIncome(base, 2, 200_000)));
    expect(log).toEqual([ACTIVE_META_KEY]);
  });

  test('every writer keeps meta equal to the active book (commit, replace, restoreSnapshot, clearActive)', async () => {
    const name = uniqueDbName('meta-writers');
    const repo = await createIndexedRepository(name);
    const created = unwrap(await repo.commit(null, makeBook()));
    expect(await raw(name, ACTIVE_META_KEY)).toEqual(metaOf(created));
    const committed = unwrap(await repo.commit(1, withIncome(created, 2, 200_000)));
    expect(await raw(name, ACTIVE_META_KEY)).toEqual(metaOf(committed));
    const replaced = unwrap(await repo.replace(2, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' }));
    expect(await raw(name, ACTIVE_META_KEY)).toEqual(metaOf(replaced));
    const [snapshot] = unwrap(await repo.listSnapshots());
    if (snapshot === undefined) throw new Error('expected a snapshot');
    const restored = unwrap(await repo.restoreSnapshot(snapshot.id, replaced.revision, { expectedBookId: OTHER_BOOK_ID }));
    expect(await raw(name, ACTIVE_META_KEY)).toEqual(metaOf(restored));
    unwrap(await repo.clearActive(restored.revision, { expectedBookId: restored.book.id }));
    expect(await raw(name, ACTIVE_META_KEY)).toBeUndefined();
    expect(await raw(name, 'active')).toBeUndefined();
  });

  test('recoverCorrupt writes meta with the replacement and deletes it on reset', async () => {
    const name = uniqueDbName('meta-recover');
    const repo = await createIndexedRepository(name);
    unwrap(await repo.commit(null, makeBook()));
    await rawPut(name, 'active', { ...makeBook(), revision: 3, entries: 'rusak' });
    const recovered = unwrap(await repo.recoverCorrupt({ kind: 'dataset', dataset: otherBook() }));
    expect(recovered).not.toBeNull();
    expect(await raw(name, ACTIVE_META_KEY)).toEqual({ revision: 1, bookId: OTHER_BOOK_ID });
    await rawPut(name, 'active', { ...makeBook(), revision: 4, entries: 'rusak' });
    expect(await repo.recoverCorrupt({ kind: 'reset' })).toEqual({ ok: true, value: null });
    expect(await raw(name, ACTIVE_META_KEY)).toBeUndefined();
  });

  test('a missing meta falls back to the full record: stale refused, current accepted, meta rewritten', async () => {
    const name = uniqueDbName('meta-missing');
    const repo = await createIndexedRepository(name);
    const base = unwrap(await repo.commit(null, makeBook()));
    const second = unwrap(await repo.commit(1, withIncome(base, 2, 200_000)));
    await rawDelete(name, ACTIVE_META_KEY);
    expect(await repo.commit(1, withIncome(base, 3, 1000))).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await repo.commit(2, atRevision(otherBook(), 2))).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    const third = unwrap(await repo.commit(2, withIncome(second, 3, 1000)));
    expect(await raw(name, ACTIVE_META_KEY)).toEqual(metaOf(third));
  });

  test('a malformed meta is ignored in favour of the full record', async () => {
    const name = uniqueDbName('meta-malformed');
    const repo = await createIndexedRepository(name);
    const base = unwrap(await repo.commit(null, makeBook()));
    await rawPut(name, ACTIVE_META_KEY, { revision: '1', bookId: 7 });
    expect(await repo.commit(0, withIncome(base, 2, 1))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    unwrap(await repo.commit(1, withIncome(base, 2, 1)));
    expect(await raw(name, ACTIVE_META_KEY)).toEqual({ revision: 2, bookId: BOOK_ID });
  });

  test('upgrading a version-1 database writes meta for the existing active book', async () => {
    const name = uniqueDbName('meta-upgrade');
    const v1 = await openBookDatabase(name, noEvents, 1);
    await v1.put('datasets', atRevision(makeBook(), 3), 'active');
    v1.close();
    const repo = await createIndexedRepository(name);
    expect(await raw(name, ACTIVE_META_KEY)).toEqual({ revision: 3, bookId: BOOK_ID });
    const loaded = unwrap(await repo.load());
    if (loaded === null) throw new Error('expected a book');
    expect(unwrap(await repo.commit(3, withIncome(loaded, 2, 5))).revision).toBe(4);
  });

  test('upgrading an empty or corrupt version-1 database writes no meta (commit falls back)', async () => {
    const empty = uniqueDbName('meta-upgrade-empty');
    (await openBookDatabase(empty, noEvents, 1)).close();
    await createIndexedRepository(empty);
    expect(await raw(empty, ACTIVE_META_KEY)).toBeUndefined();
    const corrupt = uniqueDbName('meta-upgrade-corrupt');
    const v1 = await openBookDatabase(corrupt, noEvents, 1);
    await v1.put('datasets', { revision: 'x' }, 'active');
    v1.close();
    await createIndexedRepository(corrupt);
    expect(await raw(corrupt, ACTIVE_META_KEY)).toBeUndefined();
  });

  test('a commit aborted after its writes leaves meta and dataset exactly as they were', async () => {
    const name = uniqueDbName('meta-abort');
    const healthy = await createIndexedRepository(name);
    const base = unwrap(await healthy.commit(null, makeBook()));
    const faulty = await createIndexedRepository(name, { transaction: abortAfterWrite('datasets', aborted) });
    expect(await faulty.commit(1, withIncome(base, 2, 200_000))).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED' } });
    expect(await raw(name, ACTIVE_META_KEY)).toEqual(metaOf(base));
    expect(await healthy.load()).toEqual({ ok: true, value: base });
    unwrap(await healthy.commit(1, withIncome(base, 2, 200_000)));
  });

  test('a replace aborted after its writes leaves meta and dataset exactly as they were', async () => {
    const name = uniqueDbName('meta-abort-replace');
    const healthy = await createIndexedRepository(name);
    const base = unwrap(await healthy.commit(null, makeBook()));
    const faulty = await createIndexedRepository(name, { transaction: abortAfterWrite('datasets', aborted) });
    expect((await faulty.replace(1, otherBook(), { expectedBookId: BOOK_ID, trigger: 'import' })).ok).toBe(false);
    expect(await raw(name, ACTIVE_META_KEY)).toEqual(metaOf(base));
    expect(await healthy.load()).toEqual({ ok: true, value: base });
  });
});

describe.each(IMPLEMENTATIONS)('$name: CAS stays exact after every kind of writer', ({ create }) => {
  async function expectBase(repo: Repository, current: Dataset): Promise<void> {
    expect(await repo.commit(current.revision - 1, withIncome(current, 70, 1))).toMatchObject({ ok: false });
    expect(unwrap(await repo.commit(current.revision, withIncome(current, 71, 1))).revision).toBe(current.revision + 1);
  }

  test('after replace', async () => {
    const repo = await create('cas-replace');
    unwrap(await repo.commit(null, makeBook()));
    await expectBase(repo, unwrap(await repo.replace(1, withIncome(makeBook(), 60, 10), { expectedBookId: BOOK_ID, trigger: 'restore' })));
  });

  test('after restoreSnapshot', async () => {
    const repo = await create('cas-restore');
    unwrap(await repo.commit(null, makeBook()));
    const replaced = unwrap(await repo.replace(1, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' }));
    const [snapshot] = unwrap(await repo.listSnapshots());
    if (snapshot === undefined) throw new Error('expected a snapshot');
    await expectBase(repo, unwrap(await repo.restoreSnapshot(snapshot.id, replaced.revision, { expectedBookId: OTHER_BOOK_ID })));
  });

  test('after clearActive a new book can be created and the old basis is stale', async () => {
    const repo = await create('cas-clear');
    const created = unwrap(await repo.commit(null, makeBook()));
    unwrap(await repo.clearActive(1, { expectedBookId: BOOK_ID }));
    expect(await repo.commit(1, withIncome(created, 72, 1))).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    await expectBase(repo, unwrap(await repo.commit(null, makeBook())));
  });
});
