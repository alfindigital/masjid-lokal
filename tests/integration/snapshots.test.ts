import 'fake-indexeddb/auto';
import { describe, expect, test } from 'vitest';
import { serializedByteLength } from '../../src/domain/capacity';
import type { Dataset } from '../../src/domain/model';
import { createIndexedRepository } from '../../src/storage/indexed-db';
import { createMemoryRepository } from '../../src/storage/memory';
import type { Repository, RepositoryDeps } from '../../src/storage/repository';
import { BOOK_ID, makeBook, testUuid, unwrap } from '../fixtures/book';
import { OTHER_BOOK_ID, atRevision, otherBook, uniqueDbName, withIncome } from '../fixtures/repository';

// TECH_SPEC §2.3 and §5.1 / A09: snapshots before replace, list/read/restore,
// retention of the three newest in the same transaction, and every failure
// (missing, stale) leaves the active book and the snapshot list unchanged.

/** Deterministic clock (one second per call) and ids (0x5000+). */
function fixedDeps(): RepositoryDeps {
  let tick = 0;
  let id = 0;
  return {
    now: () => new Date(Date.UTC(2026, 9, 23, 0, 0, tick++)).toISOString(),
    uuid: () => testUuid(0x5000 + id++),
  };
}

const IMPLEMENTATIONS: readonly { name: string; create: (label: string) => Promise<Repository> }[] = [
  { name: 'indexeddb', create: (label) => createIndexedRepository(uniqueDbName(label), fixedDeps()) },
  { name: 'memory', create: () => Promise.resolve(createMemoryRepository(fixedDeps())) },
];

async function state(repo: Repository) {
  return { active: unwrap(await repo.load()), snapshots: unwrap(await repo.listSnapshots()) };
}

