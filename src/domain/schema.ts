import { CURRENCIES } from './money';
import type { ErrorCode, Issue } from './errors';
import { MAX_RUPIAH, NAME_MAX, PRIVATE_NOTE_MAX, PUBLIC_NOTE_MAX, REASON_MAX } from './limits';
import type {
  AuditAction, AuditEvent, Book, Category, Dataset, Entry, EntryKind, Master, Posting, TimeZone,
} from './model';
import { isCommandId, isLocalDate, isUtcTimestamp, isUuidV4, textLength } from './primitives';

// Strict shape parser (TECH_SPEC §4): exact keys, exact primitive types, no
// coercion. Builds fresh objects, so a parsed Dataset never aliases its input.

type Obj = Record<string, unknown>;

type Options<T> = readonly [T, ...T[]];

const TIME_ZONES: Options<TimeZone> = ['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'];
const ENTRY_KINDS: Options<EntryKind> = ['opening', 'income', 'expense', 'transfer', 'reversal', 'adjustment'];
const AUDIT_ACTIONS: Options<AuditAction> = [
  'create_book', 'post', 'correct', 'import', 'restore', 'add_master', 'archive_master', 'adjust_opening', 'restore_snapshot',
];
const DATASET_KEYS = ['book', 'revision', 'funds', 'accounts', 'categories', 'entries', 'auditEvents'] as const;
const BOOK_KEYS = ['id', 'name', 'startDate', 'timeZone', 'currency', 'createdAt'] as const;
const MASTER_KEYS = ['id', 'name', 'archived'] as const;
const CATEGORY_KEYS = ['id', 'name', 'archived', 'kind'] as const;
const POSTING_KEYS = ['fundId', 'accountId', 'amount'] as const;
const ENTRY_KEYS = [
  'id', 'commandId', 'kind', 'date', 'categoryId', 'publicNote', 'privateNote', 'postings',
  'reversalOf', 'replacesId', 'adjustmentOf', 'reason', 'createdAt',
] as const;
const AUDIT_KEYS = ['id', 'at', 'action', 'entryIds', 'reason', 'commandId'] as const;
// An import batch event may carry the batch fingerprint `csv:<sha256hex>` (TECH_SPEC §4).
const IMPORT_BATCH_COMMAND = /^csv:[0-9a-f]{64}$/;

class Reader {
  constructor(readonly issues: Issue[]) {}

  add(path: string, message: string, code: ErrorCode = 'VALIDATION_ERROR'): void {
    this.issues.push({ code, path, message });
  }

  object(value: unknown, keys: readonly string[], path: string): value is Obj {
    if (!isPlainObject(value)) {
      this.add(path || 'dataset', 'Harus berupa objek.');
      return false;
    }
    const before = this.issues.length;
    for (const key of keys) if (!Object.hasOwn(value, key)) this.add(join(path, key), 'Kolom wajib tidak ada.');
    for (const key of Object.keys(value)) if (!keys.includes(key)) this.add(join(path, key), 'Kolom tidak dikenal.');
    return this.issues.length === before;
  }

  string(o: Obj, key: string, path: string): string {
    const value = o[key];
    if (typeof value === 'string') return value;
    this.add(join(path, key), 'Harus berupa teks.');
    return '';
  }

  check(ok: boolean, path: string, message: string): void {
    if (!ok) this.add(path, message);
  }

  id(o: Obj, key: string, path: string): string {
    const value = this.string(o, key, path);
    // A non-string was already reported by string(); every string, '' included, must be UUID v4.
    if (typeof o[key] === 'string') this.check(isUuidV4(value), join(path, key), 'ID harus UUID v4.');
    return value;
  }

  nullableId(o: Obj, key: string, path: string): string | null {
    if (o[key] === null) return null;
    return this.id(o, key, path);
  }

  text(o: Obj, key: string, path: string, max: number): string {
    const value = this.string(o, key, path);
    this.check(textLength(value) <= max, join(path, key), `Maksimal ${String(max)} karakter.`);
    return value;
  }

  name(o: Obj, key: string, path: string): string {
    const value = this.string(o, key, path);
    const length = textLength(value.trim());
    this.check(length >= 1 && length <= NAME_MAX, join(path, key), `Nama wajib 1–${String(NAME_MAX)} karakter.`);
    return value;
  }

  date(o: Obj, key: string, path: string): string {
    const value = this.string(o, key, path);
    this.check(isLocalDate(value), join(path, key), 'Tanggal tidak ada di kalender (format YYYY-MM-DD).');
    return value;
  }

  timestamp(o: Obj, key: string, path: string): string {
    const value = this.string(o, key, path);
    this.check(isUtcTimestamp(value), join(path, key), 'Waktu harus ISO UTC, contoh 2026-10-01T00:00:00.000Z.');
    return value;
  }

  choice<T extends string>(o: Obj, key: string, path: string, options: Options<T>): T {
    const value = o[key];
    const found = options.find((option) => option === value);
    if (found !== undefined) return found;
    this.add(join(path, key), `Nilai tidak dikenal; pilihan: ${options.join(', ')}.`);
    return options[0];
  }

  boolean(o: Obj, key: string, path: string): boolean {
    const value = o[key];
    if (typeof value === 'boolean') return value;
    this.add(join(path, key), 'Harus true atau false.');
    return false;
  }

