import { checkCandidateBytes, regularTransactionCount, utf8ByteLength } from '../../domain/capacity';
import { auditFor } from '../../domain/command-support';
import { sha256Hex } from '../../domain/digest';
import { fail, ok, type Issue, type Result } from '../../domain/errors';
import { CSV_MAX_BYTES, PUBLIC_NOTE_MAX, REGULAR_TRANSACTION_QUOTA } from '../../domain/limits';
import type { AuditEvent, Category, Dataset, Entry, Id, LocalDate } from '../../domain/model';
import { parseRupiah } from '../../domain/money';
import { collectDatasetIssues, isLocalDate, textLength } from '../../domain/validate';
import type { Repository } from '../../storage/repository';
import { formatDate, formatRupiah } from '../../ui/format';
import { datasetDigest } from '../status/backup-identity';
import { canonicalSource, parseCsvTable, type CsvRow } from './csv-parser';
import {
  mappingColumns, mappingJson, matchMaster, type ImportMapping, type MappingField, type MasterChoices,
  type MasterKind,
} from './mapping';

// CSV import preview and commit (FR-07, TECH_SPEC §2.1, §3.1, §4, §5.1;
// USER_FLOW FLOW-05; BL-07).
//
// parseImport: size cap (5 MiB) before parsing → duplicate-batch check by
// fingerprint → strict CSV parse → explicit column mapping → every row
// validated (canonical date, rupiah grammar, income/expense only, existing
// active masters) → quota → candidate = data + entries + one `import` audit
// event → full dataset validation → 18 MiB intake budget. One problem anywhere
// refuses the whole batch; the source dataset is never mutated.
//
// Identity: fingerprint = SHA-256 (bundled @noble/hashes, synchronous, no Web
// Crypto) of the canonical source (BOM removed, CRLF → LF) followed by the
// mapping JSON with sorted keys. It identifies content only; it is never
// authentication. Row command ids are `csv:<hex>:<rowNumber>`, the audit
// event's batch command id is `csv:<hex>` and its reason
// `csv-sha256:<hex>;source-sha256:<sourceHex>` (TECH_SPEC §4 v0.3), where the
// source hash covers the canonical source only. A source hash already in any
// import audit event refuses the file as a duplicate whatever the mapping or
// master choices, so a changed mapping cannot replay the same cash; a
// corrected re-import restores the "Sebelum impor CSV" snapshot first.
// Entry and audit ids are UUIDs from the UI boundary (stamp), created once
// per preview and kept with it, so a retried confirmation is idempotent.
//
// commitImport: refuses an expected revision other than the preview's base,
// recomputes the candidate digest and refuses a mismatch, then calls
// Repository.replace bound to the preview's book AND revision (never a
// reloaded revision); the repository snapshots the old book in the same
// transaction. replace adds no audit event: the import event is already in
// the candidate.

/** Ids and time for one preview, from src/app/boundary.ts. */
export interface ImportStamp { at: string; newId: () => Id }

export interface ImportContext {
  stamp: ImportStamp;
  /** Operator's master choice per source name (normalized), overriding the name match. */
  masters?: MasterChoices;
  /** Today in the book time zone (boundary); later dates get a warning, never a refusal. */
  today?: LocalDate;
}

export interface ImportPreview {
  candidate: Dataset; baseBookId: Id; baseRevision: number; candidateDigest: string;
  addedCount: number; warnings: string[];
  sourceFingerprint: string;
}

const KIND_WORDS: Record<string, 'income' | 'expense'> = {
  income: 'income', pemasukan: 'income', expense: 'expense', pengeluaran: 'expense',
};

/** Kinds the MVP never imports (TECH_SPEC §4): form or backup instead. */
const FORM_ONLY_KINDS = new Set([
  'transfer', 'opening', 'reversal', 'adjustment', 'pindah dana', 'pemindahan', 'saldo awal', 'pembalik', 'pembalikan', 'koreksi', 'penyesuaian',
]);
/** First row of the public report CSV (T05); a report export is not an import source (Ruling T07-3). */
const REPORT_BALANCE_ROW = 'balance_before_period';

const MAX_ROW_PROBLEMS = 100;

