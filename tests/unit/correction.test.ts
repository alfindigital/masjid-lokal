import { describe, expect, test } from 'vitest';
import { correctEntry, postEntry } from '../../src/domain/commands';
import type { CorrectInput, Dataset } from '../../src/domain/model';
import { summarize } from '../../src/domain/report';
import {
  GOLDEN, OPENING_ID, cashInput, goldenBook, goldenCorrection, goldenExpense, goldenIncome, goldenTransfer,
  makeBook, opBank, opCash, testUuid, transferInput, unwrap,
} from '../fixtures/book';
import { entryById } from '../fixtures/raw';

// FR-04: correction = reversal + replacement in one Result; original retained;
// double reversal rejected; retry idempotent. TECH_SPEC §2.4 and §3.2.

function beforeCorrection(): Dataset {
  let data = makeBook();
  for (const input of [goldenIncome(), goldenExpense(), goldenTransfer()]) data = unwrap(postEntry(data, input));
  return data;
}

function correction(overrides: Partial<CorrectInput> = {}): CorrectInput {
  return { ...goldenCorrection(), ...overrides };
}

const transferCorrection = (): CorrectInput => ({
  commandId: testUuid(0x260), targetId: GOLDEN.transfer, reason: 'nominal setoran salah', reversalId: testUuid(0x160),
  at: '2026-10-21T00:00:00.000Z', replacement: transferInput(0x61, '2026-10-19', opCash(-250000), opBank(250000)),
});

describe('correctEntry success (FR-04)', () => {
  test('one command appends a reversal and a replacement atomically with one audit event', () => {
    const base = beforeCorrection();
    const data = unwrap(correctEntry(base, correction()));
    expect(data.entries).toHaveLength(base.entries.length + 2);
    expect(entryById(data, GOLDEN.reversal)).toMatchObject({
      kind: 'reversal', reversalOf: GOLDEN.expense, date: '2026-10-18', categoryId: null, commandId: GOLDEN.correctionCommand,
      postings: [opCash(100000)], reason: 'salah ketik nominal', createdAt: '2026-10-20T01:00:00.000Z',
    });
    expect(entryById(data, GOLDEN.replacement)).toMatchObject({ kind: 'expense', replacesId: GOLDEN.expense, postings: [opCash(-80000)], reason: null });
    expect(data.auditEvents.at(-1)).toEqual({
      id: GOLDEN.reversal, at: '2026-10-20T01:00:00.000Z', action: 'correct', entryIds: [GOLDEN.reversal, GOLDEN.replacement],
      reason: 'salah ketik nominal', commandId: GOLDEN.correctionCommand,
    });
  });

  test('the original entry is retained unchanged', () => {
    const base = beforeCorrection();
    const data = unwrap(correctEntry(base, correction()));
    expect(entryById(data, GOLDEN.expense)).toEqual(entryById(base, GOLDEN.expense));
  });

  test('the input dataset is not mutated', () => {
    const base = beforeCorrection();
    const before = structuredClone(base);
    unwrap(correctEntry(base, correction()));
    expect(base).toEqual(before);
  });

  test('a replacement on a later date moves the amount to the later period (review focus 2)', () => {
    const replacement = { ...cashInput('expense', 6, '2026-10-25', opCash(-80000)), createdAt: '2026-10-25T01:00:00.000Z' };
    const data = unwrap(correctEntry(beforeCorrection(), correction({ replacement })));
    expect(unwrap(summarize(data, { from: '2026-10-17', to: '2026-10-23' }))).toMatchObject({ expense: 0, closingBalance: 1200000 });
    expect(unwrap(summarize(data, { from: '2026-10-24', to: '2026-10-31' }))).toMatchObject({ openingBalance: 1200000, expense: 80000, closingBalance: 1120000 });
  });

  test('a corrected transfer drops the reversed pair from transfer totals', () => {
    const data = unwrap(correctEntry(goldenBook(), transferCorrection()));
    expect(unwrap(summarize(data, { from: '2026-10-17', to: '2026-10-23' }))).toMatchObject({ transferIn: 250000, transferOut: 250000, closingBalance: 1120000 });
  });

  test('a replacement can itself be corrected later (chain)', () => {
    const second: CorrectInput = {
      commandId: testUuid(0x270), targetId: GOLDEN.replacement, reason: 'ternyata 75 ribu', reversalId: testUuid(0x170),
      at: '2026-10-22T00:00:00.000Z', replacement: cashInput('expense', 0x71, '2026-10-18', opCash(-75000)),
    };
    const data = unwrap(correctEntry(goldenBook(), second));
    expect(unwrap(summarize(data, { from: '2026-10-17', to: '2026-10-23' }))).toMatchObject({ expense: 75000, closingBalance: 1125000 });
  });
});

