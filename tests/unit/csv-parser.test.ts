import { describe, expect, test } from 'vitest';
import { canonicalSource, guessDelimiter, parseCsvTable } from '../../src/features/import/csv-parser';

// FR-07 / TECH_SPEC §1.1, §4: the CSV reader is a licensed local parser
// (csv-parse), never a hand-written delimiter split. These tests pin what the
// import relies on: BOM, quotes, quoted newlines, both delimiters, error line
// numbers, and refusal of binary/XLSX content. One failure mode per test.

function table(text: string, delimiter: ';' | ',' = ';') {
  const parsed = parseCsvTable(text, delimiter);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

function failure(text: string, delimiter: ';' | ',' = ';') {
  const parsed = parseCsvTable(text, delimiter);
  if (parsed.ok) throw new Error('expected a parse failure');
  return parsed.error;
}

describe('canonical source (TECH_SPEC §4)', () => {
  test('removes the UTF-8 BOM and turns CRLF into LF, keeping everything else', () => {
    expect(canonicalSource('\uFEFFa;b\r\n1;"x\r\ny"\r\n')).toBe('a;b\n1;"x\ny"\n');
  });

  test('keeps a lone CR and a BOM that is not at the start', () => {
    expect(canonicalSource('a\rb\uFEFF')).toBe('a\rb\uFEFF');
  });
});

describe('parseCsvTable', () => {
  test('a BOM before the header is not part of the first column name', () => {
    expect(table('\uFEFFdate;kind\n2026-10-17;income').header).toEqual(['date', 'kind']);
  });

  test('a quoted cell keeps its newline and the record stays one row', () => {
    const parsed = table('date;note\n2026-10-17;"infak\nJumat"\n2026-10-18;biasa');
    expect(parsed.rows.map((row) => row.cells)).toEqual([['2026-10-17', 'infak\nJumat'], ['2026-10-18', 'biasa']]);
  });

  test('row numbers count records (header = 1) while lines count text lines', () => {
    const parsed = table('date;note\n2026-10-17;"infak\nJumat"\n2026-10-18;biasa');
    expect(parsed.rows.map((row) => [row.rowNumber, row.line])).toEqual([[2, 2], [3, 4]]);
  });

  test('doubled quotes inside a quoted cell become one quote and the delimiter inside quotes is text', () => {
    expect(table('a;b\n"say ""hi"";ok";2').rows[0]?.cells).toEqual(['say "hi";ok', '2']);
  });

  test('a comma file is read with the comma delimiter', () => {
    expect(table('date,amount\n2026-10-17,"12.500"', ',').rows[0]?.cells).toEqual(['2026-10-17', '12.500']);
  });

  test('CRLF records give the same cells as LF records', () => {
    expect(table('a;b\r\n1;2\r\n3;4\r\n')).toEqual(table('a;b\n1;2\n3;4\n'));
  });

  test('blank lines are skipped and do not become rows', () => {
    expect(table('a;b\n1;2\n\n3;4\n').rows.map((row) => row.cells)).toEqual([['1', '2'], ['3', '4']]);
  });

  test('an unclosed quote is refused with the line where the quote opened', () => {
    const error = failure('a;b\n1;2\n3;"open\n4;5');
    expect(error.code).toBe('CSV_INVALID');
    expect(error.message).toContain('baris teks 3');
  });

  test('a record with more cells than the header is refused with its line number', () => {
    const error = failure('a;b\n1;2\n1;2;3');
    expect(error.code).toBe('CSV_INVALID');
    expect(error.message).toContain('baris teks 3');
    expect(error.message).toContain('3 kolom');
  });

  test('text after a closing quote is refused instead of being guessed', () => {
    const error = failure('a;b\n1;"x"y');
    expect(error.code).toBe('CSV_INVALID');
    expect(error.message).toContain('baris teks 2');
  });

  test('two header columns with the same name are refused (a mapping must name one column)', () => {
    const error = failure('date;Date \n1;2');
    expect(error.code).toBe('CSV_INVALID');
    expect(error.message).toMatch(/"date"/i);
  });

  test('a file with only a header has no transactions to import', () => {
    expect(failure('date;kind\n').code).toBe('CSV_INVALID');
  });

  test('an empty file is refused', () => {
    expect(failure('').code).toBe('CSV_INVALID');
  });

  test('XLSX (zip) content is refused with advice to save as CSV', () => {
    const error = failure('PK\u0003\u0004\u0014\u0000\u0006\u0000[Content_Types].xml');
    expect(error.code).toBe('CSV_INVALID');
    expect(error.message).toContain('CSV');
    expect(error.message).toContain('Excel');
  });

  test('text with NUL characters (binary, e.g. old .xls or UTF-16) is refused', () => {
    expect(failure('d\u0000a\u0000t\u0000e\u0000').code).toBe('CSV_INVALID');
  });
});

describe('guessDelimiter', () => {
  test('picks ; when the header has more semicolons than commas', () => {
    expect(guessDelimiter('\uFEFFdate;kind;amount\n1,2;x;3')).toBe(';');
  });

  test('picks , when the header has more commas', () => {
    expect(guessDelimiter('date,kind,amount\n')).toBe(',');
  });

  test('defaults to ; (Excel Indonesia) when the header has neither', () => {
    expect(guessDelimiter('date')).toBe(';');
  });
});
