import { fail, ok, type DomainError, type Result } from '../../domain/errors';
import { CSV_MAX_BYTES } from '../../domain/limits';
import type { Category, Dataset, Id, Master } from '../../domain/model';
import { formatDate, formatRupiah } from '../../ui/format';
import { looksBinary, parseCsvTable, XLSX_ADVICE, type CsvDelimiter, type CsvTable } from './csv-parser';
import {
  MASTER_COLUMNS, matchMaster, normalizeName, sourceNames, type ImportMapping, type MasterChoices, type MasterKind,
} from './mapping';
import type { ImportPreview } from './preview';

// View model of Data → Impor CSV (DESIGN_SPEC §3 "Preview import"; USER_FLOW
// FLOW-05; SECURITY: file content is plain text, never HTML). Reading refuses
// oversize and spreadsheet files before their content is read; every figure
// shown in the preview comes from the candidate entries, formatted here.

/** The parts of a File this reads; a plain object keeps it testable without a DOM. */
export interface CsvFileSource {
  readonly name: string;
  readonly size: number;
  readonly type: string;
  text(): Promise<string>;
}

const SPREADSHEET_EXTENSIONS = /\.(xlsx|xlsm|xlsb|xls|ods|numbers)$/i;
/**
 * Ruling T07-6: only the xlsx MIME type is refused before reading. Windows labels
 * plain .csv files `application/vnd.ms-excel` when Excel is installed, so that
 * MIME type alone proves nothing; binary content is caught after reading.
 */
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const NOT_UTF8 = 'File ini bukan teks UTF-8 (ada karakter yang tidak terbaca). Simpan ulang dari spreadsheet sebagai "CSV UTF-8", lalu pilih file itu.';
const REPLACEMENT_CHAR = '\uFFFD';

export async function readCsvFile(file: CsvFileSource): Promise<Result<string>> {
  if (SPREADSHEET_EXTENSIONS.test(file.name) || file.type === XLSX_MIME) return fail('CSV_INVALID', XLSX_ADVICE);
  if (file.size > CSV_MAX_BYTES) {
    return fail('LIMIT_EXCEEDED', 'File CSV lebih dari 5 MiB, jadi tidak dibaca. Pecah file menjadi beberapa bagian lalu impor satu per satu.');
  }
  let text: string;
  try {
    text = await file.text();
  } catch (error: unknown) {
    const name = error instanceof Error && error.name !== '' ? error.name : 'kesalahan tidak dikenal';
    return fail('CSV_INVALID', `Gagal membaca file (${name}). Pilih ulang file, atau salin dulu ke penyimpanan perangkat. Buku tidak diubah.`);
  }
  if (looksBinary(text)) return fail('CSV_INVALID', XLSX_ADVICE);
  if (text.includes(REPLACEMENT_CHAR)) return fail('CSV_INVALID', NOT_UTF8);
  return ok(text);
}

let lastInspection: { text: string; delimiter: CsvDelimiter; result: Result<CsvTable> } | null = null;

/** Header and rows for the mapping form; the last result is kept so re-renders do not re-parse the file. */
export function inspectCsv(text: string, delimiter: CsvDelimiter): Result<CsvTable> {
  if (lastInspection?.text === text && lastInspection.delimiter === delimiter) return lastInspection.result;
  const result = parseCsvTable(text, delimiter);
  lastInspection = { text, delimiter, result };
  return result;
}

export interface MasterOption { id: Id; label: string }

/** One distinct source name of a master column and the master it maps to. */
export interface MasterMappingRow {
  kind: MasterKind; kindLabel: string; name: string; key: string;
  /** Selected master id ('' = none): the operator's choice, else the unique active name match. */
  selected: Id;
  hint: string | null;
  options: MasterOption[];
}

const KIND_TEXT: Record<Category['kind'], string> = { income: 'pemasukan', expense: 'pengeluaran' };

function optionsOf(data: Dataset, kind: MasterKind): MasterOption[] {
  const active = <T extends Master>(list: readonly T[]) => list.filter((item) => !item.archived);
  if (kind === 'categories') return active(data.categories).map((item) => ({ id: item.id, label: `${item.name} (${KIND_TEXT[item.kind]})` }));
  return active(data[kind]).map((item) => ({ id: item.id, label: item.name }));
}

export function masterMappingRows(data: Dataset, table: CsvTable, mapping: ImportMapping, choices: MasterChoices): MasterMappingRow[] {
  const names = sourceNames(table, mapping);
  const rows: MasterMappingRow[] = [];
  for (const { kind, label } of MASTER_COLUMNS) {
    const options = optionsOf(data, kind);
    for (const name of names[kind]) {
      const key = normalizeName(name);
      const chosen = choices[kind]?.[key];
      const match = matchMaster(data, kind, name);
      let selected: Id = '';
      let hint: string | null = null;
      if (chosen !== undefined && options.some((option) => option.id === chosen)) selected = chosen;
      else if (match.status === 'ok') selected = match.id;
      else if (match.status === 'missing') hint = `${label} "${name}" tidak ditemukan di buku; pilih yang dimaksud.`;
      else if (match.status === 'ambiguous') hint = `Nama "${name}" cocok dengan lebih dari satu ${label.toLowerCase()}; pilih yang dimaksud.`;
      else hint = `${label} "${match.name}" sudah diarsipkan; pilih ${label.toLowerCase()} aktif.`;
      rows.push({ kind, kindLabel: label, name, key, selected, hint, options });
    }
  }
  return rows;
}

