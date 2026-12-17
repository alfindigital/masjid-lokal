import { describe, expect, test, vi } from 'vitest';
import { CSV_MAX_BYTES } from '../../src/domain/limits';
import { validateDataset } from '../../src/domain/validate';
import { parseCsvTable } from '../../src/features/import/csv-parser';
import {
  importErrorCopy, importErrorView, masterMappingRows, previewView, readCsvFile, withChoice, type CsvFileSource,
} from '../../src/features/import/import-view';
import { guessMapping, mappingJson, withColumn } from '../../src/features/import/mapping';
import { BANK_ID, CASH_ID, makeBook, testUuid, unwrap } from '../fixtures/book';
import { MAPPING, csv, previewOf } from '../fixtures/import';

// View model of Data → Impor CSV (DESIGN_SPEC §3 "Preview import": mapping
// incomplete, invalid with row numbers, valid with count/totals, cancelled;
// USER_FLOW FLOW-05). Figures come from the preview candidate; components only
// render. File reading refuses oversize and spreadsheet files before reading.

function file(name: string, content: string, overrides: Partial<CsvFileSource> = {}) {
  const read = vi.fn(overrides.text ?? (() => Promise.resolve(content)));
  const source: CsvFileSource = { name, size: content.length, type: 'text/csv', ...overrides, text: read };
  return Object.assign(source, { read });
}

describe('readCsvFile', () => {
  test('a CSV file is read as text', async () => {
    expect(await readCsvFile(file('kas.csv', 'a;b\n1;2'))).toEqual({ ok: true, value: 'a;b\n1;2' });
  });

  test('a file over 5 MiB is refused before its content is read', async () => {
    const source = file('besar.csv', '', { size: CSV_MAX_BYTES + 1 });
    expect(await readCsvFile(source)).toMatchObject({ ok: false, error: { code: 'LIMIT_EXCEEDED' } });
    expect(source.read).not.toHaveBeenCalled();
  });

  test.each(['kas.xlsx', 'KAS.XLS', 'kas.xlsm', 'kas.ods'])('a spreadsheet file (%s) is refused with CSV conversion advice, unread', async (name) => {
    const source = file(name, 'PK');
    const result = await readCsvFile(source);
    expect(result).toMatchObject({ ok: false, error: { code: 'CSV_INVALID' } });
    expect(result.ok ? '' : result.error.message).toContain('CSV UTF-8');
    expect(source.read).not.toHaveBeenCalled();
  });

  test('a .csv that Windows labels application/vnd.ms-excel is still read (Ruling T07-6)', async () => {
    expect((await readCsvFile(file('kas.csv', 'a;b\n1;2', { type: 'application/vnd.ms-excel' }))).ok).toBe(true);
  });

  test('zip content renamed to .csv is refused after reading', async () => {
    expect(await readCsvFile(file('kas.csv', 'PK\u0003\u0004xl/workbook.xml'))).toMatchObject({ ok: false, error: { code: 'CSV_INVALID' } });
  });

  test('text that is not UTF-8 (replacement characters) is refused with the UTF-8 advice', async () => {
    const result = await readCsvFile(file('kas.csv', 'date;note\n2026-10-17;Caf\uFFFD'));
    expect(result).toMatchObject({ ok: false, error: { code: 'CSV_INVALID' } });
    expect(result.ok ? '' : result.error.message).toContain('UTF-8');
  });

  test('a read failure shows only the error name, never the browser message', async () => {
    const source = file('kas.csv', '', { text: () => Promise.reject(new DOMException('C:\\private\\path', 'NotReadableError')) });
    const result = await readCsvFile(source);
    expect(result.ok ? '' : result.error.message).toContain('NotReadableError');
    expect(result.ok ? '' : result.error.message).not.toContain('private');
  });
});

describe('masterMappingRows', () => {
  test('lists each distinct source name once with the matched master preselected', () => {
    const data = makeBook();
    const table = unwrap(parseCsvTable(csv('2026-10-17;income;1;Operasional;Kas;Donasi;', '2026-10-18;income;1;operasional;Bank;Donasi;'), ';'));
    const rows = masterMappingRows(data, table, MAPPING, {});
    expect(rows.filter((row) => row.kind === 'funds').map((row) => row.name)).toEqual(['Operasional']);
    expect(rows.filter((row) => row.kind === 'accounts').map((row) => [row.name, row.selected])).toEqual([['Kas', CASH_ID], ['Bank', BANK_ID]]);
  });

  test('an unknown name has no preselection and says so', () => {
    const table = unwrap(parseCsvTable(csv('2026-10-17;income;1;Dana Lain;Kas;Donasi;'), ';'));
    const row = masterMappingRows(makeBook(), table, MAPPING, {}).find((item) => item.kind === 'funds');
    expect(row).toMatchObject({ selected: '', hint: expect.stringContaining('tidak ditemukan') as string });
  });

  test('an ambiguous name has no preselection and asks for a choice', () => {
    const base = makeBook();
    const data = unwrap(validateDataset({ ...base, accounts: [...base.accounts, { id: testUuid(0x0c1), name: 'KAS', archived: false }] }));
    const table = unwrap(parseCsvTable(csv('2026-10-17;income;1;Operasional;kas;Donasi;'), ';'));
    const row = masterMappingRows(data, table, MAPPING, {}).find((item) => item.kind === 'accounts');
    expect(row).toMatchObject({ selected: '', hint: expect.stringContaining('lebih dari satu') as string });
  });

  test('options offer only active masters; categories show their kind', () => {
    const table = unwrap(parseCsvTable(csv('2026-10-17;income;1;Operasional;Kas;Donasi;'), ';'));
    const row = masterMappingRows(makeBook(), table, MAPPING, {}).find((item) => item.kind === 'categories');
    expect(row?.options.map((option) => option.label)).toEqual(['Donasi (pemasukan)', 'Pemeliharaan (pengeluaran)']);
  });

  test("the operator's choice wins over the name match", () => {
    const table = unwrap(parseCsvTable(csv('2026-10-17;income;1;Operasional;Kas;Donasi;'), ';'));
    const row = masterMappingRows(makeBook(), table, MAPPING, { accounts: { kas: BANK_ID } }).find((item) => item.kind === 'accounts');
    expect(row?.selected).toBe(BANK_ID);
  });

  test('no rows while a master column is not mapped', () => {
    const table = unwrap(parseCsvTable(csv('2026-10-17;income;1;Operasional;Kas;Donasi;'), ';'));
    expect(masterMappingRows(makeBook(), table, { ...MAPPING, fund: '' }, {}).some((row) => row.kind === 'funds')).toBe(false);
  });
});

