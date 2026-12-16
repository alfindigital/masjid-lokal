import { describe, expect, test } from 'vitest';
import { adjustOpening } from '../../src/domain/adjustments';
import { postEntry } from '../../src/domain/commands';
import type { AdjustOpeningInput } from '../../src/domain/model';
import { summarize } from '../../src/domain/report';
import {
  CASH_ID, GOLDEN, OPENING_ID, OPERATIONAL_ID, adjustedOpeningBook, goldenIncome, openingAdjustment,
  openingOnlyBook, testUuid, unwrap,
} from '../fixtures/book';
import { entryById } from '../fixtures/raw';

// A02 / TECH_SPEC §2.4: opening corrections are append-only adjustments with
// delta = correctOpeningAmount − (opening + previous adjustments).

function adjustment(overrides: Partial<AdjustOpeningInput> = {}): AdjustOpeningInput {
  return { ...openingAdjustment(1_200_000), ...overrides };
}

describe('adjustOpening success (A02)', () => {
  test('the adjustment stores the delta on the opening cell with the start date', () => {
    const data = adjustedOpeningBook();
    expect(entryById(data, testUuid(0x130))).toEqual({
      id: testUuid(0x130), commandId: testUuid(0x230), kind: 'adjustment', date: '2026-10-01', categoryId: null,
      publicNote: '', privateNote: '', postings: [{ fundId: OPERATIONAL_ID, accountId: CASH_ID, amount: 200000 }],
      reversalOf: null, replacesId: null, adjustmentOf: OPENING_ID, reason: 'Koreksi pencatatan awal', createdAt: '2026-10-02T00:00:00.000Z',
    });
    expect(data.auditEvents.at(-1)).toEqual({
      id: testUuid(0x130), at: '2026-10-02T00:00:00.000Z', action: 'adjust_opening', entryIds: [testUuid(0x130)],
      reason: 'Koreksi pencatatan awal', commandId: testUuid(0x230),
    });
  });

  test('the original opening is retained unchanged', () => {
    expect(entryById(adjustedOpeningBook(), OPENING_ID)).toEqual(entryById(openingOnlyBook(), OPENING_ID));
  });

  test('a second adjustment uses the delta against the already corrected total', () => {
    const data = unwrap(adjustOpening(adjustedOpeningBook(), openingAdjustment(900_000, 0x31)));
    expect(entryById(data, testUuid(0x131)).postings).toEqual([{ fundId: OPERATIONAL_ID, accountId: CASH_ID, amount: -300000 }]);
    expect(unwrap(summarize(data, { from: '2026-10-01', to: '2026-10-07' }))).toMatchObject({ openingMovements: 1000000, adjustments: -100000, income: 0, expense: 0, closingBalance: 900000 });
  });

  test('an adjustment to a negative opening amount is accepted (UI confirms)', () => {
    const data = unwrap(adjustOpening(openingOnlyBook(), adjustment({ correctOpeningAmount: -50_000 })));
    expect(unwrap(summarize(data, { from: '2026-10-01', to: '2026-10-07' })).closingBalance).toBe(-50000);
  });

  test('an adjustment is allowed after other transactions and does not touch income', () => {
    const data = unwrap(adjustOpening(unwrap(postEntry(openingOnlyBook(), goldenIncome())), adjustment()));
    expect(unwrap(summarize(data, { from: '2026-10-01', to: '2026-10-31' }))).toMatchObject({ adjustments: 200000, income: 200000, closingBalance: 1400000 });
  });

  test('the input dataset is not mutated', () => {
    const base = openingOnlyBook();
    unwrap(adjustOpening(base, adjustment()));
    expect(base).toEqual(openingOnlyBook());
  });
});

describe('adjustOpening idempotency (TECH_SPEC §3.2)', () => {
  test('an identical retry returns the same dataset object', () => {
    const data = adjustedOpeningBook();
    const retry = adjustOpening(data, adjustment());
    expect(retry.ok && retry.value).toBe(data);
  });

  test('an identical retry is still recognised after a later adjustment', () => {
    const data = unwrap(adjustOpening(adjustedOpeningBook(), openingAdjustment(900_000, 0x31)));
    const retry = adjustOpening(data, adjustment());
    expect(retry.ok && retry.value).toBe(data);
  });

  test('the same command id with another amount is DUPLICATE_COMMAND', () => {
    expect(adjustOpening(adjustedOpeningBook(), adjustment({ correctOpeningAmount: 1_300_000 }))).toMatchObject({ ok: false, error: { code: 'DUPLICATE_COMMAND' } });
  });
});

describe('adjustOpening failures (A02, A07)', () => {
  test('an empty reason is rejected without mutation', () => {
    const base = openingOnlyBook();
    expect(adjustOpening(base, adjustment({ reason: '' }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { reason: expect.any(String) as string } } });
    expect(base).toEqual(openingOnlyBook());
  });

  test('a target that is not an opening is rejected', () => {
    const data = unwrap(postEntry(openingOnlyBook(), goldenIncome()));
    expect(adjustOpening(data, adjustment({ openingId: GOLDEN.income }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { openingId: expect.any(String) as string } } });
  });

  test('an unknown target is INVALID_REFERENCE', () => {
    expect(adjustOpening(openingOnlyBook(), adjustment({ openingId: testUuid(0xfff) }))).toMatchObject({ ok: false, error: { code: 'INVALID_REFERENCE' } });
  });

  test('an unsafe correct amount is rejected', () => {
    expect(adjustOpening(openingOnlyBook(), adjustment({ correctOpeningAmount: 1.5 }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { correctOpeningAmount: expect.any(String) as string } } });
    expect(adjustOpening(openingOnlyBook(), adjustment({ correctOpeningAmount: Number.NaN }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  test('a correct amount over the cap is LIMIT_EXCEEDED', () => {
    expect(adjustOpening(openingOnlyBook(), adjustment({ correctOpeningAmount: 1_000_000_000_001 }))).toMatchObject({ ok: false, error: { code: 'LIMIT_EXCEEDED' } });
  });

  test('a correct amount equal to the current total (zero delta) is rejected', () => {
    expect(adjustOpening(adjustedOpeningBook(), openingAdjustment(1_200_000, 0x31))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { correctOpeningAmount: expect.any(String) as string } } });
  });

  test('a non-canonical timestamp is rejected', () => {
    expect(adjustOpening(openingOnlyBook(), adjustment({ at: 'kemarin' }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });
});
