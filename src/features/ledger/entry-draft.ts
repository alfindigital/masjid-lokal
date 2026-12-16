import { fail, ok, type Result } from '../../domain/errors';
import type { Category, Dataset, Entry, Id, Master, PostInput } from '../../domain/model';
import { parseRupiah } from '../../domain/money';
import { formatRupiahInput } from '../../ui/format';

// Entry form model (DESIGN_SPEC §3 "Form catat"). The operator types a positive
// nominal; this maps it to the signed postings the domain stores (expense
// negative, transfer = source −, destination +). Only parse-level checks live
// here; ledger rules (start date, reason, archived masters) are the domain's.

export type EntryChoice = 'income' | 'expense' | 'transfer';

export interface EntryDraft {
  kind: EntryChoice; date: string; amount: string;
  fundId: Id; accountId: Id; toFundId: Id; toAccountId: Id;
  categoryId: Id; publicNote: string; privateNote: string; reason: string;
}

export type DraftField = keyof EntryDraft;
export type FieldErrors = Partial<Record<DraftField, string>>;

/** Generated once per submission and kept for retries (idempotent commandId). */
export interface EntryIds { id: Id; commandId: Id; createdAt: string }

function firstActive(list: readonly Master[], skip?: Id): Id {
  const active = list.filter((item) => !item.archived);
  return (active.find((item) => item.id !== skip) ?? active[0])?.id ?? '';
}

function firstCategory(categories: readonly Category[], kind: EntryChoice): Id {
  if (kind === 'transfer') return '';
  return categories.find((category) => !category.archived && category.kind === kind)?.id ?? '';
}

export function initialDraft(data: Dataset, kind: EntryChoice, date: string): EntryDraft {
  const fundId = firstActive(data.funds);
  const accountId = firstActive(data.accounts);
  return {
    kind, date, amount: '', fundId, accountId, toFundId: fundId, toAccountId: firstActive(data.accounts, accountId),
    categoryId: firstCategory(data.categories, kind), publicNote: '', privateNote: '', reason: '',
  };
}

/**
 * editorDirty (TECH_SPEC §5) for the entry form: the operator typed an amount or a
 * note/reason that is not saved yet. Defaults (kind, date, selections) do not count.
 */
export function entryDraftDirty(draft: EntryDraft): boolean {
  return [draft.amount, draft.publicNote, draft.privateNote, draft.reason].some((value) => value.trim() !== '');
}

/** T09 editorDirty for the correction dialog: any field differs from the draft it started from. */
export function entryDraftChanged(initial: EntryDraft, draft: EntryDraft): boolean {
  return (Object.keys(initial) as DraftField[]).some((key) => initial[key] !== draft[key]);
}

/** Changes the kind, keeping typed values; picks a category of the new kind if needed. */
export function withKind(draft: EntryDraft, data: Dataset, kind: EntryChoice): EntryDraft {
  const category = data.categories.find((item) => item.id === draft.categoryId);
  const keeps = category !== undefined && !category.archived && category.kind === kind;
  return { ...draft, kind, categoryId: keeps ? draft.categoryId : firstCategory(data.categories, kind) };
}

function activeOr(list: readonly Master[], id: Id): Id {
  return list.some((item) => item.id === id && !item.archived) ? id : firstActive(list);
}

/** Correction defaults from an income/expense/transfer entry; archived masters are swapped for active ones. */
export function draftFromEntry(data: Dataset, entry: Entry): EntryDraft {
  const [first, second] = entry.postings;
  const kind: EntryChoice = entry.kind === 'expense' || entry.kind === 'transfer' ? entry.kind : 'income';
  const source = kind === 'transfer' && first !== undefined && second !== undefined && first.amount > 0 ? second : first;
  const destination = source === first ? second : first;
  const base = initialDraft(data, kind, entry.date);
  const category = data.categories.find((item) => item.id === entry.categoryId && !item.archived && item.kind === kind);
  return {
    ...base,
    amount: formatRupiahInput(source?.amount ?? 0),
    fundId: activeOr(data.funds, source?.fundId ?? ''), accountId: activeOr(data.accounts, source?.accountId ?? ''),
    toFundId: destination === undefined ? base.toFundId : activeOr(data.funds, destination.fundId),
    toAccountId: destination === undefined ? base.toAccountId : activeOr(data.accounts, destination.accountId),
    categoryId: category?.id ?? base.categoryId,
    publicNote: entry.publicNote, privateNote: entry.privateNote, reason: entry.reason ?? '',
  };
}

