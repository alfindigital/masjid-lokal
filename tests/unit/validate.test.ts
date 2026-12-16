import { describe, expect, test } from 'vitest';
import type { Dataset, Entry } from '../../src/domain/model';
import { validateDataset } from '../../src/domain/validate';
import { BANK_ID, BUILDING_ID, CASH_ID, DONATION_ID, OPENING_ID, OPERATIONAL_ID, testUuid } from '../fixtures/ids';
import { at, entryById, RAW, rawDataset } from '../fixtures/raw';

// TECH_SPEC §2.4 ledger invariants and §4 strict schema. validateDataset is the
// gate for every command candidate and for restored/imported data (FR-09).

function mutated(change: (data: Dataset) => void): Dataset {
  const data = rawDataset();
  change(data);
  return data;
}

function expectCode(value: unknown, code: string, field?: string) {
  const result = validateDataset(value);
  expect(result).toMatchObject({ ok: false, error: { code } });
  if (field !== undefined && !result.ok) expect(Object.keys(result.error.fields ?? {})).toContain(field);
}

const indexOf = (data: Dataset, id: string) => data.entries.findIndex((item) => item.id === id);

describe('validateDataset accepts canonical data', () => {
  test('a dataset with every entry kind is valid and returned as an equal copy', () => {
    const data = rawDataset();
    const result = validateDataset(data);
    expect(result).toEqual({ ok: true, value: rawDataset() });
    if (result.ok) expect(result.value).not.toBe(data);
  });

  test('validation does not mutate its input', () => {
    const data = rawDataset();
    validateDataset(data);
    expect(data).toEqual(rawDataset());
  });
});

describe('strict schema (TECH_SPEC §4)', () => {
  test('a non-object is rejected', () => {
    expectCode('[]', 'VALIDATION_ERROR');
    expectCode(null, 'VALIDATION_ERROR');
  });

  test('an unknown top-level field is rejected', () => {
    expectCode({ ...rawDataset(), extra: true }, 'VALIDATION_ERROR', 'extra');
  });

  test('a missing top-level field is rejected', () => {
    const withoutAudit = Object.fromEntries(Object.entries(rawDataset()).filter(([key]) => key !== 'auditEvents'));
    expectCode(withoutAudit, 'VALIDATION_ERROR', 'auditEvents');
  });

  test('an unknown field inside an entry is rejected', () => {
    const data = rawDataset();
    const entries = data.entries.map((item, index) => (index === 1 ? { ...item, total: 1 } : item));
    expectCode({ ...data, entries }, 'VALIDATION_ERROR', 'entries[1].total');
  });

  test('a negative or fractional revision is rejected', () => {
    expectCode(mutated((d) => { d.revision = -1; }), 'VALIDATION_ERROR', 'revision');
    expectCode(mutated((d) => { d.revision = 1.5; }), 'VALIDATION_ERROR', 'revision');
  });
});

describe('book and masters (TECH_SPEC §2.2, §4)', () => {
  test('a blank book name is rejected', () => {
    expectCode(mutated((d) => { d.book.name = '   '; }), 'VALIDATION_ERROR', 'book.name');
  });

  test('a book name over 100 characters is rejected', () => {
    expectCode(mutated((d) => { d.book.name = 'a'.repeat(101); }), 'VALIDATION_ERROR', 'book.name');
  });

  test('a timezone outside the three Indonesian zones is rejected', () => {
    expectCode({ ...rawDataset(), book: { ...rawDataset().book, timeZone: 'Asia/Singapore' } }, 'VALIDATION_ERROR', 'book.timeZone');
  });

  test('a currency other than IDR is rejected', () => {
    expectCode({ ...rawDataset(), book: { ...rawDataset().book, currency: 'USD' } }, 'VALIDATION_ERROR', 'book.currency');
  });

  test('an impossible start date is rejected', () => {
    expectCode(mutated((d) => { d.book.startDate = '2026-02-30'; }), 'VALIDATION_ERROR', 'book.startDate');
  });

  test('a non-canonical createdAt timestamp is rejected', () => {
    expectCode(mutated((d) => { d.book.createdAt = '2026-10-01 00:00'; }), 'VALIDATION_ERROR', 'book.createdAt');
  });

  test('a label instead of a UUID v4 master id is rejected', () => {
    expectCode(mutated((d) => { at(d.funds, 1).id = 'building'; }), 'VALIDATION_ERROR', 'funds[1].id');
  });

  test('duplicate ids inside one master collection are rejected', () => {
    expectCode(mutated((d) => { at(d.accounts, 1).id = CASH_ID; }), 'VALIDATION_ERROR', 'accounts[1].id');
  });
});