interface RowDraft {
  rowNumber: number; date: LocalDate; kind: 'income' | 'expense'; amount: number;
  fundId: Id; accountId: Id; categoryId: Id; publicNote: string;
}

/** Fingerprint of a CSV text and its mapping (TECH_SPEC §4): content identity, not authentication. */
export function importFingerprint(text: string, mapping: ImportMapping): string {
  return sha256Hex(`${canonicalSource(text)}${mappingJson(mapping)}`);
}

export function batchCommandId(fingerprint: string): string {
  return `csv:${fingerprint}`;
}

/** SHA-256 of the canonical source alone (no mapping): the same file whatever its mapping. */
export function sourceHash(text: string): string {
  return sha256Hex(canonicalSource(text));
}

export function importReason(fingerprint: string, source: string): string {
  return `csv-sha256:${fingerprint};source-sha256:${source}`;
}

const IMPORT_REASON = /^csv-sha256:([0-9a-f]{64})(?:;source-sha256:([0-9a-f]{64}))?$/;

/** Hashes recorded in an import audit reason; an older reason without the source part yields source null. */
export function parseImportReason(reason: string): { fingerprint: string; source: string | null } | null {
  const match = IMPORT_REASON.exec(reason);
  if (match === null) return null;
  return { fingerprint: match[1] ?? '', source: match[2] ?? null };
}

/** The import audit event of this file already in `data`: same source hash, or same full fingerprint. */
export function priorImport(data: Dataset, fingerprint: string, source: string): AuditEvent | undefined {
  return data.auditEvents.find((event) => {
    if (event.action !== 'import') return false;
    if (event.commandId === batchCommandId(fingerprint)) return true;
    const recorded = parseImportReason(event.reason);
    return recorded !== null && (recorded.fingerprint === fingerprint || recorded.source === source);
  });
}

/** Duplicate refusal copy with the two ways to redo an import (TECH_SPEC §4 v0.3). */
export function duplicateImportCopy(entryCount: number): string {
  return `File ini sudah pernah diimpor (${String(entryCount)} transaksi), walaupun pemetaan kolom atau pilihan nama berbeda. Tidak ada yang ditambahkan. Untuk mengimpor ulang dengan pemetaan yang diperbaiki, pulihkan dulu snapshot "Sebelum impor CSV" di Riwayat cadangan lokal; untuk membetulkan beberapa catatan saja, pakai koreksi di Ringkasan.`;
}

class RowProblems {
  readonly fields: Record<string, string> = {};
  count = 0;

  add(row: number, field: MappingField, message: string): void {
    this.count += 1;
    if (this.count <= MAX_ROW_PROBLEMS) this.fields[`rows[${String(row)}].${field}`] = `Baris ${String(row)}: ${message}`;
  }
}

function kindOf(cell: string, row: number, problems: RowProblems): 'income' | 'expense' | null {
  const word = cell.trim().toLocaleLowerCase('id-ID');
  const kind = KIND_WORDS[word];
  if (kind !== undefined) return kind;
  if (word === REPORT_BALANCE_ROW) {
    problems.add(row, 'kind', 'baris "saldo sebelum periode" dari ekspor laporan Masjid Lokal. File ekspor laporan bukan sumber impor; untuk memindahkan buku gunakan file cadangan (JSON).');
  } else if (FORM_ONLY_KINDS.has(word)) {
    problems.add(row, 'kind', `jenis "${cell.trim()}" tidak bisa diimpor dari CSV. Catat pemindahan dana, saldo awal atau koreksi lewat formulir, atau pulihkan dari file cadangan.`);
  } else if (word === '') {
    problems.add(row, 'kind', 'jenis wajib diisi: income atau expense (pemasukan/pengeluaran).');
  } else {
    problems.add(row, 'kind', `jenis "${cell.trim()}" tidak dikenal; isi income atau expense (pemasukan/pengeluaran).`);
  }
  return null;
}

function dateOf(cell: string, row: number, data: Dataset, problems: RowProblems): LocalDate | null {
  const date = cell.trim();
  if (!isLocalDate(date)) {
    problems.add(row, 'date', `tanggal "${date}" harus berformat TTTT-BB-HH yang ada di kalender, contoh 2026-10-17.`);
    return null;
  }
  if (date < data.book.startDate) {
    problems.add(row, 'date', `tanggal ${formatDate(date)} sebelum tanggal mulai buku (${formatDate(data.book.startDate)}).`);
    return null;
  }
  return date;
}