/**
 * Replaces selections that are archived or unknown (e.g. archived while the
 * form was open) with active masters, so a select never shows one value while
 * the draft holds another. Returns the same object when nothing changes.
 */
export function normalizeDraft(draft: EntryDraft, data: Dataset): EntryDraft {
  const category = data.categories.find((item) => item.id === draft.categoryId && !item.archived && item.kind === draft.kind);
  const next: EntryDraft = {
    ...draft,
    fundId: activeOr(data.funds, draft.fundId), accountId: activeOr(data.accounts, draft.accountId),
    toFundId: activeOr(data.funds, draft.toFundId), toAccountId: activeOr(data.accounts, draft.toAccountId),
    categoryId: draft.kind === 'transfer' ? draft.categoryId : category?.id ?? firstCategory(data.categories, draft.kind),
  };
  const same = (Object.keys(next) as DraftField[]).every((key) => next[key] === draft[key]);
  return same ? draft : next;
}

function parseAmount(text: string): Result<number> {
  if (text.trim() === '') return fail('VALIDATION_ERROR', 'Nominal wajib diisi.', { amount: 'Nominal wajib diisi.' });
  const parsed = parseRupiah(text);
  if (!parsed.ok) return fail(parsed.error.code, parsed.error.message, { amount: parsed.error.message });
  if (parsed.value <= 0) return fail('VALIDATION_ERROR', 'Nominal harus lebih dari 0.', { amount: 'Nominal harus lebih dari 0.' });
  return parsed;
}

/** Builds the domain input; errors carry draft field names. */
export function draftToInput(draft: EntryDraft, ids: EntryIds): Result<PostInput> {
  if (draft.date.trim() === '') return fail('VALIDATION_ERROR', 'Tanggal wajib diisi.', { date: 'Tanggal wajib diisi.' });
  const amount = parseAmount(draft.amount);
  if (!amount.ok) return amount;
  const base = { ...ids, date: draft.date, publicNote: draft.publicNote.trim(), privateNote: draft.privateNote.trim() };
  if (draft.kind === 'transfer') {
    return ok({
      ...base, kind: 'transfer', categoryId: null, reason: draft.reason.trim(),
      postings: [
        { fundId: draft.fundId, accountId: draft.accountId, amount: -amount.value },
        { fundId: draft.toFundId, accountId: draft.toAccountId, amount: amount.value },
      ],
    });
  }
  const signed = draft.kind === 'expense' ? -amount.value : amount.value;
  return ok({ ...base, kind: draft.kind, categoryId: draft.categoryId, postings: [{ fundId: draft.fundId, accountId: draft.accountId, amount: signed }] });
}

const PATHS: Record<string, DraftField> = {
  date: 'date', categoryId: 'categoryId', publicNote: 'publicNote', privateNote: 'privateNote', reason: 'reason',
  'postings[0].amount': 'amount', 'postings[1].amount': 'amount',
  'postings[0].fundId': 'fundId', 'postings[0].accountId': 'accountId',
  'postings[1].fundId': 'toFundId', 'postings[1].accountId': 'toAccountId',
};

/**
 * Maps domain error paths (relative to the command input, optionally under a
 * prefix such as `replacement.`) to draft fields; the rest are general messages.
 */
export function domainFieldErrors(fields: Record<string, string>, kind: EntryChoice, prefix = ''): { fields: FieldErrors; general: string[] } {
  const mapped: FieldErrors = {};
  const general: string[] = [];
  for (const [path, message] of Object.entries(fields)) {
    const local = prefix !== '' && path.startsWith(prefix) ? path.slice(prefix.length) : prefix === '' ? path : null;
    const field = local === null ? undefined : local === 'postings' ? (kind === 'transfer' ? 'toAccountId' : 'amount') : PATHS[local];
    if (field === undefined) general.push(message);
    else mapped[field] ??= message;
  }
  return { fields: mapped, general };
}
