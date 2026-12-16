import { ok, type Result } from '../../domain/errors';
import type { Dataset, Period } from '../../domain/model';
import { buildReport, type ReportModel } from './report-view';

// Public CSV export (FR-06, TECH_SPEC §4 "Ekspor CSV", SECURITY T05). UTF-8
// with BOM, `;` (default) or `,` delimiter, CRLF records (RFC 4180). Every
// text cell is quoted with doubled quotes, so a cell containing either
// delimiter stays one field, and a text that a spreadsheet could read as a
// formula gets a leading apostrophe. `amount` and `revision` are application
// numbers (never user text), written as bare integers.
//
// Rows: first `balance_before_period` (summary openingBalance, the filter's
// fund/account labels, revision, issued_at), then every counted posting.
// Σ amount = closingBalance; Σ per kind rebuilds the other summary fields
// (expense/transfer out are the negative amounts). Corrected originals and
// their reversals are left out, as in the summary.

export const CSV_HEADER = ['date', 'kind', 'status', 'category', 'fund', 'account', 'amount', 'public_note', 'revision', 'issued_at'] as const;

/** `;` opens as columns in Excel with an Indonesian locale; `,` for other spreadsheets. */
export type CsvDelimiter = ';' | ',';
export const DEFAULT_DELIMITER: CsvDelimiter = ';';
export const DELIMITER_OPTIONS: readonly { value: CsvDelimiter; label: string }[] = [
  { value: ';', label: 'Titik koma (Excel Indonesia)' },
  { value: ',', label: 'Koma' },
];

export interface CsvOptions { delimiter?: CsvDelimiter; issuedAt?: string }

const BOM = '\uFEFF';
const RECORD_END = '\r\n';
/** Formula triggers after leading whitespace: = + - @ and their full-width forms. */
const FORMULA_AFTER_WHITESPACE = /^\s*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]/u;
/** A cell that starts with tab or CR is neutralized even without a formula character. */
const LEADING_TAB_OR_CR = /^[\t\r]/;

/** Neutralizes a spreadsheet formula by prefixing an apostrophe; the original text is kept after it. */
export function neutralizeFormula(value: string): string {
  return LEADING_TAB_OR_CR.test(value) || FORMULA_AFTER_WHITESPACE.test(value) ? `'${value}` : value;
}

/** One quoted, neutralized text cell. */
export function csvCell(value: string): string {
  return `"${neutralizeFormula(value).replace(/"/g, '""')}"`;
}

interface CsvRecord {
  date: string; kind: string; status: string; category: string; fund: string; account: string;
  amount: number; note: string; revision: number | null; issuedAt: string;
}

function record(row: CsvRecord, delimiter: CsvDelimiter): string {
  return [
    csvCell(row.date), csvCell(row.kind), csvCell(row.status), csvCell(row.category), csvCell(row.fund), csvCell(row.account),
    String(row.amount), csvCell(row.note), row.revision === null ? '' : String(row.revision), csvCell(row.issuedAt),
  ].join(delimiter);
}

export function renderCsv(model: ReportModel, options: CsvOptions = {}): string {
  const delimiter = options.delimiter ?? DEFAULT_DELIMITER;
  const plain = { status: '', category: '', revision: null, issuedAt: '' };
  const rows = [
    CSV_HEADER.join(delimiter),
    // The first row names the filter and states the book version and issue time (TECH_SPEC §2.4, FR-05).
    record({
      date: model.period.from, kind: 'balance_before_period', status: '', category: '', fund: model.fundLabel, account: model.accountLabel,
      amount: model.summary.openingBalance, note: '', revision: model.revision, issuedAt: options.issuedAt ?? '',
    }, delimiter),
    ...model.lines.map((line) => record({
      ...plain, date: line.date, kind: line.kind, status: line.replacement ? 'replacement' : 'normal', category: line.category,
      fund: line.fund, account: line.account, amount: line.amount, note: line.publicNote,
    }, delimiter)),
  ];
  return `${BOM}${rows.join(RECORD_END)}${RECORD_END}`;
}

/**
 * `issuedAt` is a UTC timestamp injected by the caller (src/app/boundary.ts
 * nowIso); without it `issued_at` stays empty. Default delimiter `;`.
 */
export function reportCsv(data: Dataset, period: Period, options: CsvOptions = {}): Result<string> {
  const model = buildReport(data, period);
  if (!model.ok) return model;
  return ok(renderCsv(model.value, options));
}
