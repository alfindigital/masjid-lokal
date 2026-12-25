import { t } from '../../ui/i18n';
import { evaluateRupiahExpression, formatRupiahInput } from '../../../domain/calculator';
import type { Result } from '../../../domain/errors';
import type { EntryKind, Id, Posting } from '../../../domain/model';
import { foreign, parseRupiah } from '../../ui/book-money';
import type {
  AccountDto,
  ApiError,
  CategoryDto,
  EntryDto,
  FundDto,
} from '../../../shared/contracts';
import { apiClient } from '../../api/client';

export interface LedgerOption {
  value: string;
  label: string;
}

export interface AlertSummaryItem {
  fieldId: string | null;
  text: string;
}

export const DISPLAY_PAGE_SIZE = 100;

export const ENTRY_KIND_LABEL: Record<EntryKind, string> = {
  opening: t("Saldo awal", "Opening balance"),
  income: t("Uang masuk", "Income"),
  expense: t("Uang keluar", "Expenses"),
  transfer: t("Pindah dana", "Transfer"),
  reversal: t("Pembalik", "Reversal"),
  adjustment: t("Penyesuaian awal", "Opening adjustment"),
};

const ALLOWED_CATEGORY_COLORS = new Set([
  'emerald',
  'teal',
  'blue',
  'amber',
  'violet',
  'rose',
  'slate',
  'indigo',
]);

export function categoryCircleClass(color: string): string {
  return `cat-${ALLOWED_CATEGORY_COLORS.has(color) ? color : 'slate'}`;
}

export function masterDisplayName(
  list: readonly { id: Id; name: string; archived: boolean }[],
  id: Id | null,
): string {
  if (id === null) return '';
  const item = list.find((candidate) => candidate.id === id);
  if (item === undefined) return '';
  return item.archived ? `${item.name} (diarsipkan)` : item.name;
}

export function firstActiveId(
  list: readonly { id: Id; archived: boolean }[],
  skipId?: Id,
): Id {
  const active = list.filter((item) => !item.archived);
  return (active.find((item) => item.id !== skipId) ?? active[0])?.id ?? '';
}

export function activeOrFallbackId(
  list: readonly { id: Id; archived: boolean }[],
  preferredId: Id,
  skipId?: Id,
): Id {
  if (list.some((item) => item.id === preferredId && !item.archived)) {
    return preferredId;
  }
  return firstActiveId(list, skipId);
}

export function activeFundOptions(funds: readonly FundDto[]): LedgerOption[] {
  return funds
    .filter((fund) => !fund.archived)
    .map((fund) => ({
      value: fund.id,
      label: fund.isRestricted ? `${fund.name} (Dana Terikat)` : fund.name,
    }));
}

export function activeAccountOptions(accounts: readonly AccountDto[]): LedgerOption[] {
  return accounts
    .filter((account) => !account.archived)
    .map((account) => ({ value: account.id, label: account.name }));
}

export function activeCategoryOptions(
  categories: readonly CategoryDto[],
  kind: 'income' | 'expense',
): LedgerOption[] {
  return categories
    .filter((cat) => !cat.archived && cat.kind === kind)
    .map((cat) => ({ value: cat.id, label: cat.name }));
}

function postingCellLabel(
  posting: Posting,
  funds: readonly FundDto[],
  accounts: readonly AccountDto[],
): string {
  const fund = masterDisplayName(funds, posting.fundId) || t("Dana", "Fund");
  const account = masterDisplayName(accounts, posting.accountId) || t("Akun", "Account");
  return `${fund} / ${account}`;
}

export function entryCellsLabel(
  entry: Pick<EntryDto, 'postings'>,
  funds: readonly FundDto[],
  accounts: readonly AccountDto[],
): string {
  const [first, second] = entry.postings;
  if (first === undefined) return '';
  if (second === undefined) return postingCellLabel(first, funds, accounts);
  const [from, to] = first.amount < 0 ? [first, second] : [second, first];
  return `${postingCellLabel(from, funds, accounts)} \u2192 ${postingCellLabel(to, funds, accounts)}`;
}

export function mergeUniqueEntries(
  ...lists: readonly (readonly EntryDto[])[]
): EntryDto[] {
  const seen = new Set<Id>();
  const merged: EntryDto[] = [];
  for (const list of lists) {
    for (const entry of list) {
      if (!seen.has(entry.id)) {
        seen.add(entry.id);
        merged.push(entry);
      }
    }
  }
  return merged;
}

