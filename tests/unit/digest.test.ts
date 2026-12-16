import { createHash } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { canonicalJson, sha256Hex } from '../../src/domain/digest';

// TECH_SPEC §4/§5: SHA-256 pure-JS bundled locally (no Web Crypto, works on a
// file URL), over the UTF-8 bytes of a canonical JSON (sorted keys, array order
// kept). Node's crypto is only the reference implementation in these tests.

const reference = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

describe('sha256Hex', () => {
  test('matches the FIPS 180-2 test vector for "abc"', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  test('matches the digest of the empty string', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });

  test('hashes the UTF-8 bytes of multi-byte text (Rupiah sign, Arabic, emoji)', () => {
    const text = 'Rp1.000 · مسجد · 😀 · é';
    expect(sha256Hex(text)).toBe(reference(text));
  });

  test('a lone surrogate is hashed as U+FFFD, like a UTF-8 encoder', () => {
    const text = 'a\ud800b';
    expect(sha256Hex(text)).toBe(reference(text));
  });

  test('long input crosses many 64-byte blocks', () => {
    const text = 'kas masjid '.repeat(10_000);
    expect(sha256Hex(text)).toBe(reference(text));
  });
});

describe('canonicalJson', () => {
  test('sorts object keys at every depth and keeps array order', () => {
    const value = { b: 1, a: { d: [3, { z: 1, y: 2 }], c: null } };
    expect(canonicalJson(value)).toBe('{"a":{"c":null,"d":[3,{"y":2,"z":1}]},"b":1}');
  });

  test('two objects with the same content in different key order are identical', () => {
    expect(canonicalJson({ x: 'a', y: [1, 2] })).toBe(canonicalJson({ y: [1, 2], x: 'a' }));
  });

  test('array order is significant', () => {
    expect(canonicalJson([1, 2])).not.toBe(canonicalJson([2, 1]));
  });

  test('strings are JSON-escaped, so a value cannot fake structure', () => {
    expect(canonicalJson({ a: '","b":"x' })).toBe('{"a":"\\",\\"b\\":\\"x"}');
  });
});
