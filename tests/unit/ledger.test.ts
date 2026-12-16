import { describe, expect, test } from 'vitest';
import { postEntry } from '../../src/domain/commands';
import { balanceThrough } from '../../src/domain/report';
import { parseRupiah, summarize } from '../../src/domain/report-api';
import {
  BANK_ID, BUILDING_ID, CASH_ID, GOLDEN, OPERATIONAL_ID, goldenBook, goldenCorrection, goldenExpense,
  goldenIncome, goldenTransfer, makeBook, unwrap,
} from '../fixtures/book';
import { entryById } from '../fixtures/raw';

// Golden financial fixture, docs/ACCEPTANCE_MATRIX.md (FR-03, FR-04, FR-05).
test('golden ledger reconciles after reversal and transfer', () => {
  const result = summarize(goldenBook(), { from: '2026-10-17', to: '2026-10-23' });
  expect(result).toEqual({ ok: true, value: {
    openingBalance: 1000000, openingMovements: 0, adjustments: 0, income: 200000, expense: 80000,
    transferIn: 300000, transferOut: 300000, closingBalance: 1120000,
  } });
});

test('invalid rupiah grouping and unsafe numbers are rejected', () => {
  expect(parseRupiah('12.50').ok).toBe(false);
  expect(parseRupiah('1e9').ok).toBe(false);
  expect(parseRupiah('1.000.000.000.001').ok).toBe(false);
});

describe('golden scenario details', () => {
  test('consolidated, cash and bank balances match the acceptance numbers (FR-03)', () => {
    const data = goldenBook();
    expect(balanceThrough(data, '2026-10-23')).toBe(1120000);
    expect(balanceThrough(data, '2026-10-23', { accountId: CASH_ID })).toBe(820000);
    expect(balanceThrough(data, '2026-10-23', { accountId: BANK_ID })).toBe(300000);
    expect(balanceThrough(data, '2026-10-23', { fundId: BUILDING_ID })).toBe(0);
  });

  test('cash filter shows the transfer as outflow only, not as expense (FR-03, FR-05)', () => {
    expect(unwrap(summarize(goldenBook(), { from: '2026-10-17', to: '2026-10-23', accountId: CASH_ID }))).toEqual({
      openingBalance: 1000000, openingMovements: 0, adjustments: 0, income: 200000, expense: 80000,
      transferIn: 0, transferOut: 300000, closingBalance: 820000,
    });
  });

  test('bank filter shows the transfer as inflow only, not as income (FR-03, FR-05)', () => {
    expect(unwrap(summarize(goldenBook(), { from: '2026-10-17', to: '2026-10-23', accountId: BANK_ID }))).toEqual({
      openingBalance: 0, openingMovements: 0, adjustments: 0, income: 0, expense: 0,
      transferIn: 300000, transferOut: 0, closingBalance: 300000,
    });
  });

  test('operational fund filter equals the consolidated report (building fund is empty)', () => {
    const operational = unwrap(summarize(goldenBook(), { from: '2026-10-17', to: '2026-10-23', fundId: OPERATIONAL_ID }));
    expect(operational).toEqual(unwrap(summarize(goldenBook(), { from: '2026-10-17', to: '2026-10-23' })));
  });

  test('the corrected original stays in history beside its reversal and replacement (FR-04)', () => {
    const data = goldenBook();
    expect(entryById(data, GOLDEN.expense).postings).toEqual([{ fundId: OPERATIONAL_ID, accountId: CASH_ID, amount: -100000 }]);
    expect(entryById(data, GOLDEN.reversal)).toMatchObject({ kind: 'reversal', reversalOf: GOLDEN.expense, date: '2026-10-18', reason: 'salah ketik nominal' });
    expect(entryById(data, GOLDEN.replacement)).toMatchObject({ kind: 'expense', replacesId: GOLDEN.expense, date: '2026-10-18' });
    expect(data.entries).toHaveLength(6);
  });

  test('a past-period report reflects the correction made later (review focus 2)', () => {
    expect(unwrap(summarize(goldenBook(), { from: '2026-10-18', to: '2026-10-18' }))).toMatchObject({
      income: 0, expense: 80000, closingBalance: 1120000,
    });
  });

  test('a period before any posting reports the opening only', () => {
    expect(unwrap(summarize(goldenBook(), { from: '2026-10-01', to: '2026-10-16' }))).toEqual({
      openingBalance: 0, openingMovements: 1000000, adjustments: 0, income: 0, expense: 0,
      transferIn: 0, transferOut: 0, closingBalance: 1000000,
    });
  });

  test('building the golden book never mutates the dataset passed to a command', () => {
    const base = makeBook();
    const before = structuredClone(base);
    const next = unwrap(postEntry(base, goldenIncome()));
    expect(base).toEqual(before);
    expect(next.entries).toHaveLength(2);
  });

  test('the golden book is deterministic across builds', () => {
    expect(goldenBook()).toEqual(goldenBook());
  });

  test('the fixture inputs are the documented golden numbers', () => {
    expect(goldenIncome().postings).toEqual([{ fundId: OPERATIONAL_ID, accountId: CASH_ID, amount: 200000 }]);
    expect(goldenExpense().postings).toEqual([{ fundId: OPERATIONAL_ID, accountId: CASH_ID, amount: -100000 }]);
    expect(goldenTransfer()).toMatchObject({ date: '2026-10-19', reason: 'setor kas ke bank' });
    expect(goldenCorrection().replacement.postings).toEqual([{ fundId: OPERATIONAL_ID, accountId: CASH_ID, amount: -80000 }]);
  });
});
