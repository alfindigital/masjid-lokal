import { describe, expect, test } from 'vitest';
import { capacityStatus, regularTransactionCount, serializedByteLength } from '../../src/domain/capacity';
import { correctEntry, postEntry } from '../../src/domain/commands';
import { canonicalJson, sha256Hex } from '../../src/domain/digest';
import { INTAKE_BYTE_LIMIT, MAX_RUPIAH, REGULAR_TRANSACTION_QUOTA } from '../../src/domain/limits';
import type { Dataset } from '../../src/domain/model';
import { cellBalances, summarize } from '../../src/domain/report';
import { cashInput, opCash, testUuid } from '../fixtures/book';
import { MAXIMUM_CORRECTIONS, MAXIMUM_REGULAR, makeMaximumBook } from '../fixtures/maximum-book';

// T10 / NFR-01: the maximum fixture itself. It must be a valid Dataset (built
// through validateDataset), deterministic, use unique UUID v4 values, fill the
// intake quota exactly, stay below the money cap and below the 18 MiB intake
// byte budget, and still accept a correction while refusing new intake.

const BIG = 120_000;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
let cached: Dataset | null = null;
const book = (): Dataset => (cached ??= makeMaximumBook());

describe('makeMaximumBook (NFR-01)', () => {
  test('has exactly 10.000 regular transactions plus 100 corrections and the opening', { timeout: BIG }, () => {
    expect(regularTransactionCount(book())).toBe(REGULAR_TRANSACTION_QUOTA);
    expect(MAXIMUM_REGULAR).toBe(REGULAR_TRANSACTION_QUOTA);
    expect(book().entries).toHaveLength(1 + MAXIMUM_REGULAR + 2 * MAXIMUM_CORRECTIONS);
    expect(book().entries.filter((entry) => entry.kind === 'reversal')).toHaveLength(MAXIMUM_CORRECTIONS);
  });

  test('every entry, command and audit id is a unique UUID v4', { timeout: BIG }, () => {
    const entryIds = book().entries.map((entry) => entry.id);
    const commandIds = book().entries.map((entry) => entry.commandId);
    for (const id of [...entryIds, ...commandIds]) expect(id).toMatch(UUID_V4);
    expect(new Set(entryIds).size).toBe(entryIds.length);
    const auditIds = book().auditEvents.map((event) => event.id);
    expect(new Set(auditIds).size).toBe(auditIds.length);
  });

  test('is deterministic: two builds have the same canonical digest', { timeout: BIG }, () => {
    expect(sha256Hex(canonicalJson(makeMaximumBook()))).toBe(sha256Hex(canonicalJson(book())));
  });

  test('every cell balance and the yearly totals stay below the money cap', { timeout: BIG }, () => {
    for (const cell of cellBalances(book(), '2027-09-30')) expect(Math.abs(cell.amount)).toBeLessThan(MAX_RUPIAH);
    const year = summarize(book(), { from: '2026-10-01', to: '2027-09-30' });
    expect(year.ok).toBe(true);
    if (year.ok) {
      expect(year.value.income).toBeLessThan(MAX_RUPIAH);
      expect(year.value.closingBalance).toBeGreaterThan(0);
    }
  });

  test('stays below the 18 MiB intake budget; status reports full intake but open writes', { timeout: BIG }, () => {
    expect(serializedByteLength(book())).toBeLessThan(INTAKE_BYTE_LIMIT);
    expect(capacityStatus(book())).toMatchObject({ regularCount: REGULAR_TRANSACTION_QUOTA, intakeOpen: false, writeOpen: true, level: 'full' });
  });

  test('refuses one more regular transaction with LIMIT_EXCEEDED', { timeout: BIG }, () => {
    const extra = cashInput('income', 0x7f0, '2027-09-30', opCash(1000));
    expect(postEntry(book(), extra)).toMatchObject({ ok: false, error: { code: 'LIMIT_EXCEEDED' } });
  });

  test('still accepts a correction of a regular transaction', { timeout: BIG }, () => {
    const target = book().entries.find((entry) => entry.kind === 'income' && entry.replacesId === null
      && !book().entries.some((other) => other.reversalOf === entry.id));
    if (target === undefined) throw new Error('no uncorrected income');
    const corrected = correctEntry(book(), {
      commandId: testUuid(0x7f1), targetId: target.id, reason: 'nominal salah', reversalId: testUuid(0x7f2), at: '2027-09-30T00:00:00.000Z',
      replacement: { ...cashInput('income', 0x7f3, target.date, opCash(1000)) },
    });
    expect(corrected.ok).toBe(true);
  });
});
