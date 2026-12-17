import { fail, ok, type Result } from './errors';
import type { Dataset, Id, LocalDate, Period } from './model';
import { daysInMonth, isLocalDate } from './primitives';
import { countedPostings } from './report';

// Pure 3-mode report helpers (FR-06, TECH_SPEC §2.3):
// 1. Friday weekly report supporting both `sat_fri` (Saturday..Friday) and `fri_thu` (Friday..Thursday)
// 2. Monthly range proposal
// 3. Category breakdown derived strictly from `countedPostings` so reversed entries cancel consistently
// Uses integer calendar arithmetic (H. Hinnant civil/days) without Date parsing or device clock.

const THURSDAY = 4;
const FRIDAY = 5;
const LOCAL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export type FridayWeekMode = 'sat_fri' | 'fri_thu';
export type PeriodKind = 'weekly' | 'since-start';

export interface PeriodProposal {
  period: Period;
  kind: PeriodKind;
}

export interface CategorySubtotal {
  categoryId: Id;
  categoryName: string;
  kind: 'income' | 'expense';
  total: number;
  count: number;
  percent: number;
}

export interface CategoryBreakdown {
  period: Period;
  incomeTotal: number;
  expenseTotal: number;
  income: CategorySubtotal[];
  expense: CategorySubtotal[];
}

function requireDate(value: LocalDate, name: string): [number, number, number] {
  const match = LOCAL_DATE.exec(value);
  if (match === null || !isLocalDate(value)) {
    throw new RangeError(`${name} is not a calendar date: ${value}`);
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** Days since 1970-01-01 (H. Hinnant days_from_civil). */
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
  const yearOfEra = Math.floor(
    (dayOfEra - Math.floor(dayOfEra / 1460) + Math.floor(dayOfEra / 36524) - Math.floor(dayOfEra / 146096)) / 365,
  );
  const dayOfYear = dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const shifted = Math.floor((5 * dayOfYear + 2) / 153);
  const day = dayOfYear - Math.floor((153 * shifted + 2) / 5) + 1;
  const month = shifted < 10 ? shifted + 3 : shifted - 9;
  const year = yearOfEra + era * 400 + (month <= 2 ? 1 : 0);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** 0 = Sunday ... 4 = Thursday, 5 = Friday, 6 = Saturday (1970-01-01 was a Thursday). */
export function weekday(date: LocalDate): number {
  return (((toDays(date) + 4) % 7) + 7) % 7;
}

export function addDays(date: LocalDate, days: number): LocalDate {
  return fromDays(toDays(date) + days);
}

/**
 * Proposes the default Friday report period for the masjid's chosen week convention:
 * - `sat_fri`: Saturday..Friday (week ends on Friday)
 * - `fri_thu`: Friday..Thursday (week ends on Thursday)
 * Clamps cleanly to `startDate` with kind `'since-start'` when no full week exists yet.
 */
export function proposeFridayRange(
  today: LocalDate,
  startDate: LocalDate,
  mode: FridayWeekMode,
): PeriodProposal {
  requireDate(today, 'today');
  requireDate(startDate, 'startDate');

  if (today < startDate) {
    return { period: { from: startDate, to: startDate }, kind: 'since-start' };
  }

  const endWeekday = mode === 'fri_thu' ? THURSDAY : FRIDAY;
  const weekEnd = addDays(today, -((weekday(today) - endWeekday + 7) % 7));
  if (weekEnd < startDate) {
    return { period: { from: startDate, to: today }, kind: 'since-start' };
  }

  const weekStart = addDays(weekEnd, -6);
  if (weekStart < startDate) {
    return { period: { from: startDate, to: weekEnd }, kind: 'since-start' };
  }

  return { period: { from: weekStart, to: weekEnd }, kind: 'weekly' };
}

/**
 * Proposes a calendar month range clamped so `from >= startDate` and `from <= to`.
 */
export function proposeMonthRange(year: number, month: number, startDate: LocalDate): Period {
  requireDate(startDate, 'startDate');
  if (!Number.isInteger(year) || year < 1 || year > 9999) {
    throw new RangeError(`year is not a valid calendar year: ${String(year)}`);
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new RangeError(`month is not a valid calendar month: ${String(month)}`);
  }

  const yyyy = String(year).padStart(4, '0');
  const mm = String(month).padStart(2, '0');
  const dd = String(daysInMonth(year, month)).padStart(2, '0');
  const firstDay: LocalDate = `${yyyy}-${mm}-01`;
  const lastDay: LocalDate = `${yyyy}-${mm}-${dd}`;

  if (startDate > lastDay) {
    return { from: startDate, to: startDate };
  }
  return { from: startDate > firstDay ? startDate : firstDay, to: lastDay };
}

interface CategoryAccumulator {
  categoryId: Id;
  categoryName: string;
  kind: 'income' | 'expense';
  total: number;
  count: number;
}

function finalizeSubtotals(
  items: readonly CategoryAccumulator[],
  kindTotal: number,
): CategorySubtotal[] {
  return [...items]
    .sort((a, b) => (b.total !== a.total ? b.total - a.total : a.categoryName.localeCompare(b.categoryName, 'id-ID')))
    .map((item) => ({
      ...item,
      percent: kindTotal > 0 ? Math.round((item.total * 100) / kindTotal) : 0,
    }));
}

/**
 * Computes income and expense subtotals grouped by category using canonical `countedPostings`.
 * Reversed originals, reversals, openings, adjustments, and transfers are excluded automatically.
 */
export function summarizeByCategory(data: Dataset, period: Period): Result<CategoryBreakdown> {
  const counted = countedPostings(data, period);
  if (!counted.ok) return counted;

  const categoryNames = new Map<Id, string>();
  for (const cat of data.categories) {
    categoryNames.set(cat.id, cat.name);
  }

  const incomeMap = new Map<Id, CategoryAccumulator>();
  const expenseMap = new Map<Id, CategoryAccumulator>();
  let incomeTotal = 0;
  let expenseTotal = 0;

  for (const item of counted.value.counted) {
    if (item.bucket !== 'income' && item.bucket !== 'expense') continue;
    const categoryId = item.entry.categoryId ?? 'uncategorized';
    const categoryName = categoryNames.get(categoryId) ?? 'Tanpa kategori';
    const targetMap = item.bucket === 'income' ? incomeMap : expenseMap;
    const current = targetMap.get(categoryId);

    const nextTotal = (current?.total ?? 0) + item.value;
    if (!Number.isSafeInteger(nextTotal)) {
      return fail('LIMIT_EXCEEDED', 'Total laporan per kategori melebihi batas angka yang aman.');
    }

    targetMap.set(categoryId, {
      categoryId,
      categoryName,
      kind: item.bucket,
      total: nextTotal,
      count: (current?.count ?? 0) + 1,
    });

    if (item.bucket === 'income') {
      incomeTotal += item.value;
      if (!Number.isSafeInteger(incomeTotal)) {
        return fail('LIMIT_EXCEEDED', 'Total pemasukan per kategori melebihi batas angka yang aman.');
      }
    } else {
      expenseTotal += item.value;
      if (!Number.isSafeInteger(expenseTotal)) {
        return fail('LIMIT_EXCEEDED', 'Total pengeluaran per kategori melebihi batas angka yang aman.');
      }
    }
  }

  return ok({
    period,
    incomeTotal,
    expenseTotal,
    income: finalizeSubtotals([...incomeMap.values()], incomeTotal),
    expense: finalizeSubtotals([...expenseMap.values()], expenseTotal),
  });
}
