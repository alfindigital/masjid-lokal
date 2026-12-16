import { beforeEach, describe, expect, test, vi } from 'vitest';
import { createApplication, type Basis } from '../../src/app/application';
import * as adjustments from '../../src/domain/adjustments';
import * as commands from '../../src/domain/commands';
import * as masters from '../../src/domain/masters';
import { createMemoryRepository } from '../../src/storage/memory';
import { BOOK_ID, DONATION_ID, cashInput, goldenCorrection, goldenExpense, makeBook, opCash, openingAdjustment, testUuid, unwrap } from '../fixtures/book';

// Minor 5 (final fix wave): a write checks the idempotent retry, then the basis,
// and only then runs the domain command. A stale basis is refused without
// building (and validating) a candidate on the newer book.

vi.mock('../../src/domain/commands', async (importOriginal) => {
  const original = await importOriginal<typeof commands>();
  return { ...original, postEntry: vi.fn(original.postEntry), correctEntry: vi.fn(original.correctEntry), postOpening: vi.fn(original.postOpening) };
});
vi.mock('../../src/domain/adjustments', async (importOriginal) => {
  const original = await importOriginal<typeof adjustments>();
  return { ...original, adjustOpening: vi.fn(original.adjustOpening) };
});
vi.mock('../../src/domain/masters', async (importOriginal) => {
  const original = await importOriginal<typeof masters>();
  return { ...original, addMaster: vi.fn(original.addMaster), archiveMaster: vi.fn(original.archiveMaster) };
});

const STALE: Basis = { bookId: BOOK_ID, revision: 99 };

async function openApp() {
  const app = createApplication(createMemoryRepository());
  unwrap(await app.load());
  const book = unwrap(await app.createBook(makeBook()));
  vi.clearAllMocks();
  return { app, book };
}

describe('Application write order: retry → basis → command', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  test('a stale basis returns STALE_REVISION without invoking postEntry', async () => {
    const { app } = await openApp();
    const result = await app.post(cashInput('income', 2, '2026-10-17', opCash(1000)), STALE);
    expect(result).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(commands.postEntry).not.toHaveBeenCalled();
  });

  test('every write command is skipped on a stale basis (another book id too)', async () => {
    const { app, book } = await openApp();
    const otherBook: Basis = { bookId: testUuid(0xabc), revision: book.revision };
    const results = await Promise.all([
      app.correct(goldenCorrection(), STALE),
      app.adjustOpening(openingAdjustment(1_200_000), otherBook),
      app.postOpening({ id: testUuid(0x150), commandId: testUuid(0x250), fundId: testUuid(0x0b1), accountId: testUuid(0x0b2), amount: 1, createdAt: '2026-10-02T00:00:00.000Z' }, STALE),
      app.addMaster({ collection: 'funds', name: 'Zakat', id: testUuid(0x151), commandId: testUuid(0x251), at: '2026-10-02T00:00:00.000Z' }, STALE),
      app.archiveMaster({ collection: 'categories', masterId: DONATION_ID, id: testUuid(0x152), commandId: testUuid(0x252), at: '2026-10-02T00:00:00.000Z' }, otherBook),
    ]);
    for (const result of results) expect(result).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    for (const fn of [commands.correctEntry, commands.postOpening, adjustments.adjustOpening, masters.addMaster, masters.archiveMaster]) {
      expect(fn).not.toHaveBeenCalled();
    }
  });

  test('an idempotent retry still succeeds on a basis made stale by its own first success', async () => {
    const { app, book } = await openApp();
    const input = goldenExpense();
    const first = unwrap(await app.post(input, { bookId: book.book.id, revision: book.revision }));
    const retry = await app.post(input, { bookId: book.book.id, revision: book.revision });
    expect(retry).toEqual({ ok: true, value: first });
  });

  test('a reused command id with different content on a fresh basis is DUPLICATE_COMMAND; on a stale basis STALE_REVISION', async () => {
    const { app, book } = await openApp();
    const input = cashInput('income', 2, '2026-10-17', opCash(1000));
    const first = unwrap(await app.post(input, { bookId: book.book.id, revision: book.revision }));
    const changed = cashInput('income', 2, '2026-10-17', opCash(2000));
    expect(await app.post(changed, { bookId: first.book.id, revision: first.revision })).toMatchObject({ ok: false, error: { code: 'DUPLICATE_COMMAND' } });
    expect(await app.post(changed, STALE)).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
  });

  test('a fresh basis runs the command exactly once', async () => {
    const { app, book } = await openApp();
    unwrap(await app.post(cashInput('income', 2, '2026-10-17', opCash(1000)), { bookId: book.book.id, revision: book.revision }));
    expect(commands.postEntry).toHaveBeenCalledTimes(1);
  });
});
