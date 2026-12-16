import { adjustOpening } from '../../domain/adjustments';
import { inLedgerOrder } from '../../domain/balances';
import { capacityStatus } from '../../domain/capacity';
import { isCommandUsed } from '../../domain/command-support';
import { correctEntry, postEntry } from '../../domain/commands';
import { ok, type Result } from '../../domain/errors';
import type { AdjustOpeningInput, CorrectInput, Dataset, Entry, EntryKind, Id, LocalDate, Master, OpeningInput, Posting, PostInput } from '../../domain/model';
import { balanceThrough } from '../../domain/report';
import { formatDate, formatRupiah } from '../../ui/format';

// Ledger view model. Every figure comes from a domain function
// (balanceThrough, postEntry, correctEntry, adjustOpening, capacityStatus);
// components only render these values (AGENTS.md: no balance math in UI).

/** Upper bound for "every posting", for balanceThrough. */
const ALL_DATES: LocalDate = '9999-12-31';

/**
 * Caches a view model per dataset object (NFR-02). Datasets are immutable
 * (every command returns a new object), so identity is a safe key; a form
 * keystroke re-renders with the same dataset and reuses the result.
 */
export function memoByDataset<T>(compute: (data: Dataset) => T): (data: Dataset) => T {
  const cache = new WeakMap<Dataset, T>();
  return (data) => {
    if (cache.has(data)) return cache.get(data) as T;
    const value = compute(data);
    cache.set(data, value);
    return value;
  };
}

export interface BalanceLine { id: Id; name: string; archived: boolean; amount: number }
export interface Balances { total: number; accounts: BalanceLine[]; funds: BalanceLine[] }

export const balances = memoByDataset((data: Dataset): Balances => ({
    total: balanceThrough(data, ALL_DATES),
    accounts: data.accounts.map((account) => ({ ...account, amount: balanceThrough(data, ALL_DATES, { accountId: account.id }) })),
    funds: data.funds.map((fund) => ({ ...fund, amount: balanceThrough(data, ALL_DATES, { fundId: fund.id }) })),
}));

/** Master name for history; archived masters stay readable with a marker. */
export function masterName(list: readonly Master[], id: Id | null): string {
  const master = list.find((item) => item.id === id);
  if (master === undefined) return '';
  return master.archived ? `${master.name} (diarsipkan)` : master.name;
}

export const KIND_LABEL: Record<EntryKind, string> = {
  opening: 'Saldo awal', income: 'Uang masuk', expense: 'Uang keluar', transfer: 'Pindahkan dana',
  reversal: 'Pembalik', adjustment: 'Koreksi saldo awal',
};

export type RowStatus = 'normal' | 'corrected' | 'reversal' | 'replacement';

export interface LedgerRow {
  id: Id; kind: EntryKind; date: LocalDate; category: string; cells: string;
  /** Signed for cash/opening/adjustment/reversal of cash; moved amount for transfers. */
  amount: number;
  publicNote: string; privateNote: string; reason: string | null;
  status: RowStatus; pairId: Id | null; correctable: boolean; openingAdjustable: boolean;
}

export interface LedgerFilter { from?: LocalDate; to?: LocalDate; fundId?: Id; accountId?: Id }

function cellName(data: Dataset, posting: Posting): string {
  return `${masterName(data.funds, posting.fundId)} / ${masterName(data.accounts, posting.accountId)}`;
}

function isMovement(entry: Entry): boolean {
  return entry.postings.length === 2;
}

function rowAmount(entry: Entry): number {
  if (isMovement(entry)) return Math.abs(entry.postings[0]?.amount ?? 0);
  return entry.postings[0]?.amount ?? 0;
}

/** Fund/account text of one entry, as its ledger row shows it (for a dialog target, without building every row). */
export function entryCells(data: Dataset, entry: Entry): string {
  return rowCells(data, entry);
}

function rowCells(data: Dataset, entry: Entry): string {
  const [first, second] = entry.postings;
  if (first === undefined) return '';
  if (second === undefined) return cellName(data, first);
  const [from, to] = first.amount < 0 ? [first, second] : [second, first];
  return `${cellName(data, from)} → ${cellName(data, to)}`;
}

