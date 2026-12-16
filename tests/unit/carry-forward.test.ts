import { describe, expect, test } from 'vitest';
import { createDataset, postOpening } from '../../src/domain/commands';
import type { Dataset } from '../../src/domain/model';
import { cellBalances, summarize } from '../../src/domain/report';
import { BANK_ID, CASH_ID, OPERATIONAL_ID, goldenBook, testUuid, unwrap } from '../fixtures/book';

// A04 / TECH_SPEC §4 carry-forward: a new book is created explicitly with one
// opening per fund/account cell from the old book's closing balances. The old
// archive is kept separately; nothing is purged or merged. The user confirms
// the carry-forward in the UI (T04/T10); this test locks the numbers.

function carryForward(old: Dataset, through: string, startDate: string): Dataset {
  let next = unwrap(createDataset({
    commandId: testUuid(0x3000),
    book: { id: testUuid(0x3001), name: `${old.book.name} (lanjutan)`, startDate, timeZone: old.book.timeZone, createdAt: '2026-11-01T00:00:00.000Z' },
    funds: old.funds, accounts: old.accounts, categories: old.categories,
  }));
  cellBalances(old, through).forEach((cell, index) => {
    next = unwrap(postOpening(next, {
      id: testUuid(0x3100 + index), commandId: testUuid(0x3200 + index), ...cell, createdAt: '2026-11-01T00:00:01.000Z',
    }));
  });
  return next;
}

describe('cellBalances (TECH_SPEC §2.4 balance per cell)', () => {
  test('golden closing per cell is cash 820.000 and bank 300.000', () => {
    expect(cellBalances(goldenBook(), '2026-10-31')).toEqual([
      { fundId: OPERATIONAL_ID, accountId: CASH_ID, amount: 820000 },
      { fundId: OPERATIONAL_ID, accountId: BANK_ID, amount: 300000 },
    ]);
  });

  test('a date before a posting excludes it', () => {
    expect(cellBalances(goldenBook(), '2026-10-17')).toEqual([{ fundId: OPERATIONAL_ID, accountId: CASH_ID, amount: 1200000 }]);
  });
});

describe('carry-forward into a new book (A04)', () => {
  test('old closing balance equals new opening movements, consolidated and per account', () => {
    const old = goldenBook();
    const next = carryForward(old, '2026-10-31', '2026-11-01');
    const oldPeriod = { from: '2026-10-01', to: '2026-10-31' };
    const newPeriod = { from: '2026-11-01', to: '2026-11-07' };
    expect(unwrap(summarize(next, newPeriod))).toEqual({
      openingBalance: 0, openingMovements: unwrap(summarize(old, oldPeriod)).closingBalance, adjustments: 0,
      income: 0, expense: 0, transferIn: 0, transferOut: 0, closingBalance: 1120000,
    });
    for (const accountId of [CASH_ID, BANK_ID]) {
      expect(unwrap(summarize(next, { ...newPeriod, accountId })).openingMovements).toBe(unwrap(summarize(old, { ...oldPeriod, accountId })).closingBalance);
    }
  });

  test('the old book is left untouched by the carry-forward', () => {
    const old = goldenBook();
    carryForward(old, '2026-10-31', '2026-11-01');
    expect(old).toEqual(goldenBook());
  });
});
