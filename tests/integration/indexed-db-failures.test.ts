import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { describe, expect, test, vi } from 'vitest';
import {
  DB_VERSION, createIndexedRepository, openBookDatabase, type ConnectionEvents, type StoreName,
  type TransactionFactory,
} from '../../src/storage/indexed-db';
import type { Repository } from '../../src/storage/repository';
import { BOOK_ID, makeBook, unwrap } from '../fixtures/book';
import { OTHER_BOOK_ID, atRevision, otherBook, uniqueDbName, withIncome } from '../fixtures/repository';
import { abortAfterWrite, failingOn, type Fault } from '../fixtures/idb-faults';

// TECH_SPEC §5 / §5.1 failure semantics of the IndexedDB adapter, each failure
// mode in its own test (A07). Faults are injected only through the adapter's
// transaction/open dependencies; production code has no failure flags.
// fake-indexeddb does not simulate real storage eviction or disk pressure:
// quota is simulated by rejecting the write and aborting, like a browser does.

const SECRET = 'C:\\Users\\someone\\AppData quota detail';

const aborted = () => new DOMException('injected abort', 'AbortError');
const quota = () => new DOMException(SECRET, 'QuotaExceededError');

/** A database seeded through a healthy connection, then a second connection with the fault injected. */
async function seeded(label: string, seed: (repo: Repository) => Promise<void>, fault: Fault | TransactionFactory) {
  const name = uniqueDbName(label);
  const healthy = await createIndexedRepository(name);
  await seed(healthy);
  const transaction = typeof fault === 'function' ? fault : failingOn(fault);
  const faulty = await createIndexedRepository(name, { transaction });
  const before = { active: unwrap(await healthy.load()), snapshots: unwrap(await healthy.listSnapshots()) };
  const after = async () => ({ active: unwrap(await healthy.load()), snapshots: unwrap(await healthy.listSnapshots()) });
  return { name, healthy, faulty, before, after };
}

