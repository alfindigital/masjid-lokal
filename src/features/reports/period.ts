import type { LocalDate, Period } from '../../domain/model';
import { isLocalDate } from '../../domain/primitives';

// Friday report period (USER_FLOW FLOW-02, FR-05). Saturday..Friday in the
// book's calendar: the running Friday on a Friday, otherwise the Friday just
// past. Integer calendar arithmetic on YYYY-MM-DD (days from 1970-01-01,
// proleptic Gregorian); no Date parsing, no device clock. The caller computes
// `today` in book.timeZone (src/app/boundary.ts todayIn).

const FRIDAY = 5;
const LOCAL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export type PeriodKind = 'weekly' | 'since-start';
export interface PeriodProposal { period: Period; kind: PeriodKind }

function requireDate(value: LocalDate, name: string): [number, number, number] {
  const match = LOCAL_DATE.exec(value);
  if (match === null || !isLocalDate(value)) throw new RangeError(`${name} is not a calendar date: ${value}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** Days since 1970-01-01 (H. Hinnant's days_from_civil). */
function toDays(date: LocalDate): number {
  const [year, month, day] = requireDate(date, 'date');
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yearOfEra = y - era * 400;
  const dayOfYear = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const dayOfEra = yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * 146097 + dayOfEra - 719468;
}

/** Inverse of toDays (civil_from_days). */
function fromDays(days: number): LocalDate {
  const z = days + 719468;
  const era = Math.floor(z / 146097);
  const dayOfEra = z - era * 146097;
  const yearOfEra = Math.floor((dayOfEra - Math.floor(dayOfEra / 1460) + Math.floor(dayOfEra / 36524) - Math.floor(dayOfEra / 146096)) / 365);
  const dayOfYear = dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const shifted = Math.floor((5 * dayOfYear + 2) / 153);
  const day = dayOfYear - Math.floor((153 * shifted + 2) / 5) + 1;
  const month = shifted < 10 ? shifted + 3 : shifted - 9;
  const year = yearOfEra + era * 400 + (month <= 2 ? 1 : 0);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** 0 = Sunday … 5 = Friday, 6 = Saturday (1970-01-01 was a Thursday). */
export function weekday(date: LocalDate): number {
  return (((toDays(date) + 4) % 7) + 7) % 7;
}

export function addDays(date: LocalDate, days: number): LocalDate {
  return fromDays(toDays(date) + days);
}

/**
 * The proposal and its label kind. `since-start` marks a range that begins at
 * the book's start date because no full Saturday..Friday week exists yet:
 * before the first Friday since startDate it is startDate..today; a first
 * week that would begin before the book begins at startDate.
 */
export function proposeFridayPeriod(today: LocalDate, startDate: LocalDate): PeriodProposal {
  requireDate(today, 'today');
  requireDate(startDate, 'startDate');
  if (today < startDate) return { period: { from: startDate, to: startDate }, kind: 'since-start' };
  const friday = addDays(today, -((weekday(today) - FRIDAY + 7) % 7));
  if (friday < startDate) return { period: { from: startDate, to: today }, kind: 'since-start' };
  const saturday = addDays(friday, -6);
  if (saturday < startDate) return { period: { from: startDate, to: friday }, kind: 'since-start' };
  return { period: { from: saturday, to: friday }, kind: 'weekly' };
}

/** Default Friday report range (inclusive). Throws RangeError for a non-calendar date. */
export function fridayPeriod(today: LocalDate, startDate: LocalDate): Period {
  return proposeFridayPeriod(today, startDate).period;
}
