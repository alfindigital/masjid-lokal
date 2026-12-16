import { describe, expect, test, vi } from 'vitest';
import { postEntry } from '../../src/domain/commands';
import { archiveMaster } from '../../src/domain/masters';
import type { Dataset } from '../../src/domain/model';
import {
  LEDGER_PAGE_SIZE, balances, capacityNotice, entryCells, entryWarnings, ledgerRows, ledgerWindowFor, ledgerWindowText, masterName, memoByDataset,
  openingWarnings, previewAdjustment, previewCorrection,
} from '../../src/features/ledger/ledger-view';
import {
  BANK_ID, CASH_ID, DONATION_ID, GOLDEN, OPENING_ID, OPERATIONAL_ID, cashInput, goldenBook, goldenCorrection, goldenIncome,
  makeBook, opCash, openingAdjustment, testUuid, unwrap,
} from '../fixtures/book';

// Ledger view model: every figure comes from the domain (balanceThrough,
// adjustOpening, correctEntry, capacityStatus); components only render.

describe('balances', () => {
  test('total and per-account balances of the golden book', () => {
    const view = balances(goldenBook());
    expect(view.total).toBe(1_120_000);
    expect(view.accounts).toEqual([
      { id: CASH_ID, name: 'Kas', archived: false, amount: 820_000 },
      { id: BANK_ID, name: 'Bank', archived: false, amount: 300_000 },
    ]);
    expect(view.funds.find((fund) => fund.id === OPERATIONAL_ID)?.amount).toBe(1_120_000);
  });
});

describe('ledgerRows', () => {
  test('lists newest first with correction status and pair links', () => {
    const rows = ledgerRows(goldenBook(), {});
    expect(rows.map((row) => row.kind)).toEqual(['transfer', 'expense', 'reversal', 'expense', 'income', 'opening']);
    const original = rows.find((row) => row.id === GOLDEN.expense);
    expect(original).toMatchObject({ status: 'corrected', pairId: GOLDEN.reversal, correctable: false, amount: -100_000 });
    expect(rows.find((row) => row.id === GOLDEN.reversal)).toMatchObject({ status: 'reversal', pairId: GOLDEN.expense, amount: 100_000 });
    expect(rows.find((row) => row.id === GOLDEN.replacement)).toMatchObject({ status: 'replacement', pairId: GOLDEN.expense, amount: -80_000, correctable: true });
  });

  test('a transfer row shows the moved amount and both cells', () => {
    const row = ledgerRows(goldenBook(), {}).find((item) => item.id === GOLDEN.transfer);
    expect(row).toMatchObject({ amount: 300_000, cells: 'Operasional / Kas → Operasional / Bank', reason: 'setor kas ke bank' });
  });

  test('only the opening can be adjusted', () => {
    const rows = ledgerRows(goldenBook(), {});
    expect(rows.filter((row) => row.openingAdjustable).map((row) => row.id)).toEqual([OPENING_ID]);
  });

  test('filters by account and inclusive date range', () => {
    const rows = ledgerRows(goldenBook(), { accountId: BANK_ID });
    expect(rows.map((row) => row.id)).toEqual([GOLDEN.transfer]);
    expect(ledgerRows(goldenBook(), { from: '2026-10-17', to: '2026-10-17' }).map((row) => row.id)).toEqual([GOLDEN.income]);
  });

  test('an archived category keeps its name in history', () => {
    let data = unwrap(postEntry(makeBook(), goldenIncome()));
    data = { ...data, categories: [...data.categories, { id: testUuid(0x0c1), name: 'Infak', archived: false, kind: 'income' }] };
    data = unwrap(archiveMaster(data, { collection: 'categories', masterId: DONATION_ID, id: testUuid(0x150), commandId: testUuid(0x250), at: '2026-10-18T00:00:00.000Z' }));
    expect(ledgerRows(data, {})[0]?.category).toBe('Donasi (diarsipkan)');
    expect(masterName(data.categories, DONATION_ID)).toBe('Donasi (diarsipkan)');
  });
});

describe('entryWarnings', () => {
  test('a future date asks for confirmation', () => {
    const input = cashInput('income', 2, '2026-10-30', opCash(1000));
    expect(entryWarnings(makeBook(), input, '2026-10-23')).toEqual(['Tanggal 30 Okt 2026 setelah hari ini (23 Okt 2026).']);
  });

  test('a balance going below zero asks for confirmation', () => {
    const input = cashInput('expense', 2, '2026-10-17', opCash(-1_500_000));
    expect(entryWarnings(makeBook(), input, '2026-10-23')).toEqual(['Saldo Operasional / Kas menjadi -Rp500.000.']);
  });

  test('an ordinary entry has no warnings', () => {
    expect(entryWarnings(makeBook(), goldenIncome(), '2026-10-23')).toEqual([]);
  });

  test('an entry dated before the book start has no warnings of its own (the save shows the domain error)', () => {
    expect(entryWarnings(makeBook(), { ...goldenIncome(), date: '2026-09-01' }, '2026-10-23')).toEqual([]);
  });
});

