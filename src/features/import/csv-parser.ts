import { CsvError, parse } from 'csv-parse/browser/esm/sync';
import { fail, ok, type Result } from '../../domain/errors';

// CSV reading for the import (FR-07, TECH_SPEC §1.1/§4). Records are split by
// csv-parse 7 (MIT, Adaltas; its browser build is plain ESM that bundles a
// Buffer polyfill, no workers, no dynamic import, no network), never by a
// hand-written delimiter split. Strict mode: unclosed quotes, text after a
// closing quote, stray quotes and records whose column count differs from
// the header are refused with the text line. The parser reads the canonical
// source (BOM removed, CRLF → LF), the same text the fingerprint hashes.
//
// Numbering: `rowNumber` counts records with the header as 1, the way a
// spreadsheet numbers rows (blank lines are skipped and not counted); `line`
// is the text line where the record starts, which differs once a quoted cell
// contains a newline.

export type CsvDelimiter = ';' | ',';

export interface CsvRow { rowNumber: number; line: number; cells: string[] }
export interface CsvTable { header: string[]; rows: CsvRow[] }

export const XLSX_ADVICE = 'File ini bukan CSV teks (misalnya file Excel .xlsx/.xls). Buka di Excel atau Google Sheets, pilih Simpan Sebagai / Download "CSV UTF-8", lalu pilih file CSV itu.';

const BOM = '\uFEFF';
const NEWLINE = '\n';
const ZIP_MAGIC ='PK\u0003\u0004';

/** Canonical source (TECH_SPEC §4): the leading BOM removed and every CRLF turned into LF; nothing else changes. */
export function canonicalSource(text: string): string {
  const body = text.startsWith(BOM) ? text.slice(1) : text;
  return body.replaceAll('\r\n', '\n');
}

/** Zip (xlsx/ods) or text with NUL characters (xls, UTF-16) cannot be a UTF-8 CSV. */
export function looksBinary(text: string): boolean {
  const body = text.startsWith(BOM) ? text.slice(1) : text;
  return body.startsWith(ZIP_MAGIC) || body.includes('\u0000');
}

/** `;` unless the header line has more commas than semicolons (`;` is the Excel Indonesia default). */
export function guessDelimiter(text: string): CsvDelimiter {
  const header = canonicalSource(text).split('\n', 1)[0] ?? '';
  const count = (char: string) => header.split(char).length - 1;
  return count(',') > count(';') ? ',' : ';';
}

function invalid<T>(message: string, fields?: Record<string, string>): Result<T> {
  return fail('CSV_INVALID', message, fields);
}

function newlineCount(cells: readonly string[]): number {
  let count = 0;
  for (const cell of cells) count += cell.split(NEWLINE).length - 1;
  return count;
}

/** First non-blank text line after `lastEnd` (1-based): where an unfinished record started. */
function nextRecordLine(source: string, lastEnd: number): number {
  const lines = source.split(NEWLINE);
  for (let index = lastEnd; index < lines.length; index += 1) {
    if ((lines[index] ?? '') !== '') return index + 1;
  }
  return lastEnd + 1;
}

interface ErrorContext { lines?: unknown; record?: unknown }

/** Text line to report for a csv-parse error: the start of the offending record where it is known. */
function errorLine(error: CsvError, source: string, lastEnd: number): number {
  const { lines, record } = error as unknown as ErrorContext;
  if (error.code === 'CSV_QUOTE_NOT_CLOSED') return nextRecordLine(source, lastEnd);
  const at = typeof lines === 'number' ? lines : 0;
  if (error.code === 'CSV_RECORD_INCONSISTENT_FIELDS_LENGTH' && Array.isArray(record)) {
    return at - newlineCount(record.filter((cell): cell is string => typeof cell === 'string'));
  }
  return at;
}

/** Indonesian copy for a csv-parse error at text line `line`. */
function parserError(error: CsvError, line: number): string {
  const at = line > 0 ? `baris teks ${String(line)}` : 'file';
  switch (error.code) {
    case 'CSV_QUOTE_NOT_CLOSED':
      return `Tanda kutip (") yang dibuka pada ${at} tidak ditutup sampai akhir file. Periksa sel yang berisi kutip atau baris baru.`;
    case 'CSV_RECORD_INCONSISTENT_FIELDS_LENGTH': {
      const match = /expect (\d+), got (\d+)/.exec(error.message);
      const counts = match === null ? '' : ` (${match[2] ?? '?'} kolom, judul punya ${match[1] ?? '?'} kolom)`;
      return `Jumlah kolom pada ${at} tidak sama dengan baris judul${counts}. Periksa pemisah atau sel yang berisi pemisah tanpa kutip.`;
    }
    case 'CSV_INVALID_CLOSING_QUOTE':
      return `Ada teks setelah tanda kutip penutup pada ${at}. Sel yang dikutip harus diakhiri kutip lalu pemisah.`;
    case 'INVALID_OPENING_QUOTE':
      return `Tanda kutip (") di tengah sel pada ${at}. Kutip di dalam sel harus ditulis dua kali dan selnya dikutip.`;
    default:
      return `File CSV tidak dapat dibaca pada ${at}.`;
  }
}

interface ParsedRecord { record: string[]; info: { lines: number } }

function readRecords(source: string, delimiter: CsvDelimiter): Result<ParsedRecord[]> {
  let lastEnd = 0;
  try {
    const records = parse(source, {
      delimiter, record_delimiter: NEWLINE, info: true, skip_empty_lines: true,
      relax_quotes: false, relax_column_count: false,
      on_record: (record, context) => {
        lastEnd = context.lines;
        return record;
      },
    }) as unknown as ParsedRecord[];
    return ok(records);
  } catch (error: unknown) {
    if (error instanceof CsvError) return invalid(parserError(error, errorLine(error, source, lastEnd)));
    return invalid('File CSV tidak dapat dibaca.');
  }
}

function duplicateHeader(header: readonly string[]): string | null {
  const seen = new Set<string>();
  for (const name of header) {
    const key = name.trim().toLocaleLowerCase('id-ID');
    if (key === '') continue;
    if (seen.has(key)) return name.trim();
    seen.add(key);
  }
  return null;
}

/** Header + data rows of a CSV, or CSV_INVALID with a line number. Never reads binary as text. */
export function parseCsvTable(text: string, delimiter: CsvDelimiter): Result<CsvTable> {
  if (looksBinary(text)) return invalid(XLSX_ADVICE);
  const source = canonicalSource(text);
  if (source.trim() === '') return invalid('File CSV kosong.');
  const records = readRecords(source, delimiter);
  if (!records.ok) return records;
  const [first, ...rest] = records.value;
  if (first === undefined) return invalid('File CSV kosong.');
  const header = first.record.map((name) => name.trim());
  const repeated = duplicateHeader(header);
  if (repeated !== null) return invalid(`Nama kolom "${repeated}" muncul lebih dari sekali di baris judul; beri nama kolom yang berbeda.`);
  if (rest.length === 0) return invalid('File hanya berisi baris judul; tidak ada transaksi untuk diimpor.');
  const rows = rest.map((item, index) => ({
    rowNumber: index + 2,
    line: item.info.lines - newlineCount(item.record),
    cells: item.record,
  }));
  return ok({ header, rows });
}
