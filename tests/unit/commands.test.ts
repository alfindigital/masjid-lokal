import { describe, expect, test } from 'vitest';
import { createDataset, postEntry, postOpening } from '../../src/domain/commands';
import type { CashInput, Dataset, PostInput } from '../../src/domain/model';
import {
  BANK_ID, BOOK_COMMAND_ID, BOOK_ID, BUILDING_ID, CASH_ID, DONATION_ID, MAINTENANCE_ID, OPENING_ID,
  OPERATIONAL_ID, buildingCash, cashInput, goldenIncome, makeBook, opCash, testUuid, unwrap,
} from '../fixtures/book';
import { at, entryById } from '../fixtures/raw';

// FR-02 posting rules, TECH_SPEC §3.2 command contract (idempotency, no
// mutation, injected ids) and §2.4 invariants enforced on the candidate.

function income(overrides: Partial<CashInput> = {}): PostInput {
  return { ...cashInput('income', 2, '2026-10-17', opCash(200000)), ...overrides };
}

function withArchived(): Dataset {
  const data = makeBook();
  return { ...data, funds: data.funds.map((fund) => (fund.id === BUILDING_ID ? { ...fund, archived: true } : fund)) };
}

describe('postEntry income/expense (FR-02)', () => {
  test('an income appends one entry and one post audit event', () => {
    const data = unwrap(postEntry(makeBook(), income()));
    expect(entryById(data, testUuid(0x102))).toMatchObject({ kind: 'income', categoryId: DONATION_ID, reason: null, replacesId: null });
    expect(data.auditEvents.at(-1)).toEqual({
      id: testUuid(0x102), at: '2026-10-17T02:00:02.000Z', action: 'post', entryIds: [testUuid(0x102)], reason: '', commandId: testUuid(0x202),
    });
  });

  test('the domain does not change the revision; the repository does (TECH_SPEC §3.2)', () => {
    expect(unwrap(postEntry(makeBook(), income())).revision).toBe(0);
  });

  test('a repeated identical command returns the same dataset object (double tap, FR-02)', () => {
    const once = unwrap(postEntry(makeBook(), income()));
    const twice = postEntry(once, income());
    expect(twice.ok && twice.value).toBe(once);
  });

  test('the same command id with a different payload is DUPLICATE_COMMAND', () => {
    const once = unwrap(postEntry(makeBook(), income()));
    expect(postEntry(once, income({ postings: [opCash(250000)] }))).toMatchObject({ ok: false, error: { code: 'DUPLICATE_COMMAND' } });
  });

  test('a command id already used by book creation is DUPLICATE_COMMAND', () => {
    expect(postEntry(makeBook(), income({ commandId: BOOK_COMMAND_ID }))).toMatchObject({ ok: false, error: { code: 'DUPLICATE_COMMAND' } });
  });

  test('an entry id already in use is rejected', () => {
    expect(postEntry(makeBook(), income({ id: OPENING_ID }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  test('an impossible calendar date is rejected', () => {
    expect(postEntry(makeBook(), income({ date: '2026-02-30' }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { date: expect.any(String) as string } } });
  });

  test('a date before the book start is rejected', () => {
    expect(postEntry(makeBook(), income({ date: '2026-09-30' }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { date: expect.any(String) as string } } });
  });

  test('a future date is accepted (UI asks for confirmation, TECH_SPEC §4)', () => {
    expect(postEntry(makeBook(), income({ date: '2027-01-01' })).ok).toBe(true);
  });

  test('a fractional amount is rejected', () => {
    expect(postEntry(makeBook(), income({ postings: [opCash(100.5)] }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  test('an amount over the absolute cap is LIMIT_EXCEEDED', () => {
    expect(postEntry(makeBook(), income({ postings: [opCash(1_000_000_000_001)] }))).toMatchObject({ ok: false, error: { code: 'LIMIT_EXCEEDED' } });
  });

  test('an income that pushes the balance over the cap is LIMIT_EXCEEDED without mutation', () => {
    const base = makeBook();
    const result = postEntry(base, income({ postings: [opCash(999_999_500_000)] }));
    expect(result).toMatchObject({ ok: false, error: { code: 'LIMIT_EXCEEDED' } });
    expect(base).toEqual(makeBook());
  });

  test('a zero income is rejected (input amount must be > 0)', () => {
    expect(postEntry(makeBook(), income({ postings: [opCash(0)] }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  test('an expense must carry a negative posting; a positive one is rejected', () => {
    const expense = cashInput('expense', 3, '2026-10-18', opCash(100000));
    expect(postEntry(makeBook(), expense)).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { 'postings[0].amount': expect.any(String) as string } } });
  });

  test('an unknown fund is INVALID_REFERENCE', () => {
    expect(postEntry(makeBook(), income({ postings: [{ fundId: testUuid(0xfff), accountId: CASH_ID, amount: 5 }] }))).toMatchObject({ ok: false, error: { code: 'INVALID_REFERENCE' } });
  });

  test('an unknown category is INVALID_REFERENCE', () => {
    expect(postEntry(makeBook(), income({ categoryId: testUuid(0xfff) }))).toMatchObject({ ok: false, error: { code: 'INVALID_REFERENCE' } });
  });

  test('an expense category on an income is rejected', () => {
    expect(postEntry(makeBook(), income({ categoryId: MAINTENANCE_ID }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  test('an archived fund cannot receive new entries (FR-02 active masters)', () => {
    expect(postEntry(withArchived(), income({ postings: [buildingCash(5000)] }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { 'postings[0].fundId': expect.any(String) as string } } });
  });

  test('a non-canonical createdAt is rejected', () => {
    expect(postEntry(makeBook(), income({ createdAt: '2026-10-17' }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  test('a public note over 250 characters is rejected', () => {
    expect(postEntry(makeBook(), income({ publicNote: 'x'.repeat(251) }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { publicNote: expect.any(String) as string } } });
  });

  test('a non-UUID entry id is rejected so labels never become ids', () => {
    expect(postEntry(makeBook(), income({ id: 'income-1' }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { id: expect.any(String) as string } } });
  });

  test('the new dataset does not alias the caller input', () => {
    const input = income();
    const data = unwrap(postEntry(makeBook(), input));
    at(input.postings, 0).amount = 1;
    expect(entryById(data, input.id).postings).toEqual([opCash(200000)]);
  });

  test('malformed runtime input without postings is rejected, not thrown', () => {
    const broken = { ...goldenIncome(), postings: undefined } as unknown as PostInput;
    expect(postEntry(makeBook(), broken)).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });
});

describe('createDataset and postOpening (FR-01, TECH_SPEC §2.4)', () => {
  test.each(['USD', 'MYR', 'SAR'] as const)('creates a %s book without relabelling', (currency) => {
    const { book, funds, accounts, categories } = makeBook();
    const data = unwrap(createDataset({
      commandId: BOOK_COMMAND_ID, book: { ...book, currency }, funds, accounts, categories,
    }));
    expect(data.book.currency).toBe(currency);
  });

  test('a new book has revision 0, IDR and one create_book audit event', () => {
    const data = makeBook();
    expect(data).toMatchObject({ revision: 0, book: { id: BOOK_ID, currency: 'IDR', timeZone: 'Asia/Jakarta', startDate: '2026-10-01' } });
    expect(at(data.auditEvents, 0)).toMatchObject({ action: 'create_book', commandId: BOOK_COMMAND_ID, entryIds: [] });
  });

  test('an invalid book is rejected', () => {
    const result = createDataset({ commandId: BOOK_COMMAND_ID, book: { id: BOOK_ID, name: ' ', startDate: '2026-10-01', timeZone: 'Asia/Jakarta', createdAt: '2026-10-01T00:00:00.000Z' }, funds: [], accounts: [], categories: [] });
    expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  test('the opening is dated on the start date and is not income', () => {
    expect(entryById(makeBook(), OPENING_ID)).toMatchObject({ kind: 'opening', date: '2026-10-01', categoryId: null, postings: [opCash(1000000)] });
  });

  test('a second opening for the same cell is rejected', () => {
    const result = postOpening(makeBook(), { id: testUuid(0x140), commandId: testUuid(0x240), fundId: OPERATIONAL_ID, accountId: CASH_ID, amount: 5, createdAt: '2026-10-02T00:00:00.000Z' });
    expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  test('a negative opening for another cell is accepted (UI confirms)', () => {
    const result = postOpening(makeBook(), { id: testUuid(0x140), commandId: testUuid(0x240), fundId: OPERATIONAL_ID, accountId: BANK_ID, amount: -5000, createdAt: '2026-10-02T00:00:00.000Z' });
    expect(result.ok).toBe(true);
  });

  test('a retried identical opening command returns the same dataset', () => {
    const data = makeBook();
    const retry = postOpening(data, { id: OPENING_ID, commandId: testUuid(0x201), fundId: OPERATIONAL_ID, accountId: CASH_ID, amount: 1_000_000, createdAt: '2026-10-01T00:00:01.000Z' });
    expect(retry.ok && retry.value).toBe(data);
  });

  test('an opening into an archived fund is rejected', () => {
    const result = postOpening(withArchived(), { id: testUuid(0x140), commandId: testUuid(0x240), fundId: BUILDING_ID, accountId: CASH_ID, amount: 5, createdAt: '2026-10-02T00:00:00.000Z' });
    expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });
});
