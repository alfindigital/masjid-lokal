import { describe, expect, test } from 'vitest';
import { suggestFromHistory } from '../../src/client/features/ledger/history-suggest';
import type { EntryDto } from '../../src/shared/contracts';

function makeEntry(overrides: Partial<EntryDto> & Pick<EntryDto, 'id'>): EntryDto {
  return {
    commandId: `cmd-${overrides.id}`,
    kind: 'income',
    date: '2026-10-16',
    categoryId: 'cat-1',
    publicNote: 'Kotak Jumat',
    privateNote: '',
    postings: [{ fundId: 'fund-1', accountId: 'acc-1', amount: 100_000 }],
    reversalOf: null,
    replacesId: null,
    adjustmentOf: null,
    reason: null,
    donorName: '',
    createdByUserId: 'user-1',
    createdAt: '2026-10-16T10:00:00.000Z',
    ...overrides,
  };
}

describe('suggestFromHistory', () => {
  test('ranks matching publicNote by frequency and uses latest categoryId, fundId, and accountId', () => {
    const entries: EntryDto[] = [
      makeEntry({
        id: 'e1',
        date: '2026-10-02',
        createdAt: '2026-10-02T12:00:00.000Z',
        publicNote: 'Kotak Jumat',
        categoryId: 'cat-old',
        postings: [{ fundId: 'fund-old', accountId: 'acc-old', amount: 150_000 }],
      }),
      makeEntry({
        id: 'e2',
        date: '2026-10-09',
        createdAt: '2026-10-09T12:00:00.000Z',
        publicNote: '  kotak jumat ',
        categoryId: 'cat-mid',
        postings: [{ fundId: 'fund-mid', accountId: 'acc-mid', amount: 200_000 }],
      }),
      makeEntry({
        id: 'e3',
        date: '2026-10-16',
        createdAt: '2026-10-16T13:00:00.000Z',
        publicNote: 'Kotak Jumat',
        categoryId: 'cat-latest',
        postings: [{ fundId: 'fund-latest', accountId: 'acc-latest', amount: 300_000 }],
      }),
      makeEntry({
        id: 'e4',
        date: '2026-10-17',
        createdAt: '2026-10-17T09:00:00.000Z',
        publicNote: 'Kotak Infaq Pembangunan',
        categoryId: 'cat-pembangunan',
        postings: [{ fundId: 'fund-pembangunan', accountId: 'acc-bank', amount: 500_000 }],
      }),
    ];

    const result = suggestFromHistory('kotak', entries, 'income');

    expect(result).toEqual([
      {
        publicNote: 'Kotak Jumat',
        categoryId: 'cat-latest',
        fundId: 'fund-latest',
        accountId: 'acc-latest',
        count: 3,
        lastDate: '2026-10-16',
      },
      {
        publicNote: 'Kotak Infaq Pembangunan',
        categoryId: 'cat-pembangunan',
        fundId: 'fund-pembangunan',
        accountId: 'acc-bank',
        count: 1,
        lastDate: '2026-10-17',
      },
    ]);
  });

  test('picks latest entry by date and createdAt even when entries are already newest-first', () => {
    const entriesNewestFirst: EntryDto[] = [
      makeEntry({
        id: 'newer',
        date: '2026-10-16',
        createdAt: '2026-10-16T14:00:00.000Z',
        publicNote: 'Kotak Jumat',
        categoryId: 'cat-new',
        postings: [{ fundId: 'fund-new', accountId: 'acc-new', amount: 250_000 }],
      }),
      makeEntry({
        id: 'older',
        date: '2026-10-09',
        createdAt: '2026-10-09T12:00:00.000Z',
        publicNote: 'Kotak Jumat',
        categoryId: 'cat-old',
        postings: [{ fundId: 'fund-old', accountId: 'acc-old', amount: 100_000 }],
      }),
    ];

    const result = suggestFromHistory('Kotak', entriesNewestFirst, 'income');

    expect(result).toHaveLength(1);
    expect(result[0]?.categoryId).toBe('cat-new');
    expect(result[0]?.fundId).toBe('fund-new');
    expect(result[0]?.accountId).toBe('acc-new');
  });

  test('excludes reversed entries and entries of different kinds or empty notes', () => {
    const entries: EntryDto[] = [
      makeEntry({
        id: 'reversed-orig',
        kind: 'income',
        date: '2026-10-17',
        publicNote: 'Kotak Khusus Dibatalkan',
        categoryId: 'cat-bad',
        postings: [{ fundId: 'fund-bad', accountId: 'acc-bad', amount: 900_000 }],
      }),
      makeEntry({
        id: 'rev-1',
        kind: 'reversal',
        date: '2026-10-17',
        categoryId: null,
        publicNote: '',
        reversalOf: 'reversed-orig',
        reason: 'Salah catat',
        postings: [{ fundId: 'fund-bad', accountId: 'acc-bad', amount: -900_000 }],
      }),
      makeEntry({
        id: 'exp-1',
        kind: 'expense',
        publicNote: 'Beli kotak amal baru',
        categoryId: 'cat-exp',
        postings: [{ fundId: 'fund-1', accountId: 'acc-1', amount: -250_000 }],
      }),
      makeEntry({
        id: 'tr-1',
        kind: 'transfer',
        categoryId: null,
        publicNote: 'Setor kotak ke bank',
        reason: 'Setoran mingguan',
        postings: [
          { fundId: 'fund-1', accountId: 'acc-1', amount: -100_000 },
          { fundId: 'fund-1', accountId: 'acc-2', amount: 100_000 },
        ],
      }),
      makeEntry({
        id: 'empty-note',
        kind: 'income',
        publicNote: '   ',
      }),
      makeEntry({
        id: 'valid-kotak',
        kind: 'income',
        date: '2026-10-15',
        publicNote: 'Kotak Subuh',
        categoryId: 'cat-subuh',
        postings: [{ fundId: 'fund-subuh', accountId: 'acc-subuh', amount: 80_000 }],
      }),
    ];

    expect(suggestFromHistory('kotak', entries, 'income')).toEqual([
      {
        publicNote: 'Kotak Subuh',
        categoryId: 'cat-subuh',
        fundId: 'fund-subuh',
        accountId: 'acc-subuh',
        count: 1,
        lastDate: '2026-10-15',
      },
    ]);

    expect(suggestFromHistory('kotak', entries, 'expense')).toEqual([
      {
        publicNote: 'Beli kotak amal baru',
        categoryId: 'cat-exp',
        fundId: 'fund-1',
        accountId: 'acc-1',
        count: 1,
        lastDate: '2026-10-16',
      },
    ]);
  });

  test('returns empty array for empty query and caps results cleanly', () => {
    const entries: EntryDto[] = Array.from({ length: 7 }, (_, index) =>
      makeEntry({
        id: `k-${String(index)}`,
        date: `2026-10-1${String(index + 1)}`,
        publicNote: `Infak Program ${String(index + 1)}`,
      }),
    );

    expect(suggestFromHistory('', entries, 'income')).toEqual([]);
    expect(suggestFromHistory('   ', entries, 'income')).toEqual([]);
    expect(suggestFromHistory('tidak cocok', entries, 'income')).toEqual([]);

    const top = suggestFromHistory('infak', entries, 'income');
    expect(top).toHaveLength(5);
    expect(top[0]?.publicNote).toBe('Infak Program 7');
    expect(top[4]?.publicNote).toBe('Infak Program 3');
  });
});
