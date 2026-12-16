import { describe, expect, test } from 'vitest';
import { postEntry } from '../../src/domain/commands';
import { archiveMaster } from '../../src/domain/masters';
import {
  draftFromEntry, draftToInput, domainFieldErrors, entryDraftChanged, entryDraftDirty, initialDraft, normalizeDraft, withKind, type EntryDraft,
} from '../../src/features/ledger/entry-draft';
import { draftFailure } from '../../src/features/ledger/failure';
import {
  BANK_ID, BUILDING_ID, CASH_ID, DONATION_ID, MAINTENANCE_ID, OPERATIONAL_ID, goldenIncome, goldenTransfer, makeBook, testUuid, unwrap,
} from '../fixtures/book';

// Entry form model (DESIGN_SPEC §3, brief T04): the operator types a positive
// nominal; the draft maps it to the signed posting the domain stores (expense
// negative, transfer two legs). Only parse-level checks happen here; every
// ledger rule (start date, transfer reason, archived masters) stays in the domain.

const IDS = { id: testUuid(0x190), commandId: testUuid(0x290), createdAt: '2026-10-17T03:00:00.000Z' };

function draft(overrides: Partial<EntryDraft> = {}): EntryDraft {
  return { ...initialDraft(makeBook(), 'income', '2026-10-17'), amount: '200.000', ...overrides };
}

describe('initialDraft', () => {
  test('selects the first active fund and account and a category of the kind', () => {
    const value = initialDraft(makeBook(), 'expense', '2026-10-17');
    expect(value).toMatchObject({ kind: 'expense', date: '2026-10-17', fundId: OPERATIONAL_ID, accountId: CASH_ID, categoryId: MAINTENANCE_ID, amount: '' });
  });

  test('a transfer defaults the destination to another account', () => {
    expect(initialDraft(makeBook(), 'transfer', '2026-10-17')).toMatchObject({ fundId: OPERATIONAL_ID, accountId: CASH_ID, toFundId: OPERATIONAL_ID, toAccountId: BANK_ID });
  });

  test('archived masters are not preselected', () => {
    const data = unwrap(archiveMaster(makeBook(), { collection: 'funds', masterId: OPERATIONAL_ID, id: testUuid(0x150), commandId: testUuid(0x250), at: '2026-10-05T00:00:00.000Z' }));
    expect(initialDraft(data, 'income', '2026-10-17').fundId).toBe(BUILDING_ID);
  });
});

describe('withKind', () => {
  test('switching to expense picks an expense category', () => {
    expect(withKind(draft(), makeBook(), 'expense').categoryId).toBe(MAINTENANCE_ID);
  });

  test('keeps the typed nominal and notes', () => {
    expect(withKind(draft({ publicNote: 'Jumat' }), makeBook(), 'transfer')).toMatchObject({ amount: '200.000', publicNote: 'Jumat' });
  });
});

