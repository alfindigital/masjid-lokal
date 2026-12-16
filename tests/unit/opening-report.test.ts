import { describe, expect, test } from 'vitest';
import { postOpening } from '../../src/domain/commands';
import { summarize } from '../../src/domain/report';
import { BUILDING_ID, CASH_ID, adjustedOpeningBook, openingOnlyBook, testUuid, unwrap } from '../fixtures/book';

// A01/A02: opening and adjustment reconcile reports without inventing cashflow.
test('opening on first report date reconciles without income', () => {
  const result = summarize(openingOnlyBook(), { from: '2026-10-01', to: '2026-10-07' });
  expect(result).toEqual({ ok: true, value: {
    openingBalance: 0, openingMovements: 1000000, adjustments: 0,
    income: 0, expense: 0, transferIn: 0, transferOut: 0, closingBalance: 1000000,
  } });
});

test('opening correction changes balance without inventing cashflow', () => {
  const result = summarize(adjustedOpeningBook(), { from: '2026-10-01', to: '2026-10-07' });
  expect(result).toEqual({ ok: true, value: {
    openingBalance: 0, openingMovements: 1000000, adjustments: 200000,
    income: 0, expense: 0, transferIn: 0, transferOut: 0, closingBalance: 1200000,
  } });
});

describe('opening in later periods (A01)', () => {
  test('a period after the start date carries the opening in openingBalance, not openingMovements', () => {
    expect(unwrap(summarize(openingOnlyBook(), { from: '2026-10-02', to: '2026-10-08' }))).toEqual({
      openingBalance: 1000000, openingMovements: 0, adjustments: 0,
      income: 0, expense: 0, transferIn: 0, transferOut: 0, closingBalance: 1000000,
    });
  });

  test('a corrected opening carries its adjustment into later periods as openingBalance', () => {
    expect(unwrap(summarize(adjustedOpeningBook(), { from: '2026-10-02', to: '2026-10-08' }))).toMatchObject({
      openingBalance: 1200000, openingMovements: 0, adjustments: 0, closingBalance: 1200000,
    });
  });

  test('a report starting before the start date still shows the opening as movement', () => {
    expect(unwrap(summarize(openingOnlyBook(), { from: '2026-09-25', to: '2026-10-01' }))).toMatchObject({
      openingBalance: 0, openingMovements: 1000000, closingBalance: 1000000,
    });
  });

  test('a zero opening appears as a zero movement and keeps both fields present', () => {
    const data = unwrap(postOpening(openingOnlyBook(), {
      id: testUuid(0x140), commandId: testUuid(0x240), fundId: BUILDING_ID, accountId: CASH_ID, amount: 0, createdAt: '2026-10-01T00:00:02.000Z',
    }));
    const summary = unwrap(summarize(data, { from: '2026-10-01', to: '2026-10-07', fundId: BUILDING_ID }));
    expect(summary).toEqual({
      openingBalance: 0, openingMovements: 0, adjustments: 0, income: 0, expense: 0, transferIn: 0, transferOut: 0, closingBalance: 0,
    });
  });
});
