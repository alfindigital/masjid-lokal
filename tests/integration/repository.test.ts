import 'fake-indexeddb/auto';
import { describe, expect, test } from 'vitest';
import { serializedByteLength } from '../../src/domain/capacity';
import { BACKUP_MAX_BYTES } from '../../src/domain/limits';
import type { Dataset } from '../../src/domain/model';
import { isTrustedDataset } from '../../src/domain/trusted';
import { createIndexedRepository } from '../../src/storage/indexed-db';
import { makeBook, unwrap } from '../fixtures/book';
import { WIDE_NOTE, bulkBook } from '../fixtures/bulk';
import { IMPLEMENTATIONS, atRevision, otherBook, uniqueDbName, withExpense, withIncome } from '../fixtures/repository';

// TECH_SPEC §3.1 commit and §5 revision check: the compare-and-swap runs inside
// one readwrite transaction, so a stale tab can never overwrite a newer book.
// Each test opens a fresh database (unique name) or a fresh memory repository.

describe.each(IMPLEMENTATIONS)('$name repository: create and load', ({ create }) => {
  test('an empty store loads as null', async () => {
    const repo = await create('empty');
    expect(await repo.load()).toEqual({ ok: true, value: null });
  });

  test('creating a book persists revision 1 from input revision 0', async () => {
    const repo = await create('create');
    const created = await repo.commit(null, makeBook());
    expect(created).toEqual({ ok: true, value: atRevision(makeBook(), 1) });
    expect(await repo.load()).toEqual({ ok: true, value: atRevision(makeBook(), 1) });
  });

  test('create is refused when a book already exists (no silent overwrite)', async () => {
    const repo = await create('create-twice');
    unwrap(await repo.commit(null, makeBook()));
    const second = await repo.commit(null, atRevision(otherBook(), 0));
    expect(second).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await repo.load()).toEqual({ ok: true, value: atRevision(makeBook(), 1) });
  });

  test('commit with an expected revision on an empty store is stale', async () => {
    const repo = await create('expect-on-empty');
    const result = await repo.commit(1, atRevision(makeBook(), 1));
    expect(result).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await repo.load()).toEqual({ ok: true, value: null });
  });
});

describe.each(IMPLEMENTATIONS)('$name repository: compare-and-swap', ({ create }) => {
  test('one stale writer cannot overwrite the newer book (concurrent, different payloads)', async () => {
    const repo = await create('revision');
    const base = unwrap(await repo.commit(null, makeBook()));
    const income = withIncome(base, 2, 200_000);
    const expense = withExpense(base, 3, 50_000);
    const results = await Promise.all([repo.commit(1, income), repo.commit(1, expense)]);
    const winners = results.filter((result) => result.ok);
    expect(winners).toHaveLength(1);
    expect(results.find((result) => !result.ok)).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    const winner = results[0].ok ? income : expense;
    expect(await repo.load()).toEqual({ ok: true, value: atRevision(winner, 2) });
  });

  test('a writer holding an old revision is refused after another write landed', async () => {
    const repo = await create('sequential');
    const base = unwrap(await repo.commit(null, makeBook()));
    unwrap(await repo.commit(1, withIncome(base, 2, 200_000)));
    const stale = await repo.commit(1, withExpense(base, 3, 50_000));
    expect(stale).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await repo.load()).toEqual({ ok: true, value: atRevision(withIncome(base, 2, 200_000), 2) });
  });

  test('each successful commit increments the persisted revision by one', async () => {
    const repo = await create('increment');
    const first = unwrap(await repo.commit(null, makeBook()));
    const second = unwrap(await repo.commit(1, withIncome(first, 2, 200_000)));
    const third = unwrap(await repo.commit(2, withExpense(second, 3, 50_000)));
    expect([first.revision, second.revision, third.revision]).toEqual([1, 2, 3]);
  });

  test('a different book at the same revision is stale for commit (book identity is part of the CAS)', async () => {
    const repo = await create('other-book');
    unwrap(await repo.commit(null, makeBook()));
    const result = await repo.commit(1, atRevision(otherBook(), 1));
    expect(result).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await repo.load()).toEqual({ ok: true, value: atRevision(makeBook(), 1) });
  });

  test('a candidate whose revision differs from the expected revision is refused', async () => {
    const repo = await create('candidate-revision');
    const base = unwrap(await repo.commit(null, makeBook()));
    const result = await repo.commit(1, { ...withIncome(base, 2, 200_000), revision: 0 });
    expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { revision: expect.any(String) as string } } });
    expect(await repo.load()).toEqual({ ok: true, value: base });
  });
});

