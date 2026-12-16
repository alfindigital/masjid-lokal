import { describe, expect, test } from 'vitest';
import { postEntry } from '../../src/domain/commands';
import type { PostInput, TransferInput } from '../../src/domain/model';
import { summarize } from '../../src/domain/report';
import {
  BUILDING_ID, OPERATIONAL_ID, buildingCash, makeBook, opBank, opCash, testUuid, transferInput, unwrap,
} from '../fixtures/book';
import { entryById } from '../fixtures/raw';

// A05 and FR-03: a transfer is two inverse postings with a mandatory internal
// reason; it is never income or expense. One test per failure mode (A07).

function transfer(overrides: Partial<TransferInput> = {}): TransferInput {
  return { ...transferInput(4, '2026-10-19', opCash(-300000), opBank(300000)), ...overrides };
}

describe('valid transfer (FR-03, A05)', () => {
  test('a transfer stores two inverse postings and keeps the consolidated total', () => {
    const data = unwrap(postEntry(makeBook(), transfer()));
    expect(entryById(data, testUuid(0x104)).postings).toEqual([opCash(-300000), opBank(300000)]);
    expect(unwrap(summarize(data, { from: '2026-10-01', to: '2026-10-31' }))).toMatchObject({
      income: 0, expense: 0, transferIn: 300000, transferOut: 300000, closingBalance: 1000000,
    });
  });

  test('the reason is stored on Entry.reason and AuditEvent.reason, not in publicNote', () => {
    const data = unwrap(postEntry(makeBook(), transfer({ publicNote: 'Setoran mingguan' })));
    const entry = entryById(data, testUuid(0x104));
    expect(entry.reason).toBe('setor kas ke bank');
    expect(entry.publicNote).toBe('Setoran mingguan');
    expect(data.auditEvents.at(-1)).toMatchObject({ action: 'post', reason: 'setor kas ke bank', entryIds: [entry.id] });
  });

  test('a transfer between funds is allowed with a reason (PRODUCT_SPEC §1.2)', () => {
    const data = unwrap(postEntry(makeBook(), transfer({ postings: [opCash(-100000), buildingCash(100000)], reason: 'alokasi pembangunan' })));
    expect(unwrap(summarize(data, { from: '2026-10-01', to: '2026-10-31', fundId: OPERATIONAL_ID }))).toMatchObject({ transferOut: 100000, transferIn: 0, closingBalance: 900000 });
    expect(unwrap(summarize(data, { from: '2026-10-01', to: '2026-10-31', fundId: BUILDING_ID }))).toMatchObject({ transferIn: 100000, transferOut: 0, closingBalance: 100000 });
  });
});

describe('transfer failures (A05, A07)', () => {
  test('an empty reason is rejected', () => {
    expect(postEntry(makeBook(), transfer({ reason: '' }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { reason: expect.any(String) as string } } });
  });

  test('a whitespace-only reason is rejected', () => {
    expect(postEntry(makeBook(), transfer({ reason: '   ' }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { reason: expect.any(String) as string } } });
  });

  test('a missing reason at runtime is rejected even with a public note', () => {
    const withoutReason = Object.fromEntries(Object.entries(transfer({ publicNote: 'setor kas ke bank' })).filter(([key]) => key !== 'reason'));
    expect(postEntry(makeBook(), withoutReason as unknown as PostInput)).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  test('a reason over 500 characters is rejected', () => {
    expect(postEntry(makeBook(), transfer({ reason: 'a'.repeat(501) }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  test('a transfer to the same fund/account cell is rejected', () => {
    expect(postEntry(makeBook(), transfer({ postings: [opCash(-300000), opCash(300000)] }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { postings: expect.any(String) as string } } });
  });

  test('a transfer whose legs do not sum to zero is rejected', () => {
    expect(postEntry(makeBook(), transfer({ postings: [opCash(-300000), opBank(250000)] }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { postings: expect.any(String) as string } } });
  });

  test('a transfer with zero legs is rejected', () => {
    expect(postEntry(makeBook(), transfer({ postings: [opCash(0), opBank(0)] }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  test('a transfer carrying a category is rejected', () => {
    const withCategory = { ...transfer(), categoryId: testUuid(0x006) } as unknown as PostInput;
    expect(postEntry(makeBook(), withCategory)).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });
});
