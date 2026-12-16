import type { AuditEvent, Dataset, Entry, Posting } from '../../src/domain/model';
import { validateDataset } from '../../src/domain/validate';
import { BANK_ID, BUILDING_ID, CASH_ID, DONATION_ID, MAINTENANCE_ID, OPERATIONAL_ID, makeBook, unwrap } from './book';

// T10 / NFR-01..02: the maximum book. 10.000 regular transactions (income,
// expense, transfer; the intake quota) plus 100 corrections (reversal +
// replacement, outside the quota), each with its audit event, spread over one
// year from the golden book's start (2026-10-01). Deterministic: a seeded PRNG
// produces valid, unique UUID v4 values and amounts, so the same call always
// yields the same dataset (and the same digest). Amounts stay far below the
// Rp1.000.000.000.000 cap. Notes are realistic Indonesian text, not the byte
// worst case: the 18/20 MiB byte budget is locked separately in capacity.test.ts.
// Entries are appended directly and the result is validated once, because 10.000
// postEntry calls would revalidate the whole book each time (quadratic).

export const MAXIMUM_REGULAR = 10_000;
export const MAXIMUM_CORRECTIONS = 100;
const DAYS = 365;

/** mulberry32: small deterministic PRNG, enough for fixture ids and amounts. */
function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function uuidFactory(seed: number): () => string {
  const next = prng(seed);
  const seen = new Set<string>();
  const hex = (count: number) => Array.from({ length: count }, () => Math.floor(next() * 16).toString(16)).join('');
  return () => {
    for (;;) {
      const variant = '89ab'.charAt(Math.floor(next() * 4));
      const id = `${hex(8)}-${hex(4)}-4${hex(3)}-${variant}${hex(3)}-${hex(12)}`;
      if (!seen.has(id)) {
        seen.add(id);
        return id;
      }
    }
  };
}

/** YYYY-MM-DD `days` after 2026-10-01 (UTC calendar arithmetic, fixture only). */
function dayAfterStart(days: number): string {
  return new Date(Date.UTC(2026, 9, 1 + days)).toISOString().slice(0, 10);
}

function stamp(date: string, index: number): string {
  const seconds = index % 86_400;
  const hh = String(Math.floor(seconds / 3600) % 24).padStart(2, '0');
  const mm = String(Math.floor(seconds / 60) % 60).padStart(2, '0');
  const ss = String(seconds % 60).padStart(2, '0');
  return `${date}T${hh}:${mm}:${ss}.000Z`;
}

const INCOME_NOTES = ['Kotak Jumat pekan ini', 'Infak jamaah subuh', 'Donasi hamba Allah', 'Sedekah pengajian ibu-ibu', 'Infak pembangunan tempat wudu'];
const EXPENSE_NOTES = ['Bayar listrik dan air', 'Honor marbot', 'Beli sapu, pel dan sabun', 'Servis pengeras suara', 'Konsumsi pengajian rutin'];

function base(): Omit<Entry, 'id' | 'commandId' | 'kind' | 'date' | 'postings' | 'createdAt'> {
  return { categoryId: null, publicNote: '', privateNote: '', reversalOf: null, replacesId: null, adjustmentOf: null, reason: null };
}

function regularEntry(index: number, random: () => number, uuid: () => string): Entry {
  const date = dayAfterStart(Math.floor((index * DAYS) / MAXIMUM_REGULAR));
  const fundId = index % 7 === 0 ? BUILDING_ID : OPERATIONAL_ID;
  const slot = index % 10;
  const common = { ...base(), id: uuid(), commandId: uuid(), date, createdAt: stamp(date, index) };
  if (slot === 9) {
    const amount = (1 + Math.floor(random() * 1000)) * 1000;
    return {
      ...common, kind: 'transfer', publicNote: '', reason: `Setor kas ke bank, slip ${String(index)}`,
      postings: [{ fundId, accountId: CASH_ID, amount: -amount }, { fundId, accountId: BANK_ID, amount }],
    };
  }
  const income = slot < 6;
  const amount = (1 + Math.floor(random() * (income ? 5000 : 2000))) * 1000;
  const notes = income ? INCOME_NOTES : EXPENSE_NOTES;
  return {
    ...common, kind: income ? 'income' : 'expense', categoryId: income ? DONATION_ID : MAINTENANCE_ID,
    publicNote: `${notes[index % notes.length] ?? ''} (${date})`,
    privateNote: index % 4 === 0 ? `Diterima bendahara, kuitansi KW-${String(index).padStart(5, '0')} disimpan di map arsip.` : '',
    postings: [{ fundId, accountId: index % 3 === 0 ? BANK_ID : CASH_ID, amount: income ? amount : -amount }],
  };
}

