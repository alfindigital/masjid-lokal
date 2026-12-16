import type { Dataset } from './model';

// Trusted datasets (final fix wave F2/F3, NFR-02; TECH_SPEC §3.1/§3.2).
//
// A dataset the domain has just validated is deep-frozen and recorded in a
// module-private WeakSet. Only this module can add to it, so the brand cannot
// be forged: a structuredClone, JSON parse, spread copy, Proxy or any object
// built outside the domain is NOT trusted and must be validated in full.
// Because a trusted dataset is frozen, nobody can change it after validation;
// sharing it by reference (domain → facade → repository → UI) is therefore safe.
//
// The serialized byte length of a trusted dataset is cached here as well, so the
// 18/20 MiB budget and the capacity notice count each dataset at most once.

const trusted = new WeakSet<object>();
const byteLengths = new WeakMap<object, number>();

function freezeAll(items: readonly object[]): void {
  for (const item of items) Object.freeze(item);
}

/**
 * Deep-freezes a dataset that the domain validator has just produced as a fresh
 * object graph (no object shared with any caller) and marks it trusted.
 * Callers outside the validator must never use this.
 */
export function sealValidated(data: Dataset): Dataset {
  Object.freeze(data.book);
  for (const list of [data.funds, data.accounts, data.categories]) {
    freezeAll(list);
    Object.freeze(list);
  }
  for (const entry of data.entries) {
    freezeAll(entry.postings);
    Object.freeze(entry.postings);
    Object.freeze(entry);
  }
  Object.freeze(data.entries);
  for (const event of data.auditEvents) {
    Object.freeze(event.entryIds);
    Object.freeze(event);
  }
  Object.freeze(data.auditEvents);
  Object.freeze(data);
  trusted.add(data);
  return data;
}

/** True only for a dataset sealed by the domain validator (or derived by withRevision). */
export function isTrustedDataset(value: unknown): value is Dataset {
  return typeof value === 'object' && value !== null && trusted.has(value);
}

/** Cached serialized byte length of a trusted dataset; undefined when unknown or untrusted. */
export function cachedByteLength(data: Dataset): number | undefined {
  return trusted.has(data) ? byteLengths.get(data) : undefined;
}

/** Remembers the byte length of a trusted dataset (ignored for anything else). */
export function rememberByteLength(data: Dataset, bytes: number): void {
  if (trusted.has(data)) byteLengths.set(data, bytes);
}

/**
 * The trusted dataset with only `revision` changed (the repository's next local
 * revision). Everything else is shared with `data`, which is frozen. A cached
 * byte length is carried over, adjusted for the revision's digit count.
 * Throws for an untrusted dataset or a revision that is not a safe integer ≥ 0:
 * that is a programming error, never a user input.
 */
export function withRevision(data: Dataset, revision: number): Dataset {
  if (!trusted.has(data)) throw new TypeError('withRevision requires a dataset validated by the domain.');
  if (!Number.isSafeInteger(revision) || revision < 0) throw new RangeError('Revision must be a safe integer ≥ 0.');
  const next: Dataset = Object.freeze({ ...data, revision });
  trusted.add(next);
  const bytes = byteLengths.get(data);
  if (bytes !== undefined) byteLengths.set(next, bytes - String(data.revision).length + String(revision).length);
  return next;
}
