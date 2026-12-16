import { beforeEach, describe, expect, test, vi } from 'vitest';
import { postEntry } from '../../src/domain/commands';
import type { Dataset } from '../../src/domain/model';
import { isTrustedDataset, withRevision } from '../../src/domain/trusted';
import * as validate from '../../src/domain/validate';
import { prepareCandidate, prepareCommit } from '../../src/storage/policy';
import { cashInput, goldenBook, makeBook, opCash, unwrap } from '../fixtures/book';

// F2 (final fix wave, NFR-02): datasets the domain validated are deep-frozen and
// branded in a module-private WeakSet; the repository's write preparation skips
// re-validation only for branded objects. Anything else is validated in full.

vi.mock('../../src/domain/validate', async (importOriginal) => {
  const original = await importOriginal<typeof validate>();
  return { ...original, validateDataset: vi.fn(original.validateDataset) };
});

const validateSpy = () => vi.mocked(validate.validateDataset);

function expectDeepFrozen(data: Dataset): void {
  expect(Object.isFrozen(data)).toBe(true);
  expect(Object.isFrozen(data.book)).toBe(true);
  for (const list of [data.funds, data.accounts, data.categories, data.entries, data.auditEvents]) {
    expect(Object.isFrozen(list)).toBe(true);
    for (const item of list) expect(Object.isFrozen(item)).toBe(true);
  }
  for (const entry of data.entries) {
    expect(Object.isFrozen(entry.postings)).toBe(true);
    for (const posting of entry.postings) expect(Object.isFrozen(posting)).toBe(true);
  }
  for (const event of data.auditEvents) expect(Object.isFrozen(event.entryIds)).toBe(true);
}

describe('trusted datasets (brand + freeze)', () => {
  test('validateDataset returns a branded, deep-frozen copy that does not alias its input', () => {
    const input = structuredClone(goldenBook());
    const valid = unwrap(validate.validateDataset(input));
    expect(isTrustedDataset(valid)).toBe(true);
    expectDeepFrozen(valid);
    expect(valid).not.toBe(input);
    expect(valid.entries[0]).not.toBe(input.entries[0]);
    expect(isTrustedDataset(input)).toBe(false);
    expect(Object.isFrozen(input)).toBe(false);
  });

  test('every domain command result is branded and deep-frozen', () => {
    const posted = unwrap(postEntry(makeBook(), cashInput('income', 2, '2026-10-17', opCash(1000))));
    expect(isTrustedDataset(posted)).toBe(true);
    expectDeepFrozen(posted);
  });

  test('mutating a branded dataset throws (strict mode) at every level', () => {
    const data = goldenBook();
    const first = data.entries[0];
    if (first === undefined) throw new Error('fixture');
    expect(() => { (data as { revision: number }).revision = 9; }).toThrow(TypeError);
    expect(() => { (data.book as { name: string }).name = 'Lain'; }).toThrow(TypeError);
    expect(() => { data.entries.push(first); }).toThrow(TypeError);
    expect(() => { (data.entries[1]?.postings[0] as { amount: number }).amount = 5; }).toThrow(TypeError);
    expect(() => { data.auditEvents[0]?.entryIds.push('x'); }).toThrow(TypeError);
    expect(data.revision).toBe(0);
  });

  test('copies are never branded: structuredClone, JSON round trip, spread', () => {
    const data = goldenBook();
    expect(isTrustedDataset(structuredClone(data))).toBe(false);
    expect(isTrustedDataset(JSON.parse(JSON.stringify(data)))).toBe(false);
    expect(isTrustedDataset({ ...data })).toBe(false);
    expect(isTrustedDataset(new Proxy(data, {}))).toBe(false);
  });

  test('an invalid value brands nothing', () => {
    const broken = { ...structuredClone(goldenBook()), funds: [] };
    const result = validate.validateDataset(broken);
    expect(result.ok).toBe(false);
    expect(isTrustedDataset(broken)).toBe(false);
  });

  test('withRevision derives a branded dataset changing only revision', () => {
    const data = goldenBook();
    const next = withRevision(data, 12);
    expect(isTrustedDataset(next)).toBe(true);
    expect(Object.isFrozen(next)).toBe(true);
    expect(next).toEqual({ ...data, revision: 12 });
    expect(next.entries).toBe(data.entries);
    expect(Object.keys(next)).toEqual(Object.keys(data));
  });

  test('withRevision refuses an untrusted dataset or an invalid revision', () => {
    const data = goldenBook();
    expect(() => withRevision(structuredClone(data), 1)).toThrow(TypeError);
    expect(() => withRevision(data, -1)).toThrow(RangeError);
    expect(() => withRevision(data, 1.5)).toThrow(RangeError);
  });
});

describe('repository write preparation trusts only branded datasets', () => {
  beforeEach(() => { validateSpy().mockClear(); });

  test('a branded candidate is not validated again', () => {
    const data = goldenBook();
    validateSpy().mockClear();
    expect(prepareCandidate(data)).toEqual({ ok: true, value: data });
    expect(prepareCommit(0, data)).toEqual({ ok: true, value: data });
    expect(validateSpy()).not.toHaveBeenCalled();
  });

  test('an unbranded copy of a valid book is validated in full (once per call)', () => {
    const copy = structuredClone(goldenBook());
    validateSpy().mockClear();
    const prepared = unwrap(prepareCandidate(copy));
    expect(validateSpy()).toHaveBeenCalledTimes(1);
    expect(isTrustedDataset(prepared)).toBe(true);
    expect(prepared).toEqual(copy);
  });

  test('an unbranded dataset with a deep ledger defect is refused', () => {
    const copy = structuredClone(goldenBook());
    const income = copy.entries.find((entry) => entry.kind === 'income');
    if (income?.postings[0] === undefined) throw new Error('fixture');
    income.postings[0].amount = -income.postings[0].amount;
    expect(prepareCandidate(copy)).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(prepareCommit(0, copy)).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  test('a spread of a branded book with a forged entry is refused', () => {
    const data = goldenBook();
    const forged = { ...data, entries: [...data.entries, { ...data.entries[1], id: data.entries[2]?.id }] } as Dataset;
    expect(prepareCandidate(forged).ok).toBe(false);
  });
});
