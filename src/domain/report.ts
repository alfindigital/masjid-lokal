import { inLedgerOrder } from './balances';
import { fail, ok, type Result } from './errors';
import type { Dataset, Entry, Id, LocalDate, Period, Posting, Summary } from './model';
import { isLocalDate } from './primitives';

// Period summary (TECH_SPEC §2.4, FR-05). Conventions:
// - Business dates are compared as YYYY-MM-DD strings; the range is inclusive.
// - expense and transferOut are reported as positive numbers.
// - openingMovements (opening entries in range) and adjustments (opening
//   corrections in range) are separate fields, never income/expense.
// - An original income/expense/transfer that has a reversal, and that
//   reversal, are both left out of income/expense/transfer totals; they always
//   share a date and cells, so they cancel inside the period. The replacement
//   counts under its own kind and date.
// - closingBalance = openingBalance + openingMovements + adjustments + income
//   − expense + transferIn − transferOut = sum of postings through `to`.

export interface BalanceFilter { fundId?: Id; accountId?: Id }

function matches(posting: Posting, filter: BalanceFilter): boolean {
  return (filter.fundId === undefined || posting.fundId === filter.fundId)
    && (filter.accountId === undefined || posting.accountId === filter.accountId);
}

/** Sum of every posting dated on or before `through` for the filter (TECH_SPEC §2.4 balance). */
export function balanceThrough(data: Dataset, through: LocalDate, filter: BalanceFilter = {}): number {
  let total = 0;
  for (const entry of data.entries) {
    if (entry.date > through) continue;
    for (const posting of entry.postings) if (matches(posting, filter)) total += posting.amount;
  }
  return total;
}

/**
 * Balance of every fund/account cell that has a posting on or before
 * `through`, in order of first appearance. Used for carry-forward openings.
 */
export function cellBalances(data: Dataset, through: LocalDate): Posting[] {
  const cells = new Map<string, Posting>();
  for (const entry of data.entries) {
    if (entry.date > through) continue;
    for (const posting of entry.postings) {
      const key = `${posting.fundId}|${posting.accountId}`;
      const cell = cells.get(key) ?? { fundId: posting.fundId, accountId: posting.accountId, amount: 0 };
      cells.set(key, { ...cell, amount: cell.amount + posting.amount });
    }
  }
  return [...cells.values()];
}

export type Bucket = keyof Omit<Summary, 'closingBalance'>;

/** A posting that counts in one Summary bucket; `value` is its contribution (expense/transferOut positive). */
export interface CountedPosting { entry: Entry; posting: Posting; bucket: Bucket; value: number }
/** An in-period posting left out because its entry is a reversal or a reversed original (they cancel). */
export interface CancelledPosting { entry: Entry; posting: Posting; role: 'reversal' | 'reversed' }
export interface PostingCount { counted: CountedPosting[]; cancelled: CancelledPosting[] }

function bucketOf(entry: Entry, amount: number): [Bucket, number] | null {
  switch (entry.kind) {
    case 'opening': return ['openingMovements', amount];
    case 'adjustment': return ['adjustments', amount];
    case 'reversal': return null;
    case 'income': return ['income', amount];
    case 'expense': return ['expense', -amount];
    case 'transfer': return amount > 0 ? ['transferIn', amount] : ['transferOut', -amount];
  }
}

function checkPeriod(data: Dataset, period: Period): Result<null> {
  if (!isLocalDate(period.from)) return fail('VALIDATION_ERROR', 'Tanggal awal tidak valid.', { from: 'Tanggal tidak ada di kalender.' });
  if (!isLocalDate(period.to)) return fail('VALIDATION_ERROR', 'Tanggal akhir tidak valid.', { to: 'Tanggal tidak ada di kalender.' });
  if (period.from > period.to) return fail('VALIDATION_ERROR', 'Tanggal awal harus sebelum atau sama dengan tanggal akhir.', { to: 'Sebelum tanggal awal.' });
  if (period.fundId !== undefined && !data.funds.some((fund) => fund.id === period.fundId)) {
    return fail('INVALID_REFERENCE', 'Dana tidak ditemukan.', { fundId: 'Tidak ditemukan.' });
  }
  if (period.accountId !== undefined && !data.accounts.some((account) => account.id === period.accountId)) {
    return fail('INVALID_REFERENCE', 'Akun tidak ditemukan.', { accountId: 'Tidak ditemukan.' });
  }
  return ok(null);
}

function limitExceeded<T>(): Result<T> {
  return fail('LIMIT_EXCEEDED', 'Total laporan melebihi batas angka yang aman.');
}

/**
 * The single counting rule of TECH_SPEC §2.4 for a period and filter, in
 * canonical ledger order: every matching posting dated through `to` either
 * counts in one bucket (before `from` → openingBalance) or, when its entry is
 * a reversal or a reversed original inside the period, is cancelled.
 * summarize sums this output; report lines list its in-period part.
 */
export function countedPostings(data: Dataset, period: Period): Result<PostingCount> {
  const checked = checkPeriod(data, period);
  if (!checked.ok) return checked;
  const filter: BalanceFilter = { ...(period.fundId === undefined ? {} : { fundId: period.fundId }), ...(period.accountId === undefined ? {} : { accountId: period.accountId }) };
  const reversed = new Set(data.entries.flatMap((entry) => (entry.kind === 'reversal' && entry.reversalOf !== null ? [entry.reversalOf] : [])));
  const counted: CountedPosting[] = [];
  const cancelled: CancelledPosting[] = [];
  for (const entry of inLedgerOrder(data.entries)) {
    if (entry.date > period.to) continue;
    for (const posting of entry.postings) {
      if (!matches(posting, filter)) continue;
      if (entry.date < period.from) {
        counted.push({ entry, posting, bucket: 'openingBalance', value: posting.amount });
        continue;
      }
      if (entry.kind === 'reversal' || reversed.has(entry.id)) {
        cancelled.push({ entry, posting, role: entry.kind === 'reversal' ? 'reversal' : 'reversed' });
        continue;
      }
      const bucket = bucketOf(entry, posting.amount);
      if (bucket !== null) counted.push({ entry, posting, bucket: bucket[0], value: bucket[1] });
    }
  }
  return ok({ counted, cancelled });
}

export function summarize(data: Dataset, period: Period): Result<Summary> {
  const count = countedPostings(data, period);
  if (!count.ok) return count;
  const sums: Record<Bucket, number> = { openingBalance: 0, openingMovements: 0, adjustments: 0, income: 0, expense: 0, transferIn: 0, transferOut: 0 };
  for (const item of count.value.counted) {
    sums[item.bucket] += item.value;
    if (!Number.isSafeInteger(sums[item.bucket])) return limitExceeded();
  }
  const closingBalance = sums.openingBalance + sums.openingMovements + sums.adjustments + sums.income
    - sums.expense + sums.transferIn - sums.transferOut;
  if (!Number.isSafeInteger(closingBalance)) return limitExceeded();
  return ok({ ...sums, closingBalance });
}
