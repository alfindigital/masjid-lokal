import type { ErrorCode, Issue } from './errors';
import { cellKey, checkRunningBalances } from './balances';
import { REGULAR_TRANSACTION_QUOTA } from './limits';
import type { Category, Dataset, Entry, Posting } from './model';
import { isMeaningfulReason } from './primitives';

// Ledger invariants over a shape-valid Dataset (TECH_SPEC §2.4). Every rule
// reports an Issue with a path into the dataset; nothing is repaired.

const CORRECTABLE: readonly Entry['kind'][] = ['income', 'expense', 'transfer'];

interface Index {
  data: Dataset;
  entries: Map<string, Entry>;
  funds: Set<string>;
  accounts: Set<string>;
  categories: Map<string, Category>;
  reversalCount: Map<string, number>;
}

class Issues {
  constructor(readonly list: Issue[]) {}

  add(path: string, message: string, code: ErrorCode = 'VALIDATION_ERROR'): void {
    this.list.push({ code, path, message });
  }

  require(ok: boolean, path: string, message: string, code: ErrorCode = 'VALIDATION_ERROR'): void {
    if (!ok) this.add(path, message, code);
  }
}

/** income/expense/transfer that is not a replacement: the intake quota unit (TECH_SPEC §4). */
export function isRegularTransaction(entry: Entry): boolean {
  return CORRECTABLE.includes(entry.kind) && entry.replacesId === null;
}

function unique(out: Issues, values: readonly string[], path: string, key: string): void {
  const seen = new Set<string>();
  values.forEach((value, index) => {
    if (seen.has(value)) out.add(`${path}[${String(index)}].${key}`, `${key} ganda dalam ${path}.`);
    seen.add(value);
  });
}

function buildIndex(data: Dataset): Index {
  const reversalCount = new Map<string, number>();
  for (const entry of data.entries) {
    if (entry.kind === 'reversal' && entry.reversalOf !== null) {
      reversalCount.set(entry.reversalOf, (reversalCount.get(entry.reversalOf) ?? 0) + 1);
    }
  }
  return {
    data, reversalCount,
    entries: new Map(data.entries.map((entry) => [entry.id, entry])),
    funds: new Set(data.funds.map((fund) => fund.id)),
    accounts: new Set(data.accounts.map((account) => account.id)),
    categories: new Map(data.categories.map((category) => [category.id, category])),
  };
}

function checkCommon(out: Issues, ix: Index, entry: Entry, path: string): void {
  out.require(entry.date >= ix.data.book.startDate, `${path}.date`, 'Tanggal sebelum tanggal mulai buku.');
  entry.postings.forEach((posting, index) => {
    const at = `${path}.postings[${String(index)}]`;
    out.require(ix.funds.has(posting.fundId), `${at}.fundId`, 'Dana tidak ditemukan.', 'INVALID_REFERENCE');
    out.require(ix.accounts.has(posting.accountId), `${at}.accountId`, 'Akun tidak ditemukan.', 'INVALID_REFERENCE');
  });
  const links = { categoryId: entry.categoryId, reversalOf: entry.reversalOf, replacesId: entry.replacesId, adjustmentOf: entry.adjustmentOf };
  const allowed: Record<Entry['kind'], readonly string[]> = {
    opening: [], income: ['categoryId', 'replacesId'], expense: ['categoryId', 'replacesId'],
    transfer: ['replacesId'], reversal: ['reversalOf'], adjustment: ['adjustmentOf'],
  };
  for (const [key, value] of Object.entries(links)) {
    if (value !== null && !allowed[entry.kind].includes(key)) out.add(`${path}.${key}`, `Kolom ${key} harus null untuk ${entry.kind}.`);
  }
}

function checkReason(out: Issues, entry: Entry, path: string, required: boolean): void {
  if (required) {
    out.require(entry.reason !== null && isMeaningfulReason(entry.reason), `${path}.reason`, 'Alasan wajib diisi.');
  } else {
    out.require(entry.reason === null, `${path}.reason`, `Alasan harus null untuk ${entry.kind}.`);
  }
}

