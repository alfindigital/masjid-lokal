import type { Dataset } from '../../src/domain/model';
import type { ImportMapping } from '../../src/features/import/mapping';
import type { ImportContext, ImportPreview, ImportStamp } from '../../src/features/import/preview';
import { parseImport } from '../../src/features/import/preview';
import { testUuid, unwrap } from './book';

// CSV import fixtures (T07). Ids come from a deterministic counter, as the UI
// boundary would hand out fresh UUIDs once per preview.

export const IMPORT_AT = '2026-10-24T08:00:00.000Z';

export const MAPPING: ImportMapping = {
  delimiter: ';', date: 'date', kind: 'kind', amount: 'amount',
  fund: 'fund', account: 'account', category: 'category', publicNote: 'note',
};

export const HEADER = 'date;kind;amount;fund;account;category;note';

/** A header plus records joined with LF (no BOM, no trailing newline). */
export function csv(...rows: string[]): string {
  return [HEADER, ...rows].join('\n');
}

/** Id source 0x9000+n, 0x9000+n+1, …; each preview takes its own range via `seed`. */
export function importStamp(seed = 0): ImportStamp {
  let next = 0x9000 + seed * 0x100;
  return { at: IMPORT_AT, newId: () => testUuid(next++) };
}

export function context(seed = 0, extra: Omit<ImportContext, 'stamp'> = {}): ImportContext {
  return { stamp: importStamp(seed), ...extra };
}

/** A preview that must succeed. */
export function previewOf(text: string, data: Dataset, seed = 0, mapping: ImportMapping = MAPPING): ImportPreview {
  return unwrap(parseImport(text, mapping, data, context(seed)));
}

/** Freezes every object reachable from `value` so any mutation throws. */
export function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}
