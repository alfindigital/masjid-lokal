import { ok, type Result } from '../../domain/errors';
import type { Dataset, EntryKind, Id, LocalDate, Master, Period, Summary, TimeZone } from '../../domain/model';
import { countedPostings, summarize } from '../../domain/report';
import { formatDate, formatDateTime } from '../../ui/format';
import { masterName, memoByDataset } from '../ledger/ledger-view';
import { proposeFridayPeriod, type PeriodProposal } from './period';

// Public report view model (FR-05/FR-06, TECH_SPEC §2.4). The summary is the
// domain `summarize`; the lines are the in-period part of the domain
// `countedPostings`, the same output summarize sums, so balance before the
// period + Σ line amounts = closing balance for the same filter. A corrected
// original and its reversal are cancelled (left out); the replacement is
// listed under its own date and marked.
// Public outputs never carry privateNote or Entry.reason (SECURITY T05, A05):
// ReportLine has no field for them.

export interface ReportLine {
  entryId: Id; date: LocalDate; kind: Exclude<EntryKind, 'reversal'>;
  /** Replacement of a corrected entry. */
  replacement: boolean;
  category: string; fund: string; account: string;
  /** Signed posting amount: positive = masuk, negative = keluar. */
  amount: number;
  publicNote: string;
}

export interface ReportModel {
  bookName: string; timeZone: TimeZone; revision: number;
  period: Period; fundLabel: string; accountLabel: string;
  /** File-name safe filter slug, e.g. "dana-pembangunan-akun-semua". */
  filterSlug: string;
  summary: Summary; lines: ReportLine[];
  /** Reversed (corrected) entries in the period that are not counted. */
  correctedCount: number;
}

/** Optional metadata of one published copy. `issuedAt` is a UTC timestamp from the UI boundary. */
export interface ReportMeta { issuedAt?: string }

/** DESIGN_SPEC §7 human labels, in the order every output shows them. */
export const SUMMARY_FIELDS: readonly { key: keyof Summary; label: string }[] = [
  { key: 'openingBalance', label: 'Saldo sebelum periode' },
  { key: 'openingMovements', label: 'Saldo awal yang dicatat' },
  { key: 'adjustments', label: 'Koreksi saldo awal' },
  { key: 'income', label: 'Uang masuk' },
  { key: 'expense', label: 'Uang keluar' },
  { key: 'transferIn', label: 'Pindah dana masuk' },
  { key: 'transferOut', label: 'Pindah dana keluar' },
  { key: 'closingBalance', label: 'Saldo akhir' },
];

export const TRANSFER_NOTE = 'Pindah dana antar akun atau dana bukan uang masuk atau uang keluar.';

const ALL_SLUG = 'semua';

function filterLabel(list: readonly Master[], id: Id | undefined, all: string): string {
  return id === undefined ? all : masterName(list, id);
}

