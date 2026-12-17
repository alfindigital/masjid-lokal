import { describe, expect, test } from 'vitest';
import { postEntry } from '../../src/domain/commands';
import { addMaster } from '../../src/domain/masters';
import { summarize } from '../../src/domain/report';
import {
  addDays,
  proposeFridayRange,
  proposeMonthRange,
  summarizeByCategory,
  weekday,
} from '../../src/domain/report-modes';
import {
  BANK_ID,
  BUILDING_ID,
  buildingCash,
  CASH_ID,
  cashInput,
  DONATION_ID,
  goldenBook,
  MAINTENANCE_ID,
  opBank,
  OPERATIONAL_ID,
  testUuid,
  unwrap,
} from '../fixtures/book';

describe('proposeFridayRange (FR-06, sat_fri vs fri_thu)', () => {
  test('on Thursday 2026-11-12, fri_thu returns 2026-11-06..2026-11-12 while sat_fri returns 2026-10-31..2026-11-06', () => {
    expect(proposeFridayRange('2026-11-12', '2026-10-01', 'fri_thu')).toEqual({
      period: { from: '2026-11-06', to: '2026-11-12' },
      kind: 'weekly',
    });
    expect(proposeFridayRange('2026-11-12', '2026-10-01', 'sat_fri')).toEqual({
      period: { from: '2026-10-31', to: '2026-11-06' },
      kind: 'weekly',
    });
  });

  test('on Friday 2026-11-13, sat_fri ends today while fri_thu reports the completed week ending yesterday', () => {
    expect(proposeFridayRange('2026-11-13', '2026-10-01', 'sat_fri')).toEqual({
      period: { from: '2026-11-07', to: '2026-11-13' },
      kind: 'weekly',
    });
    expect(proposeFridayRange('2026-11-13', '2026-10-01', 'fri_thu')).toEqual({
      period: { from: '2026-11-06', to: '2026-11-12' },
      kind: 'weekly',
    });
  });

  test('handles year boundaries and leap years cleanly in both modes', () => {
    expect(proposeFridayRange('2027-01-01', '2026-01-01', 'sat_fri')).toEqual({
      period: { from: '2026-12-26', to: '2027-01-01' },
      kind: 'weekly',
    });
    expect(proposeFridayRange('2027-01-01', '2026-01-01', 'fri_thu')).toEqual({
      period: { from: '2026-12-25', to: '2026-12-31' },
      kind: 'weekly',
    });
    expect(proposeFridayRange('2024-02-29', '2024-01-01', 'fri_thu')).toEqual({
      period: { from: '2024-02-23', to: '2024-02-29' },
      kind: 'weekly',
    });
  });

  test('clamps range to startDate with kind since-start when no full week exists yet', () => {
    expect(proposeFridayRange('2026-11-12', '2026-11-09', 'fri_thu')).toEqual({
      period: { from: '2026-11-09', to: '2026-11-12' },
      kind: 'since-start',
    });
    expect(proposeFridayRange('2026-11-10', '2026-11-08', 'fri_thu')).toEqual({
      period: { from: '2026-11-08', to: '2026-11-10' },
      kind: 'since-start',
    });
    expect(proposeFridayRange('2026-10-01', '2026-11-01', 'sat_fri')).toEqual({
      period: { from: '2026-11-01', to: '2026-11-01' },
      kind: 'since-start',
    });
  });

  test('throws RangeError on impossible calendar dates', () => {
    expect(() => proposeFridayRange('2026-02-30', '2026-01-01', 'sat_fri')).toThrow(RangeError);
    expect(() => proposeFridayRange('2026-11-12', '2026-13-01', 'fri_thu')).toThrow(RangeError);
  });

  test('exports pure calendar helpers weekday and addDays', () => {
    expect(weekday('2026-11-12')).toBe(4);
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
  });
});

