import { describe, expect, test } from 'vitest';
import { correctEntry, postEntry } from '../../src/domain/commands';
import type { CorrectInput, Dataset, Period, Summary } from '../../src/domain/model';
import { summarize } from '../../src/domain/report';
import { csvCell, CSV_HEADER, type CsvDelimiter } from '../../src/features/reports/csv';
import { reportCsv, reportText } from '../../src/features/reports/exports';
import { fridayPeriod } from '../../src/features/reports/period';
import { buildReport, SUMMARY_FIELDS } from '../../src/features/reports/report-view';
import { formatRupiah } from '../../src/ui/format';
import { csvRecords, parseCsv } from '../fixtures/csv';
import {
  BANK_ID, BUILDING_ID, CASH_ID, GOLDEN, OPERATIONAL_ID, adjustedOpeningBook, buildingCash, cashInput, goldenBook,
  goldenCorrection, goldenExpense, goldenIncome, goldenTransfer, makeBook, opBank, opCash, openingOnlyBook, testUuid,
  transferInput, unwrap,
} from '../fixtures/book';

// T05 / FR-05, FR-06, SECURITY T05: Friday text, CSV and print model come from
// the domain summary; public outputs never contain privateNote or the internal
// reason of a transfer/adjustment/correction; CSV text cannot become a formula.

const OCTOBER: Period = { from: '2026-10-01', to: '2026-10-23' };
const FRIDAY_WEEK: Period = { from: '2026-10-17', to: '2026-10-23' };

function text(data: Dataset, period: Period, issuedAt?: string): string {
  return unwrap(reportText(data, period, issuedAt === undefined ? {} : { issuedAt }));
}

/** CSV with an explicit delimiter (comma unless a test says otherwise). */
function csv(data: Dataset, period: Period, delimiter: CsvDelimiter = ','): string {
  return unwrap(reportCsv(data, period, { delimiter }));
}

const BOM = String.fromCharCode(0xfeff);
/** Every separator a chat app may render as a new line. */
const LINE_BREAKS = new RegExp(`\\r\\n|[\\r\\n${String.fromCharCode(0x0085, 0x2028, 0x2029)}]`);

function firstEntry(data: Dataset) {
  const entry = data.entries[0];
  if (entry === undefined) throw new Error('fixture has no entries');
  return entry;
}

/** golden book before the correction (income, expense, transfer). */
function beforeCorrection(): Dataset {
  let data = makeBook();
  for (const input of [goldenIncome(), goldenExpense(), goldenTransfer()]) data = unwrap(postEntry(data, input));
  return data;
}

/** golden book + a 50.000 allocation from Operasional/Kas to Pembangunan/Kas on 20 Oct. */
function withFundTransfer(): Dataset {
  return unwrap(postEntry(goldenBook(), transferInput(0x40, '2026-10-20', opCash(-50000), buildingCash(50000), 'alokasi dana pembangunan')));
}

/** golden book whose 300.000 transfer is corrected to 250.000 on the same date. */
function withReversedTransfer(): Dataset {
  const input: CorrectInput = {
    commandId: testUuid(0x260), targetId: GOLDEN.transfer, reason: 'nominal setoran salah', reversalId: testUuid(0x160),
    at: '2026-10-21T00:00:00.000Z', replacement: transferInput(0x61, '2026-10-19', opCash(-250000), opBank(250000)),
  };
  return unwrap(correctEntry(goldenBook(), input));
}

/** The golden expense corrected to 80.000 with a replacement dated 25 Oct (next week). */
function withLaterReplacement(): Dataset {
  const replacement = { ...cashInput('expense', 6, '2026-10-25', opCash(-80000)), createdAt: '2026-10-25T01:00:00.000Z' };
  return unwrap(correctEntry(beforeCorrection(), { ...goldenCorrection(), replacement }));
}

/** Rebuilds every Summary field from the CSV rows (A01/A02 reconciliation). */
function summaryFromCsv(content: string, delimiter: CsvDelimiter = ','): Summary {
  const records = csvRecords(content, delimiter);
  const sum = (pick: (record: Record<string, string>) => boolean) => records.filter(pick).reduce((total, record) => total + Number(record.amount), 0);
  const kind = (name: string) => (record: Record<string, string>) => record.kind === name;
  return {
    openingBalance: sum(kind('balance_before_period')),
    openingMovements: sum(kind('opening')),
    adjustments: sum(kind('adjustment')),
    income: sum(kind('income')),
    expense: 0 - sum(kind('expense')),
    transferIn: sum((record) => record.kind === 'transfer' && Number(record.amount) > 0),
    transferOut: 0 - sum((record) => record.kind === 'transfer' && Number(record.amount) < 0),
    closingBalance: sum(() => true),
  };
}

