import { Buffer } from 'node:buffer';
import { describe, expect, test } from 'vitest';
import { adjustOpening } from '../../src/domain/adjustments';
import {
  capacityLevel, capacityStatus, intakeBytesAllowed, regularTransactionCount, serializedByteLength, utf8ByteLength,
  writeBytesAllowed,
} from '../../src/domain/capacity';
import { correctEntry, postEntry } from '../../src/domain/commands';
import { BACKUP_MAX_BYTES, ENVELOPE_RESERVE_BYTES, INTAKE_BYTE_LIMIT, MIB, REGULAR_TRANSACTION_QUOTA } from '../../src/domain/limits';
import type { CorrectInput, Dataset, PostInput } from '../../src/domain/model';
import { summarize } from '../../src/domain/report';
import { validateDataset } from '../../src/domain/validate';
import { cashInput, goldenBook, opCash, openingAdjustment, testUuid, unwrap } from '../fixtures/book';
import { bulkBook, bulkId, nearLimit, notesOfBytes, WIDE_NOTE } from '../fixtures/bulk';

// A04 / NFR-01 / TECH_SPEC §4: the 10.000 quota limits intake only; the byte
// budget stops intake at 18 MiB and every growing write at 20 MiB, measured on
// the serialized candidate before commit. One test per threshold (A07).

const BIG = 60_000;

function newIncome(notes: { publicNote: string; privateNote: string } = { publicNote: '', privateNote: '' }): PostInput {
  return { ...cashInput('income', 0x90, '2026-10-20', opCash(5000)), ...notes };
}

function bulkCorrection(notes: { publicNote: string; privateNote: string } = { publicNote: '', privateNote: '' }): CorrectInput {
  return {
    commandId: testUuid(0x2a0), targetId: bulkId(0), reason: 'nominal salah', reversalId: testUuid(0x1a0), at: '2026-10-21T00:00:00.000Z',
    replacement: { ...cashInput('income', 0xa1, '2026-10-02', opCash(2)), ...notes },
  };
}

describe('byte measurement', () => {
  test('utf8ByteLength matches the real UTF-8 encoding', () => {
    for (const text of ['', 'abc', 'Rp1.000', 'é', '€', '😀', 'a😀b€', '"\\\n']) {
      expect(utf8ByteLength(text)).toBe(Buffer.byteLength(text, 'utf8'));
    }
  });

  test('serializedByteLength is the compact dataset JSON plus the envelope reserve', () => {
    const data = goldenBook();
    expect(serializedByteLength(data)).toBe(Buffer.byteLength(JSON.stringify(data), 'utf8') + ENVELOPE_RESERVE_BYTES);
  });

  test('intake byte threshold is inclusive at exactly 18 MiB', () => {
    expect(intakeBytesAllowed(INTAKE_BYTE_LIMIT)).toBe(true);
    expect(intakeBytesAllowed(INTAKE_BYTE_LIMIT + 1)).toBe(false);
    expect(INTAKE_BYTE_LIMIT).toBe(18 * MIB);
  });

  test('write byte threshold is inclusive at exactly 20 MiB', () => {
    expect(writeBytesAllowed(BACKUP_MAX_BYTES)).toBe(true);
    expect(writeBytesAllowed(BACKUP_MAX_BYTES + 1)).toBe(false);
    expect(BACKUP_MAX_BYTES).toBe(20 * MIB);
  });
});

describe('capacity levels (TECH_SPEC §4 warnings at 80%/95%)', () => {
  test.each([
    [0, 0, 'ok'], [7_999, 0, 'ok'], [8_000, 0, 'warning'], [9_499, 0, 'warning'], [9_500, 0, 'critical'],
    [9_999, 0, 'critical'], [10_000, 0, 'full'],
    [0, Math.ceil(INTAKE_BYTE_LIMIT * 0.8) - 1, 'ok'], [0, Math.ceil(INTAKE_BYTE_LIMIT * 0.8), 'warning'],
    [0, Math.ceil(INTAKE_BYTE_LIMIT * 0.95), 'critical'], [0, INTAKE_BYTE_LIMIT, 'full'],
  ] as const)('%i regular transactions and %i bytes is %s', (count, bytes, level) => {
    expect(capacityLevel(count, bytes)).toBe(level);
  });

  test('regular count excludes opening, reversal and replacement', () => {
    expect(regularTransactionCount(goldenBook())).toBe(3);
  });
});