function statusOf(entry: Entry, reversals: ReadonlyMap<Id, Id>): { status: RowStatus; pairId: Id | null } {
  if (entry.kind === 'reversal') return { status: 'reversal', pairId: entry.reversalOf };
  const reversal = reversals.get(entry.id);
  if (reversal !== undefined) return { status: 'corrected', pairId: reversal };
  if (entry.replacesId !== null) return { status: 'replacement', pairId: entry.replacesId };
  return { status: 'normal', pairId: null };
}

function inFilter(entry: Entry, filter: LedgerFilter): boolean {
  if (filter.from !== undefined && entry.date < filter.from) return false;
  if (filter.to !== undefined && entry.date > filter.to) return false;
  return entry.postings.some((posting) => (filter.fundId === undefined || posting.fundId === filter.fundId)
    && (filter.accountId === undefined || posting.accountId === filter.accountId));
}

/** Rows newest first (reverse canonical ledger order), filtered by date/fund/account. */
export function ledgerRows(data: Dataset, filter: LedgerFilter): LedgerRow[] {
  const reversals = new Map(data.entries.flatMap((entry) => (entry.kind === 'reversal' && entry.reversalOf !== null ? [[entry.reversalOf, entry.id] as const] : [])));
  return inLedgerOrder(data.entries).reverse().filter((entry) => inFilter(entry, filter)).map((entry) => {
    const { status, pairId } = statusOf(entry, reversals);
    return {
      id: entry.id, kind: entry.kind, date: entry.date, category: masterName(data.categories, entry.categoryId),
      cells: rowCells(data, entry), amount: rowAmount(entry), publicNote: entry.publicNote, privateNote: entry.privateNote,
      reason: entry.reason, status, pairId,
      correctable: ['income', 'expense', 'transfer'].includes(entry.kind) && status !== 'corrected',
      openingAdjustable: entry.kind === 'opening',
    };
  });
}

/** Rows rendered at first and added by "Tampilkan lebih banyak" (F5, NFR-02: a window, not 10.000 items). */
export const LEDGER_PAGE_SIZE = 100;

/** Smallest window (whole pages, never smaller than `current`) that contains the row at `index`. */
export function ledgerWindowFor(index: number, current: number): number {
  return Math.max(current, (Math.floor(index / LEDGER_PAGE_SIZE) + 1) * LEDGER_PAGE_SIZE);
}

const COUNT = new Intl.NumberFormat('id-ID');

/** How many of the filtered rows the window shows. */
export function ledgerWindowText(shown: number, total: number): string {
  return shown >= total
    ? `Menampilkan semua ${COUNT.format(total)} catatan.`
    : `Menampilkan ${COUNT.format(shown)} dari ${COUNT.format(total)} catatan, terbaru dulu.`;
}

/**
 * Messages that need the operator's confirmation before saving (USER_FLOW FLOW-01): future date, negative balance.
 * F1 (NFR-02): never builds or validates a candidate; the cell balance after the entry is the current
 * balance plus the posting. A retry of a stored command adds nothing (the domain returns the same book);
 * a command id already used for something else has no warnings because the save reports DUPLICATE_COMMAND.
 * Other invalid commands may still show warnings; the save then shows the domain error.
 */
export function entryWarnings(data: Dataset, input: PostInput, today: LocalDate): string[] {
  // Only a used command id reaches priorCommand's 'same'/'conflict' branch, which returns before any validation.
  const stored = isCommandUsed(data, input.commandId) ? postEntry(data, input) : null;
  if (stored !== null && !stored.ok) return [];
  const pending = stored === null;
  const warnings: string[] = [];
  if (input.date > today) warnings.push(`Tanggal ${formatDate(input.date)} setelah hari ini (${formatDate(today)}).`);
  for (const posting of input.postings) {
    const before = balanceThrough(data, ALL_DATES, { fundId: posting.fundId, accountId: posting.accountId });
    const after = pending ? before + posting.amount : before;
    if (after < 0) warnings.push(`Saldo ${cellName(data, posting)} menjadi ${formatRupiah(after)}.`);
  }
  return warnings;
}

