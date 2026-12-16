import { beforeEach, describe, expect, test, vi } from 'vitest';
import { postEntry } from '../../src/domain/commands';
import type { Dataset, LocalDate, PostInput } from '../../src/domain/model';
import { balanceThrough } from '../../src/domain/report';
import * as validate from '../../src/domain/validate';
import { entryWarnings } from '../../src/features/ledger/ledger-view';
import { formatDate, formatRupiah } from '../../src/ui/format';
import {
  buildingCash, cashInput, goldenBook, goldenIncome, makeBook, opBank, opCash, transferInput, unwrap,
} from '../fixtures/book';

// F1 (final fix wave, NFR-02): the pre-save warnings must not build and validate a
// candidate book. The old implementation (postEntry + balanceThrough on the
// candidate) is kept here as the oracle: for every valid command both agree.

vi.mock('../../src/domain/validate', async (importOriginal) => {
  const original = await importOriginal<typeof validate>();
  return { ...original, collectDatasetIssues: vi.fn(original.collectDatasetIssues), validateDataset: vi.fn(original.validateDataset) };
});

const TODAY: LocalDate = '2026-10-23';

function cellLabel(data: Dataset, fundId: string, accountId: string): string {
  const name = (list: readonly { id: string; name: string }[], id: string) => list.find((item) => item.id === id)?.name ?? '';
  return `${name(data.funds, fundId)} / ${name(data.accounts, accountId)}`;
}

/** The pre-F1 implementation: validates the whole candidate, then reads balances from it. */
function oracle(data: Dataset, input: PostInput, today: LocalDate): string[] {
  const candidate = postEntry(data, input);
  if (!candidate.ok) return [];
  const warnings: string[] = [];
  if (input.date > today) warnings.push(`Tanggal ${formatDate(input.date)} setelah hari ini (${formatDate(today)}).`);
  for (const posting of input.postings) {
    const after = balanceThrough(candidate.value, '9999-12-31', { fundId: posting.fundId, accountId: posting.accountId });
    if (after < 0) warnings.push(`Saldo ${cellLabel(data, posting.fundId, posting.accountId)} menjadi ${formatRupiah(after)}.`);
  }
  return warnings;
}

const overdrawn = () => unwrap(postEntry(makeBook(), cashInput('expense', 40, '2026-10-17', opCash(-1_500_000))));

const CASES: readonly { name: string; data: () => Dataset; input: PostInput }[] = [
  { name: 'ordinary income', data: makeBook, input: goldenIncome() },
  { name: 'future income', data: makeBook, input: cashInput('income', 41, '2026-10-30', opCash(1000)) },
  { name: 'expense below zero', data: makeBook, input: cashInput('expense', 42, '2026-10-17', opCash(-1_500_000)) },
  { name: 'expense to exactly zero', data: makeBook, input: cashInput('expense', 43, '2026-10-17', opCash(-1_000_000)) },
  { name: 'future expense below zero', data: goldenBook, input: cashInput('expense', 44, '2026-11-02', opCash(-5_000_000)) },
  { name: 'expense from an empty cell', data: goldenBook, input: cashInput('expense', 45, '2026-10-20', buildingCash(-1)) },
  { name: 'transfer within balance', data: goldenBook, input: transferInput(46, '2026-10-21', opCash(-20_000), opBank(20_000)) },
  { name: 'transfer below zero', data: goldenBook, input: transferInput(47, '2026-10-21', opBank(-400_000), opCash(400_000)) },
  { name: 'transfer from an empty cell', data: goldenBook, input: transferInput(48, '2026-10-21', buildingCash(-5), opCash(5)) },
  { name: 'retry of a stored command (balance already negative)', data: overdrawn, input: cashInput('expense', 40, '2026-10-17', opCash(-1_500_000)) },
  { name: 'retry of a stored command', data: goldenBook, input: goldenIncome() },
];

describe('entryWarnings (F1: no candidate on the pre-save path)', () => {
  beforeEach(() => { vi.mocked(validate.collectDatasetIssues).mockClear(); vi.mocked(validate.validateDataset).mockClear(); });

  for (const item of CASES) {
    test(`matches the candidate-based oracle: ${item.name}`, () => {
      const data = item.data();
      expect(entryWarnings(data, item.input, TODAY)).toEqual(oracle(data, item.input, TODAY));
    });
  }

  test('the oracle cases include each warning kind (the comparison is not vacuous)', () => {
    const all = CASES.flatMap((item) => oracle(item.data(), item.input, TODAY));
    expect(all.some((text) => text.startsWith('Tanggal '))).toBe(true);
    expect(all.some((text) => text.includes('menjadi -Rp'))).toBe(true);
  });

  test('never validates a dataset (no candidate is built)', () => {
    const data = goldenBook();
    vi.mocked(validate.collectDatasetIssues).mockClear();
    vi.mocked(validate.validateDataset).mockClear();
    for (const item of CASES) entryWarnings(data, item.input, TODAY);
    expect(validate.collectDatasetIssues).not.toHaveBeenCalled();
    expect(validate.validateDataset).not.toHaveBeenCalled();
  });

  test('a command id already used for another entry has no warnings (the save reports DUPLICATE_COMMAND)', () => {
    const conflicting = { ...cashInput('expense', 2, '2026-11-30', opCash(-9_000_000)) };
    expect(entryWarnings(goldenBook(), conflicting, TODAY)).toEqual([]);
  });
});