/**
 * Maps reversed entry IDs to their reversal entry ID (or replacement ID fallback
 * when a filter hid the reversal row itself). Reversal IDs always win over
 * replacement IDs regardless of input order.
 */
export function reversedTargetsMap(entries: readonly EntryDto[]): Map<Id, Id> {
  const map = new Map<Id, Id>();
  for (const entry of entries) {
    if (entry.kind === 'reversal' && entry.reversalOf !== null) {
      map.set(entry.reversalOf, entry.id);
    } else if (entry.replacesId !== null && !map.has(entry.replacesId)) {
      map.set(entry.replacesId, entry.id);
    }
  }
  return map;
}

export function openingCurrentTotal(opening: EntryDto, entries: readonly EntryDto[]): number {
  let total = opening.postings[0]?.amount ?? 0;
  const seen = new Set<Id>([opening.id]);
  for (const entry of entries) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    if (entry.kind === 'adjustment' && entry.adjustmentOf === opening.id) {
      total += entry.postings[0]?.amount ?? 0;
    }
  }
  return total;
}

export type ReloadTargetStatus = 'active' | 'corrected' | 'missing';

export function checkReloadedCorrectionTarget(
  targetId: Id,
  freshEntries: readonly EntryDto[],
  freshHasMore: boolean,
): ReloadTargetStatus {
  const isReversed = freshEntries.some(
    (entry) =>
      (entry.kind === 'reversal' && entry.reversalOf === targetId) ||
      entry.replacesId === targetId,
  );
  if (isReversed) return 'corrected';
  if (freshEntries.some((entry) => entry.id === targetId)) return 'active';
  return freshHasMore ? 'active' : 'missing';
}

const MAX_META_PAGES = 20;
const MAX_META_LIMIT = 500;

export async function fetchAllEntriesByKind(
  masjidId: Id,
  kind: 'reversal' | 'adjustment',
): Promise<EntryDto[]> {
  const collected: EntryDto[] = [];
  let offset = 0;

  for (let page = 0; page < MAX_META_PAGES; page += 1) {
    const res = await apiClient.getLedger(masjidId, {
      kind,
      limit: MAX_META_LIMIT,
      offset,
    });
    if (!res.ok) break;
    collected.push(...res.data.entries);
    if (!res.data.hasMore || res.data.entries.length === 0) break;
    offset += res.data.entries.length;
  }

  return collected;
}

export function hasArithmeticOperator(raw: string): boolean {
  return /[+\-*xX/\u00D7\u00F7\u2212()]/.test(raw);
}

export function isPlainDigitsInput(raw: string): boolean {
  return /^[0-9.]*$/.test(raw);
}

export function formatLiveAmountText(raw: string): string {
  if (foreign()) return raw;
  if (isPlainDigitsInput(raw)) {
    return formatRupiahInput(raw);
  }
  return raw;
}

export function appendThousandZeros(raw: string): string {
  const trimmed = raw.trimEnd();
  if (trimmed === '' || trimmed === '0') return raw;
  if (/^[0-9.]+$/.test(trimmed)) {
    const digits = trimmed.replaceAll('.', '').replace(/^0+/, '');
    if (digits === '') return raw;
    return formatRupiahInput(`${digits}000`);
  }
  if (/[1-9][0-9]*$/.test(trimmed)) {
    return `${trimmed}000`;
  }
  return raw;
}

export function evaluatePositiveAmount(raw: string): Result<number> {
  if (foreign()) {
    const result = parseRupiah(raw);
    if (result.ok && result.value === 0) return { ok:false, error:{code:'VALIDATION_ERROR', message:t("Nominal harus positif.", "Enter a positive amount.")} };
    return result;
  }
  return evaluateRupiahExpression(raw);
}

export function parseSignedOpeningAmount(raw: string, negative: boolean): Result<number> {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return {
      ok: false,
      error: { code: 'VALIDATION_ERROR', message: t("Nominal saldo awal wajib diisi.", "Enter an opening amount.") },
    };
  }
  const hasLeadingMinus = trimmed.startsWith('-');
  const unsigned = hasLeadingMinus ? trimmed.slice(1).trim() : trimmed;
  if (!foreign() && hasArithmeticOperator(unsigned)) {
    const evaluated = evaluateRupiahExpression(trimmed);
    if (!evaluated.ok) return evaluated;
    return {
      ok: true,
      value: negative ? -evaluated.value : evaluated.value,
    };
  }
  if (hasLeadingMinus && unsigned === '') {
    return {
      ok: false,
      error: { code: 'VALIDATION_ERROR', message: t("Nominal saldo awal wajib diisi.", "Enter an opening amount.") },
    };
  }
  const parsed = parseRupiah(unsigned);
  if (!parsed.ok) return parsed;
  const isNegative = negative || hasLeadingMinus;
  const signed = isNegative && parsed.value !== 0 ? -parsed.value : parsed.value;
  return { ok: true, value: signed };
}