  amount(o: Obj, key: string, path: string): number {
    const value = o[key];
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
      this.add(join(path, key), 'Nominal harus bilangan bulat rupiah.');
      return 0;
    }
    if (Math.abs(value) > MAX_RUPIAH) this.add(join(path, key), 'Nominal melebihi batas Rp1.000.000.000.000.', 'LIMIT_EXCEEDED');
    return value;
  }

  list<T>(o: Obj, key: string, path: string, item: (value: unknown, itemPath: string) => T | null): T[] {
    const value = o[key];
    if (!Array.isArray(value)) {
      this.add(join(path, key), 'Harus berupa daftar.');
      return [];
    }
    const items: T[] = [];
    value.forEach((element: unknown, index) => {
      const parsed = item(element, `${join(path, key)}[${String(index)}]`);
      if (parsed !== null) items.push(parsed);
    });
    return items;
  }
}

function isPlainObject(value: unknown): value is Obj {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function join(path: string, key: string): string {
  return path === '' ? key : `${path}.${key}`;
}

/** Runs a field parser and returns its value only if it added no issue. */
function clean<T>(r: Reader, build: () => T): T | null {
  const before = r.issues.length;
  const value = build();
  return r.issues.length === before ? value : null;
}

function parseBook(r: Reader, value: unknown, path: string): Book | null {
  if (!r.object(value, BOOK_KEYS, path)) return null;
  return clean(r, () => ({
    id: r.id(value, 'id', path),
    name: r.name(value, 'name', path),
    startDate: r.date(value, 'startDate', path),
    timeZone: r.choice(value, 'timeZone', path, TIME_ZONES),
    currency: r.choice(value, 'currency', path, CURRENCIES),
    createdAt: r.timestamp(value, 'createdAt', path),
  }));
}

function parseMaster(r: Reader, value: unknown, path: string): Master | null {
  if (!r.object(value, MASTER_KEYS, path)) return null;
  return clean(r, () => ({ id: r.id(value, 'id', path), name: r.name(value, 'name', path), archived: r.boolean(value, 'archived', path) }));
}

function parseCategory(r: Reader, value: unknown, path: string): Category | null {
  if (!r.object(value, CATEGORY_KEYS, path)) return null;
  return clean(r, () => ({
    id: r.id(value, 'id', path), name: r.name(value, 'name', path),
    archived: r.boolean(value, 'archived', path), kind: r.choice(value, 'kind', path, ['income', 'expense'] as const),
  }));
}

function parsePosting(r: Reader, value: unknown, path: string): Posting | null {
  if (!r.object(value, POSTING_KEYS, path)) return null;
  return clean(r, () => ({ fundId: r.id(value, 'fundId', path), accountId: r.id(value, 'accountId', path), amount: r.amount(value, 'amount', path) }));
}

function parseReason(r: Reader, o: Obj, path: string): string | null {
  return o['reason'] === null ? null : r.text(o, 'reason', path, REASON_MAX);
}

function parseEntry(r: Reader, value: unknown, path: string): Entry | null {
  if (!r.object(value, ENTRY_KEYS, path)) return null;
  return clean(r, () => {
    const commandId = r.string(value, 'commandId', path);
    r.check(isCommandId(commandId), join(path, 'commandId'), 'Command ID tidak valid.');
    return {
      id: r.id(value, 'id', path), commandId,
      kind: r.choice(value, 'kind', path, ENTRY_KINDS), date: r.date(value, 'date', path),
      categoryId: r.nullableId(value, 'categoryId', path),
      publicNote: r.text(value, 'publicNote', path, PUBLIC_NOTE_MAX),
      privateNote: r.text(value, 'privateNote', path, PRIVATE_NOTE_MAX),
      postings: r.list(value, 'postings', path, (item, itemPath) => parsePosting(r, item, itemPath)),
      reversalOf: r.nullableId(value, 'reversalOf', path), replacesId: r.nullableId(value, 'replacesId', path),
      adjustmentOf: r.nullableId(value, 'adjustmentOf', path), reason: parseReason(r, value, path),
      createdAt: r.timestamp(value, 'createdAt', path),
    };
  });
}

function parseAudit(r: Reader, value: unknown, path: string): AuditEvent | null {
  if (!r.object(value, AUDIT_KEYS, path)) return null;
  return clean(r, () => {
    const commandId = r.string(value, 'commandId', path);
    r.check(isCommandId(commandId) || IMPORT_BATCH_COMMAND.test(commandId), join(path, 'commandId'), 'Command ID tidak valid.');
    return {
      id: r.id(value, 'id', path), at: r.timestamp(value, 'at', path),
      action: r.choice(value, 'action', path, AUDIT_ACTIONS),
      entryIds: r.list(value, 'entryIds', path, (item, itemPath) => parseEntryId(r, item, itemPath)),
      reason: r.text(value, 'reason', path, REASON_MAX), commandId,
    };
  });
}

function parseEntryId(r: Reader, value: unknown, path: string): string | null {
  if (typeof value === 'string' && isUuidV4(value)) return value;
  r.add(path, 'ID harus UUID v4.');
  return null;
}

/** Parses an unknown value into a fresh Dataset, or reports every shape issue. */
export function parseDatasetShape(value: unknown, issues: Issue[]): Dataset | null {
  const r = new Reader(issues);
  if (!r.object(value, DATASET_KEYS, '')) return null;
  return clean(r, () => {
    const revision = value['revision'];
    r.check(typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 0, 'revision', 'Revision harus bilangan bulat ≥ 0.');
    const book = parseBook(r, value['book'], 'book');
    return {
      book: book ?? ({} as Book), revision: typeof revision === 'number' ? revision : 0,
      funds: r.list(value, 'funds', '', (item, path) => parseMaster(r, item, path)),
      accounts: r.list(value, 'accounts', '', (item, path) => parseMaster(r, item, path)),
      categories: r.list(value, 'categories', '', (item, path) => parseCategory(r, item, path)),
      entries: r.list(value, 'entries', '', (item, path) => parseEntry(r, item, path)),
      auditEvents: r.list(value, 'auditEvents', '', (item, path) => parseAudit(r, item, path)),
    };
  });
}
