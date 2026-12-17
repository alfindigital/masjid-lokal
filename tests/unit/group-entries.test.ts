import { describe, expect, test } from 'vitest';
import { groupEntriesByDay } from '../../src/client/features/ledger/group-entries';
import type { EntryDto } from '../../src/shared/contracts';

function makeEntry(id: string, date: string, createdAt = `${date}T10:00:00.000Z`): EntryDto {
  return {
    id,
    commandId: `cmd-${id}`,
    kind: 'income',
    date,
    categoryId: 'cat-1',
    publicNote: `Catatan ${id}`,
    privateNote: '',
    postings: [{ fundId: 'fund-1', accountId: 'acc-1', amount: 50_000 }],
    reversalOf: null,
    replacesId: null,
    adjustmentOf: null,
    reason: null,
    donorName: '',
    createdByUserId: 'user-1',
    createdAt,
  };
}

describe('groupEntriesByDay', () => {
  test('labels today as Hari ini, yesterday as Kemarin, and earlier dates in Indonesian format', () => {
    const entries: EntryDto[] = [
      makeEntry('old', '2026-10-16', '2026-10-16T09:00:00.000Z'),
      makeEntry('today-early', '2026-10-18', '2026-10-18T07:00:00.000Z'),
      makeEntry('yesterday', '2026-10-17', '2026-10-17T12:00:00.000Z'),
      makeEntry('today-late', '2026-10-18', '2026-10-18T19:00:00.000Z'),
    ];

    const groups = groupEntriesByDay(entries, '2026-10-18');

    expect(groups.map((g) => ({ date: g.date, label: g.label, ids: g.entries.map((e) => e.id) }))).toEqual([
      { date: '2026-10-18', label: 'Hari ini', ids: ['today-late', 'today-early'] },
      { date: '2026-10-17', label: 'Kemarin', ids: ['yesterday'] },
      { date: '2026-10-16', label: 'Jumat, 16 Okt 2026', ids: ['old'] },
    ]);
  });

  test('computes Kemarin across month, leap-year, and year boundaries', () => {
    const marchEntries = [
      makeEntry('m1', '2026-03-01'),
      makeEntry('m2', '2026-02-28'),
      makeEntry('m3', '2026-02-27'),
    ];
    expect(groupEntriesByDay(marchEntries, '2026-03-01').map((g) => g.label)).toEqual([
      'Hari ini',
      'Kemarin',
      'Jumat, 27 Feb 2026',
    ]);

    const leapEntries = [makeEntry('l1', '2024-02-29')];
    expect(groupEntriesByDay(leapEntries, '2024-03-01').map((g) => g.label)).toEqual(['Kemarin']);

    const newYearEntries = [makeEntry('y1', '2025-12-31')];
    expect(groupEntriesByDay(newYearEntries, '2026-01-01').map((g) => g.label)).toEqual(['Kemarin']);
  });

  test('preserves input order when date and createdAt are identical and handles empty input', () => {
    expect(groupEntriesByDay([], '2026-10-18')).toEqual([]);

    const sameTime = [
      makeEntry('second-written', '2026-10-18', '2026-10-18T10:00:00.000Z'),
      makeEntry('first-written', '2026-10-18', '2026-10-18T10:00:00.000Z'),
    ];
    const grouped = groupEntriesByDay(sameTime, '2026-10-18');
    expect(grouped[0]?.entries.map((e) => e.id)).toEqual(['second-written', 'first-written']);
  });

  test('formats future dates without mislabeling them as Hari ini or Kemarin', () => {
    const future = [
      makeEntry('f1', '2026-10-17'),
      makeEntry('t1', '2026-10-16'),
    ];
    const grouped = groupEntriesByDay(future, '2026-10-16');
    expect(grouped.map((g) => g.label)).toEqual(['Sabtu, 17 Okt 2026', 'Hari ini']);
  });
});