describe('entry fields (TECH_SPEC §4)', () => {
  test('an entry dated before the book start date is rejected', () => {
    const data = mutated((d) => { entryById(d, RAW.income).date = '2026-09-30'; });
    expectCode(data, 'VALIDATION_ERROR', `entries[${String(indexOf(data, RAW.income))}].date`);
  });

  test('an impossible entry date is rejected', () => {
    const data = mutated((d) => { entryById(d, RAW.income).date = '2026-10-32'; });
    expectCode(data, 'VALIDATION_ERROR', `entries[${String(indexOf(data, RAW.income))}].date`);
  });

  test('a public note over 250 characters is rejected', () => {
    const data = mutated((d) => { entryById(d, RAW.income).publicNote = 'x'.repeat(251); });
    expectCode(data, 'VALIDATION_ERROR', 'entries[1].publicNote');
  });

  test('a private note over 500 characters is rejected', () => {
    const data = mutated((d) => { entryById(d, RAW.income).privateNote = 'x'.repeat(501); });
    expectCode(data, 'VALIDATION_ERROR', 'entries[1].privateNote');
  });

  test('a fractional amount is rejected', () => {
    expectCode(mutated((d) => { at(entryById(d, RAW.income).postings, 0).amount = 0.5; }), 'VALIDATION_ERROR', 'entries[1].postings[0].amount');
  });

  test('an amount given as text is rejected, not coerced', () => {
    const data = rawDataset();
    const entries = data.entries.map((item) => (item.id === RAW.income
      ? { ...item, postings: [{ fundId: OPERATIONAL_ID, accountId: CASH_ID, amount: '200000' }] }
      : item));
    expectCode({ ...data, entries }, 'VALIDATION_ERROR', 'entries[1].postings[0].amount');
  });

  test('a posting over the absolute cap is LIMIT_EXCEEDED', () => {
    expectCode(mutated((d) => { at(entryById(d, RAW.income).postings, 0).amount = 1_000_000_000_001; }), 'LIMIT_EXCEEDED');
  });

  test('a posting to an unknown fund is INVALID_REFERENCE', () => {
    expectCode(mutated((d) => { at(entryById(d, RAW.income).postings, 0).fundId = testUuid(0xfff); }), 'INVALID_REFERENCE', 'entries[1].postings[0].fundId');
  });

  test('a posting to an unknown account is INVALID_REFERENCE', () => {
    expectCode(mutated((d) => { at(entryById(d, RAW.income).postings, 0).accountId = testUuid(0xfff); }), 'INVALID_REFERENCE', 'entries[1].postings[0].accountId');
  });

  test('duplicate entry ids are rejected', () => {
    expectCode(mutated((d) => { entryById(d, RAW.income).id = RAW.expense; }), 'VALIDATION_ERROR');
  });

  test('two entries sharing one command id are rejected', () => {
    expectCode(mutated((d) => { entryById(d, RAW.income).commandId = entryById(d, RAW.expense).commandId; }), 'VALIDATION_ERROR', 'entries[2].commandId');
  });
});

describe('income and expense invariants (TECH_SPEC §2.4)', () => {
  test('income with a non-positive amount is rejected', () => {
    expectCode(mutated((d) => { at(entryById(d, RAW.income).postings, 0).amount = -200000; }), 'VALIDATION_ERROR', 'entries[1].postings[0].amount');
  });

  test('expense with a positive posting is rejected', () => {
    const data = rawDataset();
    const entries = data.entries.filter((item) => item.id !== RAW.reversal && item.id !== RAW.replacement);
    const expense = at(entries, 2);
    at(expense.postings, 0).amount = 100000;
    const auditEvents = data.auditEvents.filter((item) => item.action !== 'correct');
    expectCode({ ...data, entries, auditEvents }, 'VALIDATION_ERROR', 'entries[2].postings[0].amount');
  });

  test('income booked to an expense category is rejected', () => {
    expectCode(mutated((d) => { entryById(d, RAW.income).categoryId = at(d.categories, 1).id; }), 'VALIDATION_ERROR', 'entries[1].categoryId');
  });

  test('income without a category is rejected', () => {
    expectCode(mutated((d) => { entryById(d, RAW.income).categoryId = null; }), 'VALIDATION_ERROR', 'entries[1].categoryId');
  });

  test('income with an unknown category is INVALID_REFERENCE', () => {
    expectCode(mutated((d) => { entryById(d, RAW.income).categoryId = testUuid(0xfff); }), 'INVALID_REFERENCE', 'entries[1].categoryId');
  });

  test('income with two postings is rejected', () => {
    expectCode(mutated((d) => { entryById(d, RAW.income).postings.push({ fundId: OPERATIONAL_ID, accountId: BANK_ID, amount: 1 }); }), 'VALIDATION_ERROR', 'entries[1].postings');
  });
});

