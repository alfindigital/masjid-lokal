import { createIndexedRepository } from './indexed-db';
import { createMemoryRepository } from './memory';
import type { Repository } from './repository';

// TECH_SPEC §1.2 v0.3 / §2.3 (DL-003): the build constant picks the storage,
// never location.protocol. In the portable build the condition is the literal
// 'portable' === 'pwa', so the bundler drops the IndexedDB branch and module;
// `npm run verify:artifacts` rejects the portable file if any of it remains.

/** Production database name (TECH_SPEC §2.3). Tests must use their own names. */
export const BOOK_DB_NAME = 'masjid-lokal';

export function openRepository(): Promise<Repository> {
  if (__DISTRIBUTION__ === 'pwa') return createIndexedRepository(BOOK_DB_NAME);
  return Promise.resolve(createMemoryRepository());
}
