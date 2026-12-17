import { describe, expect, test } from 'vitest';
import { correctEntry, postEntry } from '../../src/domain/commands';
import type { Dataset, Period, Summary } from '../../src/domain/model';
import { countedPostings, summarize } from '../../src/domain/report';
import { buildPublicReportLines } from '../../src/worker/routes/reports';
import {
  BANK_ID, BUILDING_ID, CASH_ID, GOLDEN, OPERATIONAL_ID, adjustedOpeningBook, buildingCash, goldenBook, opBank, opCash,
  testUuid, transferInput, unwrap,
} from '../fixtures/book';

// T05 fix 2 (TECH_SPEC §2.4): one domain helper decides which posting counts
// in which Summary bucket (filter, before-period, reversal pairs). summarize
// sums its output and the report lines list its in-period output, so the two
// cannot drift apart.

function withFundTransfer(): Dataset {
  return unwrap(postEntry(goldenBook(), transferInput(0x40, '2026-10-20', opCash(-50000), buildingCash(50000), 'alokasi dana pembangunan')));
}

function withReversedTransfer(): Dataset {
  return unwrap(correctEntry(goldenBook(), {
    commandId: testUuid(0x260), targetId: GOLDEN.transfer, reason: 'nominal setoran salah', reversalId: testUuid(0x160),
    at: '2026-10-21T00:00:00.000Z', replacement: transferInput(0x61, '2026-10-19', opCash(-250000), opBank(250000)),
  }));
}

const books: [string, () => Dataset][] = [
  ['golden', goldenBook], ['adjusted opening', adjustedOpeningBook], ['fund transfer', withFundTransfer], ['reversed transfer', withReversedTransfer],
];
const periods: Period[] = [
  { from: '2026-10-01', to: '2026-10-31' }, { from: '2026-10-17', to: '2026-10-23' }, { from: '2026-10-18', to: '2026-10-19' },
  { from: '2026-10-01', to: '2026-10-31', fundId: BUILDING_ID }, { from: '2026-10-01', to: '2026-10-31', accountId: BANK_ID },
  { from: '2026-10-17', to: '2026-10-23', fundId: OPERATIONAL_ID, accountId: CASH_ID },
];
const cases = books.flatMap(([name, make]) => periods.map((period) => ({ name, make, period })));

describe('countedPostings', () => {
  test.each(cases)('the sums of its buckets are exactly the Summary — $name $period', ({ make, period }) => {
    const data = make();
    const counted = unwrap(countedPostings(data, period));
    const sums: Summary = { openingBalance: 0, openingMovements: 0, adjustments: 0, income: 0, expense: 0, transferIn: 0, transferOut: 0, closingBalance: 0 };
    for (const item of counted.counted) sums[item.bucket] += item.value;
    sums.closingBalance = sums.openingBalance + sums.openingMovements + sums.adjustments + sums.income - sums.expense + sums.transferIn - sums.transferOut;
    expect(sums).toEqual(unwrap(summarize(data, period)));
  });

  test.each(cases)('report lines are its in-period counted postings in ledger order — $name $period', ({ make, period }) => {
    const data = make();
    const counted = unwrap(countedPostings(data, period)).counted.filter((item) => item.bucket !== 'openingBalance');
    const lines = buildPublicReportLines(counted, {
      funds: data.funds.map((f, idx) => ({ id: f.id, name: f.name, archived: f.archived, isRestricted: false, sortOrder: idx })),
      accounts: data.accounts.map((a, idx) => ({ id: a.id, name: a.name, archived: a.archived, sortOrder: idx })),
      categories: data.categories.map((c, idx) => ({ id: c.id, name: c.name, kind: c.kind, icon: 'tag', color: 'emerald', archived: c.archived, sortOrder: idx })),
    });
    expect(lines.map((line) => [line.entryId, line.amount])).toEqual(counted.map((item) => [item.entry.id, item.posting.amount]));
  });

  test('a reversed original and its reversal are reported as cancelled, not counted', () => {
    const result = unwrap(countedPostings(goldenBook(), { from: '2026-10-17', to: '2026-10-23' }));
    expect(result.counted.some((item) => item.entry.id === GOLDEN.expense || item.entry.id === GOLDEN.reversal)).toBe(false);
    expect(result.cancelled.map((item) => [item.entry.id, item.role])).toEqual([[GOLDEN.expense, 'reversed'], [GOLDEN.reversal, 'reversal']]);
  });

  test('expense and transfer out are positive bucket values while the posting keeps its sign', () => {
    const result = unwrap(countedPostings(goldenBook(), { from: '2026-10-17', to: '2026-10-23' }));
    const expense = result.counted.find((item) => item.bucket === 'expense');
    expect(expense).toMatchObject({ value: 80000, posting: { amount: -80000 } });
    expect(result.counted.find((item) => item.bucket === 'transferOut')).toMatchObject({ value: 300000, posting: { amount: -300000 } });
  });

  test('an invalid period is refused like summarize', () => {
    expect(countedPostings(goldenBook(), { from: '2026-10-23', to: '2026-10-01' })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });
});
