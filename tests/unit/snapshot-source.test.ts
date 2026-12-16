import { describe, expect, test } from 'vitest';
import { serializedByteLength } from '../../src/domain/capacity';
import { snapshotSource } from '../../src/storage/policy';
import { BOOK_ID, makeBook, testUuid } from '../fixtures/book';

// Minor 2 (final fix wave): restoreSnapshot (both adapters) and the snapshot
// branch of recoverCorrupt read a stored snapshot through one helper that never
// returns an ok result without readable metadata.

const record = (overrides: Record<string, unknown> = {}) => ({
  id: testUuid(0x5a1), bookId: BOOK_ID, bookName: 'Masjid Contoh', sourceRevision: 1, createdAt: '2026-10-20T00:00:00.000Z',
  trigger: 'restore', entryCount: 1, byteLength: serializedByteLength(makeBook()), dataset: structuredClone(makeBook()), ...overrides,
});

describe('snapshotSource', () => {
  test('a readable record gives its validated dataset and metadata', () => {
    const source = snapshotSource(record());
    expect(source.ok).toBe(true);
    if (!source.ok) return;
    expect(source.value.dataset).toEqual(makeBook());
    expect(source.value.info.id).toBe(testUuid(0x5a1));
  });

  test('a missing record is SNAPSHOT_NOT_FOUND, not INVALID_BACKUP', () => {
    expect(snapshotSource(undefined)).toMatchObject({ ok: false, error: { code: 'SNAPSHOT_NOT_FOUND' } });
  });

  test('a valid dataset with unreadable metadata is INVALID_BACKUP, never ok', () => {
    for (const broken of [record({ trigger: 'unknown' }), record({ createdAt: 'kemarin' }), record({ id: 'x' }), record({ entryCount: -1 })]) {
      expect(snapshotSource(broken)).toMatchObject({ ok: false, error: { code: 'INVALID_BACKUP' } });
    }
  });

  test('a corrupt dataset or one of another book is INVALID_BACKUP', () => {
    expect(snapshotSource(record({ dataset: { ...makeBook(), entries: 'rusak' } }))).toMatchObject({ ok: false, error: { code: 'INVALID_BACKUP' } });
    expect(snapshotSource(record({ bookId: testUuid(0x5a2) }))).toMatchObject({ ok: false, error: { code: 'INVALID_BACKUP' } });
  });
});
