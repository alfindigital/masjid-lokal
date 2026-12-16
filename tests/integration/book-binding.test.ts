import 'fake-indexeddb/auto';
import { describe, expect, test } from 'vitest';
import { openBookDatabase, createIndexedRepository, type ConnectionEvents } from '../../src/storage/indexed-db';
import type { ReplaceOptions, Repository, RestoreSnapshotOptions } from '../../src/storage/repository';
import { BOOK_ID, makeBook, unwrap } from '../fixtures/book';
import { IMPLEMENTATIONS, OTHER_BOOK_ID, atRevision, otherBook, uniqueDbName, withIncome } from '../fixtures/repository';

// SECURITY §61 / TECH_SPEC §5.1: every write is bound to book identity AND
// revision ("ganti buku revision sama"). The binding is mandatory: a caller that
// omits it (an untyped caller) is refused, never downgraded to revision-only CAS.

async function state(repo: Repository) {
  return { active: unwrap(await repo.load()), snapshots: unwrap(await repo.listSnapshots()) };
}

/** Options as an untyped (JavaScript) caller might send them, without the book binding. */
const unboundReplace = { trigger: 'restore' } as unknown as ReplaceOptions;
const unboundRestore = {} as unknown as RestoreSnapshotOptions;

describe.each(IMPLEMENTATIONS)('$name repository: mandatory book binding', ({ create }) => {
  test('commit: same revision, different book is STALE_REVISION', async () => {
    const repo = await create('bind-commit');
    unwrap(await repo.commit(null, makeBook()));
    const before = await state(repo);
    expect(await repo.commit(1, atRevision(otherBook(), 1))).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await state(repo)).toEqual(before);
  });

  test('replace: same revision, different book is STALE_REVISION', async () => {
    const repo = await create('bind-replace');
    unwrap(await repo.commit(null, makeBook()));
    const before = await state(repo);
    const result = await repo.replace(1, otherBook(), { expectedBookId: OTHER_BOOK_ID, trigger: 'restore' });
    expect(result).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await state(repo)).toEqual(before);
  });

  test('replace without a book binding is refused and changes nothing', async () => {
    const repo = await create('unbound-replace');
    unwrap(await repo.commit(null, makeBook()));
    const before = await state(repo);
    const result = await repo.replace(1, otherBook(), unboundReplace);
    expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { expectedBookId: expect.any(String) as string } } });
    expect(await state(repo)).toEqual(before);
  });

  test('replace with expectedBookId null succeeds on an empty store', async () => {
    const repo = await create('bind-null-empty');
    const result = await repo.replace(null, otherBook(), { expectedBookId: null, trigger: 'restore' });
    expect(result).toEqual({ ok: true, value: atRevision(otherBook(), 1) });
  });

  test('replace with expectedBookId null is STALE_REVISION on a non-empty store', async () => {
    const repo = await create('bind-null-full');
    unwrap(await repo.commit(null, makeBook()));
    const before = await state(repo);
    expect(await repo.replace(1, otherBook(), { expectedBookId: null, trigger: 'restore' }))
      .toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await state(repo)).toEqual(before);
  });

  test('restoreSnapshot: same revision, different book is STALE_REVISION', async () => {
    const repo = await create('bind-restore');
    unwrap(await repo.commit(null, makeBook()));
    unwrap(await repo.replace(1, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' }));
    const before = await state(repo);
    const id = before.snapshots[0]?.id ?? '';
    expect(await repo.restoreSnapshot(id, 2, { expectedBookId: BOOK_ID })).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await state(repo)).toEqual(before);
  });

  test('restoreSnapshot without a book binding is refused and changes nothing', async () => {
    const repo = await create('unbound-restore');
    unwrap(await repo.commit(null, makeBook()));
    unwrap(await repo.replace(1, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' }));
    const before = await state(repo);
    const id = before.snapshots[0]?.id ?? '';
    const result = await repo.restoreSnapshot(id, 2, unboundRestore);
    expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { expectedBookId: expect.any(String) as string } } });
    expect(await state(repo)).toEqual(before);
  });
});

const noEvents: ConnectionEvents = { blocked: () => undefined, blocking: () => undefined, terminated: () => undefined };

describe('indexeddb repository: same revision after a reset', () => {
  test('a preview captured before the store was reset cannot write over the new book at the same revision', async () => {
    const name = uniqueDbName('reset-same-revision');
    const tabA = await createIndexedRepository(name);
    unwrap(await tabA.commit(null, makeBook()));
    unwrap(await tabA.replace(1, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' }));
    // Preview captured in tab A: { bookId: OTHER_BOOK_ID, revision: 2 }. The store is then reset elsewhere.
    const raw = await openBookDatabase(name, noEvents);
    await raw.clear('datasets');
    raw.close();
    const tabB = await createIndexedRepository(name);
    const created = unwrap(await tabB.commit(null, makeBook()));
    unwrap(await tabB.commit(1, withIncome(created, 2, 200_000)));
    const before = await state(tabB);
    expect(before.active?.revision).toBe(2);
    const snapshotId = before.snapshots[0]?.id ?? '';
    expect(await tabA.replace(2, otherBook(), { expectedBookId: OTHER_BOOK_ID, trigger: 'restore' }))
      .toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await tabA.restoreSnapshot(snapshotId, 2, { expectedBookId: OTHER_BOOK_ID }))
      .toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await tabA.commit(2, atRevision(otherBook(), 2))).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await state(tabB)).toEqual(before);
  });
});
