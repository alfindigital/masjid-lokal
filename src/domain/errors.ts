// Canonical Result contract, TECH_SPEC §3.1.

export type ErrorCode = 'VALIDATION_ERROR' | 'STALE_REVISION' | 'DUPLICATE_COMMAND'
  | 'STORAGE_FAILED' | 'LIMIT_EXCEEDED' | 'INVALID_BACKUP' | 'UNSUPPORTED_VERSION'
  | 'INVALID_REFERENCE' | 'ALREADY_REVERSED' | 'CSV_INVALID' | 'RESTORE_CANCELLED' | 'SNAPSHOT_NOT_FOUND';

export interface DomainError { code: ErrorCode; message: string; fields?: Record<string, string> }

export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; error: DomainError };

export function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}

export function fail<T>(code: ErrorCode, message: string, fields?: Record<string, string>): Result<T> {
  return fields === undefined
    ? { ok: false, error: { code, message } }
    : { ok: false, error: { code, message, fields } };
}

/** One problem found while validating; collected so the UI can show all of them. */
export interface Issue { code: ErrorCode; path: string; message: string }

export const MAX_REPORTED_ISSUES = 100;

export function failIssues<T>(issues: readonly Issue[]): Result<T> {
  const first = issues[0];
  if (first === undefined) return fail('VALIDATION_ERROR', 'Data tidak valid.');
  const fields: Record<string, string> = {};
  for (const item of issues.slice(0, MAX_REPORTED_ISSUES)) {
    fields[item.path] ??= item.message;
  }
  return fail(first.code, first.message, fields);
}
