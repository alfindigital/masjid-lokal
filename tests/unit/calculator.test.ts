import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { evaluateRupiahExpression, formatRupiahInput } from '../../src/domain/calculator';

describe('evaluateRupiahExpression (Review Focus #3)', () => {
  test('evaluates mosque cash counting expressions with precedence and dot grouping', () => {
    expect(evaluateRupiahExpression('50000*8 + 20000*15')).toEqual({ ok: true, value: 700_000 });
    expect(evaluateRupiahExpression('50.000×2 - 15.000')).toEqual({ ok: true, value: 85_000 });
    expect(evaluateRupiahExpression('(10000 + 25000) * 3')).toEqual({ ok: true, value: 105_000 });
    expect(evaluateRupiahExpression('1.500.000')).toEqual({ ok: true, value: 1_500_000 });
  });

  test('supports x multiplication, ÷ and / exact integer division, and nested parentheses', () => {
    expect(evaluateRupiahExpression('50000x8 + 10000X5')).toEqual({ ok: true, value: 450_000 });
    expect(evaluateRupiahExpression('100000/4')).toEqual({ ok: true, value: 25_000 });
    expect(evaluateRupiahExpression('150.000 ÷ 3 + 25.000')).toEqual({ ok: true, value: 75_000 });
    expect(evaluateRupiahExpression('((50.000 + 25.000) * 2) / 5')).toEqual({ ok: true, value: 30_000 });
    expect(evaluateRupiahExpression('5000 - 10000 + 20000')).toEqual({ ok: true, value: 15_000 });
    expect(evaluateRupiahExpression('1.000.000.000.000')).toEqual({ ok: true, value: 1_000_000_000_000 });
  });

  test('rejects non-integer division, divide-by-zero, overflow, trailing operator, and code injection', () => {
    expect(evaluateRupiahExpression('10/3').ok).toBe(false);
    expect(evaluateRupiahExpression('50000/0').ok).toBe(false);
    expect(evaluateRupiahExpression('1000000000000*2').ok).toBe(false);
    expect(evaluateRupiahExpression('50000+').ok).toBe(false);
    expect(evaluateRupiahExpression('alert(1)').ok).toBe(false);
    expect(evaluateRupiahExpression('-5000').ok).toBe(false);
  });

  test.each([
    ['5000-5000', 'zero final result'],
    ['5000-10000', 'negative final result'],
    ['0', 'zero literal'],
    ['', 'empty input'],
    ['   ', 'whitespace only'],
    ['12.34', 'malformed dot grouping (2 trailing digits)'],
    ['1.2345', 'malformed dot grouping (4 trailing digits)'],
    ['1..000', 'double dot'],
    ['.500', 'leading dot'],
    ['500.', 'trailing dot'],
    ['012.500', 'leading zero with grouping'],
    ['012500', 'leading zero plain'],
    ['0x10', 'hex literal'],
    ['1000000000000 + 1', 'addition overflow'],
    ['1000000000000 * 1000000000000', 'multiplication overflow beyond safe integer'],
    ['(10000 + 20000', 'unclosed parenthesis'],
    ['10000 + 20000)', 'extra closing parenthesis'],
    ['()', 'empty parenthesis'],
    ['2(10000)', 'implicit multiplication'],
    ['10000++20000', 'consecutive operators'],
    ['*5000', 'leading multiplication operator'],
    ['+5000', 'leading unary plus'],
    ['50000 + -1000', 'unary minus after operator'],
    ['(5000 - 10000) / 3 + 10000', 'negative non-integer division'],
    ['('.repeat(33) + '1000' + ')'.repeat(33), 'excessive parenthesis nesting'],
    ['10000,50', 'comma decimal'],
    ['Function("return 1")()', 'code injection Function'],
    ['window.location', 'property access injection'],
  ])('rejects %s (%s) with Indonesian message free of em dashes', (expr) => {
    const result = evaluateRupiahExpression(expr);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.message.length).toBeGreaterThan(0);
      expect(result.error.message).not.toContain('—');
    }
  });

  test('overflow reports LIMIT_EXCEEDED error code', () => {
    const result = evaluateRupiahExpression('1000000000000*2');
    expect(result).toMatchObject({ ok: false, error: { code: 'LIMIT_EXCEEDED' } });
  });

  test('formats raw digits with Indonesian thousand dots live', () => {
    expect(formatRupiahInput('1500000')).toBe('1.500.000');
    expect(formatRupiahInput('00050000')).toBe('50.000');
    expect(formatRupiahInput('')).toBe('');
    expect(formatRupiahInput('0')).toBe('0');
    expect(formatRupiahInput('000')).toBe('0');
    expect(formatRupiahInput('Rp 1.250.000')).toBe('1.250.000');
    expect(formatRupiahInput('abc')).toBe('');
  });

  test('implementation uses zero eval or new Function', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/domain/calculator.ts'), 'utf8');
    expect(source).not.toMatch(/\beval\s*\(/);
    expect(source).not.toMatch(/\bnew\s+Function\b/);
  });
});