function amountOf(cell: string, row: number, problems: RowProblems): number | null {
  const parsed = parseRupiah(cell);
  if (!parsed.ok) {
    problems.add(row, 'amount', `nominal "${cell.trim()}" tidak valid. ${parsed.error.message}`);
    return null;
  }
  if (parsed.value <= 0) {
    problems.add(row, 'amount', 'nominal harus lebih dari 0.');
    return null;
  }
  return parsed.value;
}

const MASTER_LABEL: Record<MasterKind, string> = { funds: 'dana', accounts: 'akun', categories: 'kategori' };

function masterOf(data: Dataset, kind: MasterKind, field: MappingField, cell: string, row: number, context: ImportContext, problems: RowProblems): Id | null {
  const name = cell.trim();
  const label = MASTER_LABEL[kind];
  if (name === '') {
    problems.add(row, field, `${label} wajib diisi.`);
    return null;
  }
  const match = matchMaster(data, kind, name, context.masters);
  switch (match.status) {
    case 'ok':
      return match.id;
    case 'missing':
      problems.add(row, field, `${label} "${name}" tidak ditemukan di buku. Tambahkan dulu di Data → Dana, akun dan kategori, atau pilih ${label} yang dimaksud di pemetaan nama. Impor tidak membuat ${label} baru.`);
      return null;
    case 'ambiguous':
      problems.add(row, field, `nama ${label} "${name}" cocok dengan lebih dari satu ${label}. Pilih ${label} yang dimaksud di pemetaan nama.`);
      return null;
    case 'archived':
      problems.add(row, field, `${label} "${match.name}" sudah diarsipkan; tidak bisa dipakai untuk catatan baru.`);
      return null;
  }
}

function cellAt(row: CsvRow, columns: Partial<Record<MappingField, number>>, field: MappingField): string {
  const index = columns[field];
  return index === undefined ? '' : row.cells[index] ?? '';
}

function rowDraft(row: CsvRow, columns: Partial<Record<MappingField, number>>, data: Dataset, context: ImportContext, problems: RowProblems): RowDraft | null {
  const at = row.rowNumber;
  const kind = kindOf(cellAt(row, columns, 'kind'), at, problems);
  const date = dateOf(cellAt(row, columns, 'date'), at, data, problems);
  const amount = amountOf(cellAt(row, columns, 'amount'), at, problems);
  const master = (masterKind: MasterKind, field: 'fund' | 'account' | 'category') => masterOf(data, masterKind, field, cellAt(row, columns, field), at, context, problems);
  const fundId = master('funds', 'fund');
  const accountId = master('accounts', 'account');
  const categoryId = master('categories', 'category');
  const publicNote = cellAt(row, columns, 'publicNote').trim();
  let valid = true;
  if (textLength(publicNote) > PUBLIC_NOTE_MAX) {
    problems.add(at, 'publicNote', `keterangan publik ${String(textLength(publicNote))} karakter; maksimal ${String(PUBLIC_NOTE_MAX)}.`);
    valid = false;
  }
  const category = data.categories.find((item) => item.id === categoryId);
  if (kind !== null && category !== undefined && category.kind !== kind) {
    problems.add(at, 'category', `kategori "${category.name}" untuk ${kindLabel(category.kind)}, bukan ${kindLabel(kind)}.`);
    valid = false;
  }
  if (!valid || kind === null || date === null || amount === null || fundId === null || accountId === null || categoryId === null) return null;
  return { rowNumber: at, date, kind, amount, fundId, accountId, categoryId, publicNote };
}

function kindLabel(kind: Category['kind']): string {
  return kind === 'income' ? 'pemasukan' : 'pengeluaran';
}

function entryOf(draft: RowDraft, fingerprint: string, stamp: ImportStamp): Entry {
  return {
    id: stamp.newId(), commandId: `${batchCommandId(fingerprint)}:${String(draft.rowNumber)}`, kind: draft.kind, date: draft.date,
    categoryId: draft.categoryId, publicNote: draft.publicNote, privateNote: '',
    postings: [{ fundId: draft.fundId, accountId: draft.accountId, amount: draft.kind === 'expense' ? 0 - draft.amount : draft.amount }],
    reversalOf: null, replacesId: null, adjustmentOf: null, reason: null, createdAt: stamp.at,
  };
}

