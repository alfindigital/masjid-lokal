import { describe, expect, test } from 'vitest';
import { postEntry } from '../../src/domain/commands';
import type { Dataset, Period, Summary } from '../../src/domain/model';
import { balanceThrough, summarize } from '../../src/domain/report';
import {
  BANK_ID, BUILDING_ID, CASH_ID, OPERATIONAL_ID, adjustedOpeningBook, buildingCash, cashInput, goldenBook,
  makeBook, opCash, testUuid, transferInput, unwrap,
} from '../fixtures/book';

// FR-05 and TECH_SPEC §2.4 Summary rules: inclusive range, opening/adjustment
// separate, closing = sum of postings through `to` for the same filter.

function closingFormula(s: Summary): number {
  return s.openingBalance + s.openingMovements + s.adjustments + s.income - s.expense + s.transferIn - s.transferOut;
}

describe('summarize reconciliation (FR-05)', () => {
  const filters: Omit<Period, 'from' | 'to'>[] = [
    {}, { fundId: OPERATIONAL_ID }, { fundId: BUILDING_ID }, { accountId: CASH_ID }, { accountId: BANK_ID },
    { fundId: OPERATIONAL_ID, accountId: CASH_ID },
  ];
  const ranges: [string, string][] = [['2026-10-01', '2026-10-31'], ['2026-10-17', '2026-10-23'], ['2026-10-18', '2026-10-19'], ['2026-09-01', '2026-09-30']];

  test.each(filters.flatMap((filter) => ranges.map(([from, to]) => ({ ...filter, from, to }))))(
    'closingBalance equals the formula and the posting sum through `to` for %o',
    (period) => {
      for (const data of [goldenBook(), adjustedOpeningBook()]) {
        const summary = unwrap(summarize(data, period));
        expect(summary.closingBalance).toBe(closingFormula(summary));
        const filter = { ...(period.fundId === undefined ? {} : { fundId: period.fundId }), ...(period.accountId === undefined ? {} : { accountId: period.accountId }) };
        expect(summary.closingBalance).toBe(balanceThrough(data, period.to, filter));
      }
    },
  );

  test('the range is inclusive on both ends', () => {
    expect(unwrap(summarize(goldenBook(), { from: '2026-10-17', to: '2026-10-17' }))).toMatchObject({ income: 200000, expense: 0 });
  });

  test('expense is reported as a positive number (report convention)', () => {
    expect(unwrap(summarize(goldenBook(), { from: '2026-10-18', to: '2026-10-18' })).expense).toBe(80000);
  });

  test('a period that ends before the start date reports zeros', () => {
    expect(unwrap(summarize(goldenBook(), { from: '2026-09-01', to: '2026-09-30' }))).toEqual({
      openingBalance: 0, openingMovements: 0, adjustments: 0, income: 0, expense: 0, transferIn: 0, transferOut: 0, closingBalance: 0,
    });
  });

  test('a year boundary range is summed by business date', () => {
    let data = makeBook();
    data = unwrap(postEntry(data, cashInput('income', 2, '2026-12-31', opCash(10))));
    data = unwrap(postEntry(data, cashInput('income', 3, '2027-01-01', opCash(20))));
    expect(unwrap(summarize(data, { from: '2027-01-01', to: '2027-01-07' }))).toMatchObject({ openingBalance: 1000010, income: 20, closingBalance: 1000030 });
  });

  test('a transfer to another fund moves fund balance without income/expense', () => {
    const data = unwrap(postEntry(makeBook(), transferInput(5, '2026-10-19', opCash(-1000), buildingCash(1000), 'alokasi')));
    expect(unwrap(summarize(data, { from: '2026-10-01', to: '2026-10-31' }))).toMatchObject({ income: 0, expense: 0, transferIn: 1000, transferOut: 1000, closingBalance: 1000000 });
  });
});

describe('summarize input validation', () => {
  test('from after to is rejected', () => {
    expect(summarize(goldenBook(), { from: '2026-10-23', to: '2026-10-17' })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  test('an impossible date is rejected', () => {
    expect(summarize(goldenBook(), { from: '2026-02-30', to: '2026-03-01' })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  test('an unknown fund filter is INVALID_REFERENCE', () => {
    expect(summarize(goldenBook(), { from: '2026-10-01', to: '2026-10-31', fundId: testUuid(0xfff) })).toMatchObject({ ok: false, error: { code: 'INVALID_REFERENCE' } });
  });

  test('an unknown account filter is INVALID_REFERENCE', () => {
    expect(summarize(goldenBook(), { from: '2026-10-01', to: '2026-10-31', accountId: testUuid(0xfff) })).toMatchObject({ ok: false, error: { code: 'INVALID_REFERENCE' } });
  });

  test('summarize does not mutate the dataset', () => {
    const data: Dataset = goldenBook();
    summarize(data, { from: '2026-10-01', to: '2026-10-31' });
    expect(data).toEqual(goldenBook());
  });
});