describe('draftToInput', () => {
  test('an income becomes one positive posting', () => {
    expect(unwrap(draftToInput(draft(), IDS))).toEqual({
      kind: 'income', ...IDS, date: '2026-10-17', categoryId: DONATION_ID, publicNote: '', privateNote: '',
      postings: [{ fundId: OPERATIONAL_ID, accountId: CASH_ID, amount: 200000 }],
    });
  });

  test('an expense nominal is stored negative', () => {
    const input = unwrap(draftToInput(withKind(draft(), makeBook(), 'expense'), IDS));
    expect(input.postings).toEqual([{ fundId: OPERATIONAL_ID, accountId: CASH_ID, amount: -200000 }]);
  });

  test('a transfer becomes two inverse postings with the internal reason', () => {
    const input = unwrap(draftToInput({ ...withKind(draft(), makeBook(), 'transfer'), reason: ' setor kas ke bank ', publicNote: 'Setoran' }, IDS));
    expect(input).toMatchObject({
      kind: 'transfer', categoryId: null, reason: 'setor kas ke bank', publicNote: 'Setoran',
      postings: [{ fundId: OPERATIONAL_ID, accountId: CASH_ID, amount: -200000 }, { fundId: OPERATIONAL_ID, accountId: BANK_ID, amount: 200000 }],
    });
  });

  test('the reason is never copied into the public note', () => {
    const input = unwrap(draftToInput({ ...withKind(draft(), makeBook(), 'transfer'), reason: 'rahasia' }, IDS));
    expect(input.publicNote).toBe('');
  });

  test('a cash entry has no reason field', () => {
    expect(unwrap(draftToInput({ ...draft(), reason: 'abaikan' }, IDS))).not.toHaveProperty('reason');
  });

  test('an empty date is rejected on field date', () => {
    expect(draftToInput(draft({ date: '' }), IDS)).toMatchObject({ ok: false, error: { fields: { date: 'Tanggal wajib diisi.' } } });
  });

  test('an empty nominal is rejected on field amount', () => {
    expect(draftToInput(draft({ amount: ' ' }), IDS)).toMatchObject({ ok: false, error: { fields: { amount: 'Nominal wajib diisi.' } } });
  });

  test('a malformed nominal uses the parseRupiah message', () => {
    const result = draftToInput(draft({ amount: '12,5' }), IDS);
    expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(!result.ok && result.error.fields?.amount).toContain('Nominal harus berupa angka rupiah');
  });

  test('a zero nominal is rejected', () => {
    expect(draftToInput(draft({ amount: '0' }), IDS)).toMatchObject({ ok: false, error: { fields: { amount: 'Nominal harus lebih dari 0.' } } });
  });

  test('a nominal over the cap is LIMIT_EXCEEDED on field amount', () => {
    expect(draftToInput(draft({ amount: '1.000.000.000.001' }), IDS)).toMatchObject({ ok: false, error: { code: 'LIMIT_EXCEEDED', fields: { amount: expect.any(String) as string } } });
  });
});

describe('domainFieldErrors', () => {
  test('maps command paths to form fields', () => {
    expect(domainFieldErrors({ date: 'a', 'postings[0].amount': 'b', 'postings[1].accountId': 'c', reason: 'd', categoryId: 'e' }, 'transfer')).toEqual({
      fields: { date: 'a', amount: 'b', toAccountId: 'c', reason: 'd', categoryId: 'e' }, general: [],
    });
  });

  test('a whole-postings error lands on the destination for a transfer and on amount for cash', () => {
    expect(domainFieldErrors({ postings: 'x' }, 'transfer').fields).toEqual({ toAccountId: 'x' });
    expect(domainFieldErrors({ postings: 'x' }, 'income').fields).toEqual({ amount: 'x' });
  });

  test('strips a prefix for the correction replacement', () => {
    expect(domainFieldErrors({ 'replacement.date': 'a', reason: 'b' }, 'income', 'replacement.')).toEqual({ fields: { date: 'a' }, general: ['b'] });
  });

  test('unknown paths become general messages', () => {
    expect(domainFieldErrors({ commandId: 'dup' }, 'income')).toEqual({ fields: {}, general: ['dup'] });
  });

  test('the domain rejects a transfer with a blank reason on field reason (A05)', () => {
    const input = unwrap(draftToInput({ ...withKind(draft(), makeBook(), 'transfer'), reason: '   ' }, IDS));
    const result = postEntry(makeBook(), input);
    expect(!result.ok && domainFieldErrors(result.error.fields ?? {}, 'transfer').fields.reason).toBe('Alasan wajib diisi.');
  });
});

