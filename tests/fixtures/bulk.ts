import { serializedByteLength } from '../../src/domain/capacity';
import type { Dataset, Entry } from '../../src/domain/model';
import { validateDataset } from '../../src/domain/validate';
import { CASH_ID, DONATION_ID, OPERATIONAL_ID, makeBook, testUuid, unwrap } from './book';

// Large fixtures for A04 capacity tests. Filler entries are appended directly
// (not through postEntry, which would be quadratic) and the result is then
// validated once, so every bulk dataset is still a valid Dataset.

/** 4 UTF-8 bytes, one character: lets notes reach byte targets within char limits. */
export const WIDE = '😀';
/** A 500-character private note of 2000 bytes, used to grow datasets quickly. */
export const WIDE_NOTE = WIDE.repeat(500);

export function bulkId(index: number): string {
  return testUuid(0x10000 + index);
}

function filler(index: number, privateNote: string): Entry {
  return {
    id: bulkId(index), commandId: testUuid(0x40000 + index), kind: 'income', date: '2026-10-02',
    categoryId: DONATION_ID, publicNote: '', privateNote,
    postings: [{ fundId: OPERATIONAL_ID, accountId: CASH_ID, amount: 1 }],
    reversalOf: null, replacesId: null, adjustmentOf: null, reason: null, createdAt: '2026-10-02T00:00:00.000Z',
  };
}

/** makeBook plus `count` regular income entries of Rp1 (never near the money cap). */
export function bulkBook(count: number, privateNote = ''): Dataset {
  const base = makeBook();
  const entries = Array.from({ length: count }, (_, index) => filler(index, privateNote));
  return unwrap(validateDataset({ ...base, entries: [...base.entries, ...entries] }));
}

/** Notes totalling exactly `bytes` UTF-8 bytes, within the 250/500 character limits. */
export function notesOfBytes(bytes: number): { publicNote: string; privateNote: string } {
  const wide = Math.min(Math.floor(bytes / 4), 500);
  const rest = bytes - wide * 4;
  const publicNote = WIDE.repeat(Math.floor(rest / 4)) + 'a'.repeat(rest % 4);
  if (Array.from(publicNote).length > 250) throw new Error(`cannot pad ${String(bytes)} bytes`);
  return { publicNote, privateNote: WIDE.repeat(wide) };
}

/**
 * Builds a bulk book whose `probe` candidate (the command under test, run with
 * empty notes) lands within one filler of `limit` bytes, and returns the exact
 * remaining gap so the test can hit the threshold to the byte.
 */
export function nearLimit(limit: number, probe: (data: Dataset) => Dataset): { base: Dataset; gap: number } {
  const one = serializedByteLength(probe(bulkBook(1, WIDE_NOTE)));
  const perFiller = serializedByteLength(probe(bulkBook(2, WIDE_NOTE))) - one;
  const count = 1 + Math.floor((limit - one) / perFiller);
  const base = bulkBook(count, WIDE_NOTE);
  const gap = limit - serializedByteLength(probe(base));
  if (gap < 0 || gap + 1 > 3000) throw new Error(`gap ${String(gap)} out of padding range`);
  return { base, gap };
}
