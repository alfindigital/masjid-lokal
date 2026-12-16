import type { TimeZone } from '../domain/model';

// Display formatting (DESIGN_SPEC §1). One IDR formatter for the whole UI; the
// locale's (non-breaking) space is removed so text is identical on every ICU.

const RUPIAH = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
const GROUPED = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0, useGrouping: true });
const DATE = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export function formatRupiah(value: number): string {
  return RUPIAH.format(value).replace(/\s/g, '');
}

/** "+Rp200.000" / "-Rp200.000": for deltas such as an opening adjustment. */
export function formatSignedRupiah(value: number): string {
  return value > 0 ? `+${formatRupiah(value)}` : formatRupiah(value);
}

/** Absolute value grouped like the operator types it ("1.200.000"), accepted by parseRupiah. */
export function formatRupiahInput(value: number): string {
  return GROUPED.format(Math.abs(value));
}

/** Business date YYYY-MM-DD as "17 Okt 2026"; calendar date only, no zone shift. */
export function formatDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  if (year === undefined || month === undefined || day === undefined) return date;
  return DATE.format(new Date(Date.UTC(year, month - 1, day))).replace(/\s+/g, ' ');
}

const ZONE_LABEL: Record<TimeZone, string> = { 'Asia/Jakarta': 'WIB', 'Asia/Makassar': 'WITA', 'Asia/Jayapura': 'WIT' };

/** UTC timestamp as "24 Okt 2026 10.15 WIB" in the book's time zone (report issue time). */
export function formatDateTime(iso: string, timeZone: TimeZone): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(iso));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? '';
  return `${formatDate(`${part('year')}-${part('month')}-${part('day')}`)} ${part('hour')}.${part('minute')} ${ZONE_LABEL[timeZone]}`;
}
