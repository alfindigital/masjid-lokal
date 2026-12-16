import { Buffer } from 'node:buffer';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { capacityStatus, checkCandidateBytes, serializedByteLength, utf8ByteLength } from '../../src/domain/capacity';
import { postEntry } from '../../src/domain/commands';
import { ENVELOPE_RESERVE_BYTES } from '../../src/domain/limits';
import type { Dataset } from '../../src/domain/model';
import { withRevision } from '../../src/domain/trusted';
import { validateDataset } from '../../src/domain/validate';
import { capacityNotice } from '../../src/features/ledger/ledger-view';
import { createMemoryRepository } from '../../src/storage/memory';
import { cashInput, goldenBook, opCash, unwrap } from '../fixtures/book';

// F3 (final fix wave, NFR-02): the serialized size of a trusted dataset is counted
// once and carried through the repository's revision change; the counter is a
// surrogate-correct charCodeAt loop equal to real UTF-8 (TextEncoder/Buffer).

const fresh = (data: Dataset) => Buffer.byteLength(JSON.stringify(data), 'utf8') + ENVELOPE_RESERVE_BYTES;

afterEach(() => { vi.restoreAllMocks(); });

describe('utf8ByteLength (charCodeAt loop)', () => {
  const samples = [
    '', 'abc', 'Rp1.000', 'é', 'ß', '€', 'ह', 'مسجد', '😀', '👨‍👩‍👧', 'a😀b€', '"\\\n', '\u007f\u0080߿ࠀ￿',
    '😀\ud83d', // pair + lone high surrogate at the end
    '\ude00x', // lone low surrogate first
    'x\ud800y', // lone high surrogate in the middle
    '􏿿', // highest astral code point
  ];
  for (const text of samples) {
    test(`equals the real UTF-8 length: ${JSON.stringify(text)}`, () => {
      expect(utf8ByteLength(text)).toBe(new TextEncoder().encode(text).length);
    });
  }

  test('JSON of a dataset with multi-byte and surrogate text counts like Buffer', () => {
    const data = unwrap(postEntry(goldenBook(), { ...cashInput('income', 30, '2026-10-20', opCash(5000)), publicNote: 'Infak 😀 مسجد € é', privateNote: '\ud800 lone' }));
    expect(serializedByteLength(structuredClone(data))).toBe(fresh(data));
  });
});

describe('byte length cache per trusted dataset', () => {
  test('a trusted dataset is serialized once; later calls hit the cache', () => {
    const data = unwrap(validateDataset(structuredClone(goldenBook())));
    const stringify = vi.spyOn(JSON, 'stringify');
    const first = serializedByteLength(data);
    serializedByteLength(data);
    capacityStatus(data);
    checkCandidateBytes(data, 'intake');
    expect(stringify).toHaveBeenCalledTimes(1);
    expect(first).toBe(fresh(data));
  });

  test('an untrusted object is never cached (it could change)', () => {
    const data = structuredClone(goldenBook());
    const before = serializedByteLength(data);
    data.book.name = 'Masjid Contoh Yang Lebih Panjang';
    expect(serializedByteLength(data)).toBe(before + 'Masjid Contoh Yang Lebih Panjang'.length - 'Masjid Contoh'.length);
  });

  for (const [from, to] of [[0, 1], [9, 10], [99, 100], [10, 9], [999_999, 1_000_000], [5, 5]] as const) {
    test(`withRevision ${String(from)} → ${String(to)} carries an exact cached length`, () => {
      const base = withRevision(goldenBook(), from);
      serializedByteLength(base);
      const next = withRevision(base, to);
      const stringify = vi.spyOn(JSON, 'stringify');
      const carried = serializedByteLength(next);
      expect(stringify).not.toHaveBeenCalled();
      stringify.mockRestore();
      expect(carried).toBe(fresh(next));
    });
  }

  test('a domain command counts its candidate once; commit, capacity notice and the next budget check reuse it', async () => {
    const repo = createMemoryRepository();
    const book = unwrap(await repo.commit(null, goldenBook()));
    const stringify = vi.spyOn(JSON, 'stringify');
    const candidate = unwrap(postEntry(book, cashInput('income', 31, '2026-10-20', opCash(1000))));
    expect(stringify).toHaveBeenCalledTimes(1);
    const saved = unwrap(await repo.commit(book.revision, candidate));
    capacityNotice(saved);
    capacityStatus(saved);
    expect(stringify).toHaveBeenCalledTimes(1);
    stringify.mockRestore();
    expect(serializedByteLength(saved)).toBe(fresh(saved));
    expect(saved.revision).toBe(book.revision + 1);
  });
});
