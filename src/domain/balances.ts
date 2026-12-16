import type { Issue } from './errors';
import { MAX_RUPIAH } from './limits';
import type { Dataset, Entry, Posting } from './model';

// Running balances in canonical order (TECH_SPEC §2.4): the cap applies to
// every cell, fund, account and consolidated balance after each entry.

export function cellKey(posting: Pick<Posting, 'fundId' | 'accountId'>): string {
  return `${posting.fundId}|${posting.accountId}`;
}

function compareEntries(a: Entry, b: Entry): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

/** Entries in canonical running-balance order: date, createdAt, id (TECH_SPEC §2.4). */
export function inLedgerOrder(entries: readonly Entry[]): Entry[] {
  return [...entries].sort(compareEntries);
}

/** Reports the first entry after which any cell, fund, account or consolidated balance leaves the cap. */
export function checkRunningBalances(data: Dataset, issues: Issue[]): void {
  const balances = new Map<string, number>();
  for (const entry of inLedgerOrder(data.entries)) {
    const touched = new Set<string>(['total']);
    for (const posting of entry.postings) {
      for (const key of [`cell:${cellKey(posting)}`, `fund:${posting.fundId}`, `account:${posting.accountId}`, 'total']) {
        balances.set(key, (balances.get(key) ?? 0) + posting.amount);
        touched.add(key);
      }
    }
    if ([...touched].some((key) => Math.abs(balances.get(key) ?? 0) > MAX_RUPIAH)) {
      const index = data.entries.indexOf(entry);
      issues.push({ code: 'LIMIT_EXCEEDED', path: `entries[${String(index)}]`, message: 'Saldo melebihi batas Rp1.000.000.000.000.' });
      return;
    }
  }
}
