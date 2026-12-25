import { describe, expect, test } from 'vitest';
import { MAX_RUPIAH } from '../../src/domain/limits';
import { isRupiah, parseRupiah, parseMoney, formatMoney } from '../../src/domain/money';

// TECH_SPEC §4: parseRupiah accepts ASCII digits without separators or with
// Indonesian thousands grouping, trims outer whitespace, and rejects everything else.
describe('parseRupiah grammar (TECH_SPEC §4, FR-02)', () => {
  test('plain digits parse to an integer', () => {
    expect(parseRupiah('12500')).toEqual({ ok: true, value: 12500 });
  });

  test('Indonesian thousands grouping parses to the same integer', () => {
    expect(parseRupiah('12.500')).toEqual({ ok: true, value: 12500 });
    expect(parseRupiah('1.000.000')).toEqual({ ok: true, value: 1000000 });
  });

  test('outer whitespace is trimmed', () => {
    expect(parseRupiah('  200.000\t')).toEqual({ ok: true, value: 200000 });
  });

  test('zero parses (opening may be zero; positivity is a command rule)', () => {
    expect(parseRupiah('0')).toEqual({ ok: true, value: 0 });
  });

  test.each([
    ['12.50', 'group of two digits'],
    ['1.2345', 'group of four digits'],
    ['1..000', 'empty group'],
    ['.500', 'leading separator'],
    ['500.', 'trailing separator'],
    ['1234.567', 'first group longer than three'],
  ])('invalid grouping %s is rejected (%s)', (text) => {
    expect(parseRupiah(text)).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  test.each([
    ['1e9', 'exponent'],
    ['12,5', 'decimal comma'],
    ['12500,00', 'decimal cents'],
    ['-500', 'minus sign'],
    ['+500', 'plus sign'],
    ['Rp12.500', 'currency prefix'],
    ['Infinity', 'infinity'],
    ['NaN', 'not a number'],
    ['0x10', 'hex literal'],
    ['', 'empty'],
    ['   ', 'whitespace only'],
    ['12 500', 'inner space'],
    ['١٢٣', 'non-ASCII digits'],
  ])('%s is rejected (%s)', (text) => {
    expect(parseRupiah(text)).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  test('leading zeros are rejected so a mistyped code is not read as money', () => {
    expect(parseRupiah('012500').ok).toBe(false);
    expect(parseRupiah('012.500').ok).toBe(false);
  });
});

describe('parseRupiah limits (PRODUCT_SPEC §1.2)', () => {
  test('the absolute maximum Rp1.000.000.000.000 is accepted', () => {
    expect(parseRupiah('1.000.000.000.000')).toEqual({ ok: true, value: MAX_RUPIAH });
  });

  test('one rupiah over the maximum is rejected as LIMIT_EXCEEDED', () => {
    expect(parseRupiah('1.000.000.000.001')).toMatchObject({ ok: false, error: { code: 'LIMIT_EXCEEDED' } });
    expect(parseRupiah('1000000000001')).toMatchObject({ ok: false, error: { code: 'LIMIT_EXCEEDED' } });
  });

  test('a digit string beyond safe integer range is rejected, not rounded', () => {
    expect(parseRupiah('90071992547409931').ok).toBe(false);
  });
});

describe('isRupiah numeric safety (PRODUCT_SPEC §1.2)', () => {
  test('signed safe integers within the cap are rupiah', () => {
    expect(isRupiah(0)).toBe(true);
    expect(isRupiah(-MAX_RUPIAH)).toBe(true);
    expect(isRupiah(MAX_RUPIAH)).toBe(true);
  });

  test.each([
    [MAX_RUPIAH + 1, 'over cap'],
    [-MAX_RUPIAH - 1, 'under negative cap'],
    [0.5, 'fraction'],
    [Number.NaN, 'NaN'],
    [Number.POSITIVE_INFINITY, 'infinity'],
    [Number.MAX_SAFE_INTEGER + 1, 'unsafe integer'],
  ])('%s is not rupiah (%s)', (value) => {
    expect(isRupiah(value)).toBe(false);
  });
});

describe('integer currency units', () => {
  test.each(['USD', 'MYR', 'SAR'] as const)('%s decimal units', (currency) => {
    expect(parseMoney('12.50', currency)).toBe(1250);
    expect(parseMoney('0,01', currency)).toBe(1);
    expect(parseMoney('0', currency)).toBe(0);
    expect(parseMoney('10000000000', currency)).toBe(MAX_RUPIAH);
    expect(formatMoney(-1250, currency, 'en-US')).toContain('12.50');
    expect(formatMoney(-1250, currency)).toContain(currency);
    for (const invalid of ['1.005', '1,000', '1,000.00', '1e2', '-1', '10000000000.01', '']) {
      expect(parseMoney(invalid, currency)).toBeNull();
    }
  });
  test('IDR stays whole', () => {
    expect(parseMoney('1250', 'IDR')).toBe(1250);
    expect(parseMoney('12.50', 'IDR')).toBeNull();
  });
});
