import { canonicalJson } from '../../domain/digest';
import { fail, ok, type Result } from '../../domain/errors';
import type { Category, Dataset, Id, Master } from '../../domain/model';
import type { CsvDelimiter, CsvTable } from './csv-parser';

// Column and master mapping of a CSV import (FR-07, TECH_SPEC §4, USER_FLOW
// FLOW-05). The mapping names the header column of every field explicitly;
// guesses only pre-fill the form. Fund/account/category cells are matched to
// EXISTING masters by name (case and outer spaces ignored, like master name
// uniqueness in domain/masters.ts) unless the operator chose a master for that
// source name. Nothing is ever created: an unknown, ambiguous or archived
// name refuses the batch.

export interface ImportMapping {
  delimiter: CsvDelimiter; date: string; kind: string; amount: string;
  fund: string; account: string; category: string; publicNote?: string;
}

export type RequiredField = 'date' | 'kind' | 'amount' | 'fund' | 'account' | 'category';
export type MappingField = RequiredField | 'publicNote';

export const MAPPING_FIELDS: readonly { field: MappingField; label: string; required: boolean }[] = [
  { field: 'date', label: 'Kolom tanggal', required: true },
  { field: 'kind', label: 'Kolom jenis', required: true },
  { field: 'amount', label: 'Kolom nominal', required: true },
  { field: 'fund', label: 'Kolom dana', required: true },
  { field: 'account', label: 'Kolom akun', required: true },
  { field: 'category', label: 'Kolom kategori', required: true },
  { field: 'publicNote', label: 'Kolom keterangan publik', required: false },
];

export type MasterKind = 'funds' | 'accounts' | 'categories';

/** Operator choices per source name (key = normalizeName(source)), overriding the name match. */
export type MasterChoices = Partial<Record<MasterKind, Readonly<Record<string, Id>>>>;

export const MASTER_COLUMNS: readonly { kind: MasterKind; field: 'fund' | 'account' | 'category'; label: string }[] = [
  { kind: 'funds', field: 'fund', label: 'Dana' },
  { kind: 'accounts', field: 'account', label: 'Akun' },
  { kind: 'categories', field: 'category', label: 'Kategori' },
];

/** Same normalization as master name uniqueness: outer spaces and case ignored. */
export function normalizeName(name: string): string {
  return name.trim().toLocaleLowerCase('id-ID');
}

/** The mapping as fingerprinted: sorted keys, publicNote omitted when not mapped (TECH_SPEC §4). */
export function mappingJson(mapping: ImportMapping): string {
  const { publicNote, ...required } = mapping;
  const used = publicNote === undefined || publicNote === '' ? required : { ...required, publicNote };
  return canonicalJson(used);
}

/** Header aliases that pre-fill the mapping form; the operator still sees and can change every choice. */
const ALIASES: Record<MappingField, readonly string[]> = {
  date: ['date', 'tanggal', 'tgl'],
  kind: ['kind', 'jenis', 'tipe'],
  amount: ['amount', 'nominal', 'jumlah'],
  fund: ['fund', 'dana'],
  account: ['account', 'akun'],
  category: ['category', 'kategori'],
  publicNote: ['publicnote', 'public_note', 'note', 'keterangan', 'catatan', 'uraian'],
};

/** Pre-filled mapping: a header whose name matches an alias, else '' (not chosen). */
export function guessMapping(header: readonly string[], delimiter: CsvDelimiter): ImportMapping {
  const pick = (field: MappingField) => header.find((name) => ALIASES[field].includes(normalizeName(name))) ?? '';
  const publicNote = pick('publicNote');
  const mapping: ImportMapping = {
    delimiter, date: pick('date'), kind: pick('kind'), amount: pick('amount'),
    fund: pick('fund'), account: pick('account'), category: pick('category'),
  };
  return publicNote === '' ? mapping : { ...mapping, publicNote };
}

