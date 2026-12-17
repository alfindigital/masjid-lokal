import { describe, expect, test } from 'vitest';
import { correctEntry, postEntry } from '../../src/domain/commands';
import { addMaster } from '../../src/domain/masters';
import { computeTargetProgress } from '../../src/domain/targets';
import { rupiahTerbilang } from '../../src/domain/terbilang';
import {
  BUILDING_ID,
  buildingCash,
  cashInput,
  DONATION_ID,
  makeBook,
  opBank,
  opCash,
  OPERATIONAL_ID,
  testUuid,
  transferInput,
  unwrap,
} from '../fixtures/book';

describe('computeTargetProgress (FR-08, TECH_SPEC §2.4)', () => {
  test('computes deterministic progress from net income matching fundId since startDate', () => {
    let data = makeBook();
    // Before target startDate (must be ignored)
    data = unwrap(postEntry(data, cashInput('income', 10, '2026-10-05', buildingCash(2_000_000))));
    // Matching income on and after target startDate
    data = unwrap(postEntry(data, cashInput('income', 11, '2026-10-10', buildingCash(4_000_000))));
    data = unwrap(postEntry(data, cashInput('income', 12, '2026-10-15', buildingCash(6_000_000))));
    // Income to a different fund (must be ignored)
    data = unwrap(postEntry(data, cashInput('income', 13, '2026-10-15', opCash(5_000_000))));
    // Expense from Building fund (must not subtract from collected donation progress)
    data = unwrap(postEntry(data, cashInput('expense', 14, '2026-10-16', buildingCash(-1_000_000))));
    // Transfer into Building fund (transfer is not income)
    data = unwrap(postEntry(data, transferInput(15, '2026-10-17', opCash(-500_000), buildingCash(500_000))));

    const progress = computeTargetProgress(
      {
        fundId: BUILDING_ID,
        categoryId: null,
        targetAmount: 25_000_000,
        startDate: '2026-10-10',
      },
      data,
    );

    expect(progress).toEqual({
      collectedAmount: 10_000_000,
      targetAmount: 25_000_000,
      remainingAmount: 15_000_000,
      percent: 40,
      clampedPercent: 40,
      entryCount: 2,
      isReached: false,
    });
  });

  test('excludes reversed original income and counts only its corrected replacement', () => {
    let data = makeBook();
    const original = cashInput('income', 20, '2026-10-12', buildingCash(5_000_000));
    data = unwrap(postEntry(data, original));
    data = unwrap(correctEntry(data, {
      commandId: testUuid(0x221),
      targetId: original.id,
      reason: 'Koreksi nominal donasi pembangunan',
      reversalId: testUuid(0x121),
      at: '2026-10-13T01:00:00.000Z',
      replacement: {
        ...cashInput('income', 22, '2026-10-12', buildingCash(3_000_000)),
        createdAt: '2026-10-13T01:00:00.000Z',
      },
    }));

    const progress = computeTargetProgress(
      {
        fundId: BUILDING_ID,
        categoryId: null,
        targetAmount: 10_000_000,
        startDate: '2026-10-01',
      },
      data,
    );

    expect(progress.collectedAmount).toBe(3_000_000);
    expect(progress.percent).toBe(30);
    expect(progress.entryCount).toBe(1);
  });

  test('filters by categoryId and optional endDate, and allows percent above 100 while clamping bar width', () => {
    let data = makeBook();
    const wakafCatId = testUuid(0x501);
    data = unwrap(addMaster(data, {
      collection: 'categories',
      id: wakafCatId,
      name: 'Wakaf Tunai',
      kind: 'income',
      commandId: testUuid(0x502),
      at: '2026-10-02T00:00:00.000Z',
    }));

    data = unwrap(postEntry(data, {
      ...cashInput('income', 30, '2026-10-10', opBank(6_000_000)),
      categoryId: wakafCatId,
    }));
    data = unwrap(postEntry(data, {
      ...cashInput('income', 31, '2026-10-20', buildingCash(6_000_000)),
      categoryId: wakafCatId,
    }));
    // Regular Donasi category (must be ignored for wakafCatId target)
    data = unwrap(postEntry(data, {
      ...cashInput('income', 32, '2026-10-15', opCash(9_000_000)),
      categoryId: DONATION_ID,
    }));
    // After endDate (must be ignored)
    data = unwrap(postEntry(data, {
      ...cashInput('income', 33, '2026-11-01', buildingCash(1_000_000)),
      categoryId: wakafCatId,
    }));

    const progress = computeTargetProgress(
      {
        fundId: null,
        categoryId: wakafCatId,
        targetAmount: 10_000_000,
        startDate: '2026-10-01',
        endDate: '2026-10-31',
      },
      data,
    );

    expect(progress).toEqual({
      collectedAmount: 12_000_000,
      targetAmount: 10_000_000,
      remainingAmount: 0,
      percent: 120,
      clampedPercent: 100,
      entryCount: 2,
      isReached: true,
    });
  });

  test('does not report 100% before targetAmount is actually reached', () => {
    let data = makeBook();
    data = unwrap(postEntry(data, cashInput('income', 40, '2026-10-10', opCash(9_999_000))));
    const progress = computeTargetProgress(
      {
        fundId: OPERATIONAL_ID,
        categoryId: null,
        targetAmount: 10_000_000,
        startDate: '2026-10-01',
      },
      data,
    );
    expect(progress.percent).toBe(99);
    expect(progress.remainingAmount).toBe(1_000);
    expect(progress.isReached).toBe(false);
  });

  test('returns 0% with full remainingAmount when no matching entries exist and supports combined fundId+categoryId filter', () => {
    let data = makeBook();
    const emptyProgress = computeTargetProgress(
      {
        fundId: BUILDING_ID,
        categoryId: DONATION_ID,
        targetAmount: 5_000_000,
        startDate: '2026-10-01',
      },
      data,
    );
    expect(emptyProgress).toEqual({
      collectedAmount: 0,
      targetAmount: 5_000_000,
      remainingAmount: 5_000_000,
      percent: 0,
      clampedPercent: 0,
      entryCount: 0,
      isReached: false,
    });

    data = unwrap(postEntry(data, cashInput('income', 41, '2026-10-10', buildingCash(1_000_000))));
    data = unwrap(postEntry(data, cashInput('income', 42, '2026-10-10', opCash(2_000_000))));
    const combined = computeTargetProgress(
      {
        fundId: BUILDING_ID,
        categoryId: DONATION_ID,
        targetAmount: 5_000_000,
        startDate: '2026-10-01',
      },
      data,
    );
    expect(combined.collectedAmount).toBe(1_000_000);
    expect(combined.percent).toBe(20);
    expect(combined.entryCount).toBe(1);
  });
});

