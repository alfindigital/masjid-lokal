import { CsvError, parse } from 'csv-parse/browser/esm/sync';
import { Hono, type Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { detectBankCsvPreset, type BankPresetMatch } from '../../domain/bank-presets';
import { checkCandidateBytes, regularTransactionCount, utf8ByteLength } from '../../domain/capacity';
import { canonicalJson, sha256Hex } from '../../domain/digest';
import type { DomainError, Issue } from '../../domain/errors';
import {
  CSV_MAX_BYTES,
  MAX_RUPIAH,
  PUBLIC_NOTE_MAX,
  REGULAR_TRANSACTION_QUOTA,
} from '../../domain/limits';
import type {
  AuditEvent,
  BackupEnvelope,
  Category,
  Dataset,
  Entry,
  Id,
  LocalDate,
} from '../../domain/model';
import { isLocalDate, isUtcTimestamp, isUuidV4, textLength } from '../../domain/primitives';
import type {
  QurbanAnimalStatus,
  QurbanPaymentStatus,
  QurbanSpecies,
  SeasonalPeriodStatus,
  ZakatAsnaf,
  ZakatDistributionStatus,
  ZakatKind,
} from '../../domain/seasonal';
import { collectDatasetIssues, validateDataset } from '../../domain/validate';
import type {
  AnnouncementDto,
  FridayScheduleDto,
  ImportResultDto,
  MasjidExportDto,
  QurbanAnimalDto,
  QurbanDistributionDto,
  QurbanParticipantDto,
  QurbanPeriodDto,
  RegularStudyDto,
  TargetDto,
  TargetStatus,
  ZakatDistributionDto,
  ZakatMustahikDto,
  ZakatPeriodDto,
  ZakatReceiptDto,
} from '../../shared/contracts';
import { newId } from '../auth/crypto';
import { requireMasjidRole, requireUser, type WorkerAppEnv } from '../auth/middleware';
import { parseMoney } from '../../domain/money';
import { loadMasjidDataset, type MasjidDatasetEnvelope } from '../db/ledger-repo';
import { errorJson, isUniqueConstraintError, okJson } from '../lib/response';
import {
  INVENTORY_ITEM_COLUMNS,
  INVENTORY_LOG_COLUMNS,
  toInventoryItemDto,
  toInventoryLogDto,
  type InventoryItemRow,
  type InventoryLogRow,
} from './inventory';
import { toTvSettingsDto, TV_SETTINGS_COLUMNS, type TvSettingsRow } from './tv';

type CsvDelimiter = ';' | ',';
type MasterKind = 'funds' | 'accounts' | 'categories';
type MappingField =
  | 'date'
  | 'kind'
  | 'amount'
  | 'debit'
  | 'credit'
  | 'fund'
  | 'account'
  | 'category'
  | 'publicNote';

interface ParsedRecord {
  record: string[];
  info: { lines: number };
}

interface CsvRow {
  rowNumber: number;
  line: number;
  cells: string[];
}

interface CsvTable {
  header: string[];
  rows: CsvRow[];
}

interface CsvMappingInput {
  delimiter?: CsvDelimiter;
  date?: string;
  kind?: string;
  amount?: string;
  debit?: string;
  credit?: string;
  fund?: string;
  account?: string;
  category?: string;
  publicNote?: string;
}

type MasterChoices = Partial<Record<MasterKind, Readonly<Record<string, string>>>>;

interface RowDraft {
  rowNumber: number;
  date: LocalDate;
  kind: 'income' | 'expense';
  amount: number;
  fundId: Id;
  accountId: Id;
  categoryId: Id;
  publicNote: string;
}

interface TargetRow {
  id: string;
  masjid_id: string;
  title: string;
  description: string;
  fund_id: string | null;
  category_id: string | null;
  target_amount: number;
  start_date: LocalDate;
  end_date: LocalDate | null;
  is_public: number;
  status: TargetStatus;
  created_at: string;
}

interface FridayScheduleExportRow {
  id: string;
  masjid_id: string;
  friday_date: LocalDate;
  khatib: string;
  imam: string;
  muazin: string;
  bilal: string;
  topic: string;
  notes: string;
  updated_by_user_id: string;
  updated_at: string;
}

interface RegularStudyExportRow {
  id: string;
  masjid_id: string;
  title: string;
  day_of_week: number;
  start_time: string;
  speaker: string;
  location: string;
  is_active: number;
  notes: string;
  updated_at: string;
}

interface AnnouncementExportRow {
  id: string;
  masjid_id: string;
  title: string;
  body: string;
  starts_at: LocalDate;
  ends_at: LocalDate | null;
  show_on_public: number;
  show_on_tv: number;
  created_by_user_id: string;
  created_at: string;
}

interface ZakatPeriodExportRow {
  id: string;
  masjid_id: string;
  title: string;
  year: number;
  fitrah_money_per_person: number;
  fitrah_rice_grams_per_person: number;
  status: SeasonalPeriodStatus;
  created_at: string;
}

interface ZakatReceiptExportRow {
  id: string;
  masjid_id: string;
  period_id: string;
  command_id: string;
  date: LocalDate;
  kind: ZakatKind;
  muzaki_name: string;
  soul_count: number;
  money_amount: number;
  rice_grams: number;
  note: string;
  created_by_user_id: string;
  created_at: string;
}

interface ZakatMustahikExportRow {
  id: string;
  masjid_id: string;
  period_id: string;
  name: string;
  asnaf: ZakatAsnaf;
  area: string;
  priority_note: string;
  created_at: string;
}

interface ZakatDistributionExportRow {
  id: string;
  masjid_id: string;
  period_id: string;
  mustahik_id: string;
  date: LocalDate;
  money_amount: number;
  rice_grams: number;
  status: ZakatDistributionStatus;
  distributed_at: string | null;
  actor_user_id: string;
}

interface QurbanPeriodExportRow {
  id: string;
  masjid_id: string;
  title: string;
  year: number;
  status: SeasonalPeriodStatus;
  created_at: string;
}

interface QurbanAnimalExportRow {
  id: string;
  masjid_id: string;
  period_id: string;
  code: string;
  species: QurbanSpecies;
  max_shares: number;
  price_per_share: number;
  status: QurbanAnimalStatus;
  notes: string;
}

interface QurbanParticipantExportRow {
  id: string;
  masjid_id: string;
  animal_id: string;
  participant_name: string;
  on_behalf_of: string;
  paid_amount: number;
  payment_status: QurbanPaymentStatus;
  created_at: string;
}

interface QurbanDistributionExportRow {
  id: string;
  masjid_id: string;
  period_id: string;
  recipient_group: string;
  packet_count: number;
  distributed_at: string;
  note: string;
}

const BOM = '\uFEFF';
const NEWLINE = '\n';
const ZIP_MAGIC = 'PK\u0003\u0004';
const XLSX_ADVICE =
  'File ini bukan CSV teks (misalnya file Excel .xlsx/.xls). Buka di Excel atau Google Sheets, pilih Simpan Sebagai atau Download "CSV UTF-8", lalu pilih file CSV itu.';
const MAX_ROW_PROBLEMS = 100;
const APP_VERSION_MAX = 64;
const BACKUP_FORMAT = 'masjid-lokal';
const BACKUP_SCHEMA_VERSION = 1;
const ENVELOPE_REQUIRED_KEYS = [
  'format',
  'schemaVersion',
  'appVersion',
  'exportedAt',
  'dataset',
] as const;
const ENVELOPE_ALLOWED_KEYS = [
  'format',
  'schemaVersion',
  'appVersion',
  'exportedAt',
  'dataset',
  'sha256',
] as const;
const IMPORT_REASON_RE = /^csv-sha256:([0-9a-f]{64})(?:;source-sha256:([0-9a-f]{64}))?$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const ISO_DATE_WITH_OPT_TIME = /^(\d{4})-(\d{2})-(\d{2})(?:[ T]\d{2}:\d{2}(?::\d{2})?)?$/;
const DMY_SLASH_WITH_OPT_TIME = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ T]\d{2}:\d{2}(?::\d{2})?)?$/;
const DMY_DASH_WITH_OPT_TIME = /^(\d{1,2})-(\d{1,2})-(\d{4})(?:[ T]\d{2}:\d{2}(?::\d{2})?)?$/;
const PLAIN_DIGITS = /^(?:0|[1-9][0-9]*)$/;
const DOT_GROUPED = /^[1-9][0-9]{0,2}(?:\.[0-9]{3})+$/;
const COMMA_GROUPED = /^[1-9][0-9]{0,2}(?:,[0-9]{3})+$/;
const MAX_AMOUNT_DIGITS = 13;

const KIND_WORDS: Readonly<Record<string, 'income' | 'expense'>> = {
  income: 'income',
  pemasukan: 'income',
  masuk: 'income',
  'uang masuk': 'income',
  expense: 'expense',
  pengeluaran: 'expense',
  keluar: 'expense',
  'uang keluar': 'expense',
};

const FORM_ONLY_KINDS = new Set([
  'transfer',
  'opening',
  'reversal',
  'adjustment',
  'pindah dana',
  'pemindahan',
  'saldo awal',
  'pembalik',
  'pembalikan',
  'koreksi',
  'penyesuaian',
]);

const REPORT_BALANCE_ROW = 'balance_before_period';

const ALIASES: Record<MappingField, readonly string[]> = {
  date: ['date', 'tanggal', 'tgl', 'tanggal transaksi', 'post date', 'posting date'],
  kind: ['kind', 'jenis', 'tipe'],
  amount: ['amount', 'nominal', 'jumlah'],
  debit: ['debit', 'debet'],
  credit: ['credit', 'kredit'],
  fund: ['fund', 'dana'],
  account: ['account', 'akun'],
  category: ['category', 'kategori'],
  publicNote: [
    'publicnote',
    'public_note',
    'note',
    'keterangan',
    'catatan',
    'uraian',
    'deskripsi',
    'remarks',
  ],
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function normalizeName(name: string): string {
  return name.trim().toLocaleLowerCase('id-ID');
}

function statusForDomainError(code: DomainError['code']): ContentfulStatusCode {
  switch (code) {
    case 'STALE_REVISION':
    case 'DUPLICATE_COMMAND':
    case 'ALREADY_REVERSED':
      return 409;
    case 'SNAPSHOT_NOT_FOUND':
      return 404;
    default:
      return 400;
  }
}

function domainErrorResponse(c: Context<WorkerAppEnv>, err: DomainError): Response {
  const status = statusForDomainError(err.code);
  return err.fields === undefined
    ? errorJson(c, status, err.code, err.message)
    : errorJson(c, status, err.code, err.message, { fieldErrors: err.fields });
}

type ReadBodyResult =
  | { ok: true; value: Record<string, unknown>; byteLength: number }
  | { ok: false; reason: 'too_large' | 'invalid_json' };

async function readJsonObjectWithinLimit(
  c: Context<WorkerAppEnv>,
  maxBytes: number,
): Promise<ReadBodyResult> {
  const contentLengthRaw = c.req.header('content-length');
  if (contentLengthRaw !== undefined) {
    const trimmed = contentLengthRaw.trim();
    if (/^[0-9]+$/.test(trimmed)) {
      const declared = Number(trimmed);
      if (declared > maxBytes) {
        return { ok: false, reason: 'too_large' };
      }
    }
  }

  let bytes: Uint8Array;
  const bodyStream = c.req.raw.body;
  if (bodyStream !== null) {
    const reader = bodyStream.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    for (;;) {
      const step = await reader.read();
      if (step.done) break;
      const rawValue: unknown = step.value;
      const chunk =
        rawValue instanceof Uint8Array
          ? rawValue
          : ArrayBuffer.isView(rawValue)
            ? new Uint8Array(rawValue.buffer, rawValue.byteOffset, rawValue.byteLength)
            : null;
      if (chunk === null) continue;
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        return { ok: false, reason: 'too_large' };
      }
      chunks.push(chunk);
    }
    bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
  } else {
    const buf = await c.req.arrayBuffer();
    if (buf.byteLength > maxBytes) {
      return { ok: false, reason: 'too_large' };
    }
    bytes = new Uint8Array(buf);
  }

  if (bytes.byteLength > maxBytes) {
    return { ok: false, reason: 'too_large' };
  }

  const text = new TextDecoder('utf-8').decode(bytes);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'invalid_json' };
  }
  if (!isPlainObject(parsed)) {
    return { ok: false, reason: 'invalid_json' };
  }
  return { ok: true, value: parsed, byteLength: bytes.byteLength };
}