describe('transaction quota (A04, PRODUCT_SPEC §2.6)', () => {
  test('with 9.999 regular transactions the 10.000th is accepted', { timeout: BIG }, () => {
    const data = unwrap(postEntry(bulkBook(REGULAR_TRANSACTION_QUOTA - 1), newIncome()));
    expect(regularTransactionCount(data)).toBe(REGULAR_TRANSACTION_QUOTA);
  });

  test('with 9.999 regular transactions a correction adds two entries beyond 10.000 physical and stays valid', { timeout: BIG }, () => {
    const data = unwrap(correctEntry(bulkBook(REGULAR_TRANSACTION_QUOTA - 1), bulkCorrection()));
    expect(data.entries.length).toBeGreaterThan(REGULAR_TRANSACTION_QUOTA);
    expect(regularTransactionCount(data)).toBe(REGULAR_TRANSACTION_QUOTA - 1);
    expect(validateDataset(data).ok).toBe(true);
  });

  test('with 10.000 regular transactions new intake is LIMIT_EXCEEDED and nothing changes', { timeout: BIG }, () => {
    const base = bulkBook(REGULAR_TRANSACTION_QUOTA);
    const entryCount = base.entries.length;
    expect(postEntry(base, newIncome())).toMatchObject({ ok: false, error: { code: 'LIMIT_EXCEEDED' } });
    expect(base.entries).toHaveLength(entryCount);
  });

  test('with 10.000 regular transactions a correction is still accepted', { timeout: BIG }, () => {
    expect(correctEntry(bulkBook(REGULAR_TRANSACTION_QUOTA), bulkCorrection()).ok).toBe(true);
  });

  test('with 10.000 regular transactions an opening adjustment is still accepted', { timeout: BIG }, () => {
    expect(adjustOpening(bulkBook(REGULAR_TRANSACTION_QUOTA), openingAdjustment(1_200_000)).ok).toBe(true);
  });

  test('with 10.000 regular transactions reports stay available and status reports full intake', { timeout: BIG }, () => {
    const data = bulkBook(REGULAR_TRANSACTION_QUOTA);
    expect(unwrap(summarize(data, { from: '2026-10-01', to: '2026-10-31' })).income).toBe(REGULAR_TRANSACTION_QUOTA);
    expect(capacityStatus(data)).toMatchObject({ regularCount: REGULAR_TRANSACTION_QUOTA, level: 'full', intakeOpen: false, writeOpen: true });
  });

  test('a dataset with 10.001 regular transactions is rejected by validation (restore/import)', { timeout: BIG }, () => {
    const base = bulkBook(REGULAR_TRANSACTION_QUOTA);
    const extra = { ...newIncome(), reversalOf: null, replacesId: null, adjustmentOf: null, reason: null };
    expect(validateDataset({ ...base, entries: [...base.entries, extra] })).toMatchObject({ ok: false, error: { code: 'LIMIT_EXCEEDED' } });
  });
});

describe('byte budget on the serialized candidate (A04, TECH_SPEC §4)', () => {
  const postProbe = (data: Dataset) => unwrap(postEntry(data, newIncome()));
  const correctProbe = (data: Dataset) => unwrap(correctEntry(data, bulkCorrection()));

  test('an intake whose candidate is exactly 18 MiB is accepted', { timeout: BIG }, () => {
    const { base, gap } = nearLimit(INTAKE_BYTE_LIMIT, postProbe);
    const data = unwrap(postEntry(base, newIncome(notesOfBytes(gap))));
    expect(serializedByteLength(data)).toBe(INTAKE_BYTE_LIMIT);
  });

  test('an intake whose candidate is one byte over 18 MiB is LIMIT_EXCEEDED', { timeout: BIG }, () => {
    const { base, gap } = nearLimit(INTAKE_BYTE_LIMIT, postProbe);
    expect(postEntry(base, newIncome(notesOfBytes(gap + 1)))).toMatchObject({ ok: false, error: { code: 'LIMIT_EXCEEDED' } });
  });

  test('a correction whose candidate is exactly 20 MiB is accepted', { timeout: BIG }, () => {
    const { base, gap } = nearLimit(BACKUP_MAX_BYTES, correctProbe);
    const data = unwrap(correctEntry(base, bulkCorrection(notesOfBytes(gap))));
    expect(serializedByteLength(data)).toBe(BACKUP_MAX_BYTES);
  });

  test('a correction whose candidate is one byte over 20 MiB is LIMIT_EXCEEDED', { timeout: BIG }, () => {
    const { base, gap } = nearLimit(BACKUP_MAX_BYTES, correctProbe);
    expect(correctEntry(base, bulkCorrection(notesOfBytes(gap + 1)))).toMatchObject({ ok: false, error: { code: 'LIMIT_EXCEEDED' } });
  });

  describe('correction reserve between 18 and 20 MiB', () => {
    const reserveBook = () => bulkBook(Math.floor((19 * MIB) / 2400), WIDE_NOTE);

    test('the reserve book is past the intake limit and below the write limit', { timeout: BIG }, () => {
      const bytes = serializedByteLength(reserveBook());
      expect(bytes).toBeGreaterThan(INTAKE_BYTE_LIMIT);
      expect(bytes).toBeLessThan(BACKUP_MAX_BYTES);
      expect(capacityStatus(reserveBook())).toMatchObject({ level: 'full', intakeOpen: false, writeOpen: true });
    });

    test('new intake is LIMIT_EXCEEDED once the dataset is past 18 MiB', { timeout: BIG }, () => {
      expect(postEntry(reserveBook(), newIncome())).toMatchObject({ ok: false, error: { code: 'LIMIT_EXCEEDED' } });
    });

    test('a correction still fits in the reserve past 18 MiB', { timeout: BIG }, () => {
      expect(correctEntry(reserveBook(), bulkCorrection()).ok).toBe(true);
    });

    test('an opening adjustment still fits in the reserve past 18 MiB', { timeout: BIG }, () => {
      expect(adjustOpening(reserveBook(), openingAdjustment(1_200_000)).ok).toBe(true);
    });
  });
});
