import { describe, expect, test } from 'vitest';
import { basisOf, createApplication, draftNewBook, type NewBookIds } from '../../src/app/application';
import { fail } from '../../src/domain/errors';
import type { Dataset, PostInput, TransferInput } from '../../src/domain/model';
import { createMemoryRepository } from '../../src/storage/memory';
import type { Repository } from '../../src/storage/repository';
import {
  BOOK_ID, CASH_ID, OPENING_ID, OPERATIONAL_ID, cashInput, goldenTransfer, makeBook, opCash, openingAdjustment, testUuid, unwrap,
} from '../fixtures/book';

// Application facade (TECH_SPEC §3, §3.3, §5.1): the UI calls only this. It
// keeps the identity (bookId/revision) a form or preview was built from,
// never reloads to write an old candidate on a newer revision, and does not
// commit an unchanged idempotent command again.

interface Spy extends Repository {
  commits: number;
  failNext: boolean;
}

/** Memory repository that counts commits and can fail the next one like a full disk. */
function spyRepository(inner: Repository = createMemoryRepository()): Spy {
  const spy: Spy = {
    commits: 0,
    failNext: false,
    load: () => inner.load(),
    commit: (expected, next) => {
      spy.commits += 1;
      if (spy.failNext) {
        spy.failNext = false;
        return Promise.resolve(fail('STORAGE_FAILED', 'Ruang penyimpanan browser penuh.', { storage: 'quota' }));
      }
      return inner.commit(expected, next);
    },
    replace: (expected, next, options) => inner.replace(expected, next, options),
    listSnapshots: () => inner.listSnapshots(),
    readSnapshot: (id) => inner.readSnapshot(id),
    restoreSnapshot: (id, expected, options) => inner.restoreSnapshot(id, expected, options),
    clearActive: (expected, options) => inner.clearActive(expected, options),
    exportActiveRaw: () => inner.exportActiveRaw(),
    recoverCorrupt: (choice) => inner.recoverCorrupt(choice),
    loadPreference: (key) => inner.loadPreference(key),
    savePreference: (key, value) => inner.savePreference(key, value),
  };
  return spy;
}

const income = (n = 2, amount = 200000): PostInput => cashInput('income', n, '2026-10-17', opCash(amount));

async function withBook(repo: Repository = spyRepository()) {
  const app = createApplication(repo);
  await app.load();
  const book = unwrap(await app.createBook(makeBook()));
  return { app, book, repo };
}

describe('load and createBook (FR-01)', () => {
  test('load on an empty store returns null', async () => {
    const app = createApplication(spyRepository());
    expect(await app.load()).toEqual({ ok: true, value: null });
  });

  test('createBook persists revision 1 and a new facade on the same store loads it', async () => {
    const repo = spyRepository();
    const { book } = await withBook(repo);
    expect(book.revision).toBe(1);
    const reopened = unwrap(await createApplication(repo).load());
    expect(reopened?.book.id).toBe(BOOK_ID);
  });

  test('a repeated createBook with the same book does not commit again', async () => {
    const repo = spyRepository();
    const { app } = await withBook(repo);
    const again = unwrap(await app.createBook(makeBook()));
    expect(again.revision).toBe(1);
    expect(repo.commits).toBe(1);
  });

  test('createBook when another book is already stored is STALE_REVISION', async () => {
    const repo = spyRepository();
    await withBook(repo);
    const other = createApplication(repo);
    const data = makeBook();
    const result = await other.createBook({ ...data, book: { ...data.book, id: testUuid(0x0aa) } });
    expect(result).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
  });
});

describe('post (FR-02)', () => {
  test('a valid income is committed with the next revision', async () => {
    const { app, book } = await withBook();
    const saved = unwrap(await app.post(income(), basisOf(book)));
    expect(saved.revision).toBe(2);
    expect(saved.entries.at(-1)?.kind).toBe('income');
  });

  test('an identical retry after success does not commit again', async () => {
    const repo = spyRepository();
    const { app, book } = await withBook(repo);
    const first = unwrap(await app.post(income(), basisOf(book)));
    const second = unwrap(await app.post(income(), basisOf(book)));
    expect(second).toEqual(first);
    expect(repo.commits).toBe(2);
  });

  test('a concurrent double submit commits once and stores one entry', async () => {
    const repo = spyRepository();
    const { app, book } = await withBook(repo);
    const [a, b] = await Promise.all([app.post(income(), basisOf(book)), app.post(income(), basisOf(book))]);
    expect(a.ok && b.ok).toBe(true);
    expect(repo.commits).toBe(2);
    const stored = unwrap(await repo.load());
    expect(stored?.entries.filter((entry) => entry.kind === 'income')).toHaveLength(1);
  });

  test('a domain validation error is returned without a commit', async () => {
    const repo = spyRepository();
    const { app, book } = await withBook(repo);
    const result = await app.post({ ...income(), date: '2026-09-30' }, basisOf(book));
    expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { date: expect.any(String) as string } } });
    expect(repo.commits).toBe(1);
  });

  test('a transfer without a reason is rejected at runtime without a commit (A05)', async () => {
    const repo = spyRepository();
    const { app, book } = await withBook(repo);
    const withoutReason: Partial<TransferInput> = { ...(goldenTransfer() as TransferInput) };
    delete withoutReason.reason;
    const result = await app.post(withoutReason as PostInput, basisOf(book));
    expect(result.ok).toBe(false);
    expect(repo.commits).toBe(1);
  });

  test('a blank transfer reason is rejected on field reason (A05)', async () => {
    const { app, book } = await withBook();
    const result = await app.post({ ...(goldenTransfer() as TransferInput), reason: '   ' }, basisOf(book));
    expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { reason: expect.any(String) as string } } });
  });
});