function slugify(name: string): string {
  return name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** "semua" without a filter; otherwise the master name slug, made unique by an id fragment when needed. */
function filterSlug(list: readonly Master[], id: Id | undefined): string {
  if (id === undefined) return ALL_SLUG;
  const master = list.find((item) => item.id === id);
  const slug = master === undefined ? '' : slugify(master.name);
  const clash = slug === '' || slug === ALL_SLUG || list.some((item) => item.id !== id && slugify(item.name) === slug);
  return clash ? [slug, slugify(id).slice(0, 8)].filter((part) => part !== '').join('-') : slug;
}

function computeReport(data: Dataset, period: Period): Result<ReportModel> {
  const summary = summarize(data, period);
  if (!summary.ok) return summary;
  const count = countedPostings(data, period);
  if (!count.ok) return count;
  const lines: ReportLine[] = [];
  for (const { entry, posting, bucket } of count.value.counted) {
    if (bucket === 'openingBalance' || entry.kind === 'reversal') continue;
    lines.push({
      entryId: entry.id, date: entry.date, kind: entry.kind, replacement: entry.replacesId !== null,
      category: masterName(data.categories, entry.categoryId),
      fund: masterName(data.funds, posting.fundId), account: masterName(data.accounts, posting.accountId),
      amount: posting.amount, publicNote: entry.publicNote,
    });
  }
  const correctedCount = new Set(count.value.cancelled.filter((item) => item.role === 'reversal').map((item) => item.entry.id)).size;
  return ok({
    bookName: data.book.name, timeZone: data.book.timeZone, revision: data.revision,
    period: { ...period },
    fundLabel: filterLabel(data.funds, period.fundId, 'Semua dana'),
    accountLabel: filterLabel(data.accounts, period.accountId, 'Semua akun'),
    filterSlug: `dana-${filterSlug(data.funds, period.fundId)}-akun-${filterSlug(data.accounts, period.accountId)}`,
    summary: summary.value, lines, correctedCount,
  });
}

function periodKey(period: Period): string {
  return [period.from, period.to, period.fundId ?? '', period.accountId ?? ''].join('|');
}

const cacheFor = memoByDataset(() => new Map<string, Result<ReportModel>>());

/** Report for a period and filter, cached per dataset object and period (NFR-02). Do not mutate the result. */
export function buildReport(data: Dataset, period: Period): Result<ReportModel> {
  const cache = cacheFor(data);
  const key = periodKey(period);
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  const report = computeReport(data, period);
  cache.set(key, report);
  return report;
}

/** "Uang masuk", "Pindah dana keluar (pengganti koreksi)", ... */
export function lineLabel(line: ReportLine): string {
  const base: Record<ReportLine['kind'], string> = {
    opening: 'Saldo awal yang dicatat', adjustment: 'Koreksi saldo awal', income: 'Uang masuk', expense: 'Uang keluar',
    transfer: line.amount > 0 ? 'Pindah dana masuk' : 'Pindah dana keluar',
  };
  return line.replacement ? `${base[line.kind]} (pengganti koreksi)` : base[line.kind];
}

export function periodLabel(period: Period): string {
  return `${formatDate(period.from)} s.d. ${formatDate(period.to)}`;
}

export function versionLabel(model: ReportModel, meta: ReportMeta): string {
  const version = `Versi buku ${String(model.revision)}`;
  return meta.issuedAt === undefined ? version : `${version} | Diterbitkan ${formatDateTime(meta.issuedAt, model.timeZone)}`;
}

export function correctedLabel(model: ReportModel): string | null {
  return model.correctedCount === 0 ? null : `Catatan yang dikoreksi dan tidak dihitung: ${String(model.correctedCount)}`;
}

/** Form values of the report selectors; empty fund/account = all. */
export interface ReportSelection { from: string; to: string; fundId: string; accountId: string }

export function selectionPeriod(selection: ReportSelection): Period {
  return {
    from: selection.from, to: selection.to,
    ...(selection.fundId === '' ? {} : { fundId: selection.fundId }),
    ...(selection.accountId === '' ? {} : { accountId: selection.accountId }),
  };
}

export function isProposal(selection: ReportSelection, proposal: PeriodProposal): boolean {
  return selection.from === proposal.period.from && selection.to === proposal.period.to;
}

/** FLOW-02: the range is always visible; the label says where it came from. */
export function proposalLabel(selection: ReportSelection, proposal: PeriodProposal): string {
  if (!isProposal(selection, proposal)) return 'Rentang pilihan sendiri.';
  return proposal.kind === 'weekly'
    ? 'Usulan Laporan Jumat: Sabtu sampai Jumat.'
    : 'Periode khusus: sejak tanggal mulai buku, karena belum ada satu pekan Sabtu sampai Jumat penuh.';
}

/** laporan-kas-2026-10-17-sd-2026-10-23-dana-semua-akun-semua-versi-6.csv */
export function csvFileName(model: ReportModel): string {
  return `laporan-kas-${model.period.from}-sd-${model.period.to}-${model.filterSlug}-versi-${String(model.revision)}.csv`;
}

/** Report page state bound to one book (id, start date, time zone). */
export interface ReportPageState { bookKey: string; proposal: PeriodProposal; selection: ReportSelection }

function bookKey(data: Dataset): string {
  return [data.book.id, data.book.startDate, data.book.timeZone].join('|');
}

/** Initial state: the Friday proposal for `today` (in book.timeZone, from the UI boundary), no filter. */
export function reportPageState(data: Dataset, today: LocalDate): ReportPageState {
  const proposal = proposeFridayPeriod(today, data.book.startDate);
  return { bookKey: bookKey(data), proposal, selection: { ...proposal.period, fundId: '', accountId: '' } };
}

/**
 * State for the dataset now shown. Another book (e.g. after a restore) gets a
 * fresh proposal and no filter; a fund/account id the dataset does not have
 * is reset to "all". Returns the same object when nothing changes, and reads
 * `today` only when a fresh proposal is needed.
 */
export function syncReportPageState(state: ReportPageState, data: Dataset, today: () => LocalDate): ReportPageState {
  if (state.bookKey !== bookKey(data)) return reportPageState(data, today());
  const { fundId, accountId } = state.selection;
  const fundOk = fundId === '' || data.funds.some((fund) => fund.id === fundId);
  const accountOk = accountId === '' || data.accounts.some((account) => account.id === accountId);
  if (fundOk && accountOk) return state;
  return { ...state, selection: { ...state.selection, fundId: fundOk ? fundId : '', accountId: accountOk ? accountId : '' } };
}
