import { english, locale } from './i18n';
import { t } from './i18n';
import { formatMoney } from '../../domain/money';
import { bookCurrency, foreign } from './book-money';
import type { LocalDate, TimeZone } from '../../domain/model';
import type { Role } from '../../shared/rbac';

const RUPIAH = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  maximumFractionDigits: 0,
});
const GROUPED = new Intl.NumberFormat('id-ID', {
  maximumFractionDigits: 0,
  useGrouping: true,
});
const DATE = new Intl.DateTimeFormat(locale, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

export function formatRupiah(value: number): string {
  if (foreign() || english) return formatMoney(value, bookCurrency(), locale);
  return RUPIAH.format(value).replace(/\s/g, '');
}

export function formatSignedRupiah(value: number): string {
  return value > 0 ? `+${formatRupiah(value)}` : formatRupiah(value);
}

export function formatRupiahInput(value: number): string {
  return GROUPED.format(Math.abs(value));
}

export function formatDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  if (year === undefined || month === undefined || day === undefined) return date;
  return DATE.format(new Date(Date.UTC(year, month - 1, day))).replace(/\s+/g, ' ');
}

const ZONE_LABEL: Record<TimeZone, string> = {
  'Asia/Jakarta': 'WIB',
  'Asia/Makassar': 'WITA',
  'Asia/Jayapura': 'WIT',
};

export function formatDateTime(iso: string, timeZone: TimeZone = 'Asia/Jakarta'): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(iso));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? '';
  return `${formatDate(`${part('year')}-${part('month')}-${part('day')}`)} ${part('hour')}.${part('minute')} ${ZONE_LABEL[timeZone]}`;
}

export function todayIn(timeZone: TimeZone, now: Date = new Date()): LocalDate {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

const ROLE_LABELS: Record<Role, string> = {
  admin: t("Ketua / Admin", "Chair / Admin"),
  treasurer: t("Bendahara", "Treasurer"),
  secretary: t("Sekretaris", "Secretary"),
  auditor: t("Pengawas", "Supervisor"),
};

export function formatRoleLabel(role: Role): string {
  return ROLE_LABELS[role];
}

export function formatTimeZoneLabel(timeZone: TimeZone): string {
  switch (timeZone) {
    case 'Asia/Jakarta':
      return 'WIB (Asia/Jakarta)';
    case 'Asia/Makassar':
      return 'WITA (Asia/Makassar)';
    case 'Asia/Jayapura':
      return 'WIT (Asia/Jayapura)';
  }
}
