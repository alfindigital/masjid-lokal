import type { Dataset, Entry } from '../../src/domain/model';
import {
  BANK_ID, BOOK_COMMAND_ID, BOOK_ID, BUILDING_ID, CASH_ID, DONATION_ID, MAINTENANCE_ID,
  OPENING_COMMAND_ID, OPENING_ID, OPERATIONAL_ID, testUuid,
} from './ids';

// Hand-written dataset covering every entry kind, independent of the commands,
// so validateDataset is tested against data that did not come from postEntry.

export const RAW = {
  income: testUuid(0x102),
  expense: testUuid(0x103),
  transfer: testUuid(0x104),
  reversal: testUuid(0x105),
  replacement: testUuid(0x106),
  adjustment: testUuid(0x107),
} as const;

function entry(fields: Partial<Entry> & Pick<Entry, 'id' | 'commandId' | 'kind' | 'date' | 'postings'>): Entry {
  return {
    categoryId: null, publicNote: '', privateNote: '', reversalOf: null, replacesId: null,
    adjustmentOf: null, reason: null, createdAt: '2026-10-20T01:00:00.000Z', ...fields,
  };
}

const cash = (amount: number) => ({ fundId: OPERATIONAL_ID, accountId: CASH_ID, amount });
const bank = (amount: number) => ({ fundId: OPERATIONAL_ID, accountId: BANK_ID, amount });

function entries(): Entry[] {
  return [
    entry({ id: OPENING_ID, commandId: OPENING_COMMAND_ID, kind: 'opening', date: '2026-10-01', postings: [cash(1000000)], createdAt: '2026-10-01T00:00:01.000Z' }),
    entry({ id: RAW.income, commandId: testUuid(0x202), kind: 'income', date: '2026-10-17', categoryId: DONATION_ID, postings: [cash(200000)], publicNote: 'Infak Jumat' }),
    entry({ id: RAW.expense, commandId: testUuid(0x203), kind: 'expense', date: '2026-10-18', categoryId: MAINTENANCE_ID, postings: [cash(-100000)] }),
    entry({ id: RAW.transfer, commandId: testUuid(0x204), kind: 'transfer', date: '2026-10-19', postings: [cash(-300000), bank(300000)], reason: 'setor kas ke bank' }),
    entry({ id: RAW.reversal, commandId: testUuid(0x205), kind: 'reversal', date: '2026-10-18', postings: [cash(100000)], reversalOf: RAW.expense, reason: 'salah ketik nominal' }),
    entry({ id: RAW.replacement, commandId: testUuid(0x206), kind: 'expense', date: '2026-10-18', categoryId: MAINTENANCE_ID, postings: [cash(-80000)], replacesId: RAW.expense }),
    entry({ id: RAW.adjustment, commandId: testUuid(0x207), kind: 'adjustment', date: '2026-10-01', postings: [cash(200000)], adjustmentOf: OPENING_ID, reason: 'Koreksi pencatatan awal' }),
  ];
}

export function rawDataset(): Dataset {
  const at = '2026-10-20T01:00:00.000Z';
  return {
    book: { id: BOOK_ID, name: 'Masjid Contoh', startDate: '2026-10-01', timeZone: 'Asia/Jakarta', currency: 'IDR', createdAt: '2026-10-01T00:00:00.000Z' },
    revision: 0,
    funds: [{ id: OPERATIONAL_ID, name: 'Operasional', archived: false }, { id: BUILDING_ID, name: 'Pembangunan', archived: false }],
    accounts: [{ id: CASH_ID, name: 'Kas', archived: false }, { id: BANK_ID, name: 'Bank', archived: false }],
    categories: [
      { id: DONATION_ID, name: 'Donasi', archived: false, kind: 'income' },
      { id: MAINTENANCE_ID, name: 'Pemeliharaan', archived: false, kind: 'expense' },
    ],
    entries: entries(),
    auditEvents: [
      { id: BOOK_ID, at: '2026-10-01T00:00:00.000Z', action: 'create_book', entryIds: [], reason: '', commandId: BOOK_COMMAND_ID },
      { id: OPENING_ID, at: '2026-10-01T00:00:01.000Z', action: 'post', entryIds: [OPENING_ID], reason: '', commandId: OPENING_COMMAND_ID },
      { id: RAW.income, at, action: 'post', entryIds: [RAW.income], reason: '', commandId: testUuid(0x202) },
      { id: RAW.expense, at, action: 'post', entryIds: [RAW.expense], reason: '', commandId: testUuid(0x203) },
      { id: RAW.transfer, at, action: 'post', entryIds: [RAW.transfer], reason: 'setor kas ke bank', commandId: testUuid(0x204) },
      { id: RAW.reversal, at, action: 'correct', entryIds: [RAW.reversal, RAW.replacement], reason: 'salah ketik nominal', commandId: testUuid(0x205) },
      { id: RAW.adjustment, at, action: 'adjust_opening', entryIds: [RAW.adjustment], reason: 'Koreksi pencatatan awal', commandId: testUuid(0x207) },
    ],
  };
}

/** Returns the element or throws, so tests stay free of non-null assertions. */
export function at<T>(list: readonly T[], index: number): T {
  const item = list[index];
  if (item === undefined) throw new Error(`no item at ${String(index)}`);
  return item;
}

export function entryById(data: Dataset, id: string): Entry {
  const found = data.entries.find((item) => item.id === id);
  if (found === undefined) throw new Error(`no entry ${id}`);
  return found;
}