describe('brief principal scenarios', () => {
  test('Friday output uses visible inclusive period and ledger totals', () => {
    const p = fridayPeriod('2026-10-23', '2026-10-01');
    expect(p).toEqual({ from: '2026-10-17', to: '2026-10-23' });
    const result = reportText(goldenBook(), p);
    expect(result.ok && result.value).toContain('1.120.000');
  });

  test('public export excludes internal notes and neutralizes formulas', () => {
    const data = structuredClone(goldenBook()); // mutable copy: domain datasets are frozen (F2)
    const entry = firstEntry(data);
    entry.privateNote = 'INTERNAL-ONLY';
    entry.publicNote = '=HYPERLINK("https://example.invalid")';
    const result = reportCsv(data, { from: '2026-10-01', to: '2026-10-23' });
    expect(result.ok && result.value).not.toContain('INTERNAL-ONLY');
    expect(result.ok && result.value).toContain("'=HYPERLINK");
  });

  test('entries[0] of the golden book is the opening and appears in the October CSV as kind=opening', () => {
    expect(firstEntry(goldenBook()).kind).toBe('opening');
    const openings = csvRecords(csv(goldenBook(), OCTOBER)).filter((record) => record.kind === 'opening');
    expect(openings).toEqual([expect.objectContaining({ date: '2026-10-01', amount: '1000000', fund: 'Operasional', account: 'Kas' })]);
  });
});