describe('opening invariants (TECH_SPEC §2.4)', () => {
  test('an opening not dated on the start date is rejected', () => {
    expectCode(mutated((d) => { entryById(d, OPENING_ID).date = '2026-10-02'; }), 'VALIDATION_ERROR', 'entries[0].date');
  });

  test('a second opening for the same fund/account cell is rejected', () => {
    const data = rawDataset();
    const second: Entry = { ...at(data.entries, 0), id: testUuid(0x150), commandId: testUuid(0x250), postings: [{ fundId: OPERATIONAL_ID, accountId: CASH_ID, amount: 5 }] };
    expectCode({ ...data, entries: [...data.entries, second] }, 'VALIDATION_ERROR', 'entries[7].postings');
  });

  test('openings for different cells, including zero and negative, are valid', () => {
    const data = rawDataset();
    const zero: Entry = { ...at(data.entries, 0), id: testUuid(0x150), commandId: testUuid(0x250), postings: [{ fundId: BUILDING_ID, accountId: CASH_ID, amount: 0 }] };
    const negative: Entry = { ...at(data.entries, 0), id: testUuid(0x151), commandId: testUuid(0x251), postings: [{ fundId: BUILDING_ID, accountId: BANK_ID, amount: -5000 }] };
    expect(validateDataset({ ...data, entries: [...data.entries, zero, negative] }).ok).toBe(true);
  });

  test('an opening carrying a category is rejected', () => {
    expectCode(mutated((d) => { entryById(d, OPENING_ID).categoryId = DONATION_ID; }), 'VALIDATION_ERROR', 'entries[0].categoryId');
  });
});

describe('transfer invariants (TECH_SPEC §2.4, A05)', () => {
  test('a transfer without a reason is rejected', () => {
    expectCode(mutated((d) => { entryById(d, RAW.transfer).reason = null; }), 'VALIDATION_ERROR', 'entries[3].reason');
  });

  test('a transfer whose reason has no meaningful character is rejected', () => {
    expectCode(mutated((d) => { entryById(d, RAW.transfer).reason = ' - '; }), 'VALIDATION_ERROR', 'entries[3].reason');
  });

  test('a transfer whose legs do not sum to zero is rejected', () => {
    expectCode(mutated((d) => { at(entryById(d, RAW.transfer).postings, 1).amount = 299999; }), 'VALIDATION_ERROR', 'entries[3].postings');
  });

  test('a transfer between the same cell is rejected', () => {
    expectCode(mutated((d) => { at(entryById(d, RAW.transfer).postings, 1).accountId = CASH_ID; }), 'VALIDATION_ERROR', 'entries[3].postings');
  });

  test('a transfer with a single leg is rejected', () => {
    expectCode(mutated((d) => { entryById(d, RAW.transfer).postings.pop(); }), 'VALIDATION_ERROR', 'entries[3].postings');
  });

  test('a transfer with zero legs is rejected', () => {
    const data = mutated((d) => {
      at(entryById(d, RAW.transfer).postings, 0).amount = 0;
      at(entryById(d, RAW.transfer).postings, 1).amount = 0;
    });
    expectCode(data, 'VALIDATION_ERROR', 'entries[3].postings');
  });

  test('a transfer with a category is rejected', () => {
    expectCode(mutated((d) => { entryById(d, RAW.transfer).categoryId = DONATION_ID; }), 'VALIDATION_ERROR', 'entries[3].categoryId');
  });
});