function canonicalSource(text: string): string {
  const body = text.startsWith(BOM) ? text.slice(1) : text;
  return body.replaceAll('\r\n', NEWLINE);
}

function looksBinary(text: string): boolean {
  const body = text.startsWith(BOM) ? text.slice(1) : text;
  return body.startsWith(ZIP_MAGIC) || body.includes('\u0000');
}

function countUnquotedChars(line: string, target: ';' | ','): number {
  let count = 0;
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line.charAt(i);
    if (ch === '"') {
      if (inQuotes && line.charAt(i + 1) === '"') {
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && ch === target) {
      count += 1;
    }
  }
  return count;
}

function guessDelimiter(source: string): CsvDelimiter {
  const lines = source.split(NEWLINE);
  const headerLine = lines.find((line) => line.trim().length > 0) ?? '';
  return countUnquotedChars(headerLine, ',') > countUnquotedChars(headerLine, ';') ? ',' : ';';
}

function newlineCount(cells: readonly string[]): number {
  let count = 0;
  for (const cell of cells) {
    count += cell.split(NEWLINE).length - 1;
  }
  return count;
}

function nextRecordLine(source: string, lastEnd: number): number {
  const lines = source.split(NEWLINE);
  for (let index = lastEnd; index < lines.length; index += 1) {
    if ((lines[index] ?? '') !== '') return index + 1;
  }
  return lastEnd + 1;
}

interface CsvErrorContext {
  lines?: unknown;
  record?: unknown;
}

function errorLine(error: CsvError, source: string, lastEnd: number): number {
  const { lines, record } = error as unknown as CsvErrorContext;
  if (error.code === 'CSV_QUOTE_NOT_CLOSED') return nextRecordLine(source, lastEnd);
  const at = typeof lines === 'number' ? lines : 0;
  if (error.code === 'CSV_RECORD_INCONSISTENT_FIELDS_LENGTH' && Array.isArray(record)) {
    return at - newlineCount(record.filter((cell): cell is string => typeof cell === 'string'));
  }
  return at;
}

function parserErrorCopy(error: CsvError, line: number): string {
  const at = line > 0 ? `baris teks ${String(line)}` : 'file';
  switch (error.code) {
    case 'CSV_QUOTE_NOT_CLOSED':
      return `Tanda kutip (") yang dibuka pada ${at} tidak ditutup sampai akhir file. Periksa sel yang berisi kutip atau baris baru.`;
    case 'CSV_RECORD_INCONSISTENT_FIELDS_LENGTH': {
      const match = /expect (\d+), got (\d+)/.exec(error.message);
      const counts =
        match === null
          ? ''
          : ` (${match[2] ?? '?'} kolom, judul punya ${match[1] ?? '?'} kolom)`;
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

function duplicateHeader(header: readonly string[]): string | null {
  const seen = new Set<string>();
  for (const name of header) {
    const key = normalizeName(name);
    if (key === '') continue;
    if (seen.has(key)) return name.trim();
    seen.add(key);
  }
  return null;
}

function parseCsvTable(
  text: string,
  delimiter: CsvDelimiter,
): { ok: true; value: CsvTable } | { ok: false; message: string } {
  if (looksBinary(text)) {
    return { ok: false, message: XLSX_ADVICE };
  }
  const source = canonicalSource(text);
  if (source.trim() === '') {
    return { ok: false, message: 'File CSV kosong.' };
  }

  let lastEnd = 0;
  let records: ParsedRecord[];
  try {
    records = parse(source, {
      delimiter,
      record_delimiter: NEWLINE,
      info: true,
      skip_empty_lines: true,
      relax_quotes: false,
      relax_column_count: false,
      on_record: (record, context) => {
        lastEnd = context.lines;
        return record;
      },
    }) as unknown as ParsedRecord[];
  } catch (err: unknown) {
    if (err instanceof CsvError) {
      return { ok: false, message: parserErrorCopy(err, errorLine(err, source, lastEnd)) };
    }
    return { ok: false, message: 'File CSV tidak dapat dibaca.' };
  }

  const [first, ...rest] = records;
  if (first === undefined) {
    return { ok: false, message: 'File CSV kosong.' };
  }
  const header = first.record.map((name) => name.replace(/^\uFEFF/, '').trim());
  const repeated = duplicateHeader(header);
  if (repeated !== null) {
    return {
      ok: false,
      message: `Nama kolom "${repeated}" muncul lebih dari sekali di baris judul; beri nama kolom yang berbeda.`,
    };
  }
  if (rest.length === 0) {
    return {
      ok: false,
      message: 'File hanya berisi baris judul; tidak ada transaksi untuk diimpor.',
    };
  }
  const rows: CsvRow[] = rest.map((item, index) => ({
    rowNumber: index + 2,
    line: item.info.lines - newlineCount(item.record),
    cells: item.record,
  }));
  return { ok: true, value: { header, rows } };
}

function parseImportReason(reason: string): { fingerprint: string; source: string | null } | null {
  const match = IMPORT_REASON_RE.exec(reason);
  if (match === null) return null;
  return { fingerprint: match[1] ?? '', source: match[2] ?? null };
}

function parseUnsignedAmount(
  raw: string,
  allowBankFormats: boolean,
): { ok: true; value: number } | { ok: false; message: string } {
  const trimmed = raw.trim();
  let digits: string | null = null;

  if (allowBankFormats && trimmed.endsWith(',00')) {
    const base = trimmed.slice(0, -3);
    if (PLAIN_DIGITS.test(base) || DOT_GROUPED.test(base)) {
      digits = base.replaceAll('.', '');
    }
  } else if (allowBankFormats && trimmed.endsWith('.00')) {
    const base = trimmed.slice(0, -3);
    if (PLAIN_DIGITS.test(base) || COMMA_GROUPED.test(base)) {
      digits = base.replaceAll(',', '');
    }
  } else if (PLAIN_DIGITS.test(trimmed)) {
    digits = trimmed;
  } else if (DOT_GROUPED.test(trimmed)) {
    digits = trimmed.replaceAll('.', '');
  } else if (allowBankFormats && COMMA_GROUPED.test(trimmed)) {
    digits = trimmed.replaceAll(',', '');
  }

  if (digits === null) {
    return {
      ok: false,
      message: 'Nominal harus berupa bilangan bulat rupiah yang valid, contoh 12500 atau 12.500.',
    };
  }

  const value = Number(digits);
  if (
    digits.length > MAX_AMOUNT_DIGITS ||
    !Number.isSafeInteger(value) ||
    Math.abs(value) > MAX_RUPIAH
  ) {
    return { ok: false, message: 'Nominal melebihi batas Rp1.000.000.000.000.' };
  }
  return { ok: true, value };
}

function parseBcaAmountCell(
  cell: string,
): { ok: true; kind: 'income' | 'expense'; amount: number } | { ok: false; message: string } {
  let text = cell.trim();
  if (text === '') {
    return { ok: false, message: 'Nominal wajib diisi.' };
  }

  let suffixKind: 'income' | 'expense' | null = null;
  const suffixMatch = /\s*(CR|DB)$/i.exec(text);
  if (suffixMatch !== null) {
    suffixKind = (suffixMatch[1] ?? '').toUpperCase() === 'DB' ? 'expense' : 'income';
    text = text.slice(0, suffixMatch.index).trim();
  }

  let signKind: 'income' | 'expense' | null = null;
  if (text.startsWith('+')) {
    signKind = 'income';
    text = text.slice(1).trim();
  } else if (text.startsWith('-')) {
    signKind = 'expense';
    text = text.slice(1).trim();
  }

  if (suffixKind !== null && signKind !== null) {
    return { ok: false, message: `Nominal "${cell.trim()}" memadukan tanda dan CR/DB.` };
  }

  const parsed = parseUnsignedAmount(text, true);
  if (!parsed.ok) return parsed;
  if (parsed.value <= 0) {
    return { ok: false, message: 'Nominal harus lebih dari 0.' };
  }

  const kind = suffixKind ?? signKind ?? 'income';
  return { ok: true, kind, amount: parsed.value };
}

function parseSplitCellValue(
  cell: string,
  label: 'Debit' | 'Kredit',
): { ok: true; value: number } | { ok: false; message: string } {
  const trimmed = cell.trim();
  if (trimmed === '' || trimmed === '-') {
    return { ok: true, value: 0 };
  }
  const parsed = parseUnsignedAmount(trimmed, true);
  if (!parsed.ok) {
    return { ok: false, message: `${label} "${trimmed}" tidak valid. ${parsed.message}` };
  }
  return parsed;
}

function parseCsvDateCell(
  cell: string,
  startDate: LocalDate,
): { ok: true; date: LocalDate } | { ok: false; message: string } {
  const trimmed = cell.trim();
  let candidate: string | null = null;

  const isoMatch = ISO_DATE_WITH_OPT_TIME.exec(trimmed);
  if (isoMatch !== null) {
    candidate = `${isoMatch[1] ?? ''}-${isoMatch[2] ?? ''}-${isoMatch[3] ?? ''}`;
  } else {
    const slashMatch = DMY_SLASH_WITH_OPT_TIME.exec(trimmed);
    const dashMatch = slashMatch ?? DMY_DASH_WITH_OPT_TIME.exec(trimmed);
    if (dashMatch !== null) {
      const dd = (dashMatch[1] ?? '').padStart(2, '0');
      const mm = (dashMatch[2] ?? '').padStart(2, '0');
      const yyyy = dashMatch[3] ?? '';
      candidate = `${yyyy}-${mm}-${dd}`;
    }
  }

  if (candidate === null || !isLocalDate(candidate)) {
    return {
      ok: false,
      message: `tanggal "${trimmed}" harus berformat YYYY-MM-DD atau DD/MM/YYYY yang valid.`,
    };
  }
  if (candidate < startDate) {
    return {
      ok: false,
      message: `tanggal ${candidate} sebelum tanggal mulai buku (${startDate}).`,
    };
  }
  return { ok: true, date: candidate };
}

class RowProblems {
  readonly fields: Record<string, string> = {};
  count = 0;

  add(row: number, field: string, message: string): void {
    this.count += 1;
    if (this.count <= MAX_ROW_PROBLEMS) {
      const key = `rows[${String(row)}].${field}`;
      this.fields[key] ??= `Baris ${String(row)}: ${message}`;
    }
  }
}

function parseMappingInput(
  raw: unknown,
  fieldErrors: Record<string, string>,
): CsvMappingInput | undefined {
  if (raw === undefined) return undefined;
  if (!isPlainObject(raw)) {
    fieldErrors['mapping'] = 'Pemetaan kolom harus berupa objek.';
    return undefined;
  }
  const out: CsvMappingInput = {};
  if (raw['delimiter'] !== undefined) {
    if (raw['delimiter'] !== ';' && raw['delimiter'] !== ',') {
      fieldErrors['mapping.delimiter'] = 'Pemisah CSV harus ";" atau ",".';
    } else {
      out.delimiter = raw['delimiter'];
    }
  }
  const stringFields = [
    'date',
    'kind',
    'amount',
    'debit',
    'credit',
    'fund',
    'account',
    'category',
    'publicNote',
  ] as const;
  for (const field of stringFields) {
    const val = raw[field];
    if (val !== undefined) {
      if (typeof val !== 'string') {
        fieldErrors[`mapping.${field}`] = `Pemetaan kolom ${field} harus berupa teks.`;
      } else if (val.trim() !== '') {
        out[field] = val.trim();
      }
    }
  }
  return out;
}

function parseMastersInput(
  raw: unknown,
  fieldErrors: Record<string, string>,
): MasterChoices | undefined {
  if (raw === undefined) return undefined;
  if (!isPlainObject(raw)) {
    fieldErrors['masters'] = 'Pemetaan nama master harus berupa objek.';
    return undefined;
  }
  const result: Partial<Record<MasterKind, Record<string, string>>> = {};
  for (const kind of ['funds', 'accounts', 'categories'] as const) {
    const group = raw[kind];
    if (group === undefined) continue;
    if (!isPlainObject(group)) {
      fieldErrors[`masters.${kind}`] = `Pemetaan nama ${kind} harus berupa objek.`;
      continue;
    }
    const normalizedMap: Record<string, string> = {};
    for (const [srcName, idVal] of Object.entries(group)) {
      if (typeof idVal !== 'string' || !isUuidV4(idVal)) {
        fieldErrors[`masters.${kind}.${srcName}`] = 'ID master harus berformat UUID v4.';
      } else {
        normalizedMap[normalizeName(srcName)] = idVal;
      }
    }
    result[kind] = normalizedMap;
  }
  return result;
}

function findHeaderByAlias(header: readonly string[], field: MappingField): string | undefined {
  const aliases = ALIASES[field];
  for (const alias of aliases) {
    const found = header.find((col) => normalizeName(col) === alias);
    if (found !== undefined) return found;
  }
  return undefined;
}

interface ResolvedColumns {
  amountMode: 'generic_single' | 'bank_single' | 'split';
  names: Partial<Record<MappingField, string>>;
  indices: Partial<Record<MappingField, number>>;
}

function resolveCsvColumns(
  header: readonly string[],
  preset: BankPresetMatch | null,
  mapping: CsvMappingInput | undefined,
): { ok: true; value: ResolvedColumns } | { ok: false; fieldErrors: Record<string, string> } {
  const fieldErrors: Record<string, string> = {};

  const hasExplicitSplit = mapping?.debit !== undefined || mapping?.credit !== undefined;
  const hasExplicitSingle = mapping?.amount !== undefined || mapping?.kind !== undefined;

  let amountMode: ResolvedColumns['amountMode'];
  if (hasExplicitSplit && !hasExplicitSingle) {
    amountMode = 'split';
  } else if (hasExplicitSingle) {
    amountMode = mapping.kind !== undefined || findHeaderByAlias(header, 'kind') !== undefined
      ? 'generic_single'
      : 'bank_single';
  } else if (preset !== null) {
    if (preset.amountMode === 'split') {
      amountMode = 'split';
    } else {
      amountMode =
        findHeaderByAlias(header, 'kind') !== undefined ? 'generic_single' : 'bank_single';
    }
  } else {
    const hasAliasDebit = findHeaderByAlias(header, 'debit') !== undefined;
    const hasAliasCredit = findHeaderByAlias(header, 'credit') !== undefined;
    if (hasAliasDebit && hasAliasCredit && findHeaderByAlias(header, 'kind') === undefined) {
      amountMode = 'split';
    } else {
      amountMode = 'generic_single';
    }
  }

  const pick = (field: MappingField, presetVal?: string): string | undefined => {
    const explicit = mapping?.[field];
    if (explicit !== undefined) return explicit;
    if (presetVal !== undefined) return presetVal;
    return findHeaderByAlias(header, field);
  };

  const names: Partial<Record<MappingField, string>> = {};
  const setIfDefined = (field: MappingField, val: string | undefined) => {
    if (val !== undefined) names[field] = val;
  };

  setIfDefined('date', pick('date', preset?.columns.date));
  setIfDefined('publicNote', pick('publicNote', preset?.columns.description));
  setIfDefined('fund', pick('fund'));
  setIfDefined('account', pick('account'));
  setIfDefined('category', pick('category'));

  if (amountMode === 'split') {
    setIfDefined('debit', pick('debit', preset?.columns.debit));
    setIfDefined('credit', pick('credit', preset?.columns.credit));
  } else if (amountMode === 'bank_single') {
    setIfDefined('amount', pick('amount', preset?.columns.amount));
  } else {
    setIfDefined('kind', pick('kind'));
    setIfDefined('amount', pick('amount'));
  }

  if (names.date === undefined) {
    fieldErrors['mapping.date'] = 'Kolom tanggal wajib tersedia di file CSV.';
  }
  if (amountMode === 'split') {
    if (names.debit === undefined) {
      fieldErrors['mapping.debit'] = 'Kolom Debit wajib tersedia di file CSV.';
    }
    if (names.credit === undefined) {
      fieldErrors['mapping.credit'] = 'Kolom Kredit wajib tersedia di file CSV.';
    }
  } else {
    if (names.amount === undefined) {
      fieldErrors['mapping.amount'] = 'Kolom nominal wajib tersedia di file CSV.';
    }
    if (amountMode === 'generic_single' && names.kind === undefined) {
      fieldErrors['mapping.kind'] = 'Kolom jenis transaksi wajib tersedia untuk CSV umum.';
    }
  }

  const indices: Partial<Record<MappingField, number>> = {};
  const usedCols = new Map<string, MappingField>();
  const fieldsToCheck: MappingField[] = [
    'date',
    'kind',
    'amount',
    'debit',
    'credit',
    'fund',
    'account',
    'category',
    'publicNote',
  ];
  for (const field of fieldsToCheck) {
    const colName = names[field];
    if (colName === undefined) continue;
    const idx = header.findIndex((h) => normalizeName(h) === normalizeName(colName));
    if (idx < 0) {
      fieldErrors[`mapping.${field}`] = `Kolom "${colName}" tidak ditemukan pada baris judul CSV.`;
      continue;
    }
    const exactHeader = header[idx] ?? colName;
    const prev = usedCols.get(exactHeader);
    if (prev !== undefined) {
      fieldErrors[`mapping.${field}`] = `Kolom "${exactHeader}" tidak boleh dipakai dua kali.`;
      continue;
    }
    usedCols.set(exactHeader, field);
    names[field] = exactHeader;
    indices[field] = idx;
  }

  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, fieldErrors };
  }
  return { ok: true, value: { amountMode, names, indices } };
}

function cellValue(
  row: CsvRow,
  indices: Partial<Record<MappingField, number>>,
  field: MappingField,
): string {
  const idx = indices[field];
  return idx === undefined ? '' : (row.cells[idx] ?? '');
}

const MASTER_LABEL: Record<MasterKind, string> = {
  funds: 'dana',
  accounts: 'akun',
  categories: 'kategori',
};

function resolveMasterFromCell(
  data: Dataset,
  kind: MasterKind,
  rawName: string,
  choices: MasterChoices | undefined,
): { ok: true; id: Id } | { ok: false; message: string } {
  const name = rawName.trim();
  const label = MASTER_LABEL[kind];
  const list = data[kind];
  const norm = normalizeName(name);
  const chosenId = choices?.[kind]?.[norm];
  if (chosenId !== undefined) {
    const found = list.find((item) => item.id === chosenId);
    if (found === undefined) {
      return { ok: false, message: `${label} pilihan tidak ditemukan pada masjid ini.` };
    }
    if (found.archived) {
      return {
        ok: false,
        message: `${label} "${found.name}" sudah diarsipkan; tidak bisa dipakai untuk catatan baru.`,
      };
    }
    return { ok: true, id: found.id };
  }
  const matches = list.filter((item) => normalizeName(item.name) === norm);
  const [only] = matches;
  if (only === undefined) {
    return {
      ok: false,
      message: `${label} "${name}" tidak ditemukan pada masjid ini. Tambahkan dulu di Master Kas.`,
    };
  }
  if (matches.length > 1) {
    return {
      ok: false,
      message: `nama ${label} "${name}" cocok dengan lebih dari satu ${label}.`,
    };
  }
  if (only.archived) {
    return {
      ok: false,
      message: `${label} "${only.name}" sudah diarsipkan; tidak bisa dipakai untuk catatan baru.`,
    };
  }
  return { ok: true, id: only.id };
}

function similarityKey(
  date: LocalDate,
  kind: string,
  amount: number,
  fundId: Id,
  accountId: Id,
  categoryId: Id | null,
): string {
  return [date, kind, String(Math.abs(amount)), fundId, accountId, categoryId ?? ''].join('|');
}

function computeSimilarityWarnings(data: Dataset, drafts: readonly RowDraft[]): string[] {
  const reversed = new Set(
    data.entries.filter((e) => e.kind === 'reversal').map((e) => e.reversalOf),
  );
  const existing = new Set<string>();
  for (const entry of data.entries) {
    const [posting] = entry.postings;
    if ((entry.kind !== 'income' && entry.kind !== 'expense') || reversed.has(entry.id) || !posting) {
      continue;
    }
    existing.add(
      similarityKey(
        entry.date,
        entry.kind,
        posting.amount,
        posting.fundId,
        posting.accountId,
        entry.categoryId,
      ),
    );
  }
  const inFile = new Map<string, number>();
  const warnings: string[] = [];
  for (const draft of drafts) {
    const key = similarityKey(
      draft.date,
      draft.kind,
      draft.amount,
      draft.fundId,
      draft.accountId,
      draft.categoryId,
    );
    if (existing.has(key)) {
      warnings.push(`Baris ${String(draft.rowNumber)} mirip transaksi yang sudah ada di buku kas.`);
    }
    const prevRow = inFile.get(key);
    if (prevRow !== undefined) {
      warnings.push(
        `Baris ${String(draft.rowNumber)} identik dengan baris ${String(prevRow)} pada file CSV ini.`,
      );
    } else {
      inFile.set(key, draft.rowNumber);
    }
  }
  return warnings;
}

function mapCandidateIssuesToFields(
  issues: readonly Issue[],
  firstEntryIndex: number,
  drafts: readonly RowDraft[],
): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of issues.slice(0, MAX_ROW_PROBLEMS)) {
    const match = /^entries\[(\d+)\]/.exec(issue.path);
    const draft = match === null ? undefined : drafts[Number(match[1]) - firstEntryIndex];
    const key = draft === undefined ? issue.path : `rows[${String(draft.rowNumber)}]`;
    fields[key] ??=
      draft === undefined ? issue.message : `Baris ${String(draft.rowNumber)}: ${issue.message}`;
  }
  return fields;
}

