import type { Id, LocalDate } from '../../../domain/model';
import type { EntryDto } from '../../../shared/contracts';

export interface HistorySuggestion {
  publicNote: string;
  categoryId: Id;
  fundId: Id;
  accountId: Id;
  count: number;
  lastDate: LocalDate;
}

interface SuggestionBucket {
  publicNote: string;
  categoryId: Id;
  fundId: Id;
  accountId: Id;
  count: number;
  lastDate: LocalDate;
  lastCreatedAt: string;
  lastId: Id;
}

const DEFAULT_SUGGESTION_LIMIT = 5;

function isNewerRecord(
  candidate: EntryDto,
  current: Pick<SuggestionBucket, 'lastDate' | 'lastCreatedAt' | 'lastId'>,
): boolean {
  if (candidate.date !== current.lastDate) {
    return candidate.date > current.lastDate;
  }
  if (candidate.createdAt !== current.lastCreatedAt) {
    return candidate.createdAt > current.lastCreatedAt;
  }
  return candidate.id > current.lastId;
}

/**
 * Suggests recurring public notes from local mosque ledger history (zero AI).
 * Excludes reversed originals, non-matching kinds, and empty notes, ranking by
 * highest frequency then recency while preserving the latest category/fund/account.
 */
export function suggestFromHistory(
  query: string,
  entries: readonly EntryDto[],
  kind: 'income' | 'expense',
  limit = DEFAULT_SUGGESTION_LIMIT,
): HistorySuggestion[] {
  const normalizedQuery = query.trim().toLocaleLowerCase('id-ID');
  if (normalizedQuery === '' || limit <= 0) {
    return [];
  }

  const reversedIds = new Set<Id>();
  for (const entry of entries) {
    if (entry.kind === 'reversal' && entry.reversalOf !== null) {
      reversedIds.add(entry.reversalOf);
    }
  }

  const buckets = new Map<string, SuggestionBucket>();

  for (const entry of entries) {
    if (entry.kind !== kind) continue;
    if (reversedIds.has(entry.id)) continue;
    if (entry.categoryId === null) continue;
    const firstPosting = entry.postings[0];
    if (firstPosting === undefined) continue;

    const trimmedNote = entry.publicNote.trim();
    if (trimmedNote === '') continue;

    const normalizedNote = trimmedNote.toLocaleLowerCase('id-ID');
    if (!normalizedNote.includes(normalizedQuery)) continue;

    const existing = buckets.get(normalizedNote);
    if (existing === undefined) {
      buckets.set(normalizedNote, {
        publicNote: trimmedNote,
        categoryId: entry.categoryId,
        fundId: firstPosting.fundId,
        accountId: firstPosting.accountId,
        count: 1,
        lastDate: entry.date,
        lastCreatedAt: entry.createdAt,
        lastId: entry.id,
      });
      continue;
    }

    existing.count += 1;
    if (isNewerRecord(entry, existing)) {
      existing.publicNote = trimmedNote;
      existing.categoryId = entry.categoryId;
      existing.fundId = firstPosting.fundId;
      existing.accountId = firstPosting.accountId;
      existing.lastDate = entry.date;
      existing.lastCreatedAt = entry.createdAt;
      existing.lastId = entry.id;
    }
  }

  return [...buckets.values()]
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      if (b.lastDate !== a.lastDate) return b.lastDate > a.lastDate ? 1 : -1;
      if (b.lastCreatedAt !== a.lastCreatedAt) return b.lastCreatedAt > a.lastCreatedAt ? 1 : -1;
      return a.publicNote.localeCompare(b.publicNote, 'id-ID');
    })
    .slice(0, limit)
    .map((item) => ({
      publicNote: item.publicNote,
      categoryId: item.categoryId,
      fundId: item.fundId,
      accountId: item.accountId,
      count: item.count,
      lastDate: item.lastDate,
    }));
}
