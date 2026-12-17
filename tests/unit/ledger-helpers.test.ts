import { describe, expect, test } from 'vitest';
import {
  appendThousandZeros,
  categoryCircleClass,
  entryCellsLabel,
  filterEntriesLocally,
  formatLiveAmountText,
  mapApiFieldErrors,
  openingCurrentTotal,
  parseSignedOpeningAmount,
  reversedTargetsMap,
} from '../../src/client/features/ledger/ledger-helpers';
import type { AccountDto, CategoryDto, EntryDto, FundDto } from '../../src/shared/contracts';

const FUNDS: FundDto[] = [
  { id: 'f-ops', name: 'Operasional', isRestricted: false, archived: false, sortOrder: 1 },
  { id: 'f-bld', name: 'Pembangunan', isRestricted: true, archived: false, sortOrder: 2 },
  { id: 'f-old', name: 'Dana Lama', isRestricted: false, archived: true, sortOrder: 3 },
];

const ACCOUNTS: AccountDto[] = [
  { id: 'a-kas', name: 'Kas', archived: false, sortOrder: 1 },
  { id: 'a-bank', name: 'Bank', archived: false, sortOrder: 2 },
];

const CATEGORIES: CategoryDto[] = [
  {
    id: 'c-in',
    name: 'Kotak Jumat',
    kind: 'income',
    icon: 'inbox',
    color: 'emerald',
    archived: false,
    sortOrder: 1,
  },
  {
    id: 'c-exp',
    name: 'Listrik & Air',
    kind: 'expense',
    icon: 'zap',
    color: 'amber',
    archived: false,
    sortOrder: 2,
  },
];

