import { describe, expect, test } from 'vitest';
import { canonicalJson, sha256Hex } from '../../src/domain/digest';
import { serializedByteLength } from '../../src/domain/capacity';
import { BACKUP_MAX_BYTES, CSV_MAX_BYTES, INTAKE_BYTE_LIMIT, MIB, REGULAR_TRANSACTION_QUOTA } from '../../src/domain/limits';
import type { Dataset } from '../../src/domain/model';
import { isUuidV4, validateDataset } from '../../src/domain/validate';
import { parseImport, importFingerprint } from '../../src/features/import/preview';
import { reportCsv } from '../../src/features/reports/csv';
import { datasetDigest } from '../../src/features/status/backup-identity';
import {
  BANK_ID, BUILDING_ID, CASH_ID, DONATION_ID, MAINTENANCE_ID, OPERATIONAL_ID, goldenBook, makeBook, testUuid, unwrap,
} from '../fixtures/book';
import { bulkBook, WIDE_NOTE } from '../fixtures/bulk';
import { addMaster, archiveMaster } from '../../src/domain/masters';
import { IMPORT_AT, MAPPING, context, csv, deepFreeze, previewOf } from '../fixtures/import';

// FR-07 / TECH_SPEC §2.1, §4 / USER_FLOW FLOW-05 / BL-07: parseImport turns a
// CSV and an explicit column mapping into one all-or-nothing candidate dataset.
// Every row is validated; one bad row refuses the whole batch. Masters are
// matched by name only to existing active masters. The fingerprint is SHA-256
// of the canonical source plus the sorted mapping JSON (content identity only).

const INCOME = '2026-10-17;income;200000;Operasional;Kas;Donasi;infak';
const EXPENSE = '2026-10-18;expense;50.000;Operasional;Bank;Pemeliharaan;sapu';

function refused(text: string, data: Dataset = makeBook(), extra = {}) {
  const result = parseImport(text, MAPPING, data, context(0, extra));
  if (result.ok) throw new Error('expected the import to be refused');
  return result.error;
}

/** Every message of a refusal, top-level and per row. */
function messages(error: { message: string; fields?: Record<string, string> }): string {
  return [error.message, ...Object.values(error.fields ?? {})].join('\n');
}

describe('brief RED fixtures', () => {
  test('CSV BOM and quoted newline create one valid income', () => {
    const text = '\uFEFFdate;kind;amount;fund;account;category;note\n2026-10-17;income;200000;Operasional;Kas;Donasi;"infak\nJumat"';
    const preview = parseImport(text, MAPPING, makeBook(), context());
    expect(preview.ok && preview.value.addedCount).toBe(1);
    if (!preview.ok) return;
    const entry = preview.value.candidate.entries.at(-1);
    expect(entry).toMatchObject({ kind: 'income', date: '2026-10-17', publicNote: 'infak\nJumat', categoryId: DONATION_ID });
    expect(entry?.postings).toEqual([{ fundId: OPERATIONAL_ID, accountId: CASH_ID, amount: 200_000 }]);
  });

  test('invalid amount rejects the entire import preview', () => {
    const text = 'date;kind;amount;fund;account;category\n2026-10-17;income;1e9;Operasional;Kas;Donasi';
    expect(parseImport(text, MAPPING, makeBook(), context()).ok).toBe(false);
  });
});