describe.each(IMPLEMENTATIONS)('$name repository: validate before write', ({ create }) => {
  test('an invalid dataset is refused and nothing is stored', async () => {
    const repo = await create('invalid');
    const broken: Dataset = { ...makeBook(), funds: [] };
    const result = await repo.commit(null, broken);
    expect(result.ok).toBe(false);
    expect(await repo.load()).toEqual({ ok: true, value: null });
  });

  test('an invalid commit leaves the stored book unchanged', async () => {
    const repo = await create('invalid-commit');
    const base = unwrap(await repo.commit(null, makeBook()));
    const broken: Dataset = { ...base, book: { ...base.book, name: '' } };
    expect((await repo.commit(1, broken)).ok).toBe(false);
    expect(await repo.load()).toEqual({ ok: true, value: base });
  });

  test('a dataset over the 20 MiB backup budget is refused with LIMIT_EXCEEDED', async () => {
    const repo = await create('too-big');
    const big = bulkBook(9_100, WIDE_NOTE);
    expect(serializedByteLength(big)).toBeGreaterThan(BACKUP_MAX_BYTES);
    const result = await repo.commit(null, big);
    expect(result).toMatchObject({ ok: false, error: { code: 'LIMIT_EXCEEDED' } });
    expect(await repo.load()).toEqual({ ok: true, value: null });
  }, 60_000);
});

describe.each(IMPLEMENTATIONS)('$name repository: values are immutable (F2)', ({ create }) => {
  test('a committed domain dataset is frozen: mutating it afterwards throws and the stored book is unchanged', async () => {
    const repo = await create('input-frozen');
    const input = makeBook();
    unwrap(await repo.commit(null, input));
    expect(() => { input.book.name = 'Diubah setelah simpan'; }).toThrow(TypeError);
    expect(() => { input.entries.length = 0; }).toThrow(TypeError);
    expect(await repo.load()).toEqual({ ok: true, value: atRevision(makeBook(), 1) });
  });

  test('an unbranded input is copied while validated: mutating it afterwards does not change the stored book', async () => {
    const repo = await create('input-copy');
    const input = structuredClone(makeBook());
    unwrap(await repo.commit(null, input));
    input.book.name = 'Diubah setelah simpan';
    input.entries.length = 0;
    expect(await repo.load()).toEqual({ ok: true, value: atRevision(makeBook(), 1) });
  });

  test('returned and loaded datasets are deep-frozen and trusted: mutation throws, the stored book is unchanged', async () => {
    const repo = await create('output-frozen');
    const returned = unwrap(await repo.commit(null, makeBook()));
    expect(isTrustedDataset(returned)).toBe(true);
    expect(() => { returned.book.name = 'Diubah'; }).toThrow(TypeError);
    const loaded = unwrap(await repo.load());
    if (loaded === null) throw new Error('expected a book');
    expect(isTrustedDataset(loaded)).toBe(true);
    expect(() => { loaded.entries.length = 0; }).toThrow(TypeError);
    expect(() => { (loaded.entries[0]?.postings[0] as { amount: number }).amount = 1; }).toThrow(TypeError);
    expect(await repo.load()).toEqual({ ok: true, value: atRevision(makeBook(), 1) });
  });

  test('an invalid unbranded dataset is refused (a structuredClone of a valid book with a deep defect)', async () => {
    const repo = await create('unbranded-invalid');
    const base = unwrap(await repo.commit(null, makeBook()));
    const forged = structuredClone(withIncome(base, 2, 200_000));
    const income = forged.entries.at(-1);
    if (income?.postings[0] === undefined) throw new Error('fixture');
    income.postings[0].amount = -200_000;
    expect(await repo.commit(1, forged)).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(await repo.replace(1, forged, { expectedBookId: base.book.id, trigger: 'import' })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(await repo.load()).toEqual({ ok: true, value: base });
  });
});

describe('indexeddb repository: persistence', () => {
  test('a second connection to the same database sees the committed book', async () => {
    const name = uniqueDbName('reopen');
    const first = await createIndexedRepository(name);
    unwrap(await first.commit(null, makeBook()));
    const second = await createIndexedRepository(name);
    expect(await second.load()).toEqual({ ok: true, value: atRevision(makeBook(), 1) });
  });

  test('two connections (two tabs) with the same revision: only one commit lands', async () => {
    const name = uniqueDbName('two-tabs');
    const tabA = await createIndexedRepository(name);
    const base = unwrap(await tabA.commit(null, makeBook()));
    const tabB = await createIndexedRepository(name);
    const income = withIncome(base, 2, 200_000);
    const expense = withExpense(base, 3, 50_000);
    const results = await Promise.all([tabA.commit(1, income), tabB.commit(1, expense)]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    const winner = results[0].ok ? income : expense;
    expect(await tabA.load()).toEqual({ ok: true, value: atRevision(winner, 2) });
    expect(await tabB.load()).toEqual({ ok: true, value: atRevision(winner, 2) });
  });

  test('distinct test databases never share a book', async () => {
    const a = await createIndexedRepository(uniqueDbName('isolated'));
    const b = await createIndexedRepository(uniqueDbName('isolated'));
    unwrap(await a.commit(null, makeBook()));
    expect(await b.load()).toEqual({ ok: true, value: null });
  });
});