export interface CommandIds {
  id: Id;
  commandId: Id;
  createdAt: string;
}

export function createCommandIds(): CommandIds {
  return {
    id: crypto.randomUUID(),
    commandId: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
  };
}

export interface LedgerFilterValues {
  q: string;
  fundId: string;
  accountId: string;
  categoryId: string;
}

export function filterEntriesLocally(
  entries: readonly EntryDto[],
  filter: LedgerFilterValues,
  funds: readonly FundDto[],
  accounts: readonly AccountDto[],
  categories: readonly CategoryDto[],
): EntryDto[] {
  const queryLower = filter.q.trim().toLocaleLowerCase('id-ID');
  const fundNames = new Map(funds.map((f) => [f.id, f.name.toLocaleLowerCase('id-ID')]));
  const accountNames = new Map(accounts.map((a) => [a.id, a.name.toLocaleLowerCase('id-ID')]));
  const categoryNames = new Map(categories.map((c) => [c.id, c.name.toLocaleLowerCase('id-ID')]));

  return entries.filter((entry) => {
    if (filter.categoryId !== '' && entry.categoryId !== filter.categoryId) return false;
    if (filter.fundId !== '' && !entry.postings.some((p) => p.fundId === filter.fundId)) {
      return false;
    }
    if (filter.accountId !== '' && !entry.postings.some((p) => p.accountId === filter.accountId)) {
      return false;
    }
    if (queryLower !== '') {
      const haystacks: string[] = [
        entry.publicNote.toLocaleLowerCase('id-ID'),
        entry.privateNote.toLocaleLowerCase('id-ID'),
        entry.donorName.toLocaleLowerCase('id-ID'),
        (entry.reason ?? '').toLocaleLowerCase('id-ID'),
      ];
      if (entry.categoryId !== null) {
        const catName = categoryNames.get(entry.categoryId);
        if (catName !== undefined) haystacks.push(catName);
      }
      for (const posting of entry.postings) {
        const fName = fundNames.get(posting.fundId);
        const aName = accountNames.get(posting.accountId);
        if (fName !== undefined) haystacks.push(fName);
        if (aName !== undefined) haystacks.push(aName);
      }
      if (!haystacks.some((text) => text.includes(queryLower))) return false;
    }
    return true;
  });
}

const API_PATH_TO_FIELD: Record<string, string> = {
  date: 'date',
  amount: 'amount',
  categoryId: 'categoryId',
  fundId: 'fundId',
  accountId: 'accountId',
  toFundId: 'toFundId',
  toAccountId: 'toAccountId',
  publicNote: 'publicNote',
  privateNote: 'privateNote',
  donorName: 'donorName',
  reason: 'reason',
  correctOpeningAmount: 'amount',
  'postings[0].amount': 'amount',
  'postings[1].amount': 'amount',
  'postings[0].fundId': 'fundId',
  'postings[0].accountId': 'accountId',
  'postings[1].fundId': 'toFundId',
  'postings[1].accountId': 'toAccountId',
};

export function mapApiFieldErrors(
  error: ApiError,
  stripPrefix = '',
): { fieldErrors: Record<string, string>; generalErrors: string[] } {
  const fieldErrors: Record<string, string> = {};
  const generalErrors: string[] = [];

  for (const [rawPath, text] of Object.entries(error.fieldErrors ?? {})) {
    const cleanPath =
      stripPrefix !== '' && rawPath.startsWith(stripPrefix)
        ? rawPath.slice(stripPrefix.length)
        : rawPath;
    const mapped = API_PATH_TO_FIELD[cleanPath];
    if (mapped !== undefined) {
      fieldErrors[mapped] ??= text;
    } else if (cleanPath === 'postings') {
      fieldErrors['amount'] ??= text;
    } else {
      generalErrors.push(text);
    }
  }

  return { fieldErrors, generalErrors };
}

export function buildAlertItems(
  prefix: string,
  fieldErrors: Record<string, string>,
  generalErrors: readonly string[] = [],
): AlertSummaryItem[] {
  return [
    ...Object.entries(fieldErrors).map(([field, text]) => ({
      fieldId: `${prefix}-${field}`,
      text,
    })),
    ...generalErrors.map((text) => ({ fieldId: null, text })),
  ];
}