/** New choices after the operator picks `id` for one source name ('' clears the choice). */
export function withChoice(choices: MasterChoices, kind: MasterKind, key: string, id: Id): MasterChoices {
  const others = Object.entries(choices[kind] ?? {}).filter(([name]) => name !== key);
  return { ...choices, [kind]: Object.fromEntries(id === '' ? others : [...others, [key, id]]) };
}

export interface PreviewRow {
  rowNumber: number; date: string; kind: string; amount: string;
  fund: string; account: string; category: string; note: string;
}

export interface PreviewView {
  count: number; incomeTotal: string; expenseTotal: string;
  rows: PreviewRow[]; hidden: number;
  warnings: string[]; hiddenWarnings: number;
}

export const PREVIEW_ROW_LIMIT = 50;
export const PREVIEW_WARNING_LIMIT = 50;

const views = new WeakMap<ImportPreview, PreviewView>();

function nameOf(list: readonly Master[], id: Id | null): string {
  return list.find((item) => item.id === id)?.name ?? '';
}

function rowNumberOf(commandId: string): number {
  return Number(commandId.slice(commandId.lastIndexOf(':') + 1));
}

/** Count, totals and the first rows of the imported entries (memoized per preview object). */
export function previewView(preview: ImportPreview): PreviewView {
  const cached = views.get(preview);
  if (cached !== undefined) return cached;
  const { candidate } = preview;
  const added = candidate.entries.slice(candidate.entries.length - preview.addedCount);
  let income = 0;
  let expense = 0;
  for (const entry of added) {
    const amount = entry.postings[0]?.amount ?? 0;
    if (entry.kind === 'income') income += amount;
    else expense -= amount;
  }
  const rows = added.slice(0, PREVIEW_ROW_LIMIT).map((entry): PreviewRow => {
    const posting = entry.postings[0];
    return {
      rowNumber: rowNumberOf(entry.commandId), date: formatDate(entry.date),
      kind: entry.kind === 'income' ? 'Pemasukan' : 'Pengeluaran',
      amount: formatRupiah(Math.abs(posting?.amount ?? 0)),
      fund: nameOf(candidate.funds, posting?.fundId ?? null), account: nameOf(candidate.accounts, posting?.accountId ?? null),
      category: nameOf(candidate.categories, entry.categoryId), note: entry.publicNote,
    };
  });
  const view: PreviewView = {
    count: preview.addedCount, incomeTotal: formatRupiah(income), expenseTotal: formatRupiah(expense),
    rows, hidden: Math.max(0, added.length - PREVIEW_ROW_LIMIT),
    warnings: preview.warnings.slice(0, PREVIEW_WARNING_LIMIT),
    hiddenWarnings: Math.max(0, preview.warnings.length - PREVIEW_WARNING_LIMIT),
  };
  views.set(preview, view);
  return view;
}

/** True when the book is no longer the one the preview was built from. */
export function isStalePreview(preview: ImportPreview, data: Dataset): boolean {
  return preview.baseBookId !== data.book.id || preview.baseRevision !== data.revision;
}

export interface ErrorView { message: string; details: string[] }

/** A refused preview: the summary plus every row problem (already prefixed with its row number). */
export function importErrorView(error: DomainError): ErrorView {
  const details = Object.entries(error.fields ?? {})
    .filter(([path]) => path.startsWith('rows[') || path.startsWith('mapping.') || path.startsWith('entries'))
    .map(([, message]) => message);
  return { message: error.message, details };
}

const STORAGE_HINT: Record<string, string> = {
  quota: 'Ruang penyimpanan perangkat penuh. Kosongkan ruang, lalu coba lagi.',
  blocked: 'Penyimpanan ditahan tab Masjid Lokal lain. Tutup tab lain, lalu coba lagi.',
  closed: 'Aplikasi diperbarui di tab lain. Muat ulang halaman, lalu coba lagi.',
  denied: 'Browser menolak penyimpanan untuk situs ini. Izinkan penyimpanan situs, lalu coba lagi.',
  newer: 'Data di browser ini dibuat versi aplikasi yang lebih baru. Buka versi terbaru aplikasi ini (pasang pembaruan bila ditawarkan).',
  unavailable: 'Coba lagi beberapa saat lagi.',
};

/** Copy for a failed import commit; raw storage messages never reach the UI. */
export function importErrorCopy(error: DomainError): string {
  switch (error.code) {
    case 'STALE_REVISION':
      return 'Buku berubah sejak pratinjau dibuat (catatan baru atau tab lain). Tidak ada yang diimpor. Buat pratinjau ulang dari file yang sama.';
    case 'STORAGE_FAILED':
      return `Impor tidak tersimpan; buku tetap seperti sebelum impor. ${STORAGE_HINT[error.fields?.['storage'] ?? 'unavailable'] ?? STORAGE_HINT['unavailable'] ?? ''}`;
    default:
      return error.message;
  }
}
