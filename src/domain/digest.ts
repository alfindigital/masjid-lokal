import { sha256 } from '@noble/hashes/sha2.js';

// Content digests (TECH_SPEC §4/§5). SHA-256 comes from the bundled pure-JS
// @noble/hashes (MIT), synchronous and without Web Crypto, so the portable file
// computes the same digest on a file URL. The backup identity (T06) and the
// CSV fingerprint (T07) share this module. A digest identifies content; it is
// never authentication.

const HEX = Array.from({ length: 256 }, (_, byte) => byte.toString(16).padStart(2, '0'));

/** Code point at `index`, a lone surrogate read as U+FFFD; `size` is its UTF-16 length. */
function codePointAt(text: string, index: number): { code: number; size: number } {
  const code = text.charCodeAt(index);
  if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
    const next = text.charCodeAt(index + 1);
    if (next >= 0xdc00 && next <= 0xdfff) return { code: 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00), size: 2 };
  }
  return { code: code >= 0xd800 && code <= 0xdfff ? 0xfffd : code, size: 1 };
}

const utf8Width = (code: number) => (code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4);

/** UTF-8 bytes without TextEncoder (the domain stays free of platform APIs); a lone surrogate becomes U+FFFD. */
export function utf8Bytes(text: string): Uint8Array {
  let length = 0;
  for (let index = 0; index < text.length;) {
    const { code, size } = codePointAt(text, index);
    length += utf8Width(code);
    index += size;
  }
  const out = new Uint8Array(length);
  let at = 0;
  for (let index = 0; index < text.length;) {
    const { code, size } = codePointAt(text, index);
    index += size;
    if (code < 0x80) {
      out[at++] = code;
    } else if (code < 0x800) {
      out[at++] = 0xc0 | (code >> 6);
      out[at++] = 0x80 | (code & 0x3f);
    } else if (code < 0x10000) {
      out[at++] = 0xe0 | (code >> 12);
      out[at++] = 0x80 | ((code >> 6) & 0x3f);
      out[at++] = 0x80 | (code & 0x3f);
    } else {
      out[at++] = 0xf0 | (code >> 18);
      out[at++] = 0x80 | ((code >> 12) & 0x3f);
      out[at++] = 0x80 | ((code >> 6) & 0x3f);
      out[at++] = 0x80 | (code & 0x3f);
    }
  }
  return out;
}

/** Lowercase hex SHA-256 of the UTF-8 bytes of `text`. */
export function sha256Hex(text: string): string {
  const digest = sha256(utf8Bytes(text));
  let hex = '';
  for (const byte of digest) hex += HEX[byte] ?? '';
  return hex;
}

/** JSON with object keys sorted at every depth and array order kept (TECH_SPEC §5 canonical dataset). */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).filter((key) => record[key] !== undefined).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
  }
  // JSON.stringify returns undefined for undefined/functions at runtime, despite its declared type.
  const text = JSON.stringify(value) as string | undefined;
  return text ?? 'null';
}