describe('guessMapping (pre-fill only)', () => {
  test('Indonesian headers are pre-filled', () => {
    expect(guessMapping(['Tanggal', 'Jenis', 'Nominal', 'Dana', 'Akun', 'Kategori', 'Keterangan'], ';')).toEqual({
      delimiter: ';', date: 'Tanggal', kind: 'Jenis', amount: 'Nominal', fund: 'Dana', account: 'Akun', category: 'Kategori', publicNote: 'Keterangan',
    });
  });

  test('unknown headers stay unchosen', () => {
    expect(guessMapping(['uang', 'x'], ',')).toMatchObject({ amount: '', date: '' });
  });
});

describe('previewView', () => {
  test('count and totals come from the imported entries; rows show row number, kind and formatted amount', () => {
    const preview = previewOf(csv('2026-10-17;income;200000;Operasional;Kas;Donasi;infak', '2026-10-18;expense;50.000;Operasional;Bank;Pemeliharaan;sapu'), makeBook());
    const view = previewView(preview);
    expect(view).toMatchObject({ count: 2, incomeTotal: 'Rp200.000', expenseTotal: 'Rp50.000', hidden: 0 });
    expect(view.rows).toEqual([
      { rowNumber: 2, date: '17 Okt 2026', kind: 'Pemasukan', amount: 'Rp200.000', fund: 'Operasional', account: 'Kas', category: 'Donasi', note: 'infak' },
      { rowNumber: 3, date: '18 Okt 2026', kind: 'Pengeluaran', amount: 'Rp50.000', fund: 'Operasional', account: 'Bank', category: 'Pemeliharaan', note: 'sapu' },
    ]);
  });

  test('only the first 50 rows are listed; the rest are counted', () => {
    const rows = Array.from({ length: 55 }, (_, index) => `2026-10-17;income;${String(index + 1)};Operasional;Kas;Donasi;`);
    const view = previewView(previewOf(csv(...rows), makeBook()));
    expect(view.rows).toHaveLength(50);
    expect(view.hidden).toBe(5);
  });
});

describe('error copy', () => {
  test('a refused preview lists every row problem with its row number', () => {
    const view = importErrorView({ code: 'CSV_INVALID', message: 'Impor dibatalkan', fields: { 'rows[2].amount': 'Baris 2: nominal', 'rows[3].date': 'Baris 3: tanggal' } });
    expect(view).toEqual({ message: 'Impor dibatalkan', details: ['Baris 2: nominal', 'Baris 3: tanggal'] });
  });

  test('a stale commit asks for a new preview; a storage failure says the book is unchanged', () => {
    expect(importErrorCopy({ code: 'STALE_REVISION', message: 'x' })).toContain('pratinjau ulang');
    expect(importErrorCopy({ code: 'STORAGE_FAILED', message: 'raw', fields: { storage: 'quota' } })).toContain('tidak tersimpan');
  });

  test('denied and newer storage failures give specific recovery hints', () => {
    const denied = importErrorCopy({ code: 'STORAGE_FAILED', message: 'raw', fields: { storage: 'denied' } });
    expect(denied).toContain('menolak penyimpanan');
    expect(denied).not.toContain('raw');
    const newer = importErrorCopy({ code: 'STORAGE_FAILED', message: 'raw', fields: { storage: 'newer' } });
    expect(newer).toContain('versi aplikasi yang lebih baru');
    expect(newer).not.toMatch(/muat ulang/i);
    expect(newer).not.toContain('raw');
  });
});

describe('mapping form updates', () => {
  test('clearing the optional note column removes it, so the fingerprint is the same as a mapping without it', () => {
    const cleared = withColumn(MAPPING, 'publicNote', '');
    expect('publicNote' in cleared).toBe(false);
    expect(mappingJson(cleared)).toBe(mappingJson({ ...MAPPING, publicNote: '' }));
  });

  test('a master choice is added per source name and cleared with an empty id', () => {
    const chosen = withChoice({}, 'accounts', 'kas', BANK_ID);
    expect(chosen).toEqual({ accounts: { kas: BANK_ID } });
    expect(withChoice(chosen, 'accounts', 'kas', '')).toEqual({ accounts: {} });
  });
});