describe('stale revision (TECH_SPEC §5, §5.1, FR-12)', () => {
  test('a second tab with an old revision gets STALE_REVISION and the newer book stays', async () => {
    const repo = spyRepository();
    const { app: tabA, book } = await withBook(repo);
    const tabB = createApplication(repo);
    const seen = unwrap(await tabB.load());
    if (seen === null) throw new Error('book expected');
    const fromA = unwrap(await tabA.post(income(2), basisOf(book)));
    const fromB = await tabB.post(income(3, 50000), basisOf(seen));
    expect(fromB).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(unwrap(await repo.load())).toEqual(fromA);
  });

  test('a basis older than the current book is STALE_REVISION without a commit', async () => {
    const repo = spyRepository();
    const { app, book } = await withBook(repo);
    unwrap(await app.post(income(2), basisOf(book)));
    const result = await app.post(income(3, 50000), basisOf(book));
    expect(result).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(repo.commits).toBe(2);
  });

  test('a basis for another book is STALE_REVISION', async () => {
    const repo = spyRepository();
    const { app, book } = await withBook(repo);
    const result = await app.post(income(), { bookId: testUuid(0x0aa), revision: book.revision });
    expect(result).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(repo.commits).toBe(1);
  });

  test('after STALE_REVISION the facade does not reload by itself', async () => {
    const repo = spyRepository();
    const { app: tabA, book } = await withBook(repo);
    const tabB = createApplication(repo);
    const seen = unwrap(await tabB.load());
    if (seen === null) throw new Error('book expected');
    unwrap(await tabA.post(income(2), basisOf(book)));
    await tabB.post(income(3, 50000), basisOf(seen));
    const retry = await tabB.post(income(3, 50000), basisOf(seen));
    expect(retry).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    const reloaded = unwrap(await tabB.load());
    if (reloaded === null) throw new Error('book expected');
    expect(unwrap(await tabB.post(income(3, 50000), basisOf(reloaded))).revision).toBe(3);
  });
});

describe('storage failure (TECH_SPEC §3.3)', () => {
  test('STORAGE_FAILED is returned and the facade keeps the old book', async () => {
    const repo = spyRepository();
    const { app, book } = await withBook(repo);
    repo.failNext = true;
    const result = await app.post(income(), basisOf(book));
    expect(result).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED' } });
    expect(unwrap(await repo.load())?.revision).toBe(1);
    const retried = unwrap(await app.post(income(), basisOf(book)));
    expect(retried.revision).toBe(2);
    expect(retried.entries.filter((entry) => entry.kind === 'income')).toHaveLength(1);
  });

  test('a repository that rejects becomes STORAGE_FAILED, never a thrown error', async () => {
    const repo = spyRepository();
    const { app, book } = await withBook(repo);
    repo.commit = () => Promise.reject(new Error('disk gone'));
    const result = await app.post(income(), basisOf(book));
    expect(result).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED' } });
    expect(JSON.stringify(result)).not.toContain('disk gone');
  });
});