/** The mapping with `field` set to `column`; an empty optional note column is removed, not kept as ''. */
export function withColumn(mapping: ImportMapping, field: MappingField, column: string): ImportMapping {
  if (field !== 'publicNote' || column !== '') return { ...mapping, [field]: column };
  const { delimiter, date, kind, amount, fund, account, category } = mapping;
  return { delimiter, date, kind, amount, fund, account, category };
}

/** Column index of every mapped field; refuses missing, unknown and reused columns. */
export function mappingColumns(mapping: ImportMapping, header: readonly string[]): Result<Partial<Record<MappingField, number>>> {
  const columns: Partial<Record<MappingField, number>> = {};
  const problems: Record<string, string> = {};
  const used = new Map<string, MappingField>();
  const other = mapping.delimiter === ';' ? ',' : ';';
  const hint = header.length === 1 && (header[0] ?? '').includes(other)
    ? ` Baris judul hanya terbaca satu kolom; mungkin pemisahnya "${other}". Ganti pemisah lalu coba lagi.`
    : '';
  for (const { field, label, required } of MAPPING_FIELDS) {
    const name = mapping[field] ?? '';
    if (name === '') {
      if (required) problems[`mapping.${field}`] = `${label} belum dipilih.`;
      continue;
    }
    const index = header.indexOf(name);
    if (index < 0) {
      problems[`mapping.${field}`] = `${label}: kolom "${name}" tidak ada di baris judul file.${hint}`;
      continue;
    }
    const previous = used.get(name);
    if (previous !== undefined) {
      problems[`mapping.${field}`] = `${label}: kolom "${name}" sudah dipakai untuk ${MAPPING_FIELDS.find((item) => item.field === previous)?.label.toLowerCase() ?? previous}.`;
      continue;
    }
    used.set(name, field);
    columns[field] = index;
  }
  const first = Object.values(problems)[0];
  if (first !== undefined) return fail('CSV_INVALID', `Pemetaan kolom belum benar: ${first}`, problems);
  return ok(columns);
}

/** Distinct source names per master column, in first-seen order (for the master mapping form). */
export function sourceNames(table: CsvTable, mapping: ImportMapping): Record<MasterKind, string[]> {
  const result: Record<MasterKind, string[]> = { funds: [], accounts: [], categories: [] };
  for (const { kind, field } of MASTER_COLUMNS) {
    const index = table.header.indexOf(mapping[field]);
    if (index < 0) continue;
    const seen = new Set<string>();
    for (const row of table.rows) {
      const name = (row.cells[index] ?? '').trim();
      const key = normalizeName(name);
      if (key === '' || seen.has(key)) continue;
      seen.add(key);
      result[kind].push(name);
    }
  }
  return result;
}

export type MasterMatch =
  | { status: 'ok'; id: Id }
  | { status: 'missing' } | { status: 'ambiguous' } | { status: 'archived'; name: string };

function listOf(data: Dataset, kind: MasterKind): readonly (Master | Category)[] {
  return data[kind];
}

/** The master a source name stands for: the operator's choice if any, otherwise the unique name match. */
export function matchMaster(data: Dataset, kind: MasterKind, name: string, choices: MasterChoices = {}): MasterMatch {
  const list = listOf(data, kind);
  const chosen = choices[kind]?.[normalizeName(name)];
  if (chosen !== undefined && chosen !== '') {
    const master = list.find((item) => item.id === chosen);
    if (master === undefined) return { status: 'missing' };
    return master.archived ? { status: 'archived', name: master.name } : { status: 'ok', id: master.id };
  }
  const matches = list.filter((item) => normalizeName(item.name) === normalizeName(name));
  const [only] = matches;
  if (only === undefined) return { status: 'missing' };
  if (matches.length > 1) return { status: 'ambiguous' };
  return only.archived ? { status: 'archived', name: only.name } : { status: 'ok', id: only.id };
}