const oneBook = async (repo: Repository) => { unwrap(await repo.commit(null, makeBook())); };
/** Three snapshots exist, so the next replace must also evict one (retention delete in the same transaction). */
const threeSnapshots = async (repo: Repository) => {
  unwrap(await repo.commit(null, makeBook()));
  unwrap(await repo.replace(1, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' }));
  unwrap(await repo.replace(2, makeBook(), { expectedBookId: OTHER_BOOK_ID, trigger: 'restore' }));
  unwrap(await repo.replace(3, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' }));
};

describe('forced abort mid-replace keeps the old book', () => {
  test('abort at the snapshot write: load equals exactly the pre-restore dataset', async () => {
    const ctx = await seeded('abort-snapshot', oneBook, { store: 'snapshots', method: 'put', error: aborted });
    const result = await ctx.faulty.replace(1, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' });
    expect(result).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED' } });
    expect(await ctx.faulty.load()).toEqual({ ok: true, value: atRevision(makeBook(), 1) });
    expect(await ctx.after()).toEqual(ctx.before);
  });

  test('abort at the active write after snapshot and retention rolls both back', async () => {
    const ctx = await seeded('abort-active', threeSnapshots, { store: 'datasets', method: 'put', error: aborted });
    expect(ctx.before.snapshots).toHaveLength(3);
    const result = await ctx.faulty.replace(4, makeBook(), { expectedBookId: OTHER_BOOK_ID, trigger: 'restore' });
    expect(result).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED' } });
    expect(await ctx.after()).toEqual(ctx.before);
  });

  test('abort at the retention delete keeps the book and all three snapshots', async () => {
    const ctx = await seeded('abort-retention', threeSnapshots, { store: 'snapshots', method: 'delete', error: aborted });
    const result = await ctx.faulty.replace(4, makeBook(), { expectedBookId: OTHER_BOOK_ID, trigger: 'restore' });
    expect(result).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED' } });
    expect(await ctx.after()).toEqual(ctx.before);
  });

  test('abort while restoring a snapshot keeps the active book and the snapshot list', async () => {
    const ctx = await seeded('abort-restore', threeSnapshots, { store: 'datasets', method: 'put', error: aborted });
    const oldest = ctx.before.snapshots.at(-1);
    const result = await ctx.faulty.restoreSnapshot(oldest?.id ?? '', 4, { expectedBookId: OTHER_BOOK_ID });
    expect(result).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED' } });
    expect(await ctx.after()).toEqual(ctx.before);
  });
});

describe('commit-time abort: the write request succeeds but tx.done rejects', () => {
  test('commit: quota at commit time is STORAGE_FAILED quota and the old book stays', async () => {
    const ctx = await seeded('commit-time-quota-commit', oneBook, abortAfterWrite('datasets', quota));
    const result = await ctx.faulty.commit(1, withIncome(atRevision(makeBook(), 1), 2, 200_000));
    expect(result).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED', fields: { storage: 'quota' } } });
    expect(JSON.stringify(result)).not.toContain('AppData');
    expect(await ctx.faulty.load()).toEqual({ ok: true, value: atRevision(makeBook(), 1) });
    expect(await ctx.after()).toEqual(ctx.before);
  });

  test('replace: quota at commit time is STORAGE_FAILED quota; book and snapshots unchanged', async () => {
    const ctx = await seeded('commit-time-quota-replace', threeSnapshots, abortAfterWrite('datasets', quota));
    const result = await ctx.faulty.replace(4, makeBook(), { expectedBookId: OTHER_BOOK_ID, trigger: 'restore' });
    expect(result).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED', fields: { storage: 'quota' } } });
    expect(await ctx.faulty.load()).toEqual({ ok: true, value: ctx.before.active });
    expect(await ctx.after()).toEqual(ctx.before);
  });

  test('commit: a plain abort at commit time is STORAGE_FAILED, never success', async () => {
    const ctx = await seeded('commit-time-abort', oneBook, abortAfterWrite('datasets', aborted));
    const result = await ctx.faulty.commit(1, withIncome(atRevision(makeBook(), 1), 2, 200_000));
    expect(result).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED' } });
    expect(await ctx.after()).toEqual(ctx.before);
  });
});

describe('quota failures are sanitized STORAGE_FAILED without a silent fallback', () => {
  test('quota on commit: sanitized message, kind quota, book unchanged', async () => {
    const ctx = await seeded('quota-commit', oneBook, { store: 'datasets', method: 'put', error: quota });
    const result = await ctx.faulty.commit(1, withIncome(atRevision(makeBook(), 1), 2, 200_000));
    expect(result).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED', fields: { storage: 'quota' } } });
    expect(JSON.stringify(result)).not.toContain('AppData');
    expect(await ctx.after()).toEqual(ctx.before);
    expect(await ctx.faulty.load()).toEqual({ ok: true, value: atRevision(makeBook(), 1) });
  });

  test('quota on the snapshot write even after retention: replace is cancelled without change', async () => {
    const ctx = await seeded('quota-snapshot', threeSnapshots, { store: 'snapshots', method: 'put', error: quota });
    const result = await ctx.faulty.replace(4, makeBook(), { expectedBookId: OTHER_BOOK_ID, trigger: 'restore' });
    expect(result).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED', fields: { storage: 'quota' } } });
    expect(JSON.stringify(result)).not.toContain('AppData');
    expect(await ctx.after()).toEqual(ctx.before);
  });
});

const noEvents: ConnectionEvents = { blocked: () => undefined, blocking: () => undefined, terminated: () => undefined };

describe('connection lifecycle', () => {
  test('versionchange: the repository closes so another tab can upgrade, then reports the newer version (Minor 4)', async () => {
    const name = uniqueDbName('versionchange');
    const repo = await createIndexedRepository(name);
    unwrap(await repo.commit(null, makeBook()));
    const newer = await openDB(name, DB_VERSION + 1);
    const result = await repo.load();
    // Reopening at this app's version now fails with VersionError: not "closed" (whose copy says reload, forever).
    expect(result).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED', fields: { storage: 'newer' } } });
    newer.close();
  });

  test('blocked: an open held by an older tab fails fast as STORAGE_FAILED and a retry succeeds once it closes', async () => {
    const name = uniqueDbName('blocked');
    const older = await openBookDatabase(name, noEvents, 1);
    const repo = await createIndexedRepository(name, { open: (dbName, events) => openBookDatabase(dbName, events, 2) });
    expect(await repo.load()).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED', fields: { storage: 'blocked' } } });
    older.close();
    await vi.waitFor(async () => { expect(await repo.load()).toEqual({ ok: true, value: null }); });
  });

  test('a transaction that cannot start is STORAGE_FAILED and the next call reconnects', async () => {
    const name = uniqueDbName('reconnect');
    let failures = 1;
    const transaction: TransactionFactory = (db, stores, mode) => {
      if (failures > 0) {
        failures -= 1;
        throw new DOMException(SECRET, 'InvalidStateError');
      }
      return db.transaction(stores, mode);
    };
    const repo = await createIndexedRepository(name, { transaction });
    const first = await repo.commit(null, makeBook());
    expect(first).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED', fields: { storage: 'closed' } } });
    expect(JSON.stringify(first)).not.toContain('AppData');
    expect(await repo.commit(null, makeBook())).toEqual({ ok: true, value: atRevision(makeBook(), 1) });
  });
});

describe('corrupt stored data is reported, never trusted', () => {
  async function rawPut(name: string, store: StoreName, value: unknown, key?: string): Promise<void> {
    const db = await openBookDatabase(name, noEvents);
    await (key === undefined ? db.put(store, value) : db.put(store, value, key));
    db.close();
  }

  test('a snapshot whose dataset is corrupt: read and restore return INVALID_BACKUP, nothing changes', async () => {
    const name = uniqueDbName('corrupt-snapshot');
    const repo = await createIndexedRepository(name);
    unwrap(await repo.commit(null, makeBook()));
    unwrap(await repo.replace(1, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' }));
    const [info] = unwrap(await repo.listSnapshots());
    if (info === undefined) throw new Error('expected a snapshot');
    await rawPut(name, 'snapshots', { ...info, dataset: { ...makeBook(), entries: 'rusak' } });
    const before = { active: unwrap(await repo.load()), snapshots: unwrap(await repo.listSnapshots()) };
    expect(await repo.readSnapshot(info.id)).toMatchObject({ ok: false, error: { code: 'INVALID_BACKUP' } });
    expect(await repo.restoreSnapshot(info.id, 2, { expectedBookId: OTHER_BOOK_ID })).toMatchObject({ ok: false, error: { code: 'INVALID_BACKUP' } });
    expect({ active: unwrap(await repo.load()), snapshots: unwrap(await repo.listSnapshots()) }).toEqual(before);
  });

  test('a snapshot with unreadable metadata is not listed, cannot be read and is evicted first', async () => {
    const name = uniqueDbName('corrupt-info');
    const repo = await createIndexedRepository(name);
    unwrap(await repo.commit(null, makeBook()));
    const brokenId = '00000000-0000-4000-8000-00000000beef';
    await rawPut(name, 'snapshots', { id: brokenId, trigger: 'unknown' });
    expect(unwrap(await repo.listSnapshots())).toEqual([]);
    expect(await repo.readSnapshot(brokenId)).toMatchObject({ ok: false, error: { code: 'INVALID_BACKUP' } });
    unwrap(await repo.replace(1, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' }));
    expect(await repo.readSnapshot(brokenId)).toMatchObject({ ok: false, error: { code: 'SNAPSHOT_NOT_FOUND' } });
    expect(unwrap(await repo.listSnapshots()).map((item) => item.bookId)).toEqual([BOOK_ID]);
  });

  test('a corrupt active book loads as INVALID_BACKUP and is not overwritten by commit', async () => {
    const name = uniqueDbName('corrupt-active');
    const repo = await createIndexedRepository(name);
    await rawPut(name, 'datasets', { revision: 'satu' }, 'active');
    expect(await repo.load()).toMatchObject({ ok: false, error: { code: 'INVALID_BACKUP' } });
    expect(await repo.commit(null, makeBook())).toMatchObject({ ok: false, error: { code: 'INVALID_BACKUP' } });
    expect(await repo.commit(1, atRevision(makeBook(), 1))).toMatchObject({ ok: false, error: { code: 'INVALID_BACKUP' } });
  });
});

describe('Minor 4: a database created by a newer app version', () => {
  async function newerDatabase(label: string, active: unknown): Promise<string> {
    const name = uniqueDbName(label);
    const newer = await openDB(name, DB_VERSION + 1, {
      upgrade(db) {
        db.createObjectStore('datasets');
        db.createObjectStore('future');
      },
    });
    if (active !== undefined) await newer.put('datasets', active, 'active');
    newer.close();
    return name;
  }

  test('load reports STORAGE_FAILED kind "newer" and nothing is changed', async () => {
    const name = await newerDatabase('newer-load', { book: { name: 'Masjid Baru' }, revision: 9 });
    const repo = await createIndexedRepository(name);
    expect(await repo.load()).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED', fields: { storage: 'newer' } } });
    expect(await repo.commit(null, makeBook())).toMatchObject({ ok: false, error: { fields: { storage: 'newer' } } });
    const check = await openDB(name);
    expect(check.version).toBe(DB_VERSION + 1);
    expect(await check.get('datasets', 'active')).toEqual({ book: { name: 'Masjid Baru' }, revision: 9 });
    check.close();
  });

  test('the stored data can still be exported raw (TECH_SPEC §5: export path, no downgrade)', async () => {
    const stored = { book: { name: 'Masjid Baru' }, revision: 9, extra: ['field from a newer version'] };
    const name = await newerDatabase('newer-export', stored);
    const repo = await createIndexedRepository(name);
    const exported = unwrap(await repo.exportActiveRaw());
    expect(JSON.parse(exported ?? 'null')).toEqual(stored);
    const empty = await createIndexedRepository(await newerDatabase('newer-export-empty', undefined));
    expect(await empty.exportActiveRaw()).toEqual({ ok: true, value: null });
  });
});
