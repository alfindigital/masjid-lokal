import { fail, ok, type Result } from './errors';
import { MAX_RUPIAH } from './limits';
import { isPositiveRupiah, isRupiah, parseRupiah } from './money';

// Pure integer Rupiah expression evaluator and live input formatter (FR-03, Review Focus #3).
// Recursive-descent parser (parseExpr -> parseTerm -> parseFactor) with zero dynamic code execution.

const MAX_EXPRESSION_LENGTH = 200;
const MAX_PAREN_DEPTH = 32;

type BinaryOp = '+' | '-' | '*' | '/';

type Token =
  | { kind: 'number'; value: number }
  | { kind: 'op'; op: BinaryOp }
  | { kind: 'lparen' }
  | { kind: 'rparen' };

function isAsciiDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9';
}

function isAsciiLetter(ch: string): boolean {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z');
}

function isWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
}

function tokenize(expr: string): Result<Token[]> {
  const trimmed = expr.trim();
  if (trimmed === '') {
    return fail('VALIDATION_ERROR', 'Masukkan nominal atau perhitungan rupiah.');
  }
  if (trimmed.length > MAX_EXPRESSION_LENGTH) {
    return fail('VALIDATION_ERROR', 'Perhitungan terlalu panjang. Maksimal 200 karakter.');
  }

  const tokens: Token[] = [];
  let i = 0;

  while (i < trimmed.length) {
    const ch = trimmed.charAt(i);
    if (isWhitespace(ch)) {
      i += 1;
      continue;
    }

    if (isAsciiDigit(ch)) {
      const start = i;
      while (i < trimmed.length) {
        const current = trimmed.charAt(i);
        if (isAsciiDigit(current) || current === '.') {
          i += 1;
        } else {
          break;
        }
      }
      const rawNumber = trimmed.slice(start, i);
      const nextChar = i < trimmed.length ? trimmed.charAt(i) : '';
      if (rawNumber === '0' && (nextChar === 'x' || nextChar === 'X')) {
        return fail('VALIDATION_ERROR', 'Format nominal tidak valid. Gunakan angka desimal rupiah.');
      }
      const parsed = parseRupiah(rawNumber);
      if (!parsed.ok) return parsed;
      tokens.push({ kind: 'number', value: parsed.value });
      continue;
    }

    if (ch === '+') {
      tokens.push({ kind: 'op', op: '+' });
      i += 1;
      continue;
    }

    if (ch === '-' || ch === '\u2212') {
      tokens.push({ kind: 'op', op: '-' });
      i += 1;
      continue;
    }

    if (ch === '*' || ch === '\u00D7') {
      tokens.push({ kind: 'op', op: '*' });
      i += 1;
      continue;
    }

    if (ch === 'x' || ch === 'X') {
      const prevChar = i > 0 ? trimmed.charAt(i - 1) : '';
      const nextChar = i + 1 < trimmed.length ? trimmed.charAt(i + 1) : '';
      if (isAsciiLetter(prevChar) || isAsciiLetter(nextChar)) {
        return fail(
          'VALIDATION_ERROR',
          'Karakter atau penulisan nominal tidak valid. Gunakan angka, titik ribuan, kurung, dan operator +, -, *, /.',
        );
      }
      tokens.push({ kind: 'op', op: '*' });
      i += 1;
      continue;
    }

    if (ch === '/' || ch === '\u00F7') {
      tokens.push({ kind: 'op', op: '/' });
      i += 1;
      continue;
    }

    if (ch === '(') {
      tokens.push({ kind: 'lparen' });
      i += 1;
      continue;
    }

    if (ch === ')') {
      tokens.push({ kind: 'rparen' });
      i += 1;
      continue;
    }

    return fail(
      'VALIDATION_ERROR',
      'Karakter atau penulisan nominal tidak valid. Gunakan angka, titik ribuan, kurung, dan operator +, -, *, /.',
    );
  }

  return ok(tokens);
}

const OVERFLOW_MESSAGE = 'Hasil perhitungan melebihi batas Rp1.000.000.000.000.';

class ExpressionParser {
  private readonly tokens: readonly Token[];
  private pos = 0;
  private depth = 0;

  constructor(tokens: readonly Token[]) {
    this.tokens = tokens;
  }