describe('correctEntry idempotency (TECH_SPEC §3.2)', () => {
  test('an identical retry returns the same dataset object without new entries', () => {
    const data = goldenBook();
    const retry = correctEntry(data, correction());
    expect(retry.ok && retry.value).toBe(data);
  });

  test('a retry with a different payload is DUPLICATE_COMMAND', () => {
    expect(correctEntry(goldenBook(), correction({ reason: 'alasan lain' }))).toMatchObject({ ok: false, error: { code: 'DUPLICATE_COMMAND' } });
  });

  test('a replacement command id already used elsewhere is DUPLICATE_COMMAND', () => {
    const replacement = { ...cashInput('expense', 6, '2026-10-18', opCash(-80000)), commandId: testUuid(0x202) };
    expect(correctEntry(beforeCorrection(), correction({ replacement }))).toMatchObject({ ok: false, error: { code: 'DUPLICATE_COMMAND' } });
  });

  test('a replacement reusing the correction command id is DUPLICATE_COMMAND', () => {
    const replacement = { ...cashInput('expense', 6, '2026-10-18', opCash(-80000)), commandId: GOLDEN.correctionCommand };
    expect(correctEntry(beforeCorrection(), correction({ replacement }))).toMatchObject({ ok: false, error: { code: 'DUPLICATE_COMMAND' } });
  });
});

describe('correctEntry failures (FR-04, A07)', () => {
  test('a second correction of the same target is ALREADY_REVERSED', () => {
    const again = correction({ commandId: testUuid(0x280), reversalId: testUuid(0x180), replacement: cashInput('expense', 0x81, '2026-10-18', opCash(-70000)) });
    expect(correctEntry(goldenBook(), again)).toMatchObject({ ok: false, error: { code: 'ALREADY_REVERSED' } });
  });

  test('an empty reason is rejected', () => {
    expect(correctEntry(beforeCorrection(), correction({ reason: ' ' }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { reason: expect.any(String) as string } } });
  });

  test('an unknown target is INVALID_REFERENCE', () => {
    expect(correctEntry(beforeCorrection(), correction({ targetId: testUuid(0xfff) }))).toMatchObject({ ok: false, error: { code: 'INVALID_REFERENCE' } });
  });

  test('an opening cannot be corrected by reversal (adjustment instead)', () => {
    expect(correctEntry(beforeCorrection(), correction({ targetId: OPENING_ID }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { targetId: expect.any(String) as string } } });
  });

  test('a reversal entry cannot be corrected', () => {
    const again = correction({ commandId: testUuid(0x280), targetId: GOLDEN.reversal, reversalId: testUuid(0x180), replacement: cashInput('expense', 0x81, '2026-10-18', opCash(-70000)) });
    expect(correctEntry(goldenBook(), again)).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  test('a replacement dated before the book start is rejected', () => {
    const replacement = cashInput('expense', 6, '2026-09-30', opCash(-80000));
    expect(correctEntry(beforeCorrection(), correction({ replacement }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  test('an invalid replacement leaves no reversal behind (atomic)', () => {
    const base = beforeCorrection();
    const replacement = cashInput('expense', 6, '2026-10-18', opCash(80000));
    expect(correctEntry(base, correction({ replacement })).ok).toBe(false);
    expect(base.entries.some((entry) => entry.kind === 'reversal')).toBe(false);
  });

  test('a non-UUID reversal id is rejected', () => {
    expect(correctEntry(beforeCorrection(), correction({ reversalId: 'rev-1' }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });
});
