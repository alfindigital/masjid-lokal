import { checkCandidateBytes } from './capacity';
import { fail, failIssues, ok, type Issue, type Result } from './errors';
import type { AuditEvent, Dataset, Entry, Id, Posting, PostInput } from './model';
import { collectDatasetIssues } from './validate';

// Shared mechanics of every command: idempotency by commandId, append-only
// candidate construction, full validation of the candidate (TECH_SPEC §3.2).

export type Prior = 'new' | 'same' | 'conflict';

/** Structural equality for JSON-like values (key order ignored). */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => deepEqual(item, b[index]));
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => Object.hasOwn(right, key) && deepEqual(left[key], right[key]));
}

export function isCommandUsed(data: Dataset, commandId: string): boolean {
  return data.entries.some((entry) => entry.commandId === commandId)
    || data.auditEvents.some((event) => event.commandId === commandId);
}

/**
 * 'same' when the stored command equals the expected audit event and entries,
 * 'conflict' when the command id is used by anything else, otherwise 'new'.
 */
export function priorCommand(data: Dataset, commandId: string, audit: AuditEvent, entries: readonly Entry[]): Prior {
  const stored = data.auditEvents.find((event) => event.commandId === commandId);
  if (stored === undefined) return isCommandUsed(data, commandId) ? 'conflict' : 'new';
  const storedEntries = stored.entryIds.map((id) => data.entries.find((entry) => entry.id === id));
  return deepEqual(stored, audit) && deepEqual(storedEntries, entries) ? 'same' : 'conflict';
}

export function duplicateCommand<T>(field = 'commandId'): Result<T> {
  return fail('DUPLICATE_COMMAND', 'Perintah ini sudah dipakai dengan isi berbeda.', { [field]: 'Command ID sudah dipakai.' });
}

/** Copies runtime postings without trusting their shape; the validator judges them. */
export function copyPostings(value: unknown): Posting[] {
  if (!Array.isArray(value)) return [];
  return value.map((item: unknown) => (typeof item === 'object' && item !== null ? { ...item } : item) as Posting);
}

export function entryFromPost(input: PostInput, replacesId: Id | null): Entry {
  return {
    id: input.id, commandId: input.commandId, kind: input.kind, date: input.date,
    categoryId: input.categoryId, publicNote: input.publicNote, privateNote: input.privateNote,
    postings: copyPostings(input.postings), reversalOf: null, replacesId, adjustmentOf: null,
    reason: input.kind === 'transfer' ? input.reason : null, createdAt: input.createdAt,
  };
}

export function auditFor(action: AuditEvent['action'], id: Id, at: string, entries: readonly Entry[], reason: string, commandId: string): AuditEvent {
  return { id, at, action, entryIds: entries.map((entry) => entry.id), reason, commandId };
}

function findMaster(list: readonly { id: string; archived: boolean }[], id: unknown) {
  return list.find((master) => master.id === id);
}

/** New postings and categories must reference existing, non-archived masters. */
export function activeTargetIssues(data: Dataset, entry: Entry, prefix: string): Issue[] {
  const issues: Issue[] = [];
  const check = (master: { archived: boolean } | undefined, path: string, label: string) => {
    if (master === undefined) issues.push({ code: 'INVALID_REFERENCE', path, message: `${label} tidak ditemukan.` });
    else if (master.archived) issues.push({ code: 'VALIDATION_ERROR', path, message: `${label} sudah diarsipkan; tidak bisa dipakai untuk catatan baru.` });
  };
  entry.postings.forEach((posting, index) => {
    if (typeof posting !== 'object') return;
    check(findMaster(data.funds, posting.fundId), `${prefix}postings[${String(index)}].fundId`, 'Dana');
    check(findMaster(data.accounts, posting.accountId), `${prefix}postings[${String(index)}].accountId`, 'Akun');
  });
  if (typeof entry.categoryId === 'string') check(findMaster(data.categories, entry.categoryId), `${prefix}categoryId`, 'Kategori');
  return issues;
}

export function append(data: Dataset, entries: readonly Entry[], audit: AuditEvent): Dataset {
  return { ...data, entries: [...data.entries, ...entries], auditEvents: [...data.auditEvents, audit] };
}

/** Rewrites `entries[i].x` paths of the new entries to command-relative paths. */
function relabel(issue: Issue, prefixes: ReadonlyMap<number, string>): Issue {
  const match = /^entries\[(\d+)\](.*)$/.exec(issue.path);
  const prefix = match === null ? undefined : prefixes.get(Number(match[1]));
  if (match === null || prefix === undefined) return issue;
  const rest = match[2] ?? '';
  if (rest === '') return { ...issue, path: prefix === '' ? 'postings' : prefix.slice(0, -1) };
  return { ...issue, path: prefix === '' ? rest.slice(1) : `${prefix}${rest.slice(1)}` };
}

/**
 * Validates the whole candidate, then checks its serialized size against the
 * intake or write budget; on success returns a fresh, unaliased copy.
 */
export function finalize(candidate: Dataset, prefixes: ReadonlyMap<number, string>, mode: 'intake' | 'write'): Result<Dataset> {
  const { dataset, issues } = collectDatasetIssues(candidate);
  if (dataset === null || issues.length > 0) return failIssues(issues.map((issue) => relabel(issue, prefixes)));
  const bytes = checkCandidateBytes(dataset, mode);
  return bytes.ok ? ok(dataset) : bytes;
}