function similarityKey(date: LocalDate, kind: string, amount: number, fundId: Id, accountId: Id, categoryId: Id | null): string {
  return [date, kind, String(Math.abs(amount)), fundId, accountId, categoryId ?? ''].join('|');
}

function nameOf(list: readonly { id: Id; name: string }[], id: Id): string {
  return list.find((item) => item.id === id)?.name ?? '';
}

/** Similar rows (same date, kind, amount and masters) already in the book or repeated in the file; never dropped. */
function similarityWarnings(data: Dataset, drafts: readonly RowDraft[]): string[] {
  const reversed = new Set(data.entries.filter((entry) => entry.kind === 'reversal').map((entry) => entry.reversalOf));
  const existing = new Set<string>();
  for (const entry of data.entries) {
    const [posting] = entry.postings;
    if ((entry.kind !== 'income' && entry.kind !== 'expense') || reversed.has(entry.id) || posting === undefined) continue;
    existing.add(similarityKey(entry.date, entry.kind, posting.amount, posting.fundId, posting.accountId, entry.categoryId));
  }
  const inFile = new Map<string, number>();
  const warnings: string[] = [];
  for (const draft of drafts) {
    const key = similarityKey(draft.date, draft.kind, draft.amount, draft.fundId, draft.accountId, draft.categoryId);
    const what = `${formatDate(draft.date)}, ${kindLabel(draft.kind)} ${formatRupiah(draft.amount)}, ${nameOf(data.funds, draft.fundId)} · ${nameOf(data.accounts, draft.accountId)} · ${nameOf(data.categories, draft.categoryId)}`;
    if (existing.has(key)) warnings.push(`Baris ${String(draft.rowNumber)} mirip catatan yang sudah ada di buku (${what}).`);
    const earlier = inFile.get(key);
    if (earlier !== undefined) warnings.push(`Baris ${String(draft.rowNumber)} sama dengan baris ${String(earlier)} di file ini (${what}).`);
    else inFile.set(key, draft.rowNumber);
  }
  return warnings;
}

function futureWarnings(drafts: readonly RowDraft[], today: LocalDate | undefined): string[] {
  if (today === undefined) return [];
  return drafts.filter((draft) => draft.date > today)
    .map((draft) => `Baris ${String(draft.rowNumber)} bertanggal ${formatDate(draft.date)}, setelah hari ini.`);
}

/** Maps candidate-validation paths `entries[i]…` of imported entries back to CSV rows. */
function candidateIssues(issues: readonly Issue[], firstIndex: number, drafts: readonly RowDraft[]): Result<never> {
  const fields: Record<string, string> = {};
  for (const issue of issues.slice(0, MAX_ROW_PROBLEMS)) {
    const match = /^entries\[(\d+)\]/.exec(issue.path);
    const draft = match === null ? undefined : drafts[Number(match[1]) - firstIndex];
    const key = draft === undefined ? issue.path : `rows[${String(draft.rowNumber)}]`;
    fields[key] ??= draft === undefined ? issue.message : `Baris ${String(draft.rowNumber)}: ${issue.message}`;
  }
  const first = issues[0];
  const code = first?.code === 'LIMIT_EXCEEDED' ? 'LIMIT_EXCEEDED' : 'CSV_INVALID';
  const detail = Object.values(fields)[0] ?? 'Data hasil impor tidak valid.';
  return fail(code, `Impor dibatalkan seluruhnya; tidak ada transaksi yang ditambahkan. ${detail}`, fields);
}

function quotaCheck(data: Dataset, adding: number): Result<null> {
  const used = regularTransactionCount(data);
  if (used + adding <= REGULAR_TRANSACTION_QUOTA) return ok(null);
  const left = Math.max(0, REGULAR_TRANSACTION_QUOTA - used);
  return fail('LIMIT_EXCEEDED', `Impor ${String(adding)} transaksi melebihi kuota ${String(REGULAR_TRANSACTION_QUOTA)} transaksi biasa (terpakai ${String(used)}, sisa ${String(left)}), jadi tidak ada yang diimpor. Koreksi, laporan dan backup tetap tersedia; arsipkan dan buat buku baru untuk catatan baru.`);
}

