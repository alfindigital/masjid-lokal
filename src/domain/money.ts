import { fail, ok, type Result } from './errors';
import { MAX_RUPIAH } from './limits';

export const CURRENCIES = ['IDR', 'USD', 'MYR', 'SAR'] as const;
export type Currency = (typeof CURRENCIES)[number];

/** Unsigned, ungrouped input. Legacy grouped IDR fields use parseRupiah. */
export function parseMoney(text: string, currency: Currency): number | null {
  const input = text.trim();
  if (currency === 'IDR') {
    const value = Number(input);
    return PLAIN.test(input) && isRupiah(value) ? value : null;
  }
  if (!CURRENCIES.includes(currency)) return null;
  const match = /^(0|[1-9]\d{0,10})(?:[.,](\d{1,2}))?$/.exec(input);
  if (!match) return null;
  const value = Number(String(match[1]) + (match[2] ?? '').padEnd(2, '0'));
  return isRupiah(value) ? value : null;
}

export function formatMoney(value: number, currency: Currency, locale = 'id-ID'): string {
  const digits = currency === 'IDR' ? 0 : 2;
  return new Intl.NumberFormat(locale, {
    style: 'currency', currency, currencyDisplay: 'code',
    minimumFractionDigits: digits, maximumFractionDigits: digits,
  }).format(digits === 0 ? value : value / 100);
}

/** True for a safe integer whose absolute value is within the cap. */
export function isRupiah(value: number): boolean {
  return Number.isSafeInteger(value) && Math.abs(value) <= MAX_RUPIAH;
}

/** True for a positive rupiah amount, as typed by the operator. */
export function isPositiveRupiah(value: number): boolean {
  return isRupiah(value) && value > 0;
}

// "0", or digits without a leading zero, optionally grouped by "." in threes.
const PLAIN = /^(?:0|[1-9][0-9]*)$/;
const GROUPED = /^[1-9][0-9]{0,2}(?:\.[0-9]{3})+$/;
// The cap has 13 digits; anything longer is out of range before Number().
const MAX_DIGITS = 13;

/**
 * Parses operator text into integer rupiah (TECH_SPEC §4). Accepts `12500` or
 * `12.500`; rejects comma, decimals, exponent, sign, `Rp`, bad grouping,
 * leading zeros and results over the cap. Display formatting lives in the UI.
 */
export function parseRupiah(text: string): Result<number> {
  const trimmed = text.trim();
  if (!PLAIN.test(trimmed) && !GROUPED.test(trimmed)) {
    return fail('VALIDATION_ERROR', 'Nominal harus berupa angka rupiah, contoh 12500 atau 12.500.');
  }
  const digits = trimmed.replaceAll('.', '');
  const value = Number(digits);
  if (digits.length > MAX_DIGITS || !isRupiah(value)) {
    return fail('LIMIT_EXCEEDED', 'Nominal melebihi batas Rp1.000.000.000.000.');
  }
  return ok(value);
}