function parseOptionalUuidField(
  raw: unknown,
  fieldKey: string,
  fieldErrors: Record<string, string>,
): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string' || !isUuidV4(raw.trim())) {
    fieldErrors[fieldKey] = `${fieldKey} wajib berformat UUID v4 yang valid.`;
    return undefined;
  }
  return raw.trim();
}

function validateDefaultFund(
  envelope: MasjidDatasetEnvelope,
  fundId: string | undefined,
  fieldErrors: Record<string, string>,
): string | undefined {
  if (fundId === undefined) return undefined;
  const fund = envelope.dataset.funds.find((f) => f.id === fundId);
  if (fund === undefined) {
    fieldErrors['fundId'] = 'Dana bawaan tidak ditemukan pada masjid ini.';
    return undefined;
  }
  if (fund.archived) {
    fieldErrors['fundId'] = 'Dana bawaan sudah diarsipkan.';
    return undefined;
  }
  return fund.id;
}

function validateDefaultAccount(
  envelope: MasjidDatasetEnvelope,
  accountId: string | undefined,
  fieldErrors: Record<string, string>,
): string | undefined {
  if (accountId === undefined) return undefined;
  const acc = envelope.dataset.accounts.find((a) => a.id === accountId);
  if (acc === undefined) {
    fieldErrors['accountId'] = 'Akun bawaan tidak ditemukan pada masjid ini.';
    return undefined;
  }
  if (acc.archived) {
    fieldErrors['accountId'] = 'Akun bawaan sudah diarsipkan.';
    return undefined;
  }
  return acc.id;
}

function validateDefaultCategory(
  envelope: MasjidDatasetEnvelope,
  categoryId: string | undefined,
  expectedKind: 'income' | 'expense',
  fieldKey: 'defaultIncomeCategoryId' | 'defaultExpenseCategoryId',
  fieldErrors: Record<string, string>,
): string | undefined {
  if (categoryId === undefined) return undefined;
  const cat = envelope.dataset.categories.find((c) => c.id === categoryId);
  if (cat === undefined) {
    fieldErrors[fieldKey] = 'Kategori bawaan tidak ditemukan pada masjid ini.';
    return undefined;
  }
  if (cat.archived) {
    fieldErrors[fieldKey] = 'Kategori bawaan sudah diarsipkan.';
    return undefined;
  }
  if (cat.kind !== expectedKind) {
    const label = expectedKind === 'income' ? 'pemasukan' : 'pengeluaran';
    fieldErrors[fieldKey] = `Kategori bawaan harus berjenis ${label}.`;
    return undefined;
  }
  return cat.id;
}

