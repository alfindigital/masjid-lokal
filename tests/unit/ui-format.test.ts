import { describe, expect, test } from 'vitest';
import { todayIn } from '../../src/app/boundary';
import { formatDate, formatDateTime, formatRupiah, formatRupiahInput, formatSignedRupiah } from '../../src/ui/format';

// Display formatting at the UI boundary (DESIGN_SPEC §1, brief T04): one IDR
// formatter without the locale's space, so screen text is stable across ICU data.

describe('formatRupiah', () => {
  test('formats integer rupiah with Indonesian grouping and no space', () => {
    expect(formatRupiah(1_200_000)).toBe('Rp1.200.000');
  });

  test('formats zero', () => {
    expect(formatRupiah(0)).toBe('Rp0');
  });

  test('formats a negative value with a leading minus', () => {
    expect(formatRupiah(-50_000)).toBe('-Rp50.000');
  });

  test('formats the cap without truncation', () => {
    expect(formatRupiah(1_000_000_000_000)).toBe('Rp1.000.000.000.000');
  });

  test('is exactly the brief formatter', () => {
    const brief = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(987654).replace(/\s/g, '');
    expect(formatRupiah(987654)).toBe(brief);
  });
});

describe('formatSignedRupiah', () => {
  test('adds a plus sign to positive values', () => {
    expect(formatSignedRupiah(200_000)).toBe('+Rp200.000');
  });

  test('keeps the minus on negative values', () => {
    expect(formatSignedRupiah(-200_000)).toBe('-Rp200.000');
  });
});

describe('formatRupiahInput', () => {
  test('groups digits the way parseRupiah accepts them', () => {
    expect(formatRupiahInput(1_200_000)).toBe('1.200.000');
    expect(formatRupiahInput(500)).toBe('500');
  });

  test('uses the absolute value', () => {
    expect(formatRupiahInput(-50_000)).toBe('50.000');
  });
});

describe('formatDate', () => {
  test('formats a business date in Indonesian without a time-zone shift', () => {
    expect(formatDate('2026-10-17')).toBe('17 Okt 2026');
    expect(formatDate('2026-01-01')).toBe('1 Jan 2026');
  });
});

describe('formatDateTime (report issue time, FR-05 metadata)', () => {
  test('shows a UTC timestamp in the book time zone with its Indonesian abbreviation', () => {
    expect(formatDateTime('2026-10-24T03:15:00.000Z', 'Asia/Jakarta')).toBe('24 Okt 2026 10.15 WIB');
    expect(formatDateTime('2026-10-23T16:05:00.000Z', 'Asia/Makassar')).toBe('24 Okt 2026 00.05 WITA');
    expect(formatDateTime('2026-10-23T14:59:00.000Z', 'Asia/Jayapura')).toBe('23 Okt 2026 23.59 WIT');
  });
});

describe('todayIn (book time zone, TECH_SPEC §2.1)', () => {
  const instant = new Date('2026-10-23T17:30:00.000Z');

  test('Asia/Jakarta (UTC+7) is already the next day', () => {
    expect(todayIn('Asia/Jakarta', instant)).toBe('2026-10-24');
  });

  test('Asia/Jayapura (UTC+9) is the next day', () => {
    expect(todayIn('Asia/Jayapura', new Date('2026-10-23T14:59:00.000Z'))).toBe('2026-10-23');
    expect(todayIn('Asia/Jayapura', new Date('2026-10-23T15:00:00.000Z'))).toBe('2026-10-24');
  });

  test('Asia/Makassar (UTC+8)', () => {
    expect(todayIn('Asia/Makassar', new Date('2026-10-23T15:59:00.000Z'))).toBe('2026-10-23');
  });
});