describe('correct, adjustOpening, postOpening and masters', () => {
  test('correct commits reversal and replacement together (FR-04)', async () => {
    const { app, book } = await withBook();
    const posted = unwrap(await app.post(income(), basisOf(book)));
    const corrected = unwrap(await app.correct({
      commandId: testUuid(0x260), targetId: testUuid(0x102), reason: 'salah hitung', reversalId: testUuid(0x160),
      at: '2026-10-20T01:00:00.000Z', replacement: { ...income(7, 150000), createdAt: '2026-10-20T01:00:00.000Z' },
    }, basisOf(posted)));
    expect(corrected.entries.slice(-2).map((entry) => entry.kind)).toEqual(['reversal', 'income']);
    expect(corrected.revision).toBe(3);
  });

  test('adjustOpening appends an adjustment, not an income (A02)', async () => {
    const { app, book } = await withBook();
    const adjusted = unwrap(await app.adjustOpening(openingAdjustment(1_200_000), basisOf(book)));
    expect(adjusted.entries.at(-1)).toMatchObject({ kind: 'adjustment', adjustmentOf: OPENING_ID, postings: [{ amount: 200000 }] });
  });

  test('postOpening adds the opening of another cell', async () => {
    const { app, book } = await withBook();
    const bank = book.accounts.find((account) => account.name === 'Bank');
    if (bank === undefined) throw new Error('bank expected');
    const saved = unwrap(await app.postOpening({
      id: testUuid(0x170), commandId: testUuid(0x270), fundId: OPERATIONAL_ID, accountId: bank.id, amount: 500000, createdAt: '2026-10-02T00:00:00.000Z',
    }, basisOf(book)));
    expect(saved.entries.at(-1)).toMatchObject({ kind: 'opening', postings: [{ accountId: bank.id, amount: 500000 }] });
  });

  test('addMaster and archiveMaster are committed', async () => {
    const { app, book } = await withBook();
    const added = unwrap(await app.addMaster({ collection: 'categories', id: testUuid(0x060), name: 'Infak', kind: 'income', commandId: testUuid(0x261), at: '2026-10-05T00:00:00.000Z' }, basisOf(book)));
    const donation = added.categories.find((category) => category.name === 'Donasi');
    if (donation === undefined) throw new Error('donation expected');
    const archived = unwrap(await app.archiveMaster({
      collection: 'categories', masterId: donation.id, id: testUuid(0x180), commandId: testUuid(0x280), at: '2026-10-05T00:00:00.000Z',
    }, basisOf(added)));
    expect(archived.categories.find((category) => category.id === donation.id)?.archived).toBe(true);
    expect(archived.revision).toBe(3);
  });

  test('a command before any book is loaded is STALE_REVISION', async () => {
    const app = createApplication(spyRepository());
    await app.load();
    const result = await app.post(income(), { bookId: BOOK_ID, revision: 1 });
    expect(result).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
  });
});

describe('draftNewBook (FR-01 defaults)', () => {
  const ids: NewBookIds = {
    bookId: testUuid(0x0b1), commandId: testUuid(0x2b1), fundId: testUuid(0x0b2), cashId: testUuid(0x0b3), bankId: testUuid(0x0b4),
    donationId: testUuid(0x0b5), maintenanceId: testUuid(0x0b6), openingId: testUuid(0x1b1), openingCommandId: testUuid(0x2b2),
    createdAt: '2026-10-23T05:00:00.000Z',
  };
  const form = { name: ' Masjid Uji ', startDate: '2026-10-01', timeZone: 'Asia/Jakarta' as const, openingAmount: 1_000_000 };

  function names(data: Dataset) {
    return {
      funds: data.funds.map((item) => item.name),
      accounts: data.accounts.map((item) => item.name),
      categories: data.categories.map((item) => `${item.kind}:${item.name}`),
    };
  }

  test('creates the default masters and an opening on operational cash', () => {
    const data = unwrap(draftNewBook(form, ids));
    expect(data.book).toMatchObject({ id: ids.bookId, name: 'Masjid Uji', startDate: '2026-10-01', timeZone: 'Asia/Jakarta', currency: 'IDR' });
    expect(names(data)).toEqual({ funds: ['Operasional'], accounts: ['Kas', 'Bank'], categories: ['income:Donasi', 'expense:Pemeliharaan'] });
    expect(data.entries).toEqual([expect.objectContaining({ kind: 'opening', date: '2026-10-01', postings: [{ fundId: ids.fundId, accountId: ids.cashId, amount: 1_000_000 }] })]);
    expect(data.revision).toBe(0);
  });

  test('a zero opening is valid', () => {
    expect(unwrap(draftNewBook({ ...form, openingAmount: 0 }, ids)).entries[0]?.postings[0]?.amount).toBe(0);
  });

  test('a negative opening is valid', () => {
    expect(unwrap(draftNewBook({ ...form, openingAmount: -50000 }, ids)).entries[0]?.postings[0]?.amount).toBe(-50000);
  });

  test('an empty name is rejected on field name', () => {
    expect(draftNewBook({ ...form, name: '  ' }, ids)).toMatchObject({ ok: false, error: { fields: { name: expect.any(String) as string } } });
  });

  test('an impossible start date is rejected on field startDate', () => {
    expect(draftNewBook({ ...form, startDate: '2026-02-30' }, ids)).toMatchObject({ ok: false, error: { fields: { startDate: expect.any(String) as string } } });
  });

  test('opening cell uses operational fund and cash account ids', () => {
    const data = unwrap(draftNewBook(form, ids));
    expect(data.entries[0]?.postings[0]).toMatchObject({ fundId: ids.fundId, accountId: ids.cashId });
    expect(CASH_ID).not.toBe(ids.cashId);
  });
});