function findPriorImportAudit(
  envelope: MasjidDatasetEnvelope,
  fingerprint: string,
  srcHex: string,
): { entryCount: number } | null {
  for (const event of envelope.auditEvents) {
    if (event.action !== 'import') continue;
    if (event.commandId === `csv:${fingerprint}`) {
      return { entryCount: event.entityIds.length };
    }
    const parsed = parseImportReason(event.reason);
    if (parsed !== null && (parsed.fingerprint === fingerprint || parsed.source === srcHex)) {
      return { entryCount: event.entityIds.length };
    }
  }
  return null;
}

function validateBackupEnvelopeStrict(
  value: unknown,
):
  | { ok: true; envelope: BackupEnvelope; sha256: string | null }
  | { ok: false; code: 'INVALID_BACKUP' | 'UNSUPPORTED_VERSION'; message: string; fieldErrors: Record<string, string> } {
  const invalidCopy = 'File ini bukan cadangan Masjid Lokal yang valid. Data masjid tidak diubah.';

  if (!isPlainObject(value)) {
    return {
      ok: false,
      code: 'INVALID_BACKUP',
      message: invalidCopy,
      fieldErrors: { envelope: 'Isi cadangan harus berupa objek JSON.' },
    };
  }
  if (value['format'] !== BACKUP_FORMAT) {
    return {
      ok: false,
      code: 'INVALID_BACKUP',
      message: invalidCopy,
      fieldErrors: { format: `Format cadangan harus "${BACKUP_FORMAT}".` },
    };
  }

  const version = value['schemaVersion'];
  if (version !== BACKUP_SCHEMA_VERSION) {
    if (typeof version === 'number' && Number.isSafeInteger(version) && version > 0) {
      return {
        ok: false,
        code: 'UNSUPPORTED_VERSION',
        message: `File cadangan ini memakai format versi ${String(version)} yang tidak didukung untuk migrasi v0.1.0.`,
        fieldErrors: { schemaVersion: 'Hanya schemaVersion 1 yang didukung untuk migrasi v0.1.0.' },
      };
    }
    return {
      ok: false,
      code: 'INVALID_BACKUP',
      message: invalidCopy,
      fieldErrors: { schemaVersion: 'Versi skema harus angka 1.' },
    };
  }

  const problems: [string, string][] = [];
  for (const key of ENVELOPE_REQUIRED_KEYS) {
    if (!Object.hasOwn(value, key)) {
      problems.push([key, 'Kolom wajib tidak ada.']);
    }
  }
  for (const key of Object.keys(value)) {
    if (!(ENVELOPE_ALLOWED_KEYS as readonly string[]).includes(key)) {
      problems.push([key, 'Kolom tidak dikenal pada format cadangan versi 1.']);
    }
  }

  const appVersion = value['appVersion'];
  if (
    Object.hasOwn(value, 'appVersion') &&
    (typeof appVersion !== 'string' ||
      appVersion.trim() !== appVersion ||
      textLength(appVersion) < 1 ||
      textLength(appVersion) > APP_VERSION_MAX)
  ) {
    problems.push([
      'appVersion',
      `Versi aplikasi harus teks 1 sampai ${String(APP_VERSION_MAX)} karakter.`,
    ]);
  }

  const exportedAt = value['exportedAt'];
  if (
    Object.hasOwn(value, 'exportedAt') &&
    (typeof exportedAt !== 'string' || !isUtcTimestamp(exportedAt))
  ) {
    problems.push([
      'exportedAt',
      'Waktu ekspor harus ISO UTC, contoh 2026-10-01T00:00:00.000Z.',
    ]);
  }

  let verifiedSha: string | null = null;
  if (Object.hasOwn(value, 'sha256') && value['sha256'] !== undefined) {
    const rawSha = value['sha256'];
    if (typeof rawSha !== 'string' || !SHA256_HEX_RE.test(rawSha)) {
      problems.push(['sha256', 'Checksum sha256 harus berupa 64 karakter hex huruf kecil.']);
    } else {
      verifiedSha = rawSha;
    }
  }

  if (problems.length > 0) {
    return {
      ok: false,
      code: 'INVALID_BACKUP',
      message: invalidCopy,
      fieldErrors: Object.fromEntries(problems),
    };
  }

  if (verifiedSha !== null) {
    const computedSha = sha256Hex(canonicalJson(value['dataset']));
    if (computedSha !== verifiedSha) {
      return {
        ok: false,
        code: 'INVALID_BACKUP',
        message: 'Checksum SHA-256 berkas cadangan tidak cocok dengan isi dataset.',
        fieldErrors: { sha256: 'Checksum SHA-256 tidak cocok.' },
      };
    }
  }

  const validDataset = validateDataset(value['dataset']);
  if (!validDataset.ok) {
    const prefixed: Record<string, string> = {};
    for (const [path, message] of Object.entries(
      validDataset.error.fields ?? { dataset: validDataset.error.message },
    )) {
      prefixed[path === 'dataset' ? path : `dataset.${path}`] = message;
    }
    return {
      ok: false,
      code: 'INVALID_BACKUP',
      message: `${invalidCopy} Masalah pertama: ${validDataset.error.message}`,
      fieldErrors: prefixed,
    };
  }

  return {
    ok: true,
    envelope: {
      format: BACKUP_FORMAT,
      schemaVersion: BACKUP_SCHEMA_VERSION,
      appVersion: appVersion as string,
      exportedAt: exportedAt as string,
      dataset: validDataset.value,
    },
    sha256: verifiedSha,
  };
}

function orderEntriesParentsFirst(entries: readonly Entry[]): Entry[] {
  const indexById = new Map<string, number>();
  entries.forEach((entry, idx) => indexById.set(entry.id, idx));

  const dependenciesOf = (entry: Entry): string[] => {
    const deps: string[] = [];
    if (entry.reversalOf !== null) deps.push(entry.reversalOf);
    if (entry.replacesId !== null) deps.push(entry.replacesId);
    if (entry.adjustmentOf !== null) deps.push(entry.adjustmentOf);
    return deps;
  };

  let alreadyOrdered = true;
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (entry === undefined) continue;
    for (const depId of dependenciesOf(entry)) {
      const depIdx = indexById.get(depId);
      if (depIdx !== undefined && depIdx > i) {
        alreadyOrdered = false;
        break;
      }
    }
    if (!alreadyOrdered) break;
  }
  if (alreadyOrdered) return [...entries];

  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const visited = new Set<string>();
  const ordered: Entry[] = [];

  const visit = (entry: Entry) => {
    if (visited.has(entry.id)) return;
    visited.add(entry.id);
    for (const depId of dependenciesOf(entry)) {
      const parent = byId.get(depId);
      if (parent !== undefined) visit(parent);
    }
    ordered.push(entry);
  };

  for (const entry of entries) {
    visit(entry);
  }
  return ordered;
}

function auditModuleForAction(action: AuditEvent['action']): string {
  switch (action) {
    case 'create_book':
      return 'masjid';
    case 'add_master':
    case 'archive_master':
      return 'masters';
    default:
      return 'ledger';
  }
}

