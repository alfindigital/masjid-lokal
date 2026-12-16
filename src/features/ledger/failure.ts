import type { DomainError } from '../../domain/errors';
import { errorCopy } from '../../ui/error-copy';
import { domainFieldErrors, type EntryChoice, type FieldErrors } from './entry-draft';

// How a failed command is shown on an entry form (DESIGN_SPEC §5/§6): save
// failures (stale tab, storage, duplicate command) get the fixed copy and keep
// every typed value; validation errors land on their fields.

export interface Failure { message: string | null; fields: FieldErrors; general: string[]; stale: boolean }

export const NO_FAILURE: Failure = { message: null, fields: {}, general: [], stale: false };

export function failureOf(error: DomainError, kind: EntryChoice, prefix = ''): Failure {
  const stale = error.code === 'STALE_REVISION';
  if (stale || error.code === 'STORAGE_FAILED' || error.code === 'DUPLICATE_COMMAND') return { ...NO_FAILURE, message: errorCopy(error), stale };
  const mapped = domainFieldErrors(error.fields ?? {}, kind, prefix);
  const empty = Object.keys(mapped.fields).length === 0 && mapped.general.length === 0;
  return { message: empty ? errorCopy(error) : null, fields: mapped.fields, general: mapped.general, stale: false };
}

/** Errors from draftToInput already carry draft field names. */
export function draftFailure(error: DomainError): Failure {
  const fields: FieldErrors = {};
  for (const [key, message] of Object.entries(error.fields ?? {})) {
    if (key === 'date' || key === 'amount') fields[key] = message;
  }
  return Object.keys(fields).length === 0 ? { ...NO_FAILURE, message: errorCopy(error) } : { ...NO_FAILURE, fields };
}