describe('reversal and replacement invariants (TECH_SPEC §2.4, FR-04)', () => {
  test('a reversal of an unknown entry is INVALID_REFERENCE', () => {
    expectCode(mutated((d) => { entryById(d, RAW.reversal).reversalOf = testUuid(0xfff); }), 'INVALID_REFERENCE', 'entries[4].reversalOf');
  });

  test('a reversal that is not the exact inverse is rejected', () => {
    expectCode(mutated((d) => { at(entryById(d, RAW.reversal).postings, 0).amount = 90000; }), 'VALIDATION_ERROR', 'entries[4].postings');
  });

  test('a reversal dated differently from its target is rejected', () => {
    expectCode(mutated((d) => { entryById(d, RAW.reversal).date = '2026-10-20'; }), 'VALIDATION_ERROR', 'entries[4].date');
  });

  test('a reversal without a reason is rejected', () => {
    expectCode(mutated((d) => { entryById(d, RAW.reversal).reason = null; }), 'VALIDATION_ERROR', 'entries[4].reason');
  });

  test('a second reversal of the same target is ALREADY_REVERSED', () => {
    const data = rawDataset();
    const again: Entry = { ...entryById(data, RAW.reversal), id: testUuid(0x150), commandId: testUuid(0x250) };
    expectCode({ ...data, entries: [...data.entries, again] }, 'ALREADY_REVERSED', 'entries[7].reversalOf');
  });

  test('a reversal of an opening is rejected (openings use adjustment)', () => {
    const data = rawDataset();
    const reversal: Entry = { ...entryById(data, RAW.reversal), id: testUuid(0x150), commandId: testUuid(0x250), date: '2026-10-01', reversalOf: OPENING_ID, postings: [{ fundId: OPERATIONAL_ID, accountId: CASH_ID, amount: -1000000 }] };
    expectCode({ ...data, entries: [...data.entries, reversal] }, 'VALIDATION_ERROR', 'entries[7].reversalOf');
  });

  test('a reversal of a reversal is rejected', () => {
    const data = rawDataset();
    const reversal: Entry = { ...entryById(data, RAW.reversal), id: testUuid(0x150), commandId: testUuid(0x250), reversalOf: RAW.reversal, postings: [{ fundId: OPERATIONAL_ID, accountId: CASH_ID, amount: -100000 }] };
    expectCode({ ...data, entries: [...data.entries, reversal] }, 'VALIDATION_ERROR', 'entries[7].reversalOf');
  });

  test('a replacement of an entry that was never reversed is rejected', () => {
    expectCode(mutated((d) => { entryById(d, RAW.replacement).replacesId = RAW.income; }), 'VALIDATION_ERROR', 'entries[5].replacesId');
  });

  test('a replacement of an unknown entry is INVALID_REFERENCE', () => {
    expectCode(mutated((d) => { entryById(d, RAW.replacement).replacesId = testUuid(0xfff); }), 'INVALID_REFERENCE', 'entries[5].replacesId');
  });

  test('two replacements of one target are rejected', () => {
    const data = rawDataset();
    const again: Entry = { ...entryById(data, RAW.replacement), id: testUuid(0x150), commandId: testUuid(0x250) };
    expectCode({ ...data, entries: [...data.entries, again] }, 'VALIDATION_ERROR', 'entries[7].replacesId');
  });
});

describe('adjustment invariants (TECH_SPEC §2.4, A02)', () => {
  test('an adjustment of a non-opening entry is rejected', () => {
    expectCode(mutated((d) => { entryById(d, RAW.adjustment).adjustmentOf = RAW.income; }), 'VALIDATION_ERROR', 'entries[6].adjustmentOf');
  });

  test('an adjustment of an unknown entry is INVALID_REFERENCE', () => {
    expectCode(mutated((d) => { entryById(d, RAW.adjustment).adjustmentOf = testUuid(0xfff); }), 'INVALID_REFERENCE', 'entries[6].adjustmentOf');
  });

  test('a zero adjustment is rejected', () => {
    expectCode(mutated((d) => { at(entryById(d, RAW.adjustment).postings, 0).amount = 0; }), 'VALIDATION_ERROR', 'entries[6].postings[0].amount');
  });

  test('an adjustment posted to another cell than its opening is rejected', () => {
    expectCode(mutated((d) => { at(entryById(d, RAW.adjustment).postings, 0).accountId = BANK_ID; }), 'VALIDATION_ERROR', 'entries[6].postings');
  });

  test('an adjustment not dated on the start date is rejected', () => {
    expectCode(mutated((d) => { entryById(d, RAW.adjustment).date = '2026-10-17'; }), 'VALIDATION_ERROR', 'entries[6].date');
  });

  test('an adjustment without a reason is rejected', () => {
    expectCode(mutated((d) => { entryById(d, RAW.adjustment).reason = ''; }), 'VALIDATION_ERROR', 'entries[6].reason');
  });
});