export function createImportExportRoutes(): Hono<WorkerAppEnv> {
  const routes = new Hono<WorkerAppEnv>();

  routes.post(
    '/:id/import/csv',
    requireUser,
    requireMasjidRole('import:write'),
    async (c) => {
      const rawBody = await readJsonObjectWithinLimit(c, CSV_MAX_BYTES);
      if (!rawBody.ok) {
        if (rawBody.reason === 'too_large') {
          return errorJson(
            c,
            413,
            'PAYLOAD_TOO_LARGE',
            'Ukuran berkas impor melebihi batas maksimal 5 MiB.',
          );
        }
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Format permintaan JSON tidak valid.');
      }

      const body = rawBody.value;
      const fieldErrors: Record<string, string> = {};

      const modeRaw = body['mode'];
      let mode: 'preview' | 'commit' = 'commit';
      if (modeRaw !== undefined) {
        if (modeRaw !== 'preview' && modeRaw !== 'commit') {
          fieldErrors['mode'] = 'Mode impor harus preview atau commit.';
        } else {
          mode = modeRaw;
        }
      }

      const csvTextRaw = body['csvText'];
      if (typeof csvTextRaw !== 'string') {
        fieldErrors['csvText'] = 'Teks CSV (csvText) wajib diisi berupa string.';
      }

      let expectedRevision: number | undefined;
      if (body['expectedRevision'] !== undefined) {
        const rev = body['expectedRevision'];
        if (typeof rev !== 'number' || !Number.isSafeInteger(rev) || rev < 0) {
          fieldErrors['expectedRevision'] = 'expectedRevision wajib bilangan bulat minimal 0.';
        } else {
          expectedRevision = rev;
        }
      }

      const commandId = parseOptionalUuidField(body['commandId'], 'commandId', fieldErrors);
      const defaultFundInput = parseOptionalUuidField(body['fundId'], 'fundId', fieldErrors);
      const defaultAccountInput = parseOptionalUuidField(
        body['accountId'],
        'accountId',
        fieldErrors,
      );
      const defaultIncomeCategoryInput = parseOptionalUuidField(
        body['defaultIncomeCategoryId'],
        'defaultIncomeCategoryId',
        fieldErrors,
      );
      const defaultExpenseCategoryInput = parseOptionalUuidField(
        body['defaultExpenseCategoryId'],
        'defaultExpenseCategoryId',
        fieldErrors,
      );
      const mappingInput = parseMappingInput(body['mapping'], fieldErrors);
      const mastersInput = parseMastersInput(body['masters'], fieldErrors);

      if (Object.keys(fieldErrors).length > 0 || typeof csvTextRaw !== 'string') {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Permintaan impor CSV tidak valid.', {
          fieldErrors,
        });
      }

      if (utf8ByteLength(csvTextRaw) > CSV_MAX_BYTES) {
        return errorJson(
          c,
          413,
          'PAYLOAD_TOO_LARGE',
          'Ukuran berkas CSV melebihi batas maksimal 5 MiB.',
        );
      }

      const canonical = canonicalSource(csvTextRaw);
      const srcHex = sha256Hex(canonical);
      const delimiter = mappingInput?.delimiter ?? guessDelimiter(canonical);
      const tableResult = parseCsvTable(csvTextRaw, delimiter);
      if (!tableResult.ok) {
        return errorJson(c, 400, 'VALIDATION_ERROR', tableResult.message, {
          fieldErrors: { csvText: tableResult.message },
        });
      }

      const table = tableResult.value;
      const presetMatch = detectBankCsvPreset(table.header);
      const resolvedCols = resolveCsvColumns(table.header, presetMatch, mappingInput);
      if (!resolvedCols.ok) {
        const firstErr = Object.values(resolvedCols.fieldErrors)[0] ?? 'Pemetaan kolom tidak valid.';
        return errorJson(c, 400, 'VALIDATION_ERROR', `Pemetaan kolom CSV gagal: ${firstErr}`, {
          fieldErrors: resolvedCols.fieldErrors,
        });
      }

      const cols = resolvedCols.value;
      const effectiveConfig = {
        delimiter,
        amountMode: cols.amountMode,
        columns: cols.names,
        fundId: defaultFundInput ?? null,
        accountId: defaultAccountInput ?? null,
        defaultIncomeCategoryId: defaultIncomeCategoryInput ?? null,
        defaultExpenseCategoryId: defaultExpenseCategoryInput ?? null,
      };
      const fingerprint = sha256Hex(`${canonical}${canonicalJson(effectiveConfig)}`);
      const reason = `csv-sha256:${fingerprint};source-sha256:${srcHex}`;

      const masjidId = c.get('masjidId');
      const actorUserId = c.get('user').id;
      const envelope = await loadMasjidDataset(c.env.DB, masjidId);
      if (envelope === null) {
        return errorJson(c, 404, 'NOT_FOUND', 'Masjid tidak ditemukan.');
      }

      const currency = c.get('currency');
      const unitIndex = table.header.findIndex(h => h.trim().toLowerCase() === 'currency');
      if ((currency !== 'IDR' && (unitIndex < 0 || cols.amountMode !== 'generic_single')) ||
          (unitIndex >= 0 && table.rows.some(r => r.cells[unitIndex]?.trim() !== currency))) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Kolom currency harus sesuai dengan buku. Gunakan satu kolom nominal untuk mata uang asing.');
      }
      const checkCsvIdempotency = (
        env: MasjidDatasetEnvelope,
      ): { status: 'new' | 'conflict' } | { status: 'match'; data: ImportResultDto } => {
        if (commandId === undefined) return { status: 'new' };
        const existingAudit = env.auditEvents.find((event) => event.commandId === commandId);
        if (existingAudit === undefined) {
          return env.entries.some((entry) => entry.commandId === commandId)
            ? { status: 'conflict' }
            : { status: 'new' };
        }
        if (existingAudit.action !== 'import' || existingAudit.reason !== reason) {
          return { status: 'conflict' };
        }
        return {
          status: 'match',
          data: {
            addedCount: existingAudit.entityIds.length,
            revision: existingAudit.revisionAfter ?? env.masjid.ledgerRevision,
            warnings: [],
          },
        };
      };

      if (mode === 'commit' && commandId !== undefined) {
        const idempotent = checkCsvIdempotency(envelope);
        if (idempotent.status === 'match') {
          return okJson(c, idempotent.data, 200);
        }
        if (idempotent.status === 'conflict') {
          return errorJson(
            c,
            409,
            'DUPLICATE_COMMAND',
            'Command ID sudah dipakai dengan isi impor berbeda.',
            { fieldErrors: { commandId: 'Command ID sudah dipakai.' } },
          );
        }
      }

      const prior = findPriorImportAudit(envelope, fingerprint, srcHex);
      if (prior !== null) {
        return errorJson(
          c,
          409,
          'DUPLICATE_IMPORT',
          `File CSV ini sudah pernah diimpor (${String(prior.entryCount)} transaksi). Tidak ada data yang ditambahkan.`,
          { fieldErrors: { csvText: 'Sumber CSV sudah pernah diimpor.' } },
        );
      }

      if (
        mode === 'commit' &&
        expectedRevision !== undefined &&
        expectedRevision !== envelope.masjid.ledgerRevision
      ) {
        return errorJson(
          c,
          409,
          'STALE_REVISION',
          'Data kas telah diubah oleh pengurus lain. Muat ulang data terbaru sebelum mengimpor.',
          { currentRevision: envelope.masjid.ledgerRevision },
        );
      }

      const defaultErrors: Record<string, string> = {};
      const defaultFundId = validateDefaultFund(envelope, defaultFundInput, defaultErrors);
      const defaultAccountId = validateDefaultAccount(envelope, defaultAccountInput, defaultErrors);
      const defaultIncomeCategoryId = validateDefaultCategory(
        envelope,
        defaultIncomeCategoryInput,
        'income',
        'defaultIncomeCategoryId',
        defaultErrors,
      );
      const defaultExpenseCategoryId = validateDefaultCategory(
        envelope,
        defaultExpenseCategoryInput,
        'expense',
        'defaultExpenseCategoryId',
        defaultErrors,
      );
      if (Object.keys(defaultErrors).length > 0) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Referensi master bawaan tidak valid.', {
          fieldErrors: defaultErrors,
        });
      }

      const problems = new RowProblems();
      const drafts: RowDraft[] = [];

      for (const row of table.rows) {
        const at = row.rowNumber;
        let rowKind: 'income' | 'expense' | null = null;
        let rowAmount: number | null = null;

        if (cols.amountMode === 'split') {
          const debitCell = cellValue(row, cols.indices, 'debit');
          const creditCell = cellValue(row, cols.indices, 'credit');
          const debitParsed = parseSplitCellValue(debitCell, 'Debit');
          const creditParsed = parseSplitCellValue(creditCell, 'Kredit');
          if (!debitParsed.ok) {
            problems.add(at, 'debit', debitParsed.message);
          }
          if (!creditParsed.ok) {
            problems.add(at, 'credit', creditParsed.message);
          }
          if (debitParsed.ok && creditParsed.ok) {
            if (debitParsed.value > 0 && creditParsed.value > 0) {
              problems.add(
                at,
                'debit',
                'Baris tidak boleh memiliki nilai Debit dan Kredit sekaligus.',
              );
            } else if (debitParsed.value === 0 && creditParsed.value === 0) {
              problems.add(at, 'amount', 'Nominal Debit atau Kredit harus lebih dari 0.');
            } else if (debitParsed.value > 0) {
              rowKind = 'expense';
              rowAmount = debitParsed.value;
            } else {
              rowKind = 'income';
              rowAmount = creditParsed.value;
            }
          }
        } else if (cols.amountMode === 'bank_single') {
          const parsedAmount = parseBcaAmountCell(cellValue(row, cols.indices, 'amount'));
          if (!parsedAmount.ok) {
            problems.add(at, 'amount', parsedAmount.message);
          } else {
            rowKind = parsedAmount.kind;
            rowAmount = parsedAmount.amount;
          }
        } else {
          const rawKind = cellValue(row, cols.indices, 'kind').trim();
          const kindWord = normalizeName(rawKind);
          const mappedKind = KIND_WORDS[kindWord];
          if (mappedKind !== undefined) {
            rowKind = mappedKind;
          } else if (kindWord === REPORT_BALANCE_ROW) {
            problems.add(
              at,
              'kind',
              'Baris saldo sebelum periode dari ekspor laporan bukan sumber impor CSV.',
            );
          } else if (FORM_ONLY_KINDS.has(kindWord)) {
            problems.add(
              at,
              'kind',
              `Jenis "${rawKind}" tidak dapat diimpor lewat CSV; gunakan formulir kas atau migrasi JSON.`,
            );
          } else {
            problems.add(
              at,
              'kind',
              'Jenis transaksi wajib diisi income atau expense (pemasukan/pengeluaran).',
            );
          }

          const amountText = cellValue(row, cols.indices, 'amount');
          const minor = parseMoney(amountText, currency);
          const parsedAmount = currency === 'IDR' ? parseUnsignedAmount(amountText, false)
            : minor === null ? {ok: false as const, message: 'Nominal tidak valid.'} : {ok: true as const, value: minor};
          if (!parsedAmount.ok) {
            problems.add(at, 'amount', parsedAmount.message);
          } else if (parsedAmount.value <= 0) {
            problems.add(at, 'amount', 'Nominal harus lebih dari 0.');
          } else {
            rowAmount = parsedAmount.value;
          }
        }

        const dateResult = parseCsvDateCell(
          cellValue(row, cols.indices, 'date'),
          envelope.dataset.book.startDate,
        );
        if (!dateResult.ok) {
          problems.add(at, 'date', dateResult.message);
        }

        const fundCell = cellValue(row, cols.indices, 'fund').trim();
        let fundId: Id | null = null;
        if (fundCell !== '') {
          const matched = resolveMasterFromCell(envelope.dataset, 'funds', fundCell, mastersInput);
          if (!matched.ok) problems.add(at, 'fund', matched.message);
          else fundId = matched.id;
        } else if (defaultFundId !== undefined) {
          fundId = defaultFundId;
        } else {
          problems.add(at, 'fund', 'Dana wajib diisi atau pilih dana bawaan.');
        }

        const accountCell = cellValue(row, cols.indices, 'account').trim();
        let accountId: Id | null = null;
        if (accountCell !== '') {
          const matched = resolveMasterFromCell(
            envelope.dataset,
            'accounts',
            accountCell,
            mastersInput,
          );
          if (!matched.ok) problems.add(at, 'account', matched.message);
          else accountId = matched.id;
        } else if (defaultAccountId !== undefined) {
          accountId = defaultAccountId;
        } else {
          problems.add(at, 'account', 'Akun wajib diisi atau pilih akun bawaan.');
        }

        const categoryCell = cellValue(row, cols.indices, 'category').trim();
        let categoryId: Id | null = null;
        if (categoryCell !== '') {
          const matched = resolveMasterFromCell(
            envelope.dataset,
            'categories',
            categoryCell,
            mastersInput,
          );
          if (!matched.ok) {
            problems.add(at, 'category', matched.message);
          } else {
            const cat = envelope.dataset.categories.find((item) => item.id === matched.id);
            if (rowKind !== null && cat !== undefined && cat.kind !== rowKind) {
              const catLabel = cat.kind === 'income' ? 'pemasukan' : 'pengeluaran';
              const rowLabel = rowKind === 'income' ? 'pemasukan' : 'pengeluaran';
              problems.add(
                at,
                'category',
                `Kategori "${cat.name}" adalah kategori ${catLabel}, bukan ${rowLabel}.`,
              );
            } else {
              categoryId = matched.id;
            }
          }
        } else if (rowKind === 'income') {
          if (defaultIncomeCategoryId !== undefined) {
            categoryId = defaultIncomeCategoryId;
          } else {
            problems.add(at, 'category', 'Kategori pemasukan bawaan wajib dipilih.');
          }
        } else if (rowKind === 'expense') {
          if (defaultExpenseCategoryId !== undefined) {
            categoryId = defaultExpenseCategoryId;
          } else {
            problems.add(at, 'category', 'Kategori pengeluaran bawaan wajib dipilih.');
          }
        }

        const publicNote = cellValue(row, cols.indices, 'publicNote').trim();
        if (textLength(publicNote) > PUBLIC_NOTE_MAX) {
          problems.add(
            at,
            'publicNote',
            `Keterangan publik maksimal ${String(PUBLIC_NOTE_MAX)} karakter.`,
          );
        }

        if (
          rowKind !== null &&
          rowAmount !== null &&
          dateResult.ok &&
          fundId !== null &&
          accountId !== null &&
          categoryId !== null &&
          textLength(publicNote) <= PUBLIC_NOTE_MAX
        ) {
          drafts.push({
            rowNumber: at,
            date: dateResult.date,
            kind: rowKind,
            amount: rowAmount,
            fundId,
            accountId,
            categoryId,
            publicNote,
          });
        }
      }

      if (problems.count > 0) {
        const suffix =
          problems.count > MAX_ROW_PROBLEMS
            ? ` (${String(MAX_ROW_PROBLEMS)} masalah pertama ditampilkan)`
            : '';
        return errorJson(
          c,
          400,
          'VALIDATION_ERROR',
          `Impor CSV dibatalkan: ditemukan ${String(problems.count)} masalah pada baris file${suffix}. Tidak ada data yang disimpan.`,
          { fieldErrors: problems.fields },
        );
      }

      const usedRegular = regularTransactionCount(envelope.dataset);
      if (usedRegular + drafts.length > REGULAR_TRANSACTION_QUOTA) {
        const remaining = Math.max(0, REGULAR_TRANSACTION_QUOTA - usedRegular);
        return errorJson(
          c,
          400,
          'LIMIT_EXCEEDED',
          `Impor ${String(drafts.length)} transaksi melebihi kuota ${String(REGULAR_TRANSACTION_QUOTA)} transaksi biasa (sisa ${String(remaining)}).`,
        );
      }

      const nowIso = new Date().toISOString();
      const auditId = newId();
      const auditCommandId = commandId ?? newId();
      const newEntries: Entry[] = drafts.map((draft) => ({
        id: newId(),
        commandId: `csv:${fingerprint}:${String(draft.rowNumber)}`,
        kind: draft.kind,
        date: draft.date,
        categoryId: draft.categoryId,
        publicNote: draft.publicNote,
        privateNote: '',
        postings: [
          {
            fundId: draft.fundId,
            accountId: draft.accountId,
            amount: draft.kind === 'expense' ? 0 - draft.amount : draft.amount,
          },
        ],
        reversalOf: null,
        replacesId: null,
        adjustmentOf: null,
        reason: null,
        createdAt: nowIso,
      }));

      const importAudit: AuditEvent = {
        id: auditId,
        at: nowIso,
        action: 'import',
        entryIds: newEntries.map((entry) => entry.id),
        reason,
        commandId: auditCommandId,
      };

      const candidateInput: Dataset = {
        ...envelope.dataset,
        entries: [...envelope.dataset.entries, ...newEntries],
        auditEvents: [...envelope.dataset.auditEvents, importAudit],
      };

      const { dataset: validatedDataset, issues } = collectDatasetIssues(candidateInput);
      if (validatedDataset === null || issues.length > 0) {
        const mappedFields = mapCandidateIssuesToFields(
          issues,
          envelope.dataset.entries.length,
          drafts,
        );
        const firstMsg = Object.values(mappedFields)[0] ?? 'Data hasil impor tidak valid.';
        return errorJson(
          c,
          400,
          'VALIDATION_ERROR',
          `Impor CSV dibatalkan seluruhnya: ${firstMsg}`,
          { fieldErrors: mappedFields },
        );
      }

      const byteBudget = checkCandidateBytes(validatedDataset, 'intake');
      if (!byteBudget.ok) {
        return domainErrorResponse(c, byteBudget.error);
      }

      const warnings = computeSimilarityWarnings(envelope.dataset, drafts);

      if (mode === 'preview') {
        return okJson(
          c,
          {
            addedCount: newEntries.length,
            revision: envelope.masjid.ledgerRevision,
            warnings,
            preset: cols.amountMode === 'generic_single' ? null : (presetMatch?.preset ?? null),
            delimiter,
            sourceSha256: srcHex,
          },
          200,
        );
      }

      const baseRevision = expectedRevision ?? envelope.masjid.ledgerRevision;
      const nextRevision = baseRevision + 1;
      const statements: D1PreparedStatement[] = [
        c.env.DB.prepare(
          `UPDATE masjids
           SET ledger_revision = ledger_revision + 1
           WHERE id = ?
             AND ledger_revision = ?
             AND NOT EXISTS (
               SELECT 1 FROM audit_events WHERE masjid_id = ? AND command_id = ?
             )
             AND NOT EXISTS (
               SELECT 1 FROM audit_events WHERE masjid_id = ? AND revision_after = ?
             )`,
        ).bind(
          masjidId,
          baseRevision,
          masjidId,
          auditCommandId,
          masjidId,
          nextRevision,
        ),
        c.env.DB.prepare(
          `INSERT INTO audit_events (
             id, masjid_id, actor_user_id, module, action, entity_ids_json,
             reason, command_id, revision_after, created_at
           )
           SELECT ?, ?, ?, 'ledger', 'import', ?, ?, ?, ?, ?
           WHERE EXISTS (
             SELECT 1 FROM masjids WHERE id = ? AND ledger_revision = ?
           )
             AND NOT EXISTS (
               SELECT 1 FROM audit_events WHERE masjid_id = ? AND revision_after = ?
             )
             AND NOT EXISTS (
               SELECT 1 FROM audit_events WHERE masjid_id = ? AND command_id = ?
             )`,
        ).bind(
          auditId,
          masjidId,
          actorUserId,
          JSON.stringify(newEntries.map((entry) => entry.id)),
          reason,
          auditCommandId,
          nextRevision,
          nowIso,
          masjidId,
          nextRevision,
          masjidId,
          nextRevision,
          masjidId,
          auditCommandId,
        ),
      ];

      for (const entry of newEntries) {
        statements.push(
          c.env.DB.prepare(
            `INSERT INTO entries (
               id, masjid_id, command_id, kind, date, category_id, public_note, private_note,
               reversal_of, replaces_id, adjustment_of, reason, donor_name,
               created_by_user_id, created_at
             )
             SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
             WHERE EXISTS (
               SELECT 1 FROM audit_events WHERE id = ? AND masjid_id = ?
             )`,
          ).bind(
            entry.id,
            masjidId,
            entry.commandId,
            entry.kind,
            entry.date,
            entry.categoryId,
            entry.publicNote,
            entry.privateNote,
            entry.reversalOf,
            entry.replacesId,
            entry.adjustmentOf,
            entry.reason,
            '',
            actorUserId,
            entry.createdAt,
            auditId,
            masjidId,
          ),
        );
        for (const posting of entry.postings) {
          statements.push(
            c.env.DB.prepare(
              `INSERT INTO postings (id, masjid_id, entry_id, fund_id, account_id, amount)
               SELECT ?, ?, ?, ?, ?, ?
               WHERE EXISTS (
                 SELECT 1 FROM audit_events WHERE id = ? AND masjid_id = ?
               )`,
            ).bind(
              newId(),
              masjidId,
              entry.id,
              posting.fundId,
              posting.accountId,
              posting.amount,
              auditId,
              masjidId,
            ),
          );
        }
      }

      let batchFailed = false;
      let uniqueErr = false;
      try {
        const results = await c.env.DB.batch(statements);
        const revRes = results[0];
        const auditRes = results[1];
        if (
          revRes === undefined ||
          auditRes === undefined ||
          revRes.meta.changes !== 1 ||
          auditRes.meta.changes !== 1
        ) {
          batchFailed = true;
        }
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          batchFailed = true;
          uniqueErr = true;
        } else {
          throw err;
        }
      }

      if (batchFailed) {
        const fresh = await loadMasjidDataset(c.env.DB, masjidId);
        if (fresh === null) {
          return errorJson(c, 404, 'NOT_FOUND', 'Masjid tidak ditemukan.');
        }
        const recheck = checkCsvIdempotency(fresh);
        if (recheck.status === 'match') {
          return okJson(c, recheck.data, 200);
        }
        if (recheck.status === 'conflict') {
          return errorJson(
            c,
            409,
            'DUPLICATE_COMMAND',
            'Command ID sudah dipakai dengan isi impor berbeda.',
            { fieldErrors: { commandId: 'Command ID sudah dipakai.' } },
          );
        }
        const dupAfter = findPriorImportAudit(fresh, fingerprint, srcHex);
        if (dupAfter !== null) {
          return errorJson(
            c,
            409,
            'DUPLICATE_IMPORT',
            `File CSV ini sudah pernah diimpor (${String(dupAfter.entryCount)} transaksi). Tidak ada data yang ditambahkan.`,
            { fieldErrors: { csvText: 'Sumber CSV sudah pernah diimpor.' } },
          );
        }
        if (uniqueErr) {
          return errorJson(
            c,
            409,
            'CONFLICT',
            'Terjadi bentrok data saat menyimpan impor CSV. Muat ulang data terbaru.',
          );
        }
        return errorJson(
          c,
          409,
          'STALE_REVISION',
          'Data kas telah diubah oleh pengurus lain. Muat ulang data terbaru sebelum mengimpor.',
          { currentRevision: fresh.masjid.ledgerRevision },
        );
      }

      const response: ImportResultDto = {
        addedCount: newEntries.length,
        revision: nextRevision,
        warnings,
      };
      return okJson(c, response, 201);
    },
  );

  routes.post(
    '/:id/import/v1-json',
    requireUser,
    requireMasjidRole('import:write'),
    async (c) => {
      if (c.get('currency') !== 'IDR') {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Cadangan lama hanya berlaku untuk buku IDR.');
      }
      const rawBody = await readJsonObjectWithinLimit(c, CSV_MAX_BYTES);
      if (!rawBody.ok) {
        if (rawBody.reason === 'too_large') {
          return errorJson(
            c,
            413,
            'PAYLOAD_TOO_LARGE',
            'Ukuran file cadangan v0.1.0 melebihi batas maksimal 5 MiB.',
          );
        }
        return errorJson(
          c,
          400,
          'INVALID_BACKUP',
          'Isi permintaan bukan JSON cadangan yang valid.',
          { fieldErrors: { file: 'Bukan JSON yang valid.' } },
        );
      }

      const body = rawBody.value;
      const metaErrors: Record<string, string> = {};

      let expectedRevision: number | undefined;
      if (body['expectedRevision'] !== undefined) {
        const rev = body['expectedRevision'];
        if (typeof rev !== 'number' || !Number.isSafeInteger(rev) || rev < 0) {
          metaErrors['expectedRevision'] = 'expectedRevision wajib bilangan bulat minimal 0.';
        } else {
          expectedRevision = rev;
        }
      }

      const commandId = parseOptionalUuidField(body['commandId'], 'commandId', metaErrors);
      if (Object.keys(metaErrors).length > 0) {
        return errorJson(c, 400, 'VALIDATION_ERROR', 'Parameter migrasi tidak valid.', {
          fieldErrors: metaErrors,
        });
      }

      let rawEnvelope: unknown = body;
      if (Object.hasOwn(body, 'backupText')) {
        if (typeof body['backupText'] !== 'string') {
          return errorJson(c, 400, 'INVALID_BACKUP', 'Teks cadangan (backupText) wajib string JSON.', {
            fieldErrors: { backupText: 'backupText harus berupa teks JSON.' },
          });
        }
        if (utf8ByteLength(body['backupText']) > CSV_MAX_BYTES) {
          return errorJson(
            c,
            413,
            'PAYLOAD_TOO_LARGE',
            'Ukuran file cadangan v0.1.0 melebihi batas maksimal 5 MiB.',
          );
        }
        try {
          rawEnvelope = JSON.parse(body['backupText']);
        } catch {
          return errorJson(c, 400, 'INVALID_BACKUP', 'File JSON cadangan tidak utuh atau rusak.', {
            fieldErrors: { backupText: 'Bukan JSON yang valid.' },
          });
        }
      } else if (Object.hasOwn(body, 'backup')) {
        rawEnvelope = body['backup'];
      } else if (Object.hasOwn(body, 'envelope')) {
        rawEnvelope = body['envelope'];
      } else if (
        Object.hasOwn(body, 'expectedRevision') ||
        Object.hasOwn(body, 'commandId')
      ) {
        const stripped: Record<string, unknown> = {};
        for (const [key, val] of Object.entries(body)) {
          if (key !== 'expectedRevision' && key !== 'commandId') {
            stripped[key] = val;
          }
        }
        rawEnvelope = stripped;
      }

      const validatedEnvelope = validateBackupEnvelopeStrict(rawEnvelope);
      if (!validatedEnvelope.ok) {
        return errorJson(c, 400, validatedEnvelope.code, validatedEnvelope.message, {
          fieldErrors: validatedEnvelope.fieldErrors,
        });
      }

      const backup = validatedEnvelope.envelope;
      const dataset = backup.dataset;
      if (dataset.book.currency !== 'IDR') {
        return errorJson(c, 400, 'INVALID_BACKUP', 'Cadangan lama harus menggunakan IDR.');
      }
      const datasetSha = validatedEnvelope.sha256 ?? sha256Hex(canonicalJson(dataset));
      const migrationReason = `Migrasi cadangan v0.1.0 (${backup.exportedAt}, sha256:${datasetSha})`;

      const masjidId = c.get('masjidId');
      const actorUserId = c.get('user').id;
      const envelope = await loadMasjidDataset(c.env.DB, masjidId);
      if (envelope === null) {
        return errorJson(c, 404, 'NOT_FOUND', 'Masjid tidak ditemukan.');
      }

      const checkV1Idempotency = (
        env: MasjidDatasetEnvelope,
      ): { status: 'new' | 'conflict' } | { status: 'match'; data: ImportResultDto } => {
        if (commandId === undefined) return { status: 'new' };
        const existingAudit = env.auditEvents.find((event) => event.commandId === commandId);
        if (existingAudit === undefined) {
          return env.entries.some((entry) => entry.commandId === commandId)
            ? { status: 'conflict' }
            : { status: 'new' };
        }
        if (existingAudit.action !== 'restore' || existingAudit.reason !== migrationReason) {
          return { status: 'conflict' };
        }
        return {
          status: 'match',
          data: {
            addedCount: dataset.entries.length,
            revision: existingAudit.revisionAfter ?? env.masjid.ledgerRevision,
            warnings: [],
          },
        };
      };

      if (commandId !== undefined) {
        const idempotent = checkV1Idempotency(envelope);
        if (idempotent.status === 'match') {
          return okJson(c, idempotent.data, 200);
        }
        if (idempotent.status === 'conflict') {
          return errorJson(
            c,
            409,
            'DUPLICATE_COMMAND',
            'Command ID sudah dipakai dengan isi migrasi berbeda.',
            { fieldErrors: { commandId: 'Command ID sudah dipakai.' } },
          );
        }
        if (
          dataset.entries.some((entry) => entry.commandId === commandId) ||
          dataset.auditEvents.some((event) => event.commandId === commandId)
        ) {
          return errorJson(
            c,
            409,
            'DUPLICATE_COMMAND',
            'Command ID sudah tercatat di dalam file cadangan yang diimpor.',
            { fieldErrors: { commandId: 'Command ID bentrok dengan data cadangan.' } },
          );
        }
      }

      const targetCountRow = await c.env.DB.prepare(
        'SELECT COUNT(*) AS count FROM fund_targets WHERE masjid_id = ?',
      )
        .bind(masjidId)
        .first<{ count: number }>();
      const targetCount = targetCountRow?.count ?? 0;

      if (envelope.entries.length > 0 || targetCount > 0) {
        return errorJson(
          c,
          409,
          'MASJID_NOT_EMPTY',
          'Masjid sudah memiliki transaksi kas atau target dana. Migrasi cadangan v0.1.0 hanya dapat dijalankan pada masjid yang masih kosong.',
        );
      }

      if (expectedRevision !== undefined && expectedRevision !== envelope.masjid.ledgerRevision) {
        return errorJson(
          c,
          409,
          'STALE_REVISION',
          'Data masjid telah diubah oleh pengurus lain. Muat ulang data terbaru sebelum migrasi.',
          { currentRevision: envelope.masjid.ledgerRevision },
        );
      }

      // Remap all entity IDs consistently per masjid to guarantee global SQLite PK isolation.
      const fundIdMap = new Map<string, string>();
      const accountIdMap = new Map<string, string>();
      const categoryIdMap = new Map<string, string>();
      const entryIdMap = new Map<string, string>();

      for (const fund of dataset.funds) {
        fundIdMap.set(fund.id, newId());
      }
      for (const account of dataset.accounts) {
        accountIdMap.set(account.id, newId());
      }
      for (const category of dataset.categories) {
        categoryIdMap.set(category.id, newId());
      }
      for (const entry of dataset.entries) {
        entryIdMap.set(entry.id, newId());
      }

      const orderedEntries = orderEntriesParentsFirst(dataset.entries);
      const nowIso = new Date().toISOString();
      const migrationAuditId = newId();
      const migrationCommandId = commandId ?? newId();
      const baseRevision = expectedRevision ?? envelope.masjid.ledgerRevision;
      const nextRevision = baseRevision + 1;

      const statements: D1PreparedStatement[] = [
        c.env.DB.prepare(
          `UPDATE masjids
           SET ledger_revision = ledger_revision + 1,
               start_date = ?,
               time_zone = ?
           WHERE id = ?
             AND ledger_revision = ?
             AND NOT EXISTS (SELECT 1 FROM entries WHERE masjid_id = ?)
             AND NOT EXISTS (SELECT 1 FROM fund_targets WHERE masjid_id = ?)
             AND NOT EXISTS (SELECT 1 FROM audit_events WHERE masjid_id = ? AND command_id = ?)
             AND NOT EXISTS (SELECT 1 FROM audit_events WHERE masjid_id = ? AND revision_after = ?)`,
        ).bind(
          dataset.book.startDate,
          dataset.book.timeZone,
          masjidId,
          baseRevision,
          masjidId,
          masjidId,
          masjidId,
          migrationCommandId,
          masjidId,
          nextRevision,
        ),
        c.env.DB.prepare(
          `INSERT INTO audit_events (
             id, masjid_id, actor_user_id, module, action, entity_ids_json,
             reason, command_id, revision_after, created_at
           )
           SELECT ?, ?, ?, 'ledger', 'restore', '[]', ?, ?, ?, ?
           WHERE EXISTS (
             SELECT 1 FROM masjids WHERE id = ? AND ledger_revision = ?
           )
             AND NOT EXISTS (
               SELECT 1 FROM audit_events WHERE masjid_id = ? AND revision_after = ?
             )
             AND NOT EXISTS (
               SELECT 1 FROM audit_events WHERE masjid_id = ? AND command_id = ?
             )`,
        ).bind(
          migrationAuditId,
          masjidId,
          actorUserId,
          migrationReason,
          migrationCommandId,
          nextRevision,
          nowIso,
          masjidId,
          nextRevision,
          masjidId,
          nextRevision,
          masjidId,
          migrationCommandId,
        ),
        c.env.DB.prepare(
          `DELETE FROM categories
           WHERE masjid_id = ?
             AND EXISTS (SELECT 1 FROM audit_events WHERE id = ? AND masjid_id = ?)`,
        ).bind(masjidId, migrationAuditId, masjidId),
        c.env.DB.prepare(
          `DELETE FROM accounts
           WHERE masjid_id = ?
             AND EXISTS (SELECT 1 FROM audit_events WHERE id = ? AND masjid_id = ?)`,
        ).bind(masjidId, migrationAuditId, masjidId),
        c.env.DB.prepare(
          `DELETE FROM funds
           WHERE masjid_id = ?
             AND EXISTS (SELECT 1 FROM audit_events WHERE id = ? AND masjid_id = ?)`,
        ).bind(masjidId, migrationAuditId, masjidId),
      ];

      dataset.funds.forEach((fund, index) => {
        const mappedId = fundIdMap.get(fund.id);
        if (mappedId === undefined) return;
        statements.push(
          c.env.DB.prepare(
            `INSERT INTO funds (id, masjid_id, name, is_restricted, archived, sort_order)
             SELECT ?, ?, ?, 0, ?, ?
             WHERE EXISTS (SELECT 1 FROM audit_events WHERE id = ? AND masjid_id = ?)`,
          ).bind(
            mappedId,
            masjidId,
            fund.name,
            fund.archived ? 1 : 0,
            index + 1,
            migrationAuditId,
            masjidId,
          ),
        );
      });

      dataset.accounts.forEach((account, index) => {
        const mappedId = accountIdMap.get(account.id);
        if (mappedId === undefined) return;
        statements.push(
          c.env.DB.prepare(
            `INSERT INTO accounts (id, masjid_id, name, archived, sort_order)
             SELECT ?, ?, ?, ?, ?
             WHERE EXISTS (SELECT 1 FROM audit_events WHERE id = ? AND masjid_id = ?)`,
          ).bind(
            mappedId,
            masjidId,
            account.name,
            account.archived ? 1 : 0,
            index + 1,
            migrationAuditId,
            masjidId,
          ),
        );
      });

      dataset.categories.forEach((category: Category, index) => {
        const mappedId = categoryIdMap.get(category.id);
        if (mappedId === undefined) return;
        const defaultColor = category.kind === 'income' ? 'emerald' : 'amber';
        statements.push(
          c.env.DB.prepare(
            `INSERT INTO categories (id, masjid_id, name, kind, icon, color, archived, sort_order)
             SELECT ?, ?, ?, ?, 'tag', ?, ?, ?
             WHERE EXISTS (SELECT 1 FROM audit_events WHERE id = ? AND masjid_id = ?)`,
          ).bind(
            mappedId,
            masjidId,
            category.name,
            category.kind,
            defaultColor,
            category.archived ? 1 : 0,
            index + 1,
            migrationAuditId,
            masjidId,
          ),
        );
      });

      for (const entry of orderedEntries) {
        const mappedEntryId = entryIdMap.get(entry.id);
        if (mappedEntryId === undefined) continue;
        const mappedCategoryId =
          entry.categoryId === null ? null : (categoryIdMap.get(entry.categoryId) ?? null);
        const mappedReversalOf =
          entry.reversalOf === null ? null : (entryIdMap.get(entry.reversalOf) ?? null);
        const mappedReplacesId =
          entry.replacesId === null ? null : (entryIdMap.get(entry.replacesId) ?? null);
        const mappedAdjustmentOf =
          entry.adjustmentOf === null ? null : (entryIdMap.get(entry.adjustmentOf) ?? null);

        statements.push(
          c.env.DB.prepare(
            `INSERT INTO entries (
               id, masjid_id, command_id, kind, date, category_id, public_note, private_note,
               reversal_of, replaces_id, adjustment_of, reason, donor_name,
               created_by_user_id, created_at
             )
             SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?
             WHERE EXISTS (SELECT 1 FROM audit_events WHERE id = ? AND masjid_id = ?)`,
          ).bind(
            mappedEntryId,
            masjidId,
            entry.commandId,
            entry.kind,
            entry.date,
            mappedCategoryId,
            entry.publicNote,
            entry.privateNote,
            mappedReversalOf,
            mappedReplacesId,
            mappedAdjustmentOf,
            entry.reason,
            actorUserId,
            entry.createdAt,
            migrationAuditId,
            masjidId,
          ),
        );

        for (const posting of entry.postings) {
          const mappedFundId = fundIdMap.get(posting.fundId);
          const mappedAccountId = accountIdMap.get(posting.accountId);
          if (mappedFundId === undefined || mappedAccountId === undefined) continue;
          statements.push(
            c.env.DB.prepare(
              `INSERT INTO postings (id, masjid_id, entry_id, fund_id, account_id, amount)
               SELECT ?, ?, ?, ?, ?, ?
               WHERE EXISTS (SELECT 1 FROM audit_events WHERE id = ? AND masjid_id = ?)`,
            ).bind(
              newId(),
              masjidId,
              mappedEntryId,
              mappedFundId,
              mappedAccountId,
              posting.amount,
              migrationAuditId,
              masjidId,
            ),
          );
        }
      }

      for (const histEvent of dataset.auditEvents) {
        const mappedEntityIds = histEvent.entryIds.map((eid) => entryIdMap.get(eid) ?? eid);
        statements.push(
          c.env.DB.prepare(
            `INSERT INTO audit_events (
               id, masjid_id, actor_user_id, module, action, entity_ids_json,
               reason, command_id, revision_after, created_at
             )
             SELECT ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?
             WHERE EXISTS (SELECT 1 FROM audit_events WHERE id = ? AND masjid_id = ?)`,
          ).bind(
            newId(),
            masjidId,
            actorUserId,
            auditModuleForAction(histEvent.action),
            histEvent.action,
            JSON.stringify(mappedEntityIds),
            histEvent.reason,
            histEvent.commandId,
            histEvent.at,
            migrationAuditId,
            masjidId,
          ),
        );
      }

      let batchFailed = false;
      let uniqueErr = false;
      try {
        const results = await c.env.DB.batch(statements);
        const revRes = results[0];
        const auditRes = results[1];
        if (
          revRes === undefined ||
          auditRes === undefined ||
          revRes.meta.changes !== 1 ||
          auditRes.meta.changes !== 1
        ) {
          batchFailed = true;
        }
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          batchFailed = true;
          uniqueErr = true;
        } else {
          throw err;
        }
      }

      if (batchFailed) {
        const fresh = await loadMasjidDataset(c.env.DB, masjidId);
        if (fresh === null) {
          return errorJson(c, 404, 'NOT_FOUND', 'Masjid tidak ditemukan.');
        }
        const recheck = checkV1Idempotency(fresh);
        if (recheck.status === 'match') {
          return okJson(c, recheck.data, 200);
        }
        if (recheck.status === 'conflict') {
          return errorJson(
            c,
            409,
            'DUPLICATE_COMMAND',
            'Command ID sudah dipakai dengan isi migrasi berbeda.',
            { fieldErrors: { commandId: 'Command ID sudah dipakai.' } },
          );
        }
        const freshTargetCount = await c.env.DB.prepare(
          'SELECT COUNT(*) AS count FROM fund_targets WHERE masjid_id = ?',
        )
          .bind(masjidId)
          .first<{ count: number }>();
        if (fresh.entries.length > 0 || (freshTargetCount?.count ?? 0) > 0) {
          return errorJson(
            c,
            409,
            'MASJID_NOT_EMPTY',
            'Masjid sudah memiliki transaksi kas atau target dana. Migrasi cadangan v0.1.0 hanya dapat dijalankan pada masjid yang masih kosong.',
          );
        }
        if (uniqueErr) {
          return errorJson(
            c,
            409,
            'CONFLICT',
            'Terjadi bentrok data saat melakukan migrasi cadangan.',
          );
        }
        return errorJson(
          c,
          409,
          'STALE_REVISION',
          'Data masjid telah diubah oleh pengurus lain. Muat ulang data terbaru sebelum migrasi.',
          { currentRevision: fresh.masjid.ledgerRevision },
        );
      }

      const response: ImportResultDto = {
        addedCount: dataset.entries.length,
        revision: nextRevision,
        warnings: [],
      };
      return okJson(c, response, 201);
    },
  );

  routes.get(
    '/:id/export/json',
    requireUser,
    requireMasjidRole('export:read'),
    async (c) => {
      const masjidId = c.get('masjidId');
      const envelope = await loadMasjidDataset(c.env.DB, masjidId);
      if (envelope === null) {
        return errorJson(c, 404, 'NOT_FOUND', 'Masjid tidak ditemukan.');
      }

      const exportResults = await c.env.DB.batch([
        c.env.DB.prepare(
          `SELECT id, masjid_id, title, description, fund_id, category_id,
                  target_amount, start_date, end_date, is_public, status, created_at
           FROM fund_targets
           WHERE masjid_id = ?
           ORDER BY created_at ASC, rowid ASC`,
        ).bind(masjidId),
        c.env.DB.prepare(
          `SELECT id, masjid_id, friday_date, khatib, imam, muazin, bilal,
                  topic, notes, updated_by_user_id, updated_at
           FROM friday_schedules
           WHERE masjid_id = ?
           ORDER BY friday_date ASC, rowid ASC`,
        ).bind(masjidId),
        c.env.DB.prepare(
          `SELECT id, masjid_id, title, day_of_week, start_time, speaker,
                  location, is_active, notes, updated_at
           FROM regular_studies
           WHERE masjid_id = ?
           ORDER BY day_of_week ASC, start_time ASC, title ASC, rowid ASC`,
        ).bind(masjidId),
        c.env.DB.prepare(
          `SELECT id, masjid_id, title, body, starts_at, ends_at,
                  show_on_public, show_on_tv, created_by_user_id, created_at
           FROM announcements
           WHERE masjid_id = ?
           ORDER BY starts_at ASC, created_at ASC, rowid ASC`,
        ).bind(masjidId),
        c.env.DB.prepare(
          `SELECT ${INVENTORY_ITEM_COLUMNS}
           FROM inventory_items
           WHERE masjid_id = ?
           ORDER BY code ASC, rowid ASC`,
        ).bind(masjidId),
        c.env.DB.prepare(
          `SELECT ${INVENTORY_LOG_COLUMNS}
           FROM inventory_logs l
           JOIN users u ON u.id = l.actor_user_id
           WHERE l.masjid_id = ?
           ORDER BY l.created_at ASC, l.rowid ASC`,
        ).bind(masjidId),
        c.env.DB.prepare(
          `SELECT id, masjid_id, title, year, fitrah_money_per_person,
                  fitrah_rice_grams_per_person, status, created_at
           FROM zakat_periods
           WHERE masjid_id = ?
           ORDER BY year ASC, created_at ASC, rowid ASC`,
        ).bind(masjidId),
        c.env.DB.prepare(
          `SELECT id, masjid_id, period_id, command_id, date, kind, muzaki_name,
                  soul_count, money_amount, rice_grams, note, created_by_user_id, created_at
           FROM zakat_receipts
           WHERE masjid_id = ?
           ORDER BY date ASC, created_at ASC, rowid ASC`,
        ).bind(masjidId),
        c.env.DB.prepare(
          `SELECT id, masjid_id, period_id, name, asnaf, area, priority_note, created_at
           FROM zakat_mustahiks
           WHERE masjid_id = ?
           ORDER BY created_at ASC, rowid ASC`,
        ).bind(masjidId),
        c.env.DB.prepare(
          `SELECT id, masjid_id, period_id, mustahik_id, date, money_amount,
                  rice_grams, status, distributed_at, actor_user_id
           FROM zakat_distributions
           WHERE masjid_id = ?
           ORDER BY date ASC, rowid ASC`,
        ).bind(masjidId),
        c.env.DB.prepare(
          `SELECT id, masjid_id, title, year, status, created_at
           FROM qurban_periods
           WHERE masjid_id = ?
           ORDER BY year ASC, created_at ASC, rowid ASC`,
        ).bind(masjidId),
        c.env.DB.prepare(
          `SELECT id, masjid_id, period_id, code, species, max_shares,
                  price_per_share, status, notes
           FROM qurban_animals
           WHERE masjid_id = ?
           ORDER BY code ASC, rowid ASC`,
        ).bind(masjidId),
        c.env.DB.prepare(
          `SELECT id, masjid_id, animal_id, participant_name, on_behalf_of,
                  paid_amount, payment_status, created_at
           FROM qurban_participants
           WHERE masjid_id = ?
           ORDER BY created_at ASC, rowid ASC`,
        ).bind(masjidId),
        c.env.DB.prepare(
          `SELECT id, masjid_id, period_id, recipient_group, packet_count, distributed_at, note
           FROM qurban_distributions
           WHERE masjid_id = ?
           ORDER BY distributed_at ASC, rowid ASC`,
        ).bind(masjidId),
        c.env.DB.prepare(
          `SELECT ${TV_SETTINGS_COLUMNS}
           FROM tv_settings
           WHERE masjid_id = ?`,
        ).bind(masjidId),
      ]);

      const targetRows = (exportResults[0]?.results ?? []) as TargetRow[];
      const fridayRows = (exportResults[1]?.results ?? []) as FridayScheduleExportRow[];
      const studyRows = (exportResults[2]?.results ?? []) as RegularStudyExportRow[];
      const announcementRows = (exportResults[3]?.results ?? []) as AnnouncementExportRow[];
      const inventoryItemRows = (exportResults[4]?.results ?? []) as InventoryItemRow[];
      const inventoryLogRows = (exportResults[5]?.results ?? []) as InventoryLogRow[];
      const zakatPeriodRows = (exportResults[6]?.results ?? []) as ZakatPeriodExportRow[];
      const zakatReceiptRows = (exportResults[7]?.results ?? []) as ZakatReceiptExportRow[];
      const zakatMustahikRows = (exportResults[8]?.results ?? []) as ZakatMustahikExportRow[];
      const zakatDistRows = (exportResults[9]?.results ?? []) as ZakatDistributionExportRow[];
      const qurbanPeriodRows = (exportResults[10]?.results ?? []) as QurbanPeriodExportRow[];
      const qurbanAnimalRows = (exportResults[11]?.results ?? []) as QurbanAnimalExportRow[];
      const qurbanParticipantRows = (exportResults[12]?.results ??
        []) as QurbanParticipantExportRow[];
      const qurbanDistRows = (exportResults[13]?.results ?? []) as QurbanDistributionExportRow[];
      const tvSettingsRow = (exportResults[14]?.results[0] as TvSettingsRow | undefined) ?? null;

      const targets: Omit<TargetDto, 'progress'>[] = targetRows.map((row) => ({
        id: row.id,
        masjidId: row.masjid_id,
        title: row.title,
        description: row.description,
        fundId: row.fund_id,
        categoryId: row.category_id,
        targetAmount: row.target_amount,
        startDate: row.start_date,
        endDate: row.end_date,
        isPublic: row.is_public === 1,
        status: row.status,
        createdAt: row.created_at,
      }));

      const fridaySchedules: FridayScheduleDto[] = fridayRows.map((row) => ({
        id: row.id,
        masjidId: row.masjid_id,
        fridayDate: row.friday_date,
        khatib: row.khatib,
        imam: row.imam,
        muazin: row.muazin,
        bilal: row.bilal,
        topic: row.topic,
        notes: row.notes,
        updatedByUserId: row.updated_by_user_id,
        updatedAt: row.updated_at,
      }));

      const regularStudies: RegularStudyDto[] = studyRows.map((row) => ({
        id: row.id,
        masjidId: row.masjid_id,
        title: row.title,
        dayOfWeek: row.day_of_week,
        startTime: row.start_time,
        speaker: row.speaker,
        location: row.location,
        isActive: row.is_active === 1,
        notes: row.notes,
        updatedAt: row.updated_at,
      }));

      const announcements: AnnouncementDto[] = announcementRows.map((row) => ({
        id: row.id,
        masjidId: row.masjid_id,
        title: row.title,
        body: row.body,
        startsAt: row.starts_at,
        endsAt: row.ends_at,
        showOnPublic: row.show_on_public === 1,
        showOnTv: row.show_on_tv === 1,
        createdByUserId: row.created_by_user_id,
        createdAt: row.created_at,
      }));

      const zakatPeriods: ZakatPeriodDto[] = zakatPeriodRows.map((row) => ({
        id: row.id,
        masjidId: row.masjid_id,
        title: row.title,
        year: row.year,
        fitrahMoneyPerPerson: row.fitrah_money_per_person,
        fitrahRiceGramsPerPerson: row.fitrah_rice_grams_per_person,
        status: row.status,
        createdAt: row.created_at,
      }));

      const zakatReceipts: ZakatReceiptDto[] = zakatReceiptRows.map((row) => ({
        id: row.id,
        masjidId: row.masjid_id,
        periodId: row.period_id,
        commandId: row.command_id,
        date: row.date,
        kind: row.kind,
        muzakiName: row.muzaki_name,
        soulCount: row.soul_count,
        moneyAmount: row.money_amount,
        riceGrams: row.rice_grams,
        note: row.note,
        createdByUserId: row.created_by_user_id,
        createdAt: row.created_at,
      }));

      const zakatMustahiks: ZakatMustahikDto[] = zakatMustahikRows.map((row) => ({
        id: row.id,
        masjidId: row.masjid_id,
        periodId: row.period_id,
        name: row.name,
        asnaf: row.asnaf,
        area: row.area,
        priorityNote: row.priority_note,
        createdAt: row.created_at,
      }));

      const zakatDistributions: ZakatDistributionDto[] = zakatDistRows.map((row) => ({
        id: row.id,
        masjidId: row.masjid_id,
        periodId: row.period_id,
        mustahikId: row.mustahik_id,
        date: row.date,
        moneyAmount: row.money_amount,
        riceGrams: row.rice_grams,
        status: row.status,
        distributedAt: row.distributed_at,
        actorUserId: row.actor_user_id,
      }));

      const qurbanPeriods: QurbanPeriodDto[] = qurbanPeriodRows.map((row) => ({
        id: row.id,
        masjidId: row.masjid_id,
        title: row.title,
        year: row.year,
        status: row.status,
        createdAt: row.created_at,
      }));

      const qurbanAnimals: QurbanAnimalDto[] = qurbanAnimalRows.map((row) => ({
        id: row.id,
        masjidId: row.masjid_id,
        periodId: row.period_id,
        code: row.code,
        species: row.species,
        maxShares: row.max_shares,
        pricePerShare: row.price_per_share,
        status: row.status,
        notes: row.notes,
      }));

      const qurbanParticipants: QurbanParticipantDto[] = qurbanParticipantRows.map((row) => ({
        id: row.id,
        masjidId: row.masjid_id,
        animalId: row.animal_id,
        participantName: row.participant_name,
        onBehalfOf: row.on_behalf_of,
        paidAmount: row.paid_amount,
        paymentStatus: row.payment_status,
        createdAt: row.created_at,
      }));

      const qurbanDistributions: QurbanDistributionDto[] = qurbanDistRows.map((row) => ({
        id: row.id,
        masjidId: row.masjid_id,
        periodId: row.period_id,
        recipientGroup: row.recipient_group,
        packetCount: row.packet_count,
        distributedAt: row.distributed_at,
        note: row.note,
      }));

      const payload: MasjidExportDto = {
        format: 'masjid-lokal-cloud',
        schemaVersion: 2,
        exportedAt: new Date().toISOString(),
        masjid: envelope.masjid,
        funds: envelope.funds,
        accounts: envelope.accounts,
        categories: envelope.categories,
        entries: envelope.entries,
        targets,
        auditEvents: envelope.auditEvents,
        fridaySchedules,
        regularStudies,
        announcements,
        inventoryItems: inventoryItemRows.map(toInventoryItemDto),
        inventoryLogs: inventoryLogRows.map(toInventoryLogDto),
        zakatPeriods,
        zakatReceipts,
        zakatMustahiks,
        zakatDistributions,
        qurbanPeriods,
        qurbanAnimals,
        qurbanParticipants,
        qurbanDistributions,
        tvSettings: tvSettingsRow === null ? null : toTvSettingsDto(tvSettingsRow),
      };

      return okJson(c, payload, 200);
    },
  );

  return routes;
}