describe.each(IMPLEMENTATIONS)('$name repository: replace and snapshots', ({ create }) => {
  test('replace on an empty store persists revision 1 and takes no snapshot', async () => {
    const repo = await create('replace-empty');
    const saved = await repo.replace(null, otherBook(), { expectedBookId: null, trigger: 'restore' });
    expect(saved).toEqual({ ok: true, value: atRevision(otherBook(), 1) });
    expect(await state(repo)).toEqual({ active: atRevision(otherBook(), 1), snapshots: [] });
  });

  test('replace with a different book uses the local revision, not the source revision', async () => {
    const repo = await create('replace-other');
    const base = unwrap(await repo.commit(null, makeBook()));
    const saved = unwrap(await repo.replace(1, otherBook(), { expectedBookId: BOOK_ID, trigger: 'import' }));
    expect(saved).toEqual(atRevision(otherBook(), 2));
    const snapshots = unwrap(await repo.listSnapshots());
    expect(snapshots).toEqual([{
      id: expect.any(String) as string, bookId: BOOK_ID, bookName: 'Masjid Contoh', sourceRevision: 1,
      createdAt: expect.any(String) as string, trigger: 'import', entryCount: base.entries.length,
      byteLength: serializedByteLength(base),
    }]);
  });

  test('readSnapshot returns the replaced book and mutates nothing', async () => {
    const repo = await create('read');
    const base = unwrap(await repo.commit(null, makeBook()));
    unwrap(await repo.replace(1, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' }));
    const before = await state(repo);
    const id = before.snapshots[0]?.id ?? '';
    expect(await repo.readSnapshot(id)).toEqual({ ok: true, value: base });
    expect(await state(repo)).toEqual(before);
  });

  test('replace with a stale revision changes neither the book nor the snapshots', async () => {
    const repo = await create('replace-stale');
    unwrap(await repo.commit(null, makeBook()));
    const before = await state(repo);
    expect(await repo.replace(0, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' })).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await repo.replace(null, otherBook(), { expectedBookId: null, trigger: 'restore' })).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await state(repo)).toEqual(before);
  });

  test('replace is stale when the active book is not the book the preview was built from', async () => {
    const repo = await create('replace-book');
    unwrap(await repo.commit(null, makeBook()));
    const before = await state(repo);
    const result = await repo.replace(1, otherBook(), { expectedBookId: OTHER_BOOK_ID, trigger: 'restore' });
    expect(result).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await state(repo)).toEqual(before);
  });

  test('an invalid replacement is refused before anything is written', async () => {
    const repo = await create('replace-invalid');
    unwrap(await repo.commit(null, makeBook()));
    const before = await state(repo);
    const broken: Dataset = { ...otherBook(), book: { ...otherBook().book, startDate: '2026-02-30' } };
    expect((await repo.replace(1, broken, { expectedBookId: BOOK_ID, trigger: 'restore' })).ok).toBe(false);
    expect(await state(repo)).toEqual(before);
  });
});

describe.each(IMPLEMENTATIONS)('$name repository: restoreSnapshot', ({ create }) => {
  test('two books → replace → list → read → restore brings the old book back with a new local revision', async () => {
    const repo = await create('restore');
    const first = unwrap(await repo.commit(null, makeBook()));
    const original = unwrap(await repo.commit(1, withIncome(first, 2, 200_000)));
    unwrap(await repo.replace(2, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' }));
    const [info] = unwrap(await repo.listSnapshots());
    if (info === undefined) throw new Error('expected one snapshot');
    expect(unwrap(await repo.readSnapshot(info.id))).toEqual(original);
    const restored = unwrap(await repo.restoreSnapshot(info.id, 3, { expectedBookId: OTHER_BOOK_ID }));
    expect(restored.revision).toBe(4);
    expect({ ...restored, revision: original.revision, auditEvents: original.auditEvents }).toEqual(original);
    expect(restored.auditEvents.slice(0, -1)).toEqual(original.auditEvents);
    expect(restored.auditEvents.at(-1)).toMatchObject({ action: 'restore_snapshot', entryIds: [] });
    expect(unwrap(await repo.load())).toEqual(restored);
  });

  test('restoring snapshots the replaced active book with trigger restore_snapshot', async () => {
    const repo = await create('restore-trigger');
    unwrap(await repo.commit(null, makeBook()));
    unwrap(await repo.replace(1, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' }));
    const [info] = unwrap(await repo.listSnapshots());
    unwrap(await repo.restoreSnapshot(info?.id ?? '', 2, { expectedBookId: OTHER_BOOK_ID }));
    const snapshots = unwrap(await repo.listSnapshots());
    expect(snapshots.map((item) => [item.bookId, item.sourceRevision, item.trigger])).toEqual([
      [OTHER_BOOK_ID, 2, 'restore_snapshot'],
      [BOOK_ID, 1, 'restore'],
    ]);
  });

  test('a missing snapshot returns SNAPSHOT_NOT_FOUND and changes nothing', async () => {
    const repo = await create('restore-missing');
    unwrap(await repo.commit(null, makeBook()));
    unwrap(await repo.replace(1, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' }));
    const before = await state(repo);
    const missing = testUuid(0x9999);
    expect(await repo.readSnapshot(missing)).toMatchObject({ ok: false, error: { code: 'SNAPSHOT_NOT_FOUND' } });
    expect(await repo.restoreSnapshot(missing, 2, { expectedBookId: OTHER_BOOK_ID })).toMatchObject({ ok: false, error: { code: 'SNAPSHOT_NOT_FOUND' } });
    expect(await state(repo)).toEqual(before);
  });

  test('a stale active revision returns STALE_REVISION and changes nothing', async () => {
    const repo = await create('restore-stale');
    unwrap(await repo.commit(null, makeBook()));
    unwrap(await repo.replace(1, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' }));
    const before = await state(repo);
    const id = before.snapshots[0]?.id ?? '';
    expect(await repo.restoreSnapshot(id, 1, { expectedBookId: OTHER_BOOK_ID })).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await state(repo)).toEqual(before);
  });

  test('a restore confirmed for another book returns STALE_REVISION and changes nothing', async () => {
    const repo = await create('restore-book');
    unwrap(await repo.commit(null, makeBook()));
    unwrap(await repo.replace(1, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' }));
    const before = await state(repo);
    const id = before.snapshots[0]?.id ?? '';
    expect(await repo.restoreSnapshot(id, 2, { expectedBookId: BOOK_ID })).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await state(repo)).toEqual(before);
  });
});

describe.each(IMPLEMENTATIONS)('$name repository: retention', ({ create }) => {
  /** Four replaces alternate the two books, so four snapshots are taken (revisions 1..4). */
  async function fourSnapshots(repo: Repository): Promise<void> {
    unwrap(await repo.commit(null, makeBook()));
    unwrap(await repo.replace(1, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' }));
    unwrap(await repo.replace(2, makeBook(), { expectedBookId: OTHER_BOOK_ID, trigger: 'restore' }));
    unwrap(await repo.replace(3, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' }));
    unwrap(await repo.replace(4, makeBook(), { expectedBookId: OTHER_BOOK_ID, trigger: 'restore' }));
  }

  test('a fourth snapshot keeps the three newest, newest first', async () => {
    const repo = await create('retention');
    await fourSnapshots(repo);
    const snapshots = unwrap(await repo.listSnapshots());
    expect(snapshots.map((item) => item.sourceRevision)).toEqual([4, 3, 2]);
    expect(unwrap(await repo.load())).toEqual(atRevision(makeBook(), 5));
  });

  test('the evicted oldest snapshot can no longer be read', async () => {
    const repo = await create('retention-evicted');
    unwrap(await repo.commit(null, makeBook()));
    unwrap(await repo.replace(1, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' }));
    const [oldest] = unwrap(await repo.listSnapshots());
    unwrap(await repo.replace(2, makeBook(), { expectedBookId: OTHER_BOOK_ID, trigger: 'restore' }));
    unwrap(await repo.replace(3, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' }));
    unwrap(await repo.replace(4, makeBook(), { expectedBookId: OTHER_BOOK_ID, trigger: 'restore' }));
    expect(await repo.readSnapshot(oldest?.id ?? '')).toMatchObject({ ok: false, error: { code: 'SNAPSHOT_NOT_FOUND' } });
  });

  test('restoring the oldest of three snapshots reads it before retention evicts it', async () => {
    const repo = await create('retention-restore-oldest');
    unwrap(await repo.commit(null, makeBook()));
    unwrap(await repo.replace(1, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' }));
    unwrap(await repo.replace(2, makeBook(), { expectedBookId: OTHER_BOOK_ID, trigger: 'restore' }));
    unwrap(await repo.replace(3, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' }));
    const listed = unwrap(await repo.listSnapshots());
    const oldest = listed.at(-1);
    expect(listed).toHaveLength(3);
    expect(oldest?.sourceRevision).toBe(1);
    const restored = unwrap(await repo.restoreSnapshot(oldest?.id ?? '', 4, { expectedBookId: OTHER_BOOK_ID }));
    expect(restored.book.id).toBe(BOOK_ID);
    expect(restored.revision).toBe(5);
    const after = unwrap(await repo.listSnapshots());
    expect(after.map((item) => item.sourceRevision)).toEqual([4, 3, 2]);
  });
});

describe('memory repository: session snapshots', () => {
  test('a new memory repository (new session) starts without book or snapshots', async () => {
    const first = createMemoryRepository();
    unwrap(await first.commit(null, makeBook()));
    unwrap(await first.replace(1, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' }));
    const second = createMemoryRepository();
    expect(await state(second)).toEqual({ active: null, snapshots: [] });
  });

  test('a snapshot read from memory cannot be changed by the reader (deep-frozen, F2)', async () => {
    const repo = createMemoryRepository();
    unwrap(await repo.commit(null, makeBook()));
    unwrap(await repo.replace(1, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' }));
    const id = unwrap(await repo.listSnapshots())[0]?.id ?? '';
    const read = unwrap(await repo.readSnapshot(id));
    expect(() => { read.book.name = 'Diubah'; }).toThrow(TypeError);
    expect(unwrap(await repo.readSnapshot(id)).book.name).toBe('Masjid Contoh');
  });
});

describe('indexeddb repository: snapshots survive reopen', () => {
  test('a second connection lists and restores the snapshot taken by the first', async () => {
    const name = uniqueDbName('snapshot-reopen');
    const first = await createIndexedRepository(name);
    unwrap(await first.commit(null, makeBook()));
    unwrap(await first.replace(1, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' }));
    const second = await createIndexedRepository(name);
    const [info] = unwrap(await second.listSnapshots());
    expect(info?.bookId).toBe(BOOK_ID);
    expect(unwrap(await second.restoreSnapshot(info?.id ?? '', 2, { expectedBookId: OTHER_BOOK_ID })).book.id).toBe(BOOK_ID);
  });
});