describe('aggregate balance cap (PRODUCT_SPEC §1.2)', () => {
  test('a cell running balance over the cap is LIMIT_EXCEEDED', () => {
    const data = mutated((d) => {
      at(entryById(d, OPENING_ID).postings, 0).amount = 900_000_000_000;
      at(entryById(d, RAW.income).postings, 0).amount = 200_000_000_000;
    });
    expectCode(data, 'LIMIT_EXCEEDED');
  });

  test('a consolidated balance over the cap is LIMIT_EXCEEDED even when each cell is within it', () => {
    const data = rawDataset();
    const big: Entry = { ...at(data.entries, 0), id: testUuid(0x150), commandId: testUuid(0x250), postings: [{ fundId: BUILDING_ID, accountId: BANK_ID, amount: 999_999_000_000 }] };
    expectCode({ ...data, entries: [...data.entries, big] }, 'LIMIT_EXCEEDED');
  });

  test('a negative balance within the cap is allowed', () => {
    const data = mutated((d) => { at(entryById(d, OPENING_ID).postings, 0).amount = -5_000_000; });
    expect(validateDataset(data).ok).toBe(true);
  });
});

describe('audit events (TECH_SPEC §2.2)', () => {
  test('an audit event pointing at an unknown entry is INVALID_REFERENCE', () => {
    expectCode(mutated((d) => { at(d.auditEvents, 2).entryIds = [testUuid(0xfff)]; }), 'INVALID_REFERENCE', 'auditEvents[2].entryIds[0]');
  });

  test('two audit events with one command id are rejected', () => {
    expectCode(mutated((d) => { at(d.auditEvents, 3).commandId = at(d.auditEvents, 2).commandId; }), 'VALIDATION_ERROR', 'auditEvents[3].commandId');
  });

  test('an unknown audit action is rejected', () => {
    const data = rawDataset();
    const auditEvents = data.auditEvents.map((item, index) => (index === 2 ? { ...item, action: 'delete' } : item));
    expectCode({ ...data, auditEvents }, 'VALIDATION_ERROR', 'auditEvents[2].action');
  });
});

describe('empty-string ids are not UUID v4 (TECH_SPEC §2.1, §4)', () => {
  test('an empty book id is rejected', () => {
    expectCode(mutated((d) => { d.book.id = ''; }), 'VALIDATION_ERROR', 'book.id');
  });

  test('an empty fund id is rejected', () => {
    expectCode(mutated((d) => { at(d.funds, 1).id = ''; }), 'VALIDATION_ERROR', 'funds[1].id');
  });

  test('an empty account id is rejected', () => {
    expectCode(mutated((d) => { at(d.accounts, 1).id = ''; }), 'VALIDATION_ERROR', 'accounts[1].id');
  });

  test('an empty category id is rejected', () => {
    expectCode(mutated((d) => { at(d.categories, 1).id = ''; }), 'VALIDATION_ERROR', 'categories[1].id');
  });

  test('an empty entry id is rejected', () => {
    expectCode(mutated((d) => { entryById(d, RAW.income).id = ''; }), 'VALIDATION_ERROR', 'entries[1].id');
  });

  test('an empty audit event id is rejected', () => {
    expectCode(mutated((d) => { at(d.auditEvents, 2).id = ''; }), 'VALIDATION_ERROR', 'auditEvents[2].id');
  });

  test('an empty posting fundId is rejected', () => {
    expectCode(mutated((d) => { at(entryById(d, RAW.income).postings, 0).fundId = ''; }), 'VALIDATION_ERROR', 'entries[1].postings[0].fundId');
  });

  test('an empty posting accountId is rejected', () => {
    expectCode(mutated((d) => { at(entryById(d, RAW.income).postings, 0).accountId = ''; }), 'VALIDATION_ERROR', 'entries[1].postings[0].accountId');
  });

  test('an empty nullable id (categoryId) is rejected', () => {
    expectCode(mutated((d) => { entryById(d, RAW.income).categoryId = ''; }), 'VALIDATION_ERROR', 'entries[1].categoryId');
  });

  test('an empty nullable id (reversalOf) is rejected', () => {
    expectCode(mutated((d) => { entryById(d, RAW.reversal).reversalOf = ''; }), 'VALIDATION_ERROR', 'entries[4].reversalOf');
  });

  test('a non-string id is reported once as a type error', () => {
    const data = rawDataset();
    const result = validateDataset({ ...data, book: { ...data.book, id: 7 } });
    expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { 'book.id': 'Harus berupa teks.' } } });
  });
});