function singlePosting(out: Issues, entry: Entry, path: string): Posting | null {
  const [first] = entry.postings;
  if (entry.postings.length !== 1 || first === undefined) {
    out.add(`${path}.postings`, 'Harus tepat satu posting.');
    return null;
  }
  return first;
}

function checkCash(out: Issues, ix: Index, entry: Entry, path: string): void {
  checkReason(out, entry, path, false);
  const posting = singlePosting(out, entry, path);
  if (posting !== null) {
    const positive = entry.kind === 'income';
    out.require(positive ? posting.amount > 0 : posting.amount < 0, `${path}.postings[0].amount`,
      positive ? 'Pemasukan harus bernilai positif.' : 'Pengeluaran harus bernilai negatif pada posting.');
  }
  if (entry.categoryId === null) {
    out.add(`${path}.categoryId`, 'Kategori wajib diisi.');
    return;
  }
  const category = ix.categories.get(entry.categoryId);
  if (category === undefined) out.add(`${path}.categoryId`, 'Kategori tidak ditemukan.', 'INVALID_REFERENCE');
  else out.require(category.kind === entry.kind, `${path}.categoryId`, 'Jenis kategori tidak sesuai jenis transaksi.');
}

function checkTransfer(out: Issues, entry: Entry, path: string): void {
  checkReason(out, entry, path, true);
  const [from, to] = entry.postings;
  if (entry.postings.length !== 2 || from === undefined || to === undefined) {
    out.add(`${path}.postings`, 'Transfer harus tepat dua posting.');
    return;
  }
  out.require(from.amount !== 0 && to.amount !== 0, `${path}.postings`, 'Posting transfer tidak boleh nol.');
  out.require(from.amount + to.amount === 0, `${path}.postings`, 'Jumlah dua posting transfer harus nol.');
  out.require(cellKey(from) !== cellKey(to), `${path}.postings`, 'Dana/akun sumber dan tujuan harus berbeda.');
}

function isInverse(postings: readonly Posting[], target: readonly Posting[]): boolean {
  return postings.length === target.length && postings.every((posting, index) => {
    const original = target[index];
    return original !== undefined && cellKey(posting) === cellKey(original) && posting.amount === -original.amount;
  });
}

function checkReversal(out: Issues, ix: Index, entry: Entry, path: string): void {
  checkReason(out, entry, path, true);
  const target = entry.reversalOf === null ? undefined : ix.entries.get(entry.reversalOf);
  if (target === undefined) {
    out.add(`${path}.reversalOf`, 'Transaksi yang dibalik tidak ditemukan.', 'INVALID_REFERENCE');
    return;
  }
  out.require(CORRECTABLE.includes(target.kind), `${path}.reversalOf`, 'Hanya pemasukan, pengeluaran atau transfer yang dapat dibalik.');
  out.require(entry.date === target.date, `${path}.date`, 'Tanggal pembalik harus sama dengan transaksi asal.');
  out.require(isInverse(entry.postings, target.postings), `${path}.postings`, 'Posting pembalik harus kebalikan tepat transaksi asal.');
}

function checkOpening(out: Issues, entry: Entry, path: string, startDate: string): void {
  checkReason(out, entry, path, false);
  singlePosting(out, entry, path);
  out.require(entry.date === startDate, `${path}.date`, 'Saldo awal harus bertanggal mulai buku.');
}

function checkAdjustment(out: Issues, ix: Index, entry: Entry, path: string): void {
  checkReason(out, entry, path, true);
  out.require(entry.date === ix.data.book.startDate, `${path}.date`, 'Koreksi saldo awal harus bertanggal mulai buku.');
  const posting = singlePosting(out, entry, path);
  if (posting !== null) out.require(posting.amount !== 0, `${path}.postings[0].amount`, 'Koreksi saldo awal tidak boleh nol.');
  const opening = entry.adjustmentOf === null ? undefined : ix.entries.get(entry.adjustmentOf);
  if (opening === undefined) {
    out.add(`${path}.adjustmentOf`, 'Saldo awal yang dikoreksi tidak ditemukan.', 'INVALID_REFERENCE');
    return;
  }
  if (opening.kind !== 'opening') {
    out.add(`${path}.adjustmentOf`, 'Adjustment hanya untuk saldo awal.');
    return;
  }
  const [openingPosting] = opening.postings;
  out.require(posting === null || openingPosting === undefined || cellKey(posting) === cellKey(openingPosting),
    `${path}.postings`, 'Adjustment harus pada dana/akun yang sama dengan saldo awal.');
}