export interface PreviewLine { date: LocalDate; amount: number; cells: string }
export interface CorrectionPreview { original: PreviewLine; reversal: PreviewLine; replacement: PreviewLine; reason: string }

function line(data: Dataset, entry: Entry): PreviewLine {
  return { date: entry.date, amount: rowAmount(entry), cells: rowCells(data, entry) };
}

/** Validates the whole correction with the domain, then describes its three entries (FR-04). */
export function previewCorrection(data: Dataset, input: CorrectInput): Result<CorrectionPreview> {
  const candidate = correctEntry(data, input);
  if (!candidate.ok) return candidate;
  const find = (id: Id) => candidate.value.entries.find((entry) => entry.id === id);
  const original = find(input.targetId);
  const reversal = find(input.reversalId);
  const replacement = find(input.replacement.id);
  if (original === undefined || reversal === undefined || replacement === undefined) {
    return { ok: false, error: { code: 'INVALID_REFERENCE', message: 'Transaksi yang dikoreksi tidak ditemukan.' } };
  }
  const reversalLine = isMovement(reversal) ? line(data, reversal) : { ...line(data, reversal), amount: reversal.postings[0]?.amount ?? 0 };
  return ok({ original: line(data, original), reversal: reversalLine, replacement: line(data, replacement), reason: input.reason });
}

/** A negative opening for another cell needs confirmation (PRODUCT_SPEC §1.2). */
export function openingWarnings(data: Dataset, input: OpeningInput): string[] {
  if (input.amount >= 0) return [];
  return [`Saldo awal ${cellName(data, input)} akan tercatat ${formatRupiah(input.amount)}.`];
}

export interface AdjustmentPreview { recorded: number; correct: number; delta: number; warnings: string[] }

/**
 * Delta of an opening correction, read from the adjustment the domain would
 * append (A02), plus the confirmations TECH_SPEC §2.4 keeps for adjustments:
 * a negative corrected value and a cell balance that ends below zero.
 */
export function previewAdjustment(data: Dataset, input: AdjustOpeningInput): Result<AdjustmentPreview> {
  const candidate = adjustOpening(data, input);
  if (!candidate.ok) return candidate;
  const adjustment = candidate.value.entries.find((entry) => entry.id === input.id);
  const posting = adjustment?.postings[0];
  const delta = posting?.amount ?? 0;
  const warnings: string[] = [];
  if (input.correctOpeningAmount < 0) warnings.push(`Nilai saldo awal yang benar di bawah nol (${formatRupiah(input.correctOpeningAmount)}).`);
  if (posting !== undefined) {
    const after = balanceThrough(candidate.value, ALL_DATES, { fundId: posting.fundId, accountId: posting.accountId });
    if (after < 0) warnings.push(`Saldo ${cellName(data, posting)} menjadi ${formatRupiah(after)}.`);
  }
  return ok({ recorded: input.correctOpeningAmount - delta, correct: input.correctOpeningAmount, delta, warnings });
}

export interface CapacityNotice { intakeOpen: boolean; message: string | null }

/** A04: warnings at 80/95 %, intake closed when full; corrections and reading stay available. Cached per dataset. */
export const capacityNotice = memoByDataset((data: Dataset): CapacityNotice => {
  const status = capacityStatus(data);
  const used = `${String(status.regularCount)} dari ${String(status.regularQuota)} transaksi biasa`;
  switch (status.level) {
    case 'ok': return { intakeOpen: status.intakeOpen, message: null };
    case 'warning': return { intakeOpen: status.intakeOpen, message: `Kapasitas buku hampir penuh (${used}). Siapkan arsip dan buku baru.` };
    case 'critical': return { intakeOpen: status.intakeOpen, message: `Kapasitas buku tinggal sedikit (${used}). Simpan cadangan dan siapkan buku baru.` };
    case 'full': return {
      intakeOpen: status.intakeOpen,
      message: `Kapasitas catatan baru penuh (${used}). Koreksi, daftar catatan dan cadangan tetap tersedia; arsipkan buku ini dan buat buku baru untuk catatan baru.`,
    };
  }
});