function makeEntry(overrides: Partial<EntryDto> & Pick<EntryDto, 'id'>): EntryDto {
  return {
    commandId: `cmd-${overrides.id}`,
    kind: 'income',
    date: '2026-10-16',
    categoryId: 'c-in',
    publicNote: '',
    privateNote: '',
    postings: [{ fundId: 'f-ops', accountId: 'a-kas', amount: 100_000 }],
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

describe('ledger-helpers', () => {
  test('formats live plain numbers while preserving calculator expressions', () => {
    expect(formatLiveAmountText('1500000')).toBe('1.500.000');
    expect(formatLiveAmountText('50000*8 + 20000*15')).toBe('50000*8 + 20000*15');
    expect(appendThousandZeros('50')).toBe('50.000');
    expect(appendThousandZeros('1.500')).toBe('1.500.000');
    expect(appendThousandZeros('50000*8 + 20')).toBe('50000*8 + 20000');
    expect(appendThousandZeros('')).toBe('');
    expect(appendThousandZeros('0')).toBe('0');
  });

  test('parses opening balance including zero, expressions, and negative flag', () => {
    expect(parseSignedOpeningAmount('0', false)).toEqual({ ok: true, value: 0 });
    expect(parseSignedOpeningAmount('0', true)).toEqual({ ok: true, value: 0 });
    expect(parseSignedOpeningAmount('1.250.000', false)).toEqual({ ok: true, value: 1_250_000 });
    expect(parseSignedOpeningAmount('500.000', true)).toEqual({ ok: true, value: -500_000 });
    expect(parseSignedOpeningAmount('100000 + 50000', false)).toEqual({ ok: true, value: 150_000 });
    expect(parseSignedOpeningAmount('', false).ok).toBe(false);
  });

  test('resolves cell labels, archived markers, opening totals, and reversal maps', () => {
    const opening = makeEntry({
      id: 'open-1',
      kind: 'opening',
      categoryId: null,
      postings: [{ fundId: 'f-old', accountId: 'a-kas', amount: 1_000_000 }],
    });
    const adj1 = makeEntry({
      id: 'adj-1',
      kind: 'adjustment',
      categoryId: null,
      adjustmentOf: 'open-1',
      reason: 'Audit awal',
      postings: [{ fundId: 'f-old', accountId: 'a-kas', amount: 200_000 }],
    });
    const adj2 = makeEntry({
      id: 'adj-2',
      kind: 'adjustment',
      categoryId: null,
      adjustmentOf: 'open-1',
      reason: 'Koreksi kedua',
      postings: [{ fundId: 'f-old', accountId: 'a-kas', amount: -50_000 }],
    });
    const transfer = makeEntry({
      id: 'tr-1',
      kind: 'transfer',
      categoryId: null,
      reason: 'Setor bank',
      postings: [
        { fundId: 'f-ops', accountId: 'a-bank', amount: 300_000 },
        { fundId: 'f-ops', accountId: 'a-kas', amount: -300_000 },
      ],
    });
    const reversal = makeEntry({
      id: 'rev-1',
      kind: 'reversal',
      categoryId: null,
      reversalOf: 'tr-1',
      reason: 'Batal',
      postings: [{ fundId: 'f-ops', accountId: 'a-kas', amount: 300_000 }],
    });

    expect(entryCellsLabel(opening, FUNDS, ACCOUNTS)).toBe('Dana Lama (diarsipkan) / Kas');
    expect(entryCellsLabel(transfer, FUNDS, ACCOUNTS)).toBe(
      'Operasional / Kas \u2192 Operasional / Bank',
    );
    expect(openingCurrentTotal(opening, [opening, adj1, adj2])).toBe(1_150_000);
    expect(reversedTargetsMap([transfer, reversal]).get('tr-1')).toBe('rev-1');
  });

  test('filters entries locally matching query, fund, account, and category', () => {
    const entries: EntryDto[] = [
      makeEntry({
        id: 'e1',
        categoryId: 'c-in',
        publicNote: 'Kotak Jumat Pekan 1',
        donorName: 'Hamba Allah',
        postings: [{ fundId: 'f-ops', accountId: 'a-kas', amount: 200_000 }],
      }),
      makeEntry({
        id: 'e2',
        kind: 'expense',
        categoryId: 'c-exp',
        publicNote: 'Token PLN',
        privateNote: 'Meteran utama',
        postings: [{ fundId: 'f-bld', accountId: 'a-bank', amount: -100_000 }],
      }),
    ];

    expect(
      filterEntriesLocally(
        entries,
        { q: 'kotak', fundId: '', accountId: '', categoryId: '' },
        FUNDS,
        ACCOUNTS,
        CATEGORIES,
      ).map((e) => e.id),
    ).toEqual(['e1']);

    expect(
      filterEntriesLocally(
        entries,
        { q: 'pembangunan', fundId: '', accountId: '', categoryId: '' },
        FUNDS,
        ACCOUNTS,
        CATEGORIES,
      ).map((e) => e.id),
    ).toEqual(['e2']);

    expect(
      filterEntriesLocally(
        entries,
        { q: '', fundId: 'f-bld', accountId: 'a-bank', categoryId: 'c-exp' },
        FUNDS,
        ACCOUNTS,
        CATEGORIES,
      ).map((e) => e.id),
    ).toEqual(['e2']);
  });

  test('sanitizes category circle classes and maps API field error paths', () => {
    expect(categoryCircleClass('emerald')).toBe('cat-emerald');
    expect(categoryCircleClass('unknown-color')).toBe('cat-slate');

    const mapped = mapApiFieldErrors(
      {
        code: 'VALIDATION_ERROR',
        message: 'Data tidak valid.',
        fieldErrors: {
          'replacement.postings[0].amount': 'Nominal tidak valid.',
          'replacement.postings[1].accountId': 'Akun tujuan sama.',
          'replacement.reason': 'Alasan wajib diisi.',
          otherError: 'Kesalahan umum.',
        },
      },
      'replacement.',
    );

    expect(mapped).toEqual({
      fieldErrors: {
        amount: 'Nominal tidak valid.',
        toAccountId: 'Akun tujuan sama.',
        reason: 'Alasan wajib diisi.',
      },
      generalErrors: ['Kesalahan umum.'],
    });
  });
});