export function parseImport(text: string, mapping: ImportMapping, data: Dataset, context: ImportContext): Result<ImportPreview> {
  if (utf8ByteLength(text) > CSV_MAX_BYTES) {
    return fail('LIMIT_EXCEEDED', 'File CSV lebih dari 5 MiB, jadi tidak dibaca. Pecah file menjadi beberapa bagian lalu impor satu per satu.');
  }
  const fingerprint = importFingerprint(text, mapping);
  const source = sourceHash(text);
  const prior = priorImport(data, fingerprint, source);
  if (prior !== undefined) {
    return fail('DUPLICATE_COMMAND', duplicateImportCopy(prior.entryIds.length), { fingerprint: importReason(fingerprint, source) });
  }
  const table = parseCsvTable(text, mapping.delimiter);
  if (!table.ok) return table;
  const columns = mappingColumns(mapping, table.value.header);
  if (!columns.ok) return columns;

  const problems = new RowProblems();
  const drafts: RowDraft[] = [];
  for (const row of table.value.rows) {
    const draft = rowDraft(row, columns.value, data, context, problems);
    if (draft !== null) drafts.push(draft);
  }
  if (problems.count > 0) {
    const shown = problems.count > MAX_ROW_PROBLEMS ? ` (${String(MAX_ROW_PROBLEMS)} pertama ditampilkan)` : '';
    return fail('CSV_INVALID', `Impor dibatalkan: ${String(problems.count)} masalah pada baris file${shown}. Tidak ada transaksi yang ditambahkan; perbaiki file lalu coba lagi.`, problems.fields);
  }
  const quota = quotaCheck(data, drafts.length);
  if (!quota.ok) return quota;

  const entries = drafts.map((draft) => entryOf(draft, fingerprint, context.stamp));
  const audit = auditFor('import', context.stamp.newId(), context.stamp.at, entries, importReason(fingerprint, source), batchCommandId(fingerprint));
  const { dataset, issues } = collectDatasetIssues({
    ...data, entries: [...data.entries, ...entries], auditEvents: [...data.auditEvents, audit],
  });
  if (dataset === null || issues.length > 0) return candidateIssues(issues, data.entries.length, drafts);
  const bytes = checkCandidateBytes(dataset, 'intake');
  if (!bytes.ok) return fail(bytes.error.code, `Impor dibatalkan seluruhnya. ${bytes.error.message}`);
  return ok({
    candidate: dataset, baseBookId: data.book.id, baseRevision: data.revision, candidateDigest: datasetDigest(dataset),
    addedCount: entries.length, warnings: [...similarityWarnings(data, drafts), ...futureWarnings(drafts, context.today)],
    sourceFingerprint: fingerprint,
  });
}

/** Copy of a refused commit whose candidate is not the previewed one (T06 digest pattern). */
export const IMPORT_CANDIDATE_CHANGED = 'Data impor berbeda dengan yang dipratinjau, jadi tidak disimpan. Buat pratinjau ulang dari file CSV.';

export function commitImport(repo: Repository, preview: ImportPreview, expectedRevision: number): Promise<Result<Dataset>> {
  if (expectedRevision !== preview.baseRevision) {
    return Promise.resolve(fail('STALE_REVISION', 'Buku berubah sejak pratinjau impor dibuat. Buat pratinjau ulang.'));
  }
  if (datasetDigest(preview.candidate) !== preview.candidateDigest) {
    return Promise.resolve(fail('VALIDATION_ERROR', IMPORT_CANDIDATE_CHANGED, { candidateDigest: 'Digest kandidat tidak sama dengan pratinjau.' }));
  }
  return repo.replace(preview.baseRevision, preview.candidate, { expectedBookId: preview.baseBookId, trigger: 'import' });
}

/** True when this preview's import (same fingerprint and audit id) is already in `data`: the import happened. */
export function containsImport(data: Dataset, preview: ImportPreview): boolean {
  const audit = preview.candidate.auditEvents.at(-1);
  return audit !== undefined && data.auditEvents.some((event) => event.action === 'import' && event.id === audit.id
    && event.commandId === batchCommandId(preview.sourceFingerprint));
}