function correction(target: Entry, index: number, uuid: () => string): { entries: Entry[]; audit: AuditEvent } {
  const at = stamp(target.date, MAXIMUM_REGULAR + index);
  const reason = 'Salah ketik nominal, dicocokkan dengan kuitansi';
  const commandId = uuid();
  const reversal: Entry = {
    ...base(), id: uuid(), commandId, kind: 'reversal', date: target.date, reason, createdAt: at, reversalOf: target.id,
    postings: target.postings.map((posting): Posting => ({ ...posting, amount: 0 - posting.amount })),
  };
  const replacement: Entry = {
    ...target, id: uuid(), commandId: uuid(), replacesId: target.id, createdAt: at,
    // Income/expense only: the corrected nominal is Rp1.000 closer to zero, never zero.
    postings: target.postings.map((posting): Posting => ({ ...posting, amount: posting.amount > 0 ? posting.amount - 1000 || 500 : posting.amount + 1000 || -500 })),
  };
  return { entries: [reversal, replacement], audit: { id: reversal.id, at, action: 'correct', entryIds: [reversal.id, replacement.id], reason, commandId } };
}

/**
 * makeBook (golden masters and opening Rp1.000.000) plus 10.000 regular transactions and
 * 100 corrections, each with its audit event; validated with the production validator.
 */
export function makeMaximumBook(): Dataset {
  const book = makeBook();
  const random = prng(0x6d61736a);
  const uuid = uuidFactory(0x6c6f6b61);
  const entries: Entry[] = [];
  const audits: AuditEvent[] = [];
  for (let index = 0; index < MAXIMUM_REGULAR; index += 1) {
    const entry = regularEntry(index, random, uuid);
    entries.push(entry);
    audits.push({ id: entry.id, at: entry.createdAt, action: 'post', entryIds: [entry.id], reason: entry.reason ?? '', commandId: entry.commandId });
  }
  let made = 0;
  for (let index = 0; made < MAXIMUM_CORRECTIONS; index += 61) {
    const target = entries[index];
    if (target === undefined) throw new Error('not enough correctable entries');
    if (target.kind === 'transfer') continue;
    const fixed = correction(target, made, uuid);
    entries.push(...fixed.entries);
    audits.push(fixed.audit);
    made += 1;
  }
  return unwrap(validateDataset({ ...book, entries: [...book.entries, ...entries], auditEvents: [...book.auditEvents, ...audits] }));
}

/**
 * The maximum book minus its last `count` regular entries, the corrections that
 * targeted them and their audit events, so intake is open again.
 */
export function belowQuota(data: Dataset, count: number): Dataset {
  const regular = data.entries.filter((entry) => ['income', 'expense', 'transfer'].includes(entry.kind) && entry.replacesId === null);
  const drop = new Set(regular.slice(regular.length - count).map((entry) => entry.id));
  for (const entry of data.entries) {
    if ((entry.reversalOf !== null && drop.has(entry.reversalOf)) || (entry.replacesId !== null && drop.has(entry.replacesId))) drop.add(entry.id);
  }
  return unwrap(validateDataset({
    ...data, entries: data.entries.filter((entry) => !drop.has(entry.id)), auditEvents: data.auditEvents.filter((event) => !event.entryIds.some((id) => drop.has(id))),
  }));
}
