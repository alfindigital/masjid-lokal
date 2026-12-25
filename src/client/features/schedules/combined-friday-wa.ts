import { english } from '../../ui/i18n';
import { bookCurrency } from '../../ui/book-money';
import type { LocalDate, Period, Summary, TimeZone } from '../../../domain/model';
import { isLocalDate } from '../../../domain/primitives';
import { addDays, weekday } from '../../../domain/report-modes';
import {
  formatCombinedFridayWaText,
  isAnnouncementActiveOn,
  pickUpcomingFridaySchedule,
} from '../../../domain/schedule';
import type {
  AnnouncementDto,
  FridayScheduleDto,
  PublicAnnouncementDto,
  PublicFridayScheduleDto,
  PublicRegularStudyDto,
  RegularStudyDto,
} from '../../../shared/contracts';
import { formatDateTime } from '../../ui/format';

export function nextUpcomingFriday(today: LocalDate): LocalDate {
  if (!isLocalDate(today)) return today;
  const offset = (5 - weekday(today) + 7) % 7;
  return addDays(today, offset);
}

/** Projects only public allowlist fields so internal notes never reach WA text. */
export function toPublicFridaySchedule(item: FridayScheduleDto): PublicFridayScheduleDto {
  return {
    id: item.id,
    fridayDate: item.fridayDate,
    khatib: item.khatib,
    imam: item.imam,
    muazin: item.muazin,
    bilal: item.bilal,
    topic: item.topic,
  };
}

/** Projects only public allowlist fields so internal study notes never reach WA text. */
export function toPublicRegularStudy(item: RegularStudyDto): PublicRegularStudyDto {
  return {
    id: item.id,
    title: item.title,
    dayOfWeek: item.dayOfWeek,
    startTime: item.startTime,
    speaker: item.speaker,
    location: item.location,
  };
}

/** Projects only public allowlist fields for active public announcements. */
export function toPublicAnnouncement(item: AnnouncementDto): PublicAnnouncementDto {
  return {
    id: item.id,
    title: item.title,
    body: item.body,
    startsAt: item.startsAt,
    endsAt: item.endsAt,
  };
}

export interface BuildCombinedFridayWaInput {
  masjid: {
    name: string;
    city: string;
    slug: string;
    timeZone: TimeZone;
    publicEnabled: boolean;
  };
  report: {
    period: Period;
    summary: Summary;
    issuedAt: string;
  };
  fundLabel?: string | undefined;
  accountLabel?: string | undefined;
  fridaySchedules: readonly FridayScheduleDto[];
  studies: readonly RegularStudyDto[];
  announcements: readonly AnnouncementDto[];
  today: LocalDate;
  preferPeriodMatch?: boolean | undefined;
  origin?: string | undefined;
}

function selectFridaySchedule(
  schedules: readonly FridayScheduleDto[],
  today: LocalDate,
  period: Period,
  preferPeriodMatch: boolean,
): FridayScheduleDto | null {
  const inPeriod = (): FridayScheduleDto | null =>
    schedules.find((item) => item.fridayDate >= period.from && item.fridayDate <= period.to) ??
    null;

  if (preferPeriodMatch && period.to < today) {
    const matched = inPeriod();
    if (matched !== null) return matched;
  }

  const upcoming = pickUpcomingFridaySchedule(schedules, today);
  if (upcoming !== null) return upcoming;

  return inPeriod();
}

export function buildCombinedFridayWaText(input: BuildCombinedFridayWaInput): string {
  const selectedFriday = selectFridaySchedule(
    input.fridaySchedules,
    input.today,
    input.report.period,
    input.preferPeriodMatch ?? false,
  );

  const activeStudies = input.studies
    .filter((study) => study.isActive)
    .slice()
    .sort(
      (a, b) =>
        a.dayOfWeek - b.dayOfWeek ||
        a.startTime.localeCompare(b.startTime) ||
        a.title.localeCompare(b.title, 'id-ID'),
    )
    .map(toPublicRegularStudy);

  const activePublicAnnouncements = input.announcements
    .filter((ann) => ann.showOnPublic && isAnnouncementActiveOn(ann, input.today))
    .map(toPublicAnnouncement);

  const origin =
    input.origin ?? (typeof window !== 'undefined' ? window.location.origin : '');
  const publicUrl =
    input.masjid.publicEnabled && origin !== ''
      ? `${origin}/m/${encodeURIComponent(input.masjid.slug)}${english ? '?lang=en' : ''}`
      : undefined;

  return formatCombinedFridayWaText({
    english, currency: bookCurrency(),
    masjidName: input.masjid.name,
    masjidCity: input.masjid.city,
    period: input.report.period,
    summary: input.report.summary,
    ...(input.fundLabel !== undefined ? { fundLabel: input.fundLabel } : {}),
    ...(input.accountLabel !== undefined ? { accountLabel: input.accountLabel } : {}),
    fridaySchedule: selectedFriday === null ? null : toPublicFridaySchedule(selectedFriday),
    regularStudies: activeStudies,
    announcements: activePublicAnnouncements,
    ...(publicUrl !== undefined ? { publicUrl } : {}),
    issuedAt: formatDateTime(input.report.issuedAt, input.masjid.timeZone),
  });
}
