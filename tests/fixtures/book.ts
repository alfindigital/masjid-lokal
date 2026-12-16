import { adjustOpening } from '../../src/domain/adjustments';
import { correctEntry, createDataset, postEntry, postOpening } from '../../src/domain/commands';
import type { Result } from '../../src/domain/errors';
import type {
  AdjustOpeningInput, CashInput, CorrectInput, Dataset, Posting, PostInput, TransferInput,
} from '../../src/domain/model';
import {
  BANK_ID, BOOK_COMMAND_ID, BOOK_ID, BUILDING_ID, CASH_ID, DONATION_ID, MAINTENANCE_ID,
  OPENING_COMMAND_ID, OPENING_ID, OPERATIONAL_ID, testUuid,
} from './ids';

export {
  BANK_ID, BOOK_COMMAND_ID, BOOK_ID, BUILDING_ID, CASH_ID, DONATION_ID, MAINTENANCE_ID,
  OPENING_COMMAND_ID, OPENING_ID, OPERATIONAL_ID, testUuid,
} from './ids';

// Golden financial fixture (docs/ACCEPTANCE_MATRIX.md). Every dataset here is
// built through the domain commands, never as a hardcoded expected summary.

export function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message} ${JSON.stringify(result.error.fields ?? {})}`);
  return result.value;
}

export const opCash = (amount: number): Posting => ({ fundId: OPERATIONAL_ID, accountId: CASH_ID, amount });
export const opBank = (amount: number): Posting => ({ fundId: OPERATIONAL_ID, accountId: BANK_ID, amount });
export const buildingCash = (amount: number): Posting => ({ fundId: BUILDING_ID, accountId: CASH_ID, amount });

/** Entry n uses id 0x100+n and command id 0x200+n; n ≥ 2 (1 is the opening). */
export function cashInput(kind: 'income' | 'expense', n: number, date: string, posting: Posting): CashInput {
  return {
    kind, id: testUuid(0x100 + n), commandId: testUuid(0x200 + n), date,
    categoryId: kind === 'income' ? DONATION_ID : MAINTENANCE_ID,
    publicNote: '', privateNote: '', createdAt: `${date}T02:00:${String(n % 60).padStart(2, '0')}.000Z`,
    postings: [posting],
  };
}

export function transferInput(n: number, date: string, from: Posting, to: Posting, reason = 'setor kas ke bank'): TransferInput {
  return {
    kind: 'transfer', id: testUuid(0x100 + n), commandId: testUuid(0x200 + n), date, categoryId: null,
    publicNote: '', privateNote: '', createdAt: `${date}T03:00:${String(n % 60).padStart(2, '0')}.000Z`,
    postings: [from, to], reason,
  };
}

export const GOLDEN = {
  income: testUuid(0x102),
  expense: testUuid(0x103),
  transfer: testUuid(0x104),
  reversal: testUuid(0x105),
  correctionCommand: testUuid(0x205),
  replacement: testUuid(0x106),
} as const;

export const goldenIncome = (): PostInput => cashInput('income', 2, '2026-10-17', opCash(200000));
export const goldenExpense = (): PostInput => cashInput('expense', 3, '2026-10-18', opCash(-100000));
export const goldenTransfer = (): PostInput => transferInput(4, '2026-10-19', opCash(-300000), opBank(300000));

export function goldenCorrection(): CorrectInput {
  return {
    commandId: GOLDEN.correctionCommand, targetId: GOLDEN.expense, reason: 'salah ketik nominal',
    reversalId: GOLDEN.reversal, at: '2026-10-20T01:00:00.000Z',
    replacement: { ...cashInput('expense', 6, '2026-10-18', opCash(-80000)), createdAt: '2026-10-20T01:00:00.000Z' },
  };
}

/**
 * startDate 2026-10-01, Asia/Jakarta, revision 0, operational/building funds,
 * cash/bank accounts, donation(income)/maintenance(expense), opening
 * operational/cash Rp1.000.000.
 */
export function makeBook(): Dataset {
  const created = unwrap(createDataset({
    commandId: BOOK_COMMAND_ID,
    book: { id: BOOK_ID, name: 'Masjid Contoh', startDate: '2026-10-01', timeZone: 'Asia/Jakarta', createdAt: '2026-10-01T00:00:00.000Z' },
    funds: [{ id: OPERATIONAL_ID, name: 'Operasional', archived: false }, { id: BUILDING_ID, name: 'Pembangunan', archived: false }],
    accounts: [{ id: CASH_ID, name: 'Kas', archived: false }, { id: BANK_ID, name: 'Bank', archived: false }],
    categories: [
      { id: DONATION_ID, name: 'Donasi', archived: false, kind: 'income' },
      { id: MAINTENANCE_ID, name: 'Pemeliharaan', archived: false, kind: 'expense' },
    ],
  }));
  return unwrap(postOpening(created, {
    id: OPENING_ID, commandId: OPENING_COMMAND_ID, fundId: OPERATIONAL_ID, accountId: CASH_ID,
    amount: 1_000_000, createdAt: '2026-10-01T00:00:01.000Z',
  }));
}

/** makeBook without income/expense/transfer (A01). */
export function openingOnlyBook(): Dataset {
  return makeBook();
}

export function openingAdjustment(correctOpeningAmount: number, n = 0x30): AdjustOpeningInput {
  return {
    id: testUuid(0x100 + n), commandId: testUuid(0x200 + n), openingId: OPENING_ID,
    correctOpeningAmount, reason: 'Koreksi pencatatan awal', at: '2026-10-02T00:00:00.000Z',
  };
}

/** openingOnlyBook + adjustOpening(correctOpeningAmount=1.200.000) (A02). */
export function adjustedOpeningBook(): Dataset {
  return unwrap(adjustOpening(openingOnlyBook(), openingAdjustment(1_200_000)));
}

/** Income 200k (17 Oct), expense 100k corrected to 80k (18 Oct), cash→bank transfer 300k (19 Oct). */
export function goldenBook(): Dataset {
  let data = makeBook();
  data = unwrap(postEntry(data, goldenIncome()));
  data = unwrap(postEntry(data, goldenExpense()));
  data = unwrap(postEntry(data, goldenTransfer()));
  return unwrap(correctEntry(data, goldenCorrection()));
}
