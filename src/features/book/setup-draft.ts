import type { NewBookForm } from '../../app/application';
import { fail, ok, type Result } from '../../domain/errors';
import type { Id, Master, TimeZone } from '../../domain/model';
import { parseRupiah } from '../../domain/money';

// Book setup form model (FR-01, USER_FLOW FLOW-01). The opening is typed as a
// positive nominal; a separate "minus" flag makes it negative, because
// parseRupiah never accepts a sign. Zero is valid.

export interface SetupDraft { name: string; startDate: string; timeZone: TimeZone; opening: string; negative: boolean }

export type SetupField = 'name' | 'startDate' | 'timeZone' | 'opening';

export const TIME_ZONES: readonly { value: TimeZone; label: string }[] = [
  { value: 'Asia/Jakarta', label: 'WIB (Asia/Jakarta)' },
  { value: 'Asia/Makassar', label: 'WITA (Asia/Makassar)' },
  { value: 'Asia/Jayapura', label: 'WIT (Asia/Jayapura)' },
];

export function emptySetup(): SetupDraft {
  return { name: '', startDate: '', timeZone: 'Asia/Jakarta', opening: '', negative: false };
}

/** T09 editorDirty for the setup shell: anything typed or changed from the empty form. */
export function setupDraftDirty(draft: SetupDraft): boolean {
  const empty = emptySetup();
  return draft.name.trim() !== '' || draft.startDate !== empty.startDate || draft.opening.trim() !== ''
    || draft.negative !== empty.negative || draft.timeZone !== empty.timeZone;
}

/** Opening-style amount: typed without sign, made negative by a separate flag; zero allowed. */
export function parseSignedRupiah(text: string, negative: boolean): Result<number> {
  if (text.trim() === '') return fail('VALIDATION_ERROR', 'Wajib diisi; isi 0 bila belum ada saldo.');
  const parsed = parseRupiah(text);
  if (!parsed.ok) return parsed;
  return ok(negative && parsed.value !== 0 ? -parsed.value : parsed.value);
}

export function setupToForm(draft: SetupDraft): Result<NewBookForm> {
  const fields: Record<string, string> = {};
  if (draft.name.trim() === '') fields['name'] = 'Wajib diisi.';
  if (draft.startDate.trim() === '') fields['startDate'] = 'Wajib diisi.';
  const amount = parseSignedRupiah(draft.opening, draft.negative);
  if (!amount.ok) fields['opening'] = amount.error.message;
  if (!amount.ok || Object.keys(fields).length > 0) return fail('VALIDATION_ERROR', 'Periksa isian buku.', fields);
  return ok({ name: draft.name.trim(), startDate: draft.startDate, timeZone: draft.timeZone, openingAmount: amount.value });
}

/** Keeps an active master id, or falls back to the first active master so archived ids are never submitted. */
export function activeSelection(list: readonly Master[], selected: Id): Id {
  if (list.some((item) => item.id === selected && !item.archived)) return selected;
  return list.find((item) => !item.archived)?.id ?? '';
}
