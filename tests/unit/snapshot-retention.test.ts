import { describe, expect, test } from 'vitest';
import type { SnapshotInfo } from '../../src/domain/model';
import { evictedSnapshotIds, newestFirst } from '../../src/storage/policy';
import { SNAPSHOT_MAX_TOTAL_BYTES } from '../../src/storage/repository';
import { BOOK_ID, testUuid } from '../fixtures/ids';

// TECH_SPEC §2.3 retention policy as a pure rule: three newest snapshots and
// 60 MiB in total; the newest is always kept. The 60 MiB cap cannot be reached
// through the repositories (each dataset is ≤ 20 MiB), so it is tested here.

function info(n: number, byteLength = 1_000, createdAt = `2026-10-23T00:00:0${String(n)}.000Z`): SnapshotInfo {
  return {
    id: testUuid(0x7000 + n), bookId: BOOK_ID, bookName: 'Masjid Contoh', sourceRevision: n,
    createdAt, trigger: 'restore', entryCount: 1, byteLength,
  };
}

describe('snapshot retention', () => {
  test('three or fewer snapshots within 60 MiB evict nothing', () => {
    expect(evictedSnapshotIds([info(1), info(2), info(3)])).toEqual([]);
  });

  test('a fourth snapshot evicts the oldest by creation order', () => {
    expect(evictedSnapshotIds([info(2), info(4), info(1), info(3)])).toEqual([testUuid(0x7001)]);
  });

  test('older snapshots beyond 60 MiB in total are evicted even when fewer than three', () => {
    const big = SNAPSHOT_MAX_TOTAL_BYTES / 2;
    expect(evictedSnapshotIds([info(1, big), info(2, big), info(3, big)])).toEqual([testUuid(0x7001)]);
  });

  test('exactly 60 MiB in total is kept', () => {
    const third = SNAPSHOT_MAX_TOTAL_BYTES / 3;
    expect(evictedSnapshotIds([info(1, third), info(2, third), info(3, third)])).toEqual([]);
  });

  test('the newest snapshot is kept even if it alone exceeds 60 MiB', () => {
    expect(evictedSnapshotIds([info(1), info(2, SNAPSHOT_MAX_TOTAL_BYTES + 1)])).toEqual([testUuid(0x7001)]);
  });

  test('records with unreadable metadata are evicted', () => {
    expect(evictedSnapshotIds([{ id: 'x-broken' }, info(1)])).toEqual(['x-broken']);
  });

  test('order follows creation (source revision) even when the device clock went backwards', () => {
    const items = [info(1, 1, '2026-10-23T05:00:00.000Z'), info(2, 1, '2026-10-23T01:00:00.000Z')];
    expect(newestFirst(items).map((item) => item.sourceRevision)).toEqual([2, 1]);
  });
});
