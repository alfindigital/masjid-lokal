import { formatMoney, type Currency } from './money';
import type {
  PublicAnnouncementDto,
  PublicFridayScheduleDto,
  PublicRegularStudyDto,
} from '../shared/contracts';
import type { LocalDate, Period, Summary } from './model';
import { isLocalDate } from './primitives';
import { weekday } from './report-modes';

// Pure Wave 2 schedule, regular study, announcement, and combined Friday WA formatter (FR-11).
// Zero DOM, React, Worker, D1, or Node API dependencies.

const FRIDAY_WEEKDAY = 5;
const CLOCK_TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const LINE_BREAK_RUN = new RegExp(
  `[\\r\\n\\v\\f${String.fromCharCode(0x85, 0x2028, 0x2029)}]+`,
  'g',
);
const DAY_LABELS = ['Ahad', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'] as const;
const MONTH_ABBR = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
] as const;

/** Collapses line breaks in user-supplied text so a single field never injects fake lines. */
function oneLine(value: string): string {
  return value.replace(LINE_BREAK_RUN, ' ').trim();
}

function formatShortDate(date: LocalDate, english: boolean): string {
  if (!isLocalDate(date)) return oneLine(date);
  const parts = date.split('-');
  const year = parts[0] ?? '';
  const monthIndex = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  const monthName = (english ? ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'] : MONTH_ABBR)[monthIndex];
  if (monthName === undefined || !Number.isInteger(day)) return oneLine(date);
  return `${String(day)} ${monthName} ${year}`;
}

function formatRupiah(value: number): string {
  const abs = Math.abs(Math.trunc(value));
  const grouped = String(abs).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return value < 0 ? `-Rp${grouped}` : `Rp${grouped}`;
}

/** True only when `date` is a valid Gregorian `YYYY-MM-DD` date that falls on a Friday. */
export function isFridayDate(date: LocalDate): boolean {
  return isLocalDate(date) && weekday(date) === FRIDAY_WEEKDAY;
}

/** True only for strict 24-hour clock strings `HH:MM` (`00:00`..`23:59`). */
export function isValidClockTime(value: string): boolean {
  return CLOCK_TIME_RE.test(value);
}

/** Maps canonical weekday index `0..6` (`0=Ahad` .. `6=Sabtu`) to Indonesian day names. */
export function dayOfWeekLabel(dayOfWeek: number, english = false): string {
  if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) {
    throw new RangeError(`dayOfWeek must be an integer between 0 and 6: ${String(dayOfWeek)}`);
  }
  const label = (english ? ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'] : DAY_LABELS)[dayOfWeek];
  if (label === undefined) {
    throw new RangeError(`dayOfWeek is out of range: ${String(dayOfWeek)}`);
  }
  return label;
}

/** True when announcement `[startsAt, endsAt]` is valid and active on `today` (inclusive). */
export function isAnnouncementActiveOn(
  ann: { startsAt: LocalDate; endsAt: LocalDate | null },
  today: LocalDate,
): boolean {
  if (!isLocalDate(today) || !isLocalDate(ann.startsAt)) {
    return false;
  }
  if (ann.endsAt !== null) {
    if (!isLocalDate(ann.endsAt) || ann.endsAt < ann.startsAt || today > ann.endsAt) {
      return false;
    }
  }
  return ann.startsAt <= today;
}

/** Picks the nearest Friday schedule on or after `today` without mutating or sorting `schedules`. */
export function pickUpcomingFridaySchedule<T extends { fridayDate: LocalDate }>(
  schedules: readonly T[],
  today: LocalDate,
): T | null {
  if (!isLocalDate(today)) return null;

  let best: T | null = null;
  for (const item of schedules) {
    if (!isLocalDate(item.fridayDate)) continue;
    if (item.fridayDate < today) continue;
    if (best === null || item.fridayDate < best.fridayDate) {
      best = item;
    }
  }
  return best;
}

export interface CombinedFridayWaInput {
  currency?: Currency;
  english?: boolean;
  masjidName: string;
  masjidCity?: string;
  period: Period;
  summary: Summary;
  fundLabel?: string;
  accountLabel?: string;
  fridaySchedule: PublicFridayScheduleDto | null;
  regularStudies: readonly PublicRegularStudyDto[];
  announcements: readonly PublicAnnouncementDto[];
  publicUrl?: string;
  issuedAt?: string;
}

function appendIfNonEmpty(lines: string[], label: string, rawValue: string): void {
  const clean = oneLine(rawValue);
  if (clean !== '') {
    lines.push(`${label}: ${clean}`);
  }
}

/**
 * Formats a combined Friday WhatsApp announcement text (Kas Jumat + Khatib/Imam/Muazin + Kajian + Pengumuman).
 * Flattens all user strings to single lines and strictly ignores any private notes/reasons.
 */
export function formatCombinedFridayWaText(input: CombinedFridayWaInput): string {
  const english = input.english === true;
  const currency = input.currency ?? 'IDR';
  const tr = (id: string, en: string) => english ? en : id;
  const amount = (value: number) => currency === 'IDR' && !english
    ? formatRupiah(value)
    : formatMoney(value, currency, tr('id-ID', 'en-US'));
  const masjidName = oneLine(input.masjidName) || tr('Masjid', 'Mosque');
  const masjidCity = input.masjidCity === undefined ? '' : oneLine(input.masjidCity);
  const headerTitle =
    masjidCity === ''
      ? `${tr('Pengumuman Jumat', 'Friday announcement:')} ${masjidName}`
      : `${tr('Pengumuman Jumat', 'Friday announcement:')} ${masjidName} (${masjidCity})`;

  const lines: string[] = [
    headerTitle,
    `${tr('Periode Kas', 'Reporting period')}: ${formatShortDate(input.period.from, english)} ${tr('s.d.', 'to')} ${formatShortDate(input.period.to, english)}`,
    '',
    tr('Ringkasan Kas Jumat:', 'Friday cash summary:'),
  ];
  if (input.fundLabel !== undefined) {
    appendIfNonEmpty(lines, tr('Dana', 'Fund'), input.fundLabel);
  }
  if (input.accountLabel !== undefined) {
    appendIfNonEmpty(lines, tr('Akun', 'Account'), input.accountLabel);
  }
  lines.push(`${tr('Saldo sebelum periode', 'Previous balance')}: ${amount(input.summary.openingBalance)}`);

  if (input.summary.openingMovements !== 0) {
    lines.push(`${tr('Saldo awal dicatat', 'Opening balance recorded')}: ${amount(input.summary.openingMovements)}`);
  }
  if (input.summary.adjustments !== 0) {
    lines.push(`${tr('Koreksi saldo awal', 'Opening balance adjustment')}: ${amount(input.summary.adjustments)}`);
  }
  lines.push(
    `${tr('Uang masuk', 'Income')}: ${amount(input.summary.income)}`,
    `${tr('Uang keluar', 'Expenses')}: ${amount(input.summary.expense)}`,
  );
  if (input.summary.transferIn !== 0 || input.summary.transferOut !== 0) {
    lines.push(
      `Transfer: ${tr('Masuk', 'In')} ${amount(input.summary.transferIn)} / ${tr('Keluar', 'Out')} ${amount(input.summary.transferOut)}`,
    );
  }
  lines.push(`${tr('Saldo akhir', 'Closing balance')}: ${amount(input.summary.closingBalance)}`);

  if (input.fridaySchedule !== null) {
    lines.push('', `${tr('Jadwal Jumat', 'Friday service')} (${formatShortDate(input.fridaySchedule.fridayDate, english)}):`);
    appendIfNonEmpty(lines, tr('Khatib', 'Speaker'), input.fridaySchedule.khatib);
    appendIfNonEmpty(lines, 'Imam', input.fridaySchedule.imam);
    appendIfNonEmpty(lines, tr('Muazin', 'Muezzin'), input.fridaySchedule.muazin);
    appendIfNonEmpty(lines, 'Bilal', input.fridaySchedule.bilal);
    appendIfNonEmpty(lines, tr('Topik', 'Topic'), input.fridaySchedule.topic);
  }

  if (input.regularStudies.length > 0) {
    lines.push('', tr('Kajian Rutin:', 'Study groups:'));
    for (const study of input.regularStudies) {
      const dayLabel = dayOfWeekLabel(study.dayOfWeek, english);
      const time = oneLine(study.startTime);
      const title = oneLine(study.title);
      const speaker = oneLine(study.speaker);
      const location = oneLine(study.location);
      const metaParts = [speaker, location].filter((part) => part !== '').join(', ');
      const suffix = metaParts === '' ? '' : ` (${metaParts})`;
      lines.push(`- ${dayLabel} ${time}: ${title}${suffix}`);
    }
  }

  if (input.announcements.length > 0) {
    lines.push('', tr('Pengumuman:', 'Announcements:'));
    for (const ann of input.announcements) {
      const title = oneLine(ann.title);
      const body = oneLine(ann.body);
      lines.push(body === '' ? `- ${title}` : `- ${title}: ${body}`);
    }
  }

  const publicUrl = input.publicUrl === undefined ? '' : oneLine(input.publicUrl);
  const issuedAt = input.issuedAt === undefined ? '' : oneLine(input.issuedAt);
  if (publicUrl !== '' || issuedAt !== '') {
    lines.push('');
    if (publicUrl !== '') {
      lines.push(`${tr('Info lengkap', 'Details')}: ${publicUrl}`);
    }
    if (issuedAt !== '') {
      lines.push(`${tr('Diterbitkan', 'Issued')}: ${issuedAt}`);
    }
  }

  return lines.join('\n');
}
