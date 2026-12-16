import { createDataset, postEntry } from '../../src/domain/commands';
import type { Dataset } from '../../src/domain/model';
import { createIndexedRepository } from '../../src/storage/indexed-db';
import { createMemoryRepository } from '../../src/storage/memory';
import type { Repository } from '../../src/storage/repository';
import { cashInput, opCash, testUuid, unwrap } from './book';

// Repository fixtures (T03). Every IndexedDB test uses its own database name,
// so tests never share state and never touch the user's `masjid-lokal` DB.

let counter = 0;

/** A database name no other test uses; never the production name. */
export function uniqueDbName(label: string): string {
  counter += 1;
  return `masjid-lokal-test-${label}-${String(counter)}-${crypto.randomUUID()}`;
}

export interface Implementation {
  name: string;
  create: (label: string) => Promise<Repository>;
}

/** Both adapters must honour the same contract (memory mirrors IndexedDB CAS). */
export const IMPLEMENTATIONS: readonly Implementation[] = [
  { name: 'indexeddb', create: (label) => createIndexedRepository(uniqueDbName(label)) },
  { name: 'memory', create: () => Promise.resolve(createMemoryRepository()) },
];

/** `data` plus one income of `amount` (entry n). Revision is left unchanged. */
export function withIncome(data: Dataset, n: number, amount: number): Dataset {
  return unwrap(postEntry(data, cashInput('income', n, '2026-10-17', opCash(amount))));
}

/** `data` plus one expense of `amount` (entry n). Revision is left unchanged. */
export function withExpense(data: Dataset, n: number, amount: number): Dataset {
  return unwrap(postEntry(data, cashInput('expense', n, '2026-10-18', opCash(-amount))));
}

export const OTHER_BOOK_ID = testUuid(0x0a1);

/** A second, different book whose source revision (7) must never become the local lock. */
export function otherBook(): Dataset {
  const created = unwrap(createDataset({
    commandId: testUuid(0x2a1),
    book: { id: OTHER_BOOK_ID, name: 'Masjid Kedua', startDate: '2026-09-01', timeZone: 'Asia/Makassar', createdAt: '2026-09-01T00:00:00.000Z' },
    funds: [{ id: testUuid(0x0a2), name: 'Umum', archived: false }],
    accounts: [{ id: testUuid(0x0a3), name: 'Kas', archived: false }],
    categories: [{ id: testUuid(0x0a4), name: 'Infak', archived: false, kind: 'income' }],
  }));
  return { ...created, revision: 7 };
}

/** Expected persisted form: same content, local revision. */
export function atRevision(data: Dataset, revision: number): Dataset {
  return { ...data, revision };
}