describe('draftFromEntry (correction defaults)', () => {
  test('an income entry becomes a draft with a positive grouped nominal', () => {
    const data = unwrap(postEntry(makeBook(), goldenIncome()));
    const entry = data.entries.at(-1);
    if (entry === undefined) throw new Error('entry expected');
    expect(draftFromEntry(data, entry)).toMatchObject({ kind: 'income', date: '2026-10-17', amount: '200.000', categoryId: DONATION_ID, accountId: CASH_ID });
  });

  test('a transfer entry keeps source and destination and reason', () => {
    const data = unwrap(postEntry(makeBook(), goldenTransfer()));
    const entry = data.entries.at(-1);
    if (entry === undefined) throw new Error('entry expected');
    expect(draftFromEntry(data, entry)).toMatchObject({ kind: 'transfer', amount: '300.000', accountId: CASH_ID, toAccountId: BANK_ID, reason: 'setor kas ke bank' });
  });

  test('an archived category is replaced by an active one', () => {
    let data = unwrap(postEntry(makeBook(), goldenIncome()));
    const entry = data.entries.at(-1);
    if (entry === undefined) throw new Error('entry expected');
    data = { ...data, categories: [...data.categories, { id: testUuid(0x0c1), name: 'Infak', archived: false, kind: 'income' }] };
    data = unwrap(archiveMaster(data, { collection: 'categories', masterId: DONATION_ID, id: testUuid(0x150), commandId: testUuid(0x250), at: '2026-10-18T00:00:00.000Z' }));
    expect(draftFromEntry(data, entry).categoryId).toBe(testUuid(0x0c1));
  });
});

describe('normalizeDraft', () => {
  test('replaces an archived or unknown selection with an active master', () => {
    const data = unwrap(archiveMaster(makeBook(), { collection: 'funds', masterId: BUILDING_ID, id: testUuid(0x150), commandId: testUuid(0x250), at: '2026-10-05T00:00:00.000Z' }));
    const value = normalizeDraft(draft({ fundId: BUILDING_ID, categoryId: testUuid(0x0ee) }), data);
    expect(value).toMatchObject({ fundId: OPERATIONAL_ID, categoryId: DONATION_ID });
  });

  test('keeps a valid draft unchanged (same object)', () => {
    const value = draft();
    expect(normalizeDraft(value, makeBook())).toBe(value);
  });
});

describe('draftFailure', () => {
  test('keeps parse errors on their draft fields', () => {
    const result = draftToInput(draft({ amount: '12,5' }), IDS);
    if (result.ok) throw new Error('expected failure');
    expect(draftFailure(result.error).fields.amount).toContain('Nominal harus berupa angka rupiah');
  });

  test('an empty date stays on field date', () => {
    const result = draftToInput(draft({ date: '' }), IDS);
    if (result.ok) throw new Error('expected failure');
    expect(draftFailure(result.error).fields).toEqual({ date: 'Tanggal wajib diisi.' });
  });
});

// T08 / TECH_SPEC §5 editorDirty: typed form content that a shell update reload would lose.
describe('entryDraftDirty', () => {
  test('a fresh draft (only defaults: kind, date, selections) is clean', () => {
    expect(entryDraftDirty(initialDraft(makeBook(), 'income', '2026-10-17'))).toBe(false);
  });

  test('a typed amount makes the draft dirty', () => {
    expect(entryDraftDirty(draft({ amount: '5' }))).toBe(true);
  });

  test.each(['publicNote', 'privateNote', 'reason'] as const)('a typed %s makes the draft dirty', (field) => {
    expect(entryDraftDirty({ ...initialDraft(makeBook(), 'income', '2026-10-17'), [field]: 'catatan' })).toBe(true);
  });

  test('whitespace only is clean', () => {
    expect(entryDraftDirty({ ...initialDraft(makeBook(), 'income', '2026-10-17'), amount: '  ', publicNote: ' ' })).toBe(false);
  });
});

// T09: the correction dialog is dirty once its draft differs from the entry it started from.
describe('entryDraftChanged', () => {
  const start = draft();
  test('the same values are unchanged', () => {
    expect(entryDraftChanged(start, { ...start })).toBe(false);
  });
  test.each([
    ['amount', { amount: '1' }], ['date', { date: '2026-10-18' }], ['public note', { publicNote: 'x' }],
    ['private note', { privateNote: 'x' }], ['account', { accountId: BANK_ID }], ['kind', { kind: 'expense' as const }],
  ])('a changed %s is a change', (_label, patch) => {
    expect(entryDraftChanged(start, { ...start, ...patch })).toBe(true);
  });
});