describe('candidate construction', () => {
  test('expense is stored negative, income positive, both on the mapped masters', () => {
    const preview = previewOf(csv(INCOME, EXPENSE), makeBook());
    const added = preview.candidate.entries.slice(-2);
    expect(added.map((entry) => [entry.kind, entry.postings])).toEqual([
      ['income', [{ fundId: OPERATIONAL_ID, accountId: CASH_ID, amount: 200_000 }]],
      ['expense', [{ fundId: OPERATIONAL_ID, accountId: BANK_ID, amount: -50_000 }]],
    ]);
    expect(added[1]?.categoryId).toBe(MAINTENANCE_ID);
  });

  test('the candidate passes full dataset validation and keeps every existing entry and audit event first', () => {
    const data = goldenBook();
    const preview = previewOf(csv(INCOME), data);
    expect(validateDataset(preview.candidate).ok).toBe(true);
    expect(preview.candidate.entries.slice(0, data.entries.length)).toEqual(data.entries);
    expect(preview.candidate.auditEvents.slice(0, data.auditEvents.length)).toEqual(data.auditEvents);
  });

  test('entry ids are UUIDs, command ids are csv:<hex>:<rowNumber>, createdAt is the stamp time', () => {
    const preview = previewOf(csv(INCOME, EXPENSE), makeBook());
    const added = preview.candidate.entries.slice(-2);
    expect(added.every((entry) => isUuidV4(entry.id))).toBe(true);
    expect(added.map((entry) => entry.commandId)).toEqual([`csv:${preview.sourceFingerprint}:2`, `csv:${preview.sourceFingerprint}:3`]);
    expect(added.every((entry) => entry.createdAt === IMPORT_AT && entry.privateNote === '')).toBe(true);
    expect(added.every((entry) => entry.commandId.length <= 96)).toBe(true);
  });

  test('one import audit event: reason csv-sha256:<hex>;source-sha256:<hex>, batch command csv:<hex>, entryIds of every imported row', () => {
    const preview = previewOf(csv(INCOME, EXPENSE), makeBook());
    const audit = preview.candidate.auditEvents.at(-1);
    expect(audit).toMatchObject({
      action: 'import', at: IMPORT_AT, reason: `csv-sha256:${preview.sourceFingerprint};source-sha256:${sha256Hex(csv(INCOME, EXPENSE))}`, commandId: `csv:${preview.sourceFingerprint}`,
      entryIds: preview.candidate.entries.slice(-2).map((entry) => entry.id),
    });
    expect(preview.sourceFingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  test('the preview records the source book identity and the digest of the candidate (TECH_SPEC §5.1)', () => {
    const data = { ...makeBook(), revision: 4 };
    const preview = previewOf(csv(INCOME), data);
    expect(preview).toMatchObject({ baseBookId: data.book.id, baseRevision: 4, addedCount: 1 });
    expect(preview.candidate.revision).toBe(4);
    expect(preview.candidateDigest).toBe(datasetDigest(preview.candidate));
  });

  test('the source dataset is never mutated (frozen input, same content after)', () => {
    const data = deepFreeze(goldenBook());
    const before = structuredClone(data);
    previewOf(csv(INCOME, EXPENSE), data);
    expect(data).toEqual(before);
  });

  test('formula-looking text stays exactly as plain text (no apostrophe added, nothing evaluated)', () => {
    const preview = previewOf(csv('2026-10-17;income;1000;Operasional;Kas;Donasi;"=HYPERLINK(""http://x"";""klik"")"'), makeBook());
    expect(preview.candidate.entries.at(-1)?.publicNote).toBe('=HYPERLINK("http://x";"klik")');
  });

  test('Indonesian kind words pemasukan/pengeluaran map to income/expense', () => {
    const preview = previewOf(csv('2026-10-17;Pemasukan;1000;Operasional;Kas;Donasi;', '2026-10-17; pengeluaran ;1000;Operasional;Kas;Pemeliharaan;'), makeBook());
    expect(preview.candidate.entries.slice(-2).map((entry) => entry.kind)).toEqual(['income', 'expense']);
  });

  test('master names match case-insensitively after trimming outer spaces', () => {
    const preview = previewOf(csv('2026-10-17;income;1000; operasional ;KAS;donasi;'), makeBook());
    expect(preview.candidate.entries.at(-1)?.postings[0]).toMatchObject({ fundId: OPERATIONAL_ID, accountId: CASH_ID });
  });

  test('publicNote is optional: without a mapped note column the note is empty', () => {
    const mapping = { delimiter: ';' as const, date: 'date', kind: 'kind', amount: 'amount', fund: 'fund', account: 'account', category: 'category' };
    const text = 'date;kind;amount;fund;account;category\n2026-10-17;income;1000;Operasional;Kas;Donasi';
    const preview = unwrap(parseImport(text, mapping, makeBook(), context()));
    expect(preview.candidate.entries.at(-1)?.publicNote).toBe('');
  });

  test('a comma-delimited file imports with mapping delimiter ","', () => {
    const text = 'date,kind,amount,fund,account,category,note\n2026-10-17,income,"12.500",Operasional,Kas,Donasi,"a, b"';
    const preview = unwrap(parseImport(text, { ...MAPPING, delimiter: ',' }, makeBook(), context()));
    expect(preview.candidate.entries.at(-1)).toMatchObject({ publicNote: 'a, b', postings: [{ amount: 12_500 }] });
  });

  test('explicit master choices resolve a source name that matches no master', () => {
    const preview = unwrap(parseImport(csv('2026-10-17;income;1000;Dana Umum;Kas;Donasi;'), MAPPING, makeBook(),
      context(0, { masters: { funds: { 'dana umum': BUILDING_ID } } })));
    expect(preview.candidate.entries.at(-1)?.postings[0]?.fundId).toBe(BUILDING_ID);
  });
});

describe('whole-batch refusal: one invalid row means nothing is added', () => {
  test('two rows where the second is invalid refuse the batch and name row 3', () => {
    const error = refused(csv(INCOME, '2026-10-18;income;abc;Operasional;Kas;Donasi;'));
    expect(error.code).toBe('CSV_INVALID');
    expect(messages(error)).toContain('Baris 3');
    expect(messages(error)).not.toContain('Baris 2');
  });

  test.each([
    ['exponent', '1e9'], ['decimal', '12.50'], ['comma decimal', '12,50'], ['negative', '-5000'], ['Rp prefix', 'Rp5000'],
    ['bad grouping', '1.00.000'], ['empty', ''],
  ])('amount %s (%s) is refused', (_label, amount) => {
    const error = refused(csv(`2026-10-17;income;${amount};Operasional;Kas;Donasi;`));
    expect(error.code).toBe('CSV_INVALID');
    expect(error.fields?.['rows[2].amount']).toBeDefined();
  });

  test('amount zero is refused (a transaction must be more than Rp0)', () => {
    expect(refused(csv('2026-10-17;income;0;Operasional;Kas;Donasi;')).fields?.['rows[2].amount']).toContain('lebih dari 0');
  });

  test('amount above Rp1.000.000.000.000 is refused', () => {
    expect(refused(csv('2026-10-17;income;1000000000001;Operasional;Kas;Donasi;')).fields?.['rows[2].amount']).toBeDefined();
  });

  test.each([['not canonical', '17/10/2026'], ['impossible day', '2026-02-30'], ['empty', '']])('date %s (%s) is refused', (_label, date) => {
    expect(refused(csv(`${date};income;1000;Operasional;Kas;Donasi;`)).fields?.['rows[2].date']).toBeDefined();
  });

  test('a date before the book start date is refused', () => {
    expect(refused(csv('2026-09-30;income;1000;Operasional;Kas;Donasi;')).fields?.['rows[2].date']).toContain('tanggal mulai');
  });

  test('a public note longer than 250 characters is refused', () => {
    expect(refused(csv(`2026-10-17;income;1000;Operasional;Kas;Donasi;${'x'.repeat(251)}`)).fields?.['rows[2].publicNote']).toBeDefined();
  });

  test('balances that would pass the Rp1 triliun cap are refused (running balance check on the whole candidate)', () => {
    const big = '2026-10-17;income;999.999.999.999;Operasional;Kas;Donasi;';
    const error = refused(csv(big, big));
    expect(['CSV_INVALID', 'LIMIT_EXCEEDED']).toContain(error.code);
    expect(messages(error)).toMatch(/batas|Rp1\.000\.000\.000\.000/);
  });
});

describe('kinds the MVP does not import (TECH_SPEC §4)', () => {
  test.each(['transfer', 'opening', 'reversal', 'adjustment', 'saldo awal', 'koreksi'])('kind "%s" is refused with the form/backup alternative', (kind) => {
    const message = refused(csv(`2026-10-17;${kind};1000;Operasional;Kas;Donasi;`)).fields?.['rows[2].kind'] ?? '';
    expect(message).toContain('formulir');
    expect(message).toContain('cadangan');
  });

  test('an unknown kind is refused and names the accepted values', () => {
    expect(refused(csv('2026-10-17;donasi;1000;Operasional;Kas;Donasi;')).fields?.['rows[2].kind']).toContain('income');
  });

  test('a re-imported public report export is refused at its balance_before_period row (Ruling T07-3)', () => {
    const data = goldenBook();
    const exported = unwrap(reportCsv(data, { from: '2026-10-17', to: '2026-10-31' }));
    const mapping = { ...MAPPING, publicNote: 'public_note' };
    const result = parseImport(exported, mapping, data, context());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.fields?.['rows[2].kind']).toContain('ekspor laporan');
  });
});

describe('master names (no silent creation, no guessing)', () => {
  test('a name matching no master is refused and no master is created', () => {
    const data = makeBook();
    const error = refused(csv('2026-10-17;income;1000;Dana Baru;Kas;Donasi;'), data);
    expect(error.fields?.['rows[2].fund']).toContain('Dana Baru');
    expect(data.funds).toHaveLength(2);
  });

  test('an ambiguous name (two masters with the same normalized name) is refused', () => {
    const base = makeBook();
    const data = unwrap(validateDataset({ ...base, accounts: [...base.accounts, { id: testUuid(0x0c1), name: 'kas', archived: false }] }));
    expect(refused(csv('2026-10-17;income;1000;Operasional;Kas;Donasi;'), data).fields?.['rows[2].account']).toContain('lebih dari satu');
  });

  test('an archived master is refused even when its name matches exactly', () => {
    let data = unwrap(addMaster(makeBook(), { collection: 'funds', id: testUuid(0x0c2), name: 'Ramadan', commandId: testUuid(0x2c2), at: '2026-10-02T00:00:00.000Z' }));
    data = unwrap(archiveMaster(data, { collection: 'funds', masterId: testUuid(0x0c2), id: testUuid(0x0c3), commandId: testUuid(0x2c3), at: '2026-10-03T00:00:00.000Z' }));
    expect(refused(csv('2026-10-17;income;1000;Ramadan;Kas;Donasi;'), data).fields?.['rows[2].fund']).toContain('diarsipkan');
  });

  test('an explicit choice of an archived master is refused too', () => {
    let data = unwrap(addMaster(makeBook(), { collection: 'funds', id: testUuid(0x0c2), name: 'Ramadan', commandId: testUuid(0x2c2), at: '2026-10-02T00:00:00.000Z' }));
    data = unwrap(archiveMaster(data, { collection: 'funds', masterId: testUuid(0x0c2), id: testUuid(0x0c3), commandId: testUuid(0x2c3), at: '2026-10-03T00:00:00.000Z' }));
    const error = refused(csv('2026-10-17;income;1000;Lama;Kas;Donasi;'), data, { masters: { funds: { lama: testUuid(0x0c2) } } });
    expect(error.fields?.['rows[2].fund']).toContain('diarsipkan');
  });

  test('a category of the other kind is refused (expense row with an income category)', () => {
    expect(refused(csv('2026-10-17;expense;1000;Operasional;Kas;Donasi;')).fields?.['rows[2].category']).toContain('pemasukan');
  });
});

describe('mapping', () => {
  test('a mapped column missing from the header is refused before any row is read', () => {
    const error = refused('date;kind;amount;fund;account;kategori\n2026-10-17;income;1000;Operasional;Kas;Donasi');
    expect(error.code).toBe('CSV_INVALID');
    expect(messages(error)).toContain('"category"');
  });

  test('a file with the other delimiter gets a hint to switch delimiter', () => {
    const error = refused('date,kind,amount,fund,account,category,note\n2026-10-17,income,1000,Operasional,Kas,Donasi,');
    expect(messages(error)).toContain('pemisah');
  });

  test('one column mapped to two fields is refused', () => {
    const result = parseImport(csv(INCOME), { ...MAPPING, account: 'fund' }, makeBook(), context());
    expect(result).toMatchObject({ ok: false, error: { code: 'CSV_INVALID' } });
  });
});

describe('duplicate replay and similar rows (TECH_SPEC §4)', () => {
  test('the same file imported again is refused as a duplicate batch', () => {
    const text = csv(INCOME, EXPENSE);
    const imported = previewOf(text, makeBook()).candidate;
    const again = parseImport(text, MAPPING, imported, context(1));
    expect(again).toMatchObject({ ok: false, error: { code: 'DUPLICATE_COMMAND' } });
  });

  test('the same content with BOM and CRLF is the same canonical source, so it is also a duplicate', () => {
    const imported = previewOf(csv(INCOME), makeBook()).candidate;
    const again = parseImport(`\uFEFF${csv(INCOME).replaceAll('\n', '\r\n')}`, MAPPING, imported, context(1));
    expect(again).toMatchObject({ ok: false, error: { code: 'DUPLICATE_COMMAND' } });
  });

  test('the fingerprint is SHA-256 of the canonical source followed by the mapping JSON with sorted keys', () => {
    const text = `\uFEFF${csv(INCOME).replaceAll('\n', '\r\n')}`;
    const expected = sha256Hex(`${csv(INCOME)}${canonicalJson(MAPPING)}`);
    expect(importFingerprint(text, MAPPING)).toBe(expected);
    expect(importFingerprint(text, { ...MAPPING })).toBe(importFingerprint(text, Object.fromEntries(Object.entries(MAPPING).reverse()) as typeof MAPPING));
  });

  test('similar rows from a different file are allowed but produce a warning naming the row', () => {
    const imported = previewOf(csv(INCOME), makeBook()).candidate;
    const other = previewOf(csv(INCOME.replace('infak', 'infak kedua'), EXPENSE), imported, 1);
    expect(other.addedCount).toBe(2);
    expect(other.warnings).toHaveLength(1);
    expect(other.warnings[0]).toContain('Baris 2');
  });

  test('a file without similar rows has no warnings', () => {
    expect(previewOf(csv(INCOME), makeBook()).warnings).toEqual([]);
  });

  test('two identical rows inside one file are warned about, not dropped', () => {
    const preview = previewOf(csv(INCOME, INCOME), makeBook());
    expect(preview.addedCount).toBe(2);
    expect(preview.warnings.join('\n')).toContain('Baris 3');
  });

  test('a date after today (book time zone, from the boundary) is warned about, not refused', () => {
    const preview = unwrap(parseImport(csv('2026-12-01;income;1000;Operasional;Kas;Donasi;'), MAPPING, makeBook(), context(0, { today: '2026-10-24' })));
    expect(preview.warnings.join('\n')).toContain('setelah hari ini');
  });
});

describe('size and capacity (TECH_SPEC §4, A04)', () => {
  test('text over 5 MiB is refused before parsing (an unparseable body still gets the size error)', () => {
    const text = `${csv(INCOME)}\n"${'x'.repeat(CSV_MAX_BYTES)}`;
    expect(refused(text).code).toBe('LIMIT_EXCEEDED');
  });

  test('an import that would pass the 10.000 regular transaction quota is refused as a whole', () => {
    const error = refused(csv(INCOME, EXPENSE), bulkBook(REGULAR_TRANSACTION_QUOTA - 1));
    expect(error.code).toBe('LIMIT_EXCEEDED');
    expect(error.message).toContain('Koreksi');
  });

  test('an import that exactly fills the quota is accepted', () => {
    expect(previewOf(csv(INCOME), bulkBook(REGULAR_TRANSACTION_QUOTA - 1)).addedCount).toBe(1);
  });

  test('an import on a book at the 18 MiB intake limit is refused with the archive advice', () => {
    const data = bulkBook(Math.ceil((18 * MIB) / 2300), WIDE_NOTE);
    expect(serializedByteLength(data)).toBeGreaterThan(INTAKE_BYTE_LIMIT);
    expect(serializedByteLength(data)).toBeLessThan(BACKUP_MAX_BYTES);
    const error = refused(csv(INCOME), data);
    expect(error.code).toBe('LIMIT_EXCEEDED');
    expect(error.message).toContain('18 MiB');
  });
});

describe('source hash duplicate refusal (TECH_SPEC §4 v0.3, T07 fix round 1)', () => {
  const NOTE_MAPPING_OFF = { delimiter: ';' as const, date: 'date', kind: 'kind', amount: 'amount', fund: 'fund', account: 'account', category: 'category' };

  test('the import audit reason carries the full fingerprint and the source-only SHA-256', () => {
    const text = `\uFEFF${csv(INCOME).replaceAll('\n', '\r\n')}`;
    const preview = previewOf(text, makeBook());
    const audit = preview.candidate.auditEvents.at(-1);
    expect(audit?.reason).toBe(`csv-sha256:${preview.sourceFingerprint};source-sha256:${sha256Hex(csv(INCOME))}`);
    expect(audit?.commandId).toBe(`csv:${preview.sourceFingerprint}`);
  });

  test('the same file with a different column mapping is refused as a duplicate', () => {
    const imported = previewOf(csv(INCOME), makeBook()).candidate;
    const again = parseImport(csv(INCOME), NOTE_MAPPING_OFF, imported, context(1));
    expect(again).toMatchObject({ ok: false, error: { code: 'DUPLICATE_COMMAND' } });
  });

  test('the same file with a different mapping AND a different master choice (Kas→Bank) is refused as a duplicate', () => {
    const imported = previewOf(csv(INCOME), makeBook()).candidate;
    const again = parseImport(csv(INCOME), NOTE_MAPPING_OFF, imported, context(1, { masters: { accounts: { kas: BANK_ID } } }));
    expect(again).toMatchObject({ ok: false, error: { code: 'DUPLICATE_COMMAND' } });
  });

  test('the same file and mapping with only a different master choice is refused as a duplicate (Ruling 2)', () => {
    const imported = previewOf(csv(INCOME), makeBook()).candidate;
    const again = parseImport(csv(INCOME), MAPPING, imported, context(1, { masters: { accounts: { kas: BANK_ID } } }));
    expect(again).toMatchObject({ ok: false, error: { code: 'DUPLICATE_COMMAND' } });
  });

  test('the same file after a master it uses was archived is refused as a duplicate, not as a row error (Ruling 2)', () => {
    const row = '2026-10-17;income;1000;Pembangunan;Kas;Donasi;';
    let data = previewOf(csv(row), makeBook()).candidate;
    data = unwrap(archiveMaster(data, { collection: 'funds', masterId: BUILDING_ID, id: testUuid(0x0d1), commandId: testUuid(0x2d1), at: '2026-10-25T00:00:00.000Z' }));
    const again = parseImport(csv(row), MAPPING, data, context(1));
    expect(again).toMatchObject({ ok: false, error: { code: 'DUPLICATE_COMMAND' } });
  });

  test('an older import reason without the source part still refuses the same file and mapping by its fingerprint', () => {
    const imported = previewOf(csv(INCOME), makeBook()).candidate;
    const legacy = { ...imported, auditEvents: imported.auditEvents.map((event) => (event.action === 'import' ? { ...event, reason: event.reason.split(';')[0] ?? '' } : event)) };
    expect(parseImport(csv(INCOME), MAPPING, unwrap(validateDataset(legacy)), context(1))).toMatchObject({ ok: false, error: { code: 'DUPLICATE_COMMAND' } });
  });

  test('a different file is not a duplicate, even with the same mapping', () => {
    const imported = previewOf(csv(INCOME), makeBook()).candidate;
    expect(parseImport(csv(EXPENSE), MAPPING, imported, context(1)).ok).toBe(true);
  });

  test('the duplicate copy explains the corrected re-import: restore the "Sebelum impor CSV" snapshot first, or use corrections', () => {
    const imported = previewOf(csv(INCOME), makeBook()).candidate;
    const again = parseImport(csv(INCOME), NOTE_MAPPING_OFF, imported, context(1));
    const message = again.ok ? '' : again.error.message;
    expect(message).toContain('sudah pernah diimpor');
    expect(message).toContain('Sebelum impor CSV');
    expect(message).toContain('koreksi');
  });
});
