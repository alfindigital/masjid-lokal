import { locale } from '../../ui/i18n';
import { t } from '../../ui/i18n';
import type { LocalDate } from '../../../domain/model';
import { isLocalDate } from '../../../domain/primitives';
import { addDays } from '../../../domain/report-modes';
import type { EntryDto } from '../../../shared/contracts';

export interface DayEntryGroup {
  date: LocalDate;
  label: string;
  entries: EntryDto[];
}

const DAY_HEADING_FORMATTER = new Intl.DateTimeFormat(locale, {
  weekday: 'long',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

export function formatDayHeading(date: LocalDate, today: LocalDate): string {
  if (date === today) return t("Hari ini", "Today");
  if (isLocalDate(today) && date === addDays(today, -1)) return t("Kemarin", "Yesterday");
  if (!isLocalDate(date)) return date;
  const [year, month, day] = date.split('-').map(Number);
  if (year === undefined || month === undefined || day === undefined) return date;
  return DAY_HEADING_FORMATTER.format(new Date(Date.UTC(year, month - 1, day))).replace(
    /\s+/g,
    ' ',
  );
}

/**
 * Groups ledger entries by business date, sorting groups newest-date-first and
 * keeping newest entries on top within each day.
 */
export function groupEntriesByDay(
  entries: readonly EntryDto[],
  today: LocalDate,
): DayEntryGroup[] {
  if (entries.length === 0) return [];

  const sorted = [...entries].sort((a, b) => {
    if (a.date !== b.date) return a.date > b.date ? -1 : 1;
    if (a.createdAt !== b.createdAt) return a.createdAt > b.createdAt ? -1 : 1;
    return 0;
  });

  const groups: DayEntryGroup[] = [];

  for (const entry of sorted) {
    const currentGroup = groups.at(-1);
    if (currentGroup?.date !== entry.date) {
      groups.push({
        date: entry.date,
        label: formatDayHeading(entry.date, today),
        entries: [entry],
      });
    } else {
      currentGroup.entries.push(entry);
    }
  }

  return groups;
}