describe('rupiahTerbilang (FR-07 donation receipt)', () => {
  test.each([
    [0, 'Nol rupiah'],
    [1, 'Satu rupiah'],
    [10, 'Sepuluh rupiah'],
    [11, 'Sebelas rupiah'],
    [15, 'Lima belas rupiah'],
    [20, 'Dua puluh rupiah'],
    [45, 'Empat puluh lima rupiah'],
    [100, 'Seratus rupiah'],
    [101, 'Seratus satu rupiah'],
    [111, 'Seratus sebelas rupiah'],
    [250, 'Dua ratus lima puluh rupiah'],
    [1_000, 'Seribu rupiah'],
    [1_001, 'Seribu satu rupiah'],
    [1_100, 'Seribu seratus rupiah'],
    [2_000, 'Dua ribu rupiah'],
    [11_000, 'Sebelas ribu rupiah'],
    [21_000, 'Dua puluh satu ribu rupiah'],
    [101_000, 'Seratus satu ribu rupiah'],
    [1_000_000, 'Satu juta rupiah'],
    [1_001_000, 'Satu juta seribu rupiah'],
    [1_120_000, 'Satu juta seratus dua puluh ribu rupiah'],
    [15_750_500, 'Lima belas juta tujuh ratus lima puluh ribu lima ratus rupiah'],
    [1_000_000_000, 'Satu miliar rupiah'],
    [1_000_000_000_000, 'Satu triliun rupiah'],
    [-50_000, 'Minus lima puluh ribu rupiah'],
  ])('%i -> %s', (amount, expected) => {
    expect(rupiahTerbilang(amount)).toBe(expected);
  });

  test('throws RangeError for non-integer, NaN, or amounts beyond MAX_RUPIAH', () => {
    expect(() => rupiahTerbilang(12.5)).toThrow(RangeError);
    expect(() => rupiahTerbilang(Number.NaN)).toThrow(RangeError);
    expect(() => rupiahTerbilang(1_000_000_000_001)).toThrow(RangeError);
    expect(() => rupiahTerbilang(-1_000_000_000_001)).toThrow(RangeError);
  });
});