  hasRemaining(): boolean {
    return this.pos < this.tokens.length;
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  parseExpr(): Result<number> {
    const first = this.parseTerm();
    if (!first.ok) return first;
    let acc = first.value;

    for (;;) {
      const token = this.peek();
      if (token?.kind !== 'op' || (token.op !== '+' && token.op !== '-')) {
        return ok(acc);
      }
      this.pos += 1;
      const right = this.parseTerm();
      if (!right.ok) return right;

      const next = token.op === '+' ? acc + right.value : acc - right.value;
      if (!isRupiah(next)) {
        return fail('LIMIT_EXCEEDED', OVERFLOW_MESSAGE);
      }
      acc = next === 0 ? 0 : next;
    }
  }

  private parseTerm(): Result<number> {
    const first = this.parseFactor();
    if (!first.ok) return first;
    let acc = first.value;

    for (;;) {
      const token = this.peek();
      if (token?.kind !== 'op' || (token.op !== '*' && token.op !== '/')) {
        return ok(acc);
      }
      this.pos += 1;
      const right = this.parseFactor();
      if (!right.ok) return right;

      if (token.op === '*') {
        const a = acc;
        const b = right.value;
        if (a !== 0 && b !== 0 && Math.abs(b) > Math.floor(MAX_RUPIAH / Math.abs(a))) {
          return fail('LIMIT_EXCEEDED', OVERFLOW_MESSAGE);
        }
        const product = a * b;
        if (!isRupiah(product)) {
          return fail('LIMIT_EXCEEDED', OVERFLOW_MESSAGE);
        }
        acc = product === 0 ? 0 : product;
      } else {
        if (right.value === 0) {
          return fail('VALIDATION_ERROR', 'Pembagian dengan nol tidak diperbolehkan.');
        }
        if (acc % right.value !== 0) {
          return fail('VALIDATION_ERROR', 'Hasil pembagian harus berupa bilangan bulat rupiah.');
        }
        const quotient = acc / right.value;
        if (!isRupiah(quotient)) {
          return fail('LIMIT_EXCEEDED', OVERFLOW_MESSAGE);
        }
        acc = quotient === 0 ? 0 : quotient;
      }
    }
  }

  private parseFactor(): Result<number> {
    const token = this.peek();
    if (token === undefined) {
      return fail('VALIDATION_ERROR', 'Format perhitungan tidak lengkap. Periksa kembali operator dan tanda kurung.');
    }

    if (token.kind === 'number') {
      this.pos += 1;
      return ok(token.value);
    }

    if (token.kind === 'lparen') {
      if (this.depth >= MAX_PAREN_DEPTH) {
        return fail('VALIDATION_ERROR', 'Tanda kurung terlalu dalam. Sederhanakan perhitungan Anda.');
      }
      this.pos += 1;
      this.depth += 1;
      const inner = this.parseExpr();
      this.depth -= 1;
      if (!inner.ok) return inner;

      const closing = this.peek();
      if (closing?.kind !== 'rparen') {
        return fail('VALIDATION_ERROR', 'Tanda kurung tutup tidak ditemukan.');
      }
      this.pos += 1;
      return inner;
    }

    if (token.kind === 'op' && token.op === '-') {
      return fail('VALIDATION_ERROR', 'Nominal tidak boleh diawali tanda minus.');
    }

    return fail('VALIDATION_ERROR', 'Format perhitungan tidak valid. Periksa kembali operator dan tanda kurung.');
  }
}

/**
 * Evaluates a positive integer Rupiah arithmetic expression without eval/Function.
 * Supports +, -, *, ×, x, /, ÷ (exact integer division only), parentheses, and Indonesian thousand dots.
 */
export function evaluateRupiahExpression(expr: string): Result<number> {
  const tokens = tokenize(expr);
  if (!tokens.ok) return tokens;

  const parser = new ExpressionParser(tokens.value);
  const result = parser.parseExpr();
  if (!result.ok) return result;

  if (parser.hasRemaining()) {
    return fail('VALIDATION_ERROR', 'Format perhitungan tidak valid. Pastikan setiap angka dipisahkan operator.');
  }

  if (!isPositiveRupiah(result.value)) {
    return fail('VALIDATION_ERROR', 'Hasil perhitungan harus lebih dari Rp0.');
  }

  return ok(result.value);
}

/**
 * Formats raw numeric input live with Indonesian thousand dots (e.g. "1500000" -> "1.500.000").
 * Strips non-digit characters and leading zeros; returns "" when no digits exist.
 */
export function formatRupiahInput(raw: string): string {
  const digits = raw.replace(/[^0-9]/g, '');
  if (digits === '') return '';
  const normalized = digits.replace(/^0+/, '');
  if (normalized === '') return '0';
  return normalized.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}