function checkEntry(out: Issues, ix: Index, entry: Entry, path: string): void {
  checkCommon(out, ix, entry, path);
  switch (entry.kind) {
    case 'opening': checkOpening(out, entry, path, ix.data.book.startDate); break;
    case 'income':
    case 'expense': checkCash(out, ix, entry, path); break;
    case 'transfer': checkTransfer(out, entry, path); break;
    case 'reversal': checkReversal(out, ix, entry, path); break;
    case 'adjustment': checkAdjustment(out, ix, entry, path); break;
  }
}

function checkOnePerTarget(out: Issues, ix: Index): void {
  const openings = new Set<string>();
  const reversed = new Set<string>();
  const replaced = new Set<string>();
  ix.data.entries.forEach((entry, index) => {
    const path = `entries[${String(index)}]`;
    const [posting] = entry.postings;
    if (entry.kind === 'opening' && posting !== undefined) {
      if (openings.has(cellKey(posting))) out.add(`${path}.postings`, 'Dana/akun ini sudah memiliki saldo awal.');
      openings.add(cellKey(posting));
    }
    if (entry.kind === 'reversal' && entry.reversalOf !== null) {
      if (reversed.has(entry.reversalOf)) out.add(`${path}.reversalOf`, 'Transaksi ini sudah dibalik.', 'ALREADY_REVERSED');
      reversed.add(entry.reversalOf);
    }
    if (entry.replacesId !== null) checkReplacement(out, ix, entry.replacesId, `${path}.replacesId`, replaced);
  });
}

function checkReplacement(out: Issues, ix: Index, targetId: string, path: string, replaced: Set<string>): void {
  if (!ix.entries.has(targetId)) out.add(path, 'Transaksi yang diganti tidak ditemukan.', 'INVALID_REFERENCE');
  else if (!ix.reversalCount.has(targetId)) out.add(path, 'Pengganti hanya untuk transaksi yang sudah dibalik.');
  else if (replaced.has(targetId)) out.add(path, 'Transaksi ini sudah memiliki pengganti.');
  replaced.add(targetId);
}

function checkAudit(out: Issues, ix: Index): void {
  ix.data.auditEvents.forEach((event, index) => {
    const seen = new Set<string>();
    event.entryIds.forEach((id, position) => {
      const path = `auditEvents[${String(index)}].entryIds[${String(position)}]`;
      out.require(ix.entries.has(id), path, 'Entry audit tidak ditemukan.', 'INVALID_REFERENCE');
      out.require(!seen.has(id), path, 'Entry audit ganda.');
      seen.add(id);
    });
  });
}

/** Reports every ledger invariant violation of a shape-valid dataset. */
export function checkLedger(data: Dataset, issues: Issue[]): void {
  const out = new Issues(issues);
  const ids = (items: readonly { id: string }[]) => items.map((item) => item.id);
  unique(out, ids(data.funds), 'funds', 'id');
  unique(out, ids(data.accounts), 'accounts', 'id');
  unique(out, ids(data.categories), 'categories', 'id');
  unique(out, ids(data.entries), 'entries', 'id');
  unique(out, data.entries.map((entry) => entry.commandId), 'entries', 'commandId');
  unique(out, ids(data.auditEvents), 'auditEvents', 'id');
  unique(out, data.auditEvents.map((event) => event.commandId), 'auditEvents', 'commandId');
  const ix = buildIndex(data);
  data.entries.forEach((entry, index) => { checkEntry(out, ix, entry, `entries[${String(index)}]`); });
  checkOnePerTarget(out, ix);
  checkRunningBalances(data, issues);
  const regular = data.entries.filter(isRegularTransaction).length;
  out.require(regular <= REGULAR_TRANSACTION_QUOTA, 'entries', `Transaksi biasa melebihi kuota ${String(REGULAR_TRANSACTION_QUOTA)}.`, 'LIMIT_EXCEEDED');
  checkAudit(out, ix);
}