describe('previewCorrection (FR-04)', () => {
  test('shows original, reversal and replacement amounts and the reason', () => {
    let data = makeBook();
    for (const input of [goldenIncome(), cashInput('expense', 3, '2026-10-18', opCash(-100000))]) data = unwrap(postEntry(data, input));
    const preview = unwrap(previewCorrection(data, goldenCorrection()));
    expect(preview).toMatchObject({
      original: { amount: -100_000, date: '2026-10-18' },
      reversal: { amount: 100_000, date: '2026-10-18' },
      replacement: { amount: -80_000, date: '2026-10-18' },
      reason: 'salah ketik nominal',
    });
  });

  test('a correction without a reason is refused before any preview', () => {
    let data = makeBook();
    data = unwrap(postEntry(data, cashInput('expense', 3, '2026-10-18', opCash(-100000))));
    expect(previewCorrection(data, { ...goldenCorrection(), reason: ' ' })).toMatchObject({ ok: false, error: { fields: { reason: expect.any(String) as string } } });
  });
});

describe('previewAdjustment (A02)', () => {
  test('reports the recorded opening, the correct value and the delta', () => {
    expect(unwrap(previewAdjustment(makeBook(), openingAdjustment(1_200_000)))).toEqual({ recorded: 1_000_000, correct: 1_200_000, delta: 200_000, warnings: [] });
  });

  test('a second adjustment is measured against the corrected total', () => {
    const data = unwrap(previewAdjustment(unwrap(postEntry(makeBook(), goldenIncome())), openingAdjustment(900_000)));
    expect(data.delta).toBe(-100_000);
  });

  test('a zero delta is refused', () => {
    expect(previewAdjustment(makeBook(), openingAdjustment(1_000_000)).ok).toBe(false);
  });
});

describe('capacityNotice (A04)', () => {
  test('a small book has open intake and no notice', () => {
    expect(capacityNotice(makeBook())).toEqual({ intakeOpen: true, message: null });
  });
});

describe('negative opening confirmations (PRODUCT_SPEC §1.2, TECH_SPEC §2.4)', () => {
  const bankOpening = (amount: number) => ({
    id: testUuid(0x170), commandId: testUuid(0x270), fundId: OPERATIONAL_ID, accountId: BANK_ID, amount, createdAt: '2026-10-02T00:00:00.000Z',
  });

  test('a negative opening for another cell asks for confirmation', () => {
    expect(openingWarnings(makeBook(), bankOpening(-50_000))).toEqual(['Saldo awal Operasional / Bank akan tercatat -Rp50.000.']);
  });

  test('a zero or positive opening needs no confirmation', () => {
    expect(openingWarnings(makeBook(), bankOpening(0))).toEqual([]);
    expect(openingWarnings(makeBook(), bankOpening(50_000))).toEqual([]);
  });

  test('a negative corrected opening value asks for confirmation', () => {
    expect(unwrap(previewAdjustment(makeBook(), openingAdjustment(-50_000))).warnings)
      .toEqual(['Nilai saldo awal yang benar di bawah nol (-Rp50.000).', 'Saldo Operasional / Kas menjadi -Rp50.000.']);
  });

  test('a correction that makes the cell balance negative asks for confirmation', () => {
    const data = unwrap(postEntry(makeBook(), cashInput('expense', 3, '2026-10-18', opCash(-900_000))));
    expect(unwrap(previewAdjustment(data, openingAdjustment(0))).warnings).toEqual(['Saldo Operasional / Kas menjadi -Rp900.000.']);
  });
});

describe('view models are memoized on the dataset (NFR-02)', () => {
  test('memoByDataset computes once per dataset object', () => {
    const compute = vi.fn((data: Dataset) => data.entries.length);
    const memo = memoByDataset(compute);
    const data = makeBook();
    expect(memo(data)).toBe(1);
    expect(memo(data)).toBe(1);
    expect(compute).toHaveBeenCalledTimes(1);
    memo(structuredClone(data));
    expect(compute).toHaveBeenCalledTimes(2);
  });

  test('capacityNotice returns the cached object until the dataset changes', () => {
    const data = makeBook();
    expect(capacityNotice(data)).toBe(capacityNotice(data));
    expect(capacityNotice(structuredClone(data))).not.toBe(capacityNotice(data));
  });

  test('balances returns the cached object until the dataset changes', () => {
    const data = makeBook();
    expect(balances(data)).toBe(balances(data));
    expect(balances(unwrap(postEntry(data, goldenIncome())))).not.toBe(balances(data));
  });
});

describe('ledger window (F5, NFR-02)', () => {
  test('the window grows in pages of 100 and always contains the requested row', () => {
    expect(LEDGER_PAGE_SIZE).toBe(100);
    expect(ledgerWindowFor(0, 100)).toBe(100);
    expect(ledgerWindowFor(99, 100)).toBe(100);
    expect(ledgerWindowFor(100, 100)).toBe(200);
    expect(ledgerWindowFor(151, 100)).toBe(200);
    expect(ledgerWindowFor(1234, 200)).toBe(1300);
    expect(ledgerWindowFor(5, 300)).toBe(300);
  });

  test('ledgerSummaryText counts shown and total rows', () => {
    expect(ledgerWindowText(100, 153)).toBe('Menampilkan 100 dari 153 catatan, terbaru dulu.');
    expect(ledgerWindowText(153, 153)).toBe('Menampilkan semua 153 catatan.');
    expect(ledgerWindowText(100, 10_201)).toBe('Menampilkan 100 dari 10.201 catatan, terbaru dulu.');
  });

  test('entryCells describes one entry like its ledger row, without building every row', () => {
    const data = goldenBook();
    for (const entry of data.entries) {
      expect(entryCells(data, entry)).toBe(ledgerRows(data, {}).find((row) => row.id === entry.id)?.cells);
    }
  });
});