describe('proposeMonthRange (FR-06 monthly mode)', () => {
  test('returns full calendar month including leap February', () => {
    expect(proposeMonthRange(2026, 10, '2026-01-01')).toEqual({ from: '2026-10-01', to: '2026-10-31' });
    expect(proposeMonthRange(2026, 2, '2026-01-01')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(proposeMonthRange(2024, 2, '2024-01-01')).toEqual({ from: '2024-02-01', to: '2024-02-29' });
  });

  test('clamps start of month to startDate and never returns inverted range', () => {
    expect(proposeMonthRange(2026, 10, '2026-10-15')).toEqual({ from: '2026-10-15', to: '2026-10-31' });
    expect(proposeMonthRange(2026, 9, '2026-10-01')).toEqual({ from: '2026-10-01', to: '2026-10-01' });
  });

  test('throws RangeError on invalid year, month, or startDate', () => {
    expect(() => proposeMonthRange(2026, 0, '2026-01-01')).toThrow(RangeError);
    expect(() => proposeMonthRange(2026, 13, '2026-01-01')).toThrow(RangeError);
    expect(() => proposeMonthRange(2026.5, 10, '2026-01-01')).toThrow(RangeError);
    expect(() => proposeMonthRange(2026, 10, '2026-02-30')).toThrow(RangeError);
  });
});

describe('summarizeByCategory (FR-06 category mode)', () => {
  test('excludes reversed originals, reversals, openings, and transfers and reconciles with summarize()', () => {
    const data = goldenBook();
    const period = { from: '2026-10-01', to: '2026-10-31' };
    const breakdown = unwrap(summarizeByCategory(data, period));
    const summary = unwrap(summarize(data, period));

    // Golden fixture: income 200k (Donasi), expense 100k reversed -> replaced by 80k (Pemeliharaan), transfer 300k
    expect(breakdown.incomeTotal).toBe(summary.income);
    expect(breakdown.expenseTotal).toBe(summary.expense);
    expect(breakdown.incomeTotal).toBe(200_000);
    expect(breakdown.expenseTotal).toBe(80_000);

    expect(breakdown.income).toEqual([
      {
        categoryId: DONATION_ID,
        categoryName: 'Donasi',
        kind: 'income',
        total: 200_000,
        count: 1,
        percent: 100,
      },
    ]);
    expect(breakdown.expense).toEqual([
      {
        categoryId: MAINTENANCE_ID,
        categoryName: 'Pemeliharaan',
        kind: 'expense',
        total: 80_000,
        count: 1,
        percent: 100,
      },
    ]);
  });

  test('respects fundId and accountId filters on Period', () => {
    let data = goldenBook();
    data = unwrap(postEntry(data, cashInput('income', 10, '2026-10-20', buildingCash(500_000))));
    data = unwrap(postEntry(data, cashInput('income', 11, '2026-10-21', opBank(150_000))));

    const byBuilding = unwrap(summarizeByCategory(data, { from: '2026-10-01', to: '2026-10-31', fundId: BUILDING_ID }));
    expect(byBuilding.incomeTotal).toBe(500_000);
    expect(byBuilding.expenseTotal).toBe(0);

    const byBank = unwrap(summarizeByCategory(data, { from: '2026-10-01', to: '2026-10-31', accountId: BANK_ID }));
    expect(byBank.incomeTotal).toBe(150_000);
    expect(byBank.expenseTotal).toBe(0);

    const byOpCash = unwrap(summarizeByCategory(data, {
      from: '2026-10-01',
      to: '2026-10-31',
      fundId: OPERATIONAL_ID,
      accountId: CASH_ID,
    }));
    expect(byOpCash.incomeTotal).toBe(200_000);
    expect(byOpCash.expenseTotal).toBe(80_000);
  });

  test('sorts multiple categories descending by total and computes integer percentages', () => {
    let data = goldenBook();
    const infakCatId = testUuid(0x601);
    data = unwrap(addMaster(data, {
      collection: 'categories',
      id: infakCatId,
      name: 'Infak Jumat',
      kind: 'income',
      commandId: testUuid(0x602),
      at: '2026-10-02T00:00:00.000Z',
    }));
    data = unwrap(postEntry(data, {
      ...cashInput('income', 12, '2026-10-22', opBank(600_000)),
      categoryId: infakCatId,
    }));

    const breakdown = unwrap(summarizeByCategory(data, { from: '2026-10-01', to: '2026-10-31' }));
    expect(breakdown.incomeTotal).toBe(800_000);
    expect(breakdown.income).toEqual([
      {
        categoryId: infakCatId,
        categoryName: 'Infak Jumat',
        kind: 'income',
        total: 600_000,
        count: 1,
        percent: 75,
      },
      {
        categoryId: DONATION_ID,
        categoryName: 'Donasi',
        kind: 'income',
        total: 200_000,
        count: 1,
        percent: 25,
      },
    ]);
  });

  test('rejects invalid period using the same domain validation rules', () => {
    const data = goldenBook();
    const res = summarizeByCategory(data, { from: '2026-10-31', to: '2026-10-01' });
    expect(res).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });
});