describe('reportText (FR-06 salin teks)', () => {
  test('names the book, shows the visible period and the filter', () => {
    const content = text(goldenBook(), FRIDAY_WEEK);
    expect(content).toContain('Masjid Contoh');
    expect(content).toContain('17 Okt 2026 s.d. 23 Okt 2026');
    expect(content).toContain('Dana: Semua dana');
    expect(content).toContain('Akun: Semua akun');
  });

  test('shows every summary field with its human label, transfers separate from cash flow', () => {
    const content = text(goldenBook(), FRIDAY_WEEK);
    expect(content).toContain('Saldo sebelum periode: Rp1.000.000');
    expect(content).toContain('Saldo awal yang dicatat: Rp0');
    expect(content).toContain('Koreksi saldo awal: Rp0');
    expect(content).toContain('Uang masuk: Rp200.000');
    expect(content).toContain('Uang keluar: Rp80.000');
    expect(content).toContain('Pindah dana masuk: Rp300.000');
    expect(content).toContain('Pindah dana keluar: Rp300.000');
    expect(content).toContain('Saldo akhir: Rp1.120.000');
    expect(content).toContain('Pindah dana antar akun atau dana bukan uang masuk atau uang keluar.');
  });

  test('carries the book version and, when given, the issue time in the book time zone', () => {
    const data = structuredClone(goldenBook()); // mutable copy: domain datasets are frozen (F2)
    const content = text(data, FRIDAY_WEEK, '2026-10-24T03:15:00.000Z');
    expect(content).toContain(`Versi buku ${String(data.revision)}`);
    expect(content).toContain('Diterbitkan 24 Okt 2026 10.15 WIB');
  });

  test('lists counted lines with positive Masuk/Keluar amounts and the public note', () => {
    const data = structuredClone(goldenBook()); // mutable copy: domain datasets are frozen (F2)
    const income = data.entries.find((entry) => entry.id === GOLDEN.income);
    if (income === undefined) throw new Error('missing income');
    income.publicNote = 'Kotak Jumat';
    const content = text(data, FRIDAY_WEEK);
    expect(content).toContain('17 Okt 2026 | Uang masuk | Donasi | Operasional / Kas | Masuk Rp200.000');
    expect(content).toContain('Keterangan: Kotak Jumat');
    expect(content).toContain('18 Okt 2026 | Uang keluar (pengganti koreksi) | Pemeliharaan | Operasional / Kas | Keluar Rp80.000');
    expect(content).toContain('19 Okt 2026 | Pindah dana keluar | Operasional / Kas | Keluar Rp300.000');
    expect(content).toContain('19 Okt 2026 | Pindah dana masuk | Operasional / Bank | Masuk Rp300.000');
    expect(content).not.toContain('Rp100.000');
  });

  test('says how many corrected entries are not counted', () => {
    expect(text(goldenBook(), FRIDAY_WEEK)).toContain('Catatan yang dikoreksi dan tidak dihitung: 1');
    expect(text(makeBook(), FRIDAY_WEEK)).not.toContain('dikoreksi');
  });

  test('a multi-line public note or book name cannot fake a summary line (T05 fix 3)', () => {
    const data = structuredClone(goldenBook()); // mutable copy: domain datasets are frozen (F2)
    const income = data.entries.find((entry) => entry.id === GOLDEN.income);
    if (income === undefined) throw new Error('missing income');
    const separators = ['\n', '\r', '\r\n', String.fromCharCode(0x2028), String.fromCharCode(0x2029), String.fromCharCode(0x0085)];
    income.publicNote = separators.map((separator) => `Kotak${separator}Saldo akhir: Rp999`).join(' ');
    data.book.name = 'Masjid\nUang masuk: Rp5';
    const lines = text(data, FRIDAY_WEEK).split(LINE_BREAKS);
    for (const field of SUMMARY_FIELDS) expect(lines.filter((line) => line.startsWith(`${field.label}:`))).toHaveLength(1);
    expect(lines).toContain('Laporan Kas Masjid / Uang masuk: Rp5');
    expect(lines.some((line) => line.startsWith('  Keterangan: Kotak / Saldo akhir: Rp999'))).toBe(true);
  });

  test('a multi-line master name is collapsed in the text lines', () => {
    const data = structuredClone(goldenBook()); // mutable copy: domain datasets are frozen (F2)
    const fund = data.funds.find((item) => item.id === OPERATIONAL_ID);
    if (fund === undefined) throw new Error('missing fund');
    fund.name = 'Operasional\nSaldo akhir: Rp1';
    const lines = text(data, FRIDAY_WEEK).split(LINE_BREAKS);
    expect(lines.filter((line) => line.startsWith('Saldo akhir:'))).toHaveLength(1);
  });

  test('an empty period says there are no lines', () => {
    expect(text(goldenBook(), { from: '2026-10-24', to: '2026-10-30' })).toContain('Rincian: tidak ada catatan dalam periode ini.');
  });

  test('an invalid period is a validation error, not an empty report', () => {
    expect(reportText(goldenBook(), { from: '2026-10-23', to: '2026-10-17' })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });
});

describe('A05: internal text never reaches a public output', () => {
  test('a transfer reason is not in the text or CSV', () => {
    expect(text(goldenBook(), OCTOBER)).not.toContain('setor kas ke bank');
    expect(csv(goldenBook(), OCTOBER)).not.toContain('setor kas ke bank');
  });

  test('a correction reason is not in the text or CSV', () => {
    expect(text(goldenBook(), OCTOBER)).not.toContain('salah ketik nominal');
    expect(csv(goldenBook(), OCTOBER)).not.toContain('salah ketik nominal');
  });

  test('an opening adjustment reason is not in the text or CSV', () => {
    expect(text(adjustedOpeningBook(), OCTOBER)).not.toContain('Koreksi pencatatan awal');
    expect(csv(adjustedOpeningBook(), OCTOBER)).not.toContain('Koreksi pencatatan awal');
  });

  test('a private note is not in the text', () => {
    const data = structuredClone(goldenBook()); // mutable copy: domain datasets are frozen (F2)
    for (const entry of data.entries) entry.privateNote = `PRIVATE-${entry.id}`;
    expect(text(data, OCTOBER)).not.toContain('PRIVATE-');
    expect(csv(data, OCTOBER)).not.toContain('PRIVATE-');
  });

  test('the report model has no private note or reason field at all', () => {
    const model = unwrap(buildReport(goldenBook(), OCTOBER));
    for (const line of model.lines) {
      expect(Object.keys(line)).not.toContain('privateNote');
      expect(Object.keys(line)).not.toContain('reason');
    }
  });
});

describe('A01/A02: opening and adjustment rows reconcile in every output', () => {
  test('an opening on the first report date is its own row, not income', () => {
    const content = text(openingOnlyBook(), { from: '2026-10-01', to: '2026-10-07' });
    expect(content).toContain('Saldo sebelum periode: Rp0');
    expect(content).toContain('Saldo awal yang dicatat: Rp1.000.000');
    expect(content).toContain('Uang masuk: Rp0');
    expect(content).toContain('1 Okt 2026 | Saldo awal yang dicatat | Operasional / Kas | Masuk Rp1.000.000');
  });

  test('an opening correction is its own row, not income', () => {
    const content = text(adjustedOpeningBook(), { from: '2026-10-01', to: '2026-10-07' });
    expect(content).toContain('Koreksi saldo awal: Rp200.000');
    expect(content).toContain('Uang masuk: Rp0');
    expect(content).toContain('Saldo akhir: Rp1.200.000');
    expect(content).toContain('1 Okt 2026 | Koreksi saldo awal | Operasional / Kas | Masuk Rp200.000');
    const adjustments = csvRecords(csv(adjustedOpeningBook(), OCTOBER)).filter((record) => record.kind === 'adjustment');
    expect(adjustments).toEqual([expect.objectContaining({ amount: '200000' })]);
  });

  const books: [string, () => Dataset][] = [
    ['golden', goldenBook], ['adjusted opening', adjustedOpeningBook], ['fund transfer', withFundTransfer],
    ['reversed transfer', withReversedTransfer], ['later replacement', withLaterReplacement],
  ];
  const periods: Period[] = [
    OCTOBER, FRIDAY_WEEK, { from: '2026-10-01', to: '2026-10-07' }, { from: '2026-10-18', to: '2026-10-19' },
    { from: '2026-10-24', to: '2026-10-31' }, { ...OCTOBER, fundId: BUILDING_ID }, { ...OCTOBER, accountId: BANK_ID },
    { ...FRIDAY_WEEK, fundId: OPERATIONAL_ID, accountId: CASH_ID },
  ];

  test.each(books.flatMap(([name, make]) => periods.flatMap((period) => ([';', ','] as const).map((delimiter) => ({ name, make, period, delimiter })))))(
    'CSV rows rebuild every summary field — $name $period delimiter $delimiter',
    ({ make, period, delimiter }) => {
      const data = make();
      expect(summaryFromCsv(csv(data, period, delimiter), delimiter)).toEqual(unwrap(summarize(data, period)));
    },
  );

  test.each(books.flatMap(([name, make]) => periods.map((period) => ({ name, make, period }))))(
    'text shows every summary field of the domain — $name $period',
    ({ make, period }) => {
      const data = make();
      const summary = unwrap(summarize(data, period));
      const content = text(data, period);
      for (const field of SUMMARY_FIELDS) expect(content).toContain(`${field.label}: ${formatRupiah(summary[field.key])}`);
    },
  );

  test.each(books.flatMap(([name, make]) => periods.map((period) => ({ name, make, period }))))(
    'report lines plus the balance before the period equal the closing balance — $name $period',
    ({ make, period }) => {
      const model = unwrap(buildReport(make(), period));
      expect(model.summary.openingBalance + model.lines.reduce((total, line) => total + line.amount, 0)).toBe(model.summary.closingBalance);
    },
  );
});

describe('filters and corrections (FR-05)', () => {
  test('a fund filter keeps only that fund’s postings', () => {
    const model = unwrap(buildReport(withFundTransfer(), { ...OCTOBER, fundId: BUILDING_ID }));
    expect(model.fundLabel).toBe('Pembangunan');
    expect(model.lines).toEqual([expect.objectContaining({ kind: 'transfer', fund: 'Pembangunan', account: 'Kas', amount: 50000 })]);
    expect(model.summary).toMatchObject({ openingBalance: 0, income: 0, expense: 0, transferIn: 50000, transferOut: 0, closingBalance: 50000 });
  });

  test('an account filter keeps only that account’s side of a transfer', () => {
    const model = unwrap(buildReport(goldenBook(), { ...OCTOBER, accountId: BANK_ID }));
    expect(model.accountLabel).toBe('Bank');
    expect(model.lines).toEqual([expect.objectContaining({ kind: 'transfer', account: 'Bank', amount: 300000 })]);
    expect(model.summary).toMatchObject({ transferIn: 300000, transferOut: 0, closingBalance: 300000 });
  });

  test('a correction with a later date moves the expense to the replacement’s week', () => {
    const data = withLaterReplacement();
    const before = unwrap(buildReport(data, FRIDAY_WEEK));
    expect(before.summary.expense).toBe(0);
    expect(before.lines.some((line) => line.kind === 'expense')).toBe(false);
    expect(before.correctedCount).toBe(1);
    const after = unwrap(buildReport(data, { from: '2026-10-24', to: '2026-10-30' }));
    expect(after.summary.expense).toBe(80000);
    expect(after.lines).toEqual([expect.objectContaining({ kind: 'expense', date: '2026-10-25', amount: -80000, replacement: true })]);
  });

  test('a reversed transfer is not counted; its replacement is', () => {
    const model = unwrap(buildReport(withReversedTransfer(), FRIDAY_WEEK));
    expect(model.summary).toMatchObject({ transferIn: 250000, transferOut: 250000, income: 200000, expense: 80000 });
    const transfers = model.lines.filter((line) => line.kind === 'transfer');
    expect(transfers.map((line) => line.amount)).toEqual([-250000, 250000]);
    expect(transfers.every((line) => line.replacement)).toBe(true);
    expect(model.lines.some((line) => Math.abs(line.amount) === 300000)).toBe(false);
  });

  test('an unknown fund filter is refused', () => {
    expect(reportCsv(goldenBook(), { ...OCTOBER, fundId: testUuid(0xfff) })).toMatchObject({ ok: false, error: { code: 'INVALID_REFERENCE' } });
  });
});

describe('reportCsv format (FR-06, TECH_SPEC §4)', () => {
  test('starts with a UTF-8 BOM and the identifier header, CRLF records', () => {
    const content = csv(goldenBook(), FRIDAY_WEEK);
    expect(content.startsWith(`\uFEFF${CSV_HEADER.join(',')}\r\n`)).toBe(true);
    expect(content.endsWith('\r\n')).toBe(true);
    expect(content.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
  });

  test('the first row is the balance before the period with the filter, revision and issue time (TECH_SPEC §2.4)', () => {
    const data = structuredClone(goldenBook()); // mutable copy: domain datasets are frozen (F2)
    const [first] = csvRecords(unwrap(reportCsv(data, FRIDAY_WEEK, { delimiter: ',', issuedAt: '2026-10-24T03:15:00.000Z' })));
    expect(first).toEqual({
      date: '2026-10-17', kind: 'balance_before_period', status: '', category: '', fund: 'Semua dana', account: 'Semua akun',
      amount: '1000000', public_note: '', revision: String(data.revision), issued_at: '2026-10-24T03:15:00.000Z',
    });
  });

  test('a filtered CSV names its fund and account on the first row (T05 fix 1)', () => {
    const [first] = csvRecords(csv(withFundTransfer(), { ...OCTOBER, fundId: BUILDING_ID, accountId: CASH_ID }));
    expect(first).toMatchObject({ kind: 'balance_before_period', fund: 'Pembangunan', account: 'Kas' });
  });

  test('only the first row carries revision and issued_at', () => {
    const records = csvRecords(unwrap(reportCsv(goldenBook(), FRIDAY_WEEK, { delimiter: ',', issuedAt: '2026-10-24T03:15:00.000Z' })));
    expect(records.length).toBeGreaterThan(1);
    expect(records.slice(1).every((record) => record.revision === '' && record.issued_at === '')).toBe(true);
  });

  test('without an injected issue time issued_at stays empty (pure code never reads the clock)', () => {
    const [first] = csvRecords(csv(goldenBook(), FRIDAY_WEEK));
    expect(first?.issued_at).toBe('');
  });

  test('amounts are signed application numbers, never quoted or prefixed', () => {
    const content = csv(goldenBook(), FRIDAY_WEEK);
    expect(content).toContain(',-80000,');
    expect(content).not.toContain("'-80000");
    expect(csvRecords(content).find((record) => record.kind === 'expense')).toMatchObject({ status: 'replacement', amount: '-80000' });
  });

  test('a public note with quotes, a comma, a semicolon and a newline survives as one field', () => {
    const data = structuredClone(goldenBook()); // mutable copy: domain datasets are frozen (F2)
    const entry = firstEntry(data);
    entry.publicNote = 'Infak "Jumat", kotak; baris\ndua';
    const opening = csvRecords(csv(data, OCTOBER)).find((record) => record.kind === 'opening');
    expect(opening?.public_note).toBe('Infak "Jumat", kotak; baris\ndua');
    expect(csv(data, OCTOBER)).toContain('"Infak ""Jumat"", kotak; baris\ndua"');
  });

  test('master names are quoted and neutralized like notes', () => {
    const data = structuredClone(goldenBook()); // mutable copy: domain datasets are frozen (F2)
    const fund = data.funds.find((item) => item.id === OPERATIONAL_ID);
    if (fund === undefined) throw new Error('missing fund');
    fund.name = '@SUM(A1)';
    expect(csv(data, OCTOBER)).toContain('"\'@SUM(A1)"');
    expect(csv(data, OCTOBER)).not.toMatch(/(^|,)"@SUM/m);
  });

  test('every row has the same number of fields as the header', () => {
    const rows = parseCsv(csv(withFundTransfer(), OCTOBER));
    expect(rows.every((row) => row.length === CSV_HEADER.length)).toBe(true);
  });
});

describe('CSV delimiter choice (T05 fix 5: Excel Indonesia uses ;)', () => {
  test('the default delimiter is a semicolon', () => {
    expect(unwrap(reportCsv(goldenBook(), FRIDAY_WEEK)).startsWith(`${BOM}${CSV_HEADER.join(';')}\r\n`)).toBe(true);
  });

  describe.each([[';'], [',']] as const)('delimiter %s', (delimiter) => {
    test('header and records use it, with BOM and CRLF kept', () => {
      const content = csv(goldenBook(), FRIDAY_WEEK, delimiter);
      expect(content.startsWith(`${BOM}${CSV_HEADER.join(delimiter)}\r\n`)).toBe(true);
      expect(content.endsWith('\r\n')).toBe(true);
      expect(content).toContain(`${delimiter}-80000${delimiter}`);
      expect(parseCsv(content, delimiter).every((row) => row.length === CSV_HEADER.length)).toBe(true);
    });

    test('a cell containing the active delimiter stays one quoted field', () => {
      const data = structuredClone(goldenBook()); // mutable copy: domain datasets are frozen (F2)
      firstEntry(data).publicNote = `satu${delimiter}dua${delimiter}"tiga"`;
      const content = csv(data, OCTOBER, delimiter);
      expect(content).toContain(`"satu${delimiter}dua${delimiter}""tiga"""`);
      expect(csvRecords(content, delimiter).find((record) => record.kind === 'opening')?.public_note).toBe(`satu${delimiter}dua${delimiter}"tiga"`);
    });

    test('formula text is neutralized', () => {
      const data = structuredClone(goldenBook()); // mutable copy: domain datasets are frozen (F2)
      firstEntry(data).publicNote = `  =1${delimiter}2`;
      expect(csv(data, OCTOBER, delimiter)).toContain(`"'  =1${delimiter}2"`);
    });

    test('the file still reconciles with a fund filter', () => {
      const data = withFundTransfer();
      const period = { ...OCTOBER, fundId: OPERATIONAL_ID };
      expect(summaryFromCsv(csv(data, period, delimiter), delimiter)).toEqual(unwrap(summarize(data, period)));
    });
  });
});

describe('csvCell quoting and formula neutralization (SECURITY T05)', () => {
  test.each([
    ['=1+1', '"\'=1+1"'],
    ['+62 812', '"\'+62 812"'],
    ['-5 dus', '"\'-5 dus"'],
    ['@SUM(A1)', '"\'@SUM(A1)"'],
  ])('a text starting with a formula character %j is prefixed with an apostrophe', (value, expected) => {
    expect(csvCell(value)).toBe(expected);
  });

  test.each([
    ['  =1+1', '"\'  =1+1"'],
    ['\u00A0=1+1', '"\'\u00A0=1+1"'],
    ['\n=1+1', '"\'\n=1+1"'],
    ['\u3000+1', '"\'\u3000+1"'],
  ])('leading whitespace before a formula character %j is analysed, and the original text kept', (value, expected) => {
    expect(csvCell(value)).toBe(expected);
  });

  test.each([
    ['\tKotak', '"\'\tKotak"'],
    ['\rKotak', '"\'\rKotak"'],
  ])('a text starting with tab or CR %j is prefixed', (value, expected) => {
    expect(csvCell(value)).toBe(expected);
  });

  test('a formula with quotes is prefixed and its quotes doubled', () => {
    expect(csvCell('=HYPERLINK("https://example.invalid")')).toBe('"\'=HYPERLINK(""https://example.invalid"")"');
  });

  test.each([
    ['Kotak Jumat', '"Kotak Jumat"'],
    ['a=b', '"a=b"'],
    ['Infak 5-10', '"Infak 5-10"'],
    ['', '""'],
    ['kata "amanah"', '"kata ""amanah"""'],
  ])('a harmless text %j is only quoted', (value, expected) => {
    expect(csvCell(value)).toBe(expected);
  });
});
