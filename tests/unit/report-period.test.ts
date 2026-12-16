import { describe, expect, test } from 'vitest';
import { addDays, fridayPeriod, proposeFridayPeriod, weekday } from '../../src/features/reports/period';

// USER_FLOW FLOW-02 / FR-05: the Friday proposal runs Saturday..Friday in the
// book's calendar (the running Friday on a Friday, otherwise the Friday just
// past). Before the first Friday since startDate it proposes startDate..today
// with a special label. Pure calendar arithmetic: the device clock and UTC
// Date parsing are never used, so the business day cannot shift.

describe('fridayPeriod (FR-05 default range)', () => {
  test('on a Friday the running week ends today', () => {
    expect(fridayPeriod('2026-10-23', '2026-10-01')).toEqual({ from: '2026-10-17', to: '2026-10-23' });
  });

  test('on a Thursday the proposal is the week that ended last Friday', () => {
    expect(fridayPeriod('2026-10-22', '2026-10-01')).toEqual({ from: '2026-10-10', to: '2026-10-16' });
  });

  test('on a Saturday the proposal is the week that ended yesterday', () => {
    expect(fridayPeriod('2026-10-24', '2026-10-01')).toEqual({ from: '2026-10-17', to: '2026-10-23' });
  });

  test('a week across the year boundary uses calendar dates of both years', () => {
    expect(fridayPeriod('2027-01-02', '2026-01-01')).toEqual({ from: '2026-12-26', to: '2027-01-01' });
    expect(fridayPeriod('2027-01-07', '2026-01-01')).toEqual({ from: '2026-12-26', to: '2027-01-01' });
  });

  test('a week across 29 February in a leap year', () => {
    expect(fridayPeriod('2024-03-01', '2024-01-01')).toEqual({ from: '2024-02-24', to: '2024-03-01' });
  });
});

describe('proposeFridayPeriod startDate fallback (FLOW-02)', () => {
  test('a full week after startDate is a regular Friday proposal', () => {
    expect(proposeFridayPeriod('2026-10-23', '2026-10-01')).toEqual({ period: { from: '2026-10-17', to: '2026-10-23' }, kind: 'weekly' });
  });

  test('before the first Friday since startDate it proposes startDate..today with a special label', () => {
    // startDate Monday 19 Oct; Thursday 22 Oct: the Friday just past (16 Oct) is before the book.
    expect(proposeFridayPeriod('2026-10-22', '2026-10-19')).toEqual({ period: { from: '2026-10-19', to: '2026-10-22' }, kind: 'since-start' });
    expect(fridayPeriod('2026-10-22', '2026-10-19')).toEqual({ from: '2026-10-19', to: '2026-10-22' });
  });

  test('on the start date itself the range is that single day', () => {
    expect(proposeFridayPeriod('2026-10-19', '2026-10-19')).toEqual({ period: { from: '2026-10-19', to: '2026-10-19' }, kind: 'since-start' });
  });

  test('a first week that starts mid-week begins at startDate, never before the book', () => {
    // startDate Wednesday 21 Oct; Saturday 24 Oct: the week 17..23 Oct would start before the book.
    expect(proposeFridayPeriod('2026-10-24', '2026-10-21')).toEqual({ period: { from: '2026-10-21', to: '2026-10-23' }, kind: 'since-start' });
  });

  test('a start date after today gives the start date only, not an inverted range', () => {
    expect(proposeFridayPeriod('2026-10-20', '2026-11-02')).toEqual({ period: { from: '2026-11-02', to: '2026-11-02' }, kind: 'since-start' });
  });

  test('an impossible date is refused instead of silently shifted', () => {
    expect(() => fridayPeriod('2026-02-30', '2026-01-01')).toThrow(RangeError);
    expect(() => fridayPeriod('2026-10-23', '2026-13-01')).toThrow(RangeError);
  });
});

describe('calendar arithmetic helpers', () => {
  test('weekday counts Sunday as 0 and Friday as 5', () => {
    expect(weekday('2026-10-23')).toBe(5);
    expect(weekday('2026-10-25')).toBe(0);
    expect(weekday('2000-01-01')).toBe(6);
  });

  test('addDays crosses month, year and leap-day boundaries', () => {
    expect(addDays('2026-10-31', 1)).toBe('2026-11-01');
    expect(addDays('2027-01-01', -6)).toBe('2026-12-26');
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2023-02-28', 1)).toBe('2023-03-01');
    expect(addDays('2100-03-01', -1)).toBe('2100-02-28');
  });
});
