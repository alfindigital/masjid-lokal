import type { Id, TimeZone } from '../domain/model';
import { randomUuid } from '../storage/deps';

// UI boundary for ids and time (TECH_SPEC §3.2: "at/id dibuat di boundary").
// Components take ids and timestamps from here once per submission and keep
// them for retries, so an identical retry stays idempotent.

/** Lowercase UUID v4 from crypto.getRandomValues (works on file URLs too). */
export function newId(): Id {
  return randomUuid();
}

/** Canonical UTC timestamp (`toISOString`), as the domain requires. */
export function nowIso(): string {
  return new Date().toISOString();
}

/** Today's business date (YYYY-MM-DD) in the book's time zone. */
export function todayIn(timeZone: TimeZone, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}
