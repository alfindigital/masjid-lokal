import 'fake-indexeddb/auto';
import { describe, expect, test } from 'vitest';
import { basisOf, createApplication } from '../../src/app/application';
import type { Dataset } from '../../src/domain/model';
import { decodeBackup, encodeBackup } from '../../src/features/backup/codec';
import {
  EMPTY_BACKUP_SESSION, backupIdentity, datasetDigest, downloadRequested, readBackSucceeded,
} from '../../src/features/status/backup-identity';
import { backupRecordKey, toBackupRecord } from '../../src/features/status/backup-status';
import { createIndexedRepository, openBookDatabase, type ConnectionEvents } from '../../src/storage/indexed-db';
import { failureKind, storageFailed } from '../../src/storage/storage-errors';
import type { Repository } from '../../src/storage/repository';
import { BOOK_ID, cashInput, makeBook, opCash, unwrap } from '../fixtures/book';
import { APP_VERSION_FIXTURE, EXPORTED_AT, persisted, restoreStamp, richBook } from '../fixtures/backup';
import { abortAfterWrite, failingOn } from '../fixtures/idb-faults';
import { IMPLEMENTATIONS, OTHER_BOOK_ID, atRevision, otherBook, uniqueDbName } from '../fixtures/repository';

// T09 — TECH_SPEC §2.3 preferences, §5 failure handling and reset, FR-12.
// - Backup status is persisted per bookId in the preferences store; a failed
//   preference write never touches the ledger.
// - Reset of a valid book is a CAS delete of the active book only; snapshots stay.
// - A corrupt active store can be exported raw, then reset, replaced by a
//   validated backup or by a valid snapshot, atomically; snapshots stay.
// Each failure mode is its own test (A07); IndexedDB tests use unique names.

const noEvents: ConnectionEvents = { blocked: () => undefined, blocking: () => undefined, terminated: () => undefined };
const quota = () => new DOMException('C:\\Users\\x quota', 'QuotaExceededError');
const fileOf = (data: Dataset) => unwrap(encodeBackup(data, APP_VERSION_FIXTURE, EXPORTED_AT));
const digestOf = (text: string) => datasetDigest(unwrap(decodeBackup(text)).dataset);
const CORRUPT = { ...makeBook(), revision: 3, entries: 'rusak' };

async function state(repo: Repository) {
  return { active: unwrap(await repo.load()), snapshots: unwrap(await repo.listSnapshots()) };
}

async function rawActive(name: string): Promise<unknown> {
  const db = await openBookDatabase(name, noEvents);
  const value: unknown = await db.get('datasets', 'active');
  db.close();
  return value;
}

/** A database whose active book is corrupt, with one valid snapshot (of otherBook) taken earlier. */
async function corruptWithSnapshot(label: string): Promise<{ name: string; repo: Repository }> {
  const name = uniqueDbName(label);
  const repo = await createIndexedRepository(name);
  unwrap(await repo.commit(null, { ...otherBook(), revision: 0 }));
  unwrap(await repo.replace(1, makeBook(), { expectedBookId: OTHER_BOOK_ID, trigger: 'restore' }));
  const db = await openBookDatabase(name, noEvents);
  await db.put('datasets', CORRUPT, 'active');
  db.close();
  return { name, repo };
}

describe('storage failure kinds (TECH_SPEC §5 denied storage)', () => {
  test('SecurityError (storage denied by the browser) is its own kind', () => {
    expect(failureKind(new DOMException('x', 'SecurityError'))).toBe('denied');
    expect(storageFailed(new DOMException('x', 'SecurityError'))).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED', fields: { storage: 'denied' } } });
  });

  test('a missing IndexedDB (ReferenceError/NotAllowedError) is also denied', () => {
    expect(failureKind(new DOMException('x', 'NotAllowedError'))).toBe('denied');
  });

  test('the denied message never carries the raw browser message', () => {
    const result = storageFailed(new DOMException('C:\\secret\\path', 'SecurityError'));
    expect(JSON.stringify(result)).not.toContain('secret');
  });
});

describe.each(IMPLEMENTATIONS)('$name: preferences hold the backup status per book', ({ create }) => {
  test('a saved record is read back under its own key only', async () => {
    const repo = await create('prefs-roundtrip');
    const record = { hello: 'dunia' };
    unwrap(await repo.savePreference('backup:A', record));
    expect(await repo.loadPreference('backup:A')).toEqual({ ok: true, value: record });
    expect(await repo.loadPreference('backup:B')).toEqual({ ok: true, value: undefined });
  });

  test('facade: the verified status of book A is restored for book A and never for book B', async () => {
    const repo = await create('prefs-facade');
    const app = createApplication(repo);
    const data = unwrap(await app.createBook(makeBook()));
    const identity = backupIdentity(data);
    const session = readBackSucceeded(downloadRequested(EMPTY_BACKUP_SESSION, identity, '2026-10-24T08:00:00.000Z'), identity, '2026-10-24T08:05:00.000Z');
    unwrap(await app.saveBackupSession(data.book.id, session));
    expect(await app.loadBackupSession(data.book.id)).toEqual({ ok: true, value: session });
    expect(await app.loadBackupSession(OTHER_BOOK_ID)).toEqual({ ok: true, value: EMPTY_BACKUP_SESSION });
  });

  test('facade: a stored record of another book under this key is ignored', async () => {
    const repo = await create('prefs-foreign');
    const other = persisted(otherBook(), 1);
    const identity = backupIdentity(other);
    unwrap(await repo.savePreference(backupRecordKey(BOOK_ID), toBackupRecord(OTHER_BOOK_ID, { ...EMPTY_BACKUP_SESSION, verified: identity, testedAt: EXPORTED_AT })));
    expect(await createApplication(repo).loadBackupSession(BOOK_ID)).toEqual({ ok: true, value: EMPTY_BACKUP_SESSION });
  });

  test('saving preferences does not change the book or its revision', async () => {
    const repo = await create('prefs-ledger');
    const app = createApplication(repo);
    const data = unwrap(await app.createBook(makeBook()));
    const before = await state(repo);
    unwrap(await app.saveBackupSession(data.book.id, EMPTY_BACKUP_SESSION));
    expect(await state(repo)).toEqual(before);
  });
});

describe('indexeddb: a failed preference write never overwrites the ledger', () => {
  async function seeded(label: string, transaction: Parameters<typeof createIndexedRepository>[1]) {
    const name = uniqueDbName(label);
    const healthy = await createIndexedRepository(name);
    const app = createApplication(healthy);
    const data = unwrap(await app.createBook(makeBook()));
    unwrap(await app.post(cashInput('income', 7, '2026-10-17', opCash(125_000)), basisOf(data)));
    const faulty = createApplication(await createIndexedRepository(name, transaction));
    unwrap(await faulty.load());
    return { healthy, faulty, before: await state(healthy), bookId: data.book.id };
  }

  test('a rejected put on preferences is STORAGE_FAILED and the book and snapshots stay identical', async () => {
    const ctx = await seeded('prefs-fail-put', { transaction: failingOn({ store: 'preferences', method: 'put', error: quota }) });
    const result = await ctx.faulty.saveBackupSession(ctx.bookId, EMPTY_BACKUP_SESSION);
    expect(result).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED', fields: { storage: 'quota' } } });
    expect(await state(ctx.healthy)).toEqual(ctx.before);
  });

  test('a commit-time abort of the preference write is STORAGE_FAILED and the ledger stays identical', async () => {
    const ctx = await seeded('prefs-fail-commit', { transaction: abortAfterWrite('preferences', quota) });
    const result = await ctx.faulty.saveBackupSession(ctx.bookId, EMPTY_BACKUP_SESSION);
    expect(result).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED' } });
    expect(await state(ctx.healthy)).toEqual(ctx.before);
  });

  test('a failed preference read is STORAGE_FAILED (shown as such), never an empty or verified status', async () => {
    const ctx = await seeded('prefs-fail-get', { transaction: failingOn({ store: 'preferences', method: 'get', error: quota }) });
    expect(await ctx.faulty.loadBackupSession(ctx.bookId)).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED' } });
    expect(await state(ctx.healthy)).toEqual(ctx.before);
  });

  test('a malformed preference record reads as the empty session, not as verified', async () => {
    const name = uniqueDbName('prefs-garbage');
    const db = await openBookDatabase(name, noEvents);
    await db.put('preferences', { bookId: BOOK_ID, backupVerifiedIdentity: 'rusak' }, backupRecordKey(BOOK_ID));
    db.close();
    const app = createApplication(await createIndexedRepository(name));
    expect(await app.loadBackupSession(BOOK_ID)).toEqual({ ok: true, value: EMPTY_BACKUP_SESSION });
  });
});

describe.each(IMPLEMENTATIONS)('$name: reset of a valid book (TECH_SPEC §5)', ({ create }) => {
  async function withSnapshot(label: string) {
    const repo = await create(label);
    unwrap(await repo.commit(null, makeBook()));
    unwrap(await repo.replace(1, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' }));
    return repo;
  }

  test('clearActive with the confirmed book and revision empties the store and keeps every snapshot', async () => {
    const repo = await withSnapshot('reset-ok');
    const snapshots = unwrap(await repo.listSnapshots());
    expect(await repo.clearActive(2, { expectedBookId: OTHER_BOOK_ID })).toEqual({ ok: true, value: null });
    expect(await repo.load()).toEqual({ ok: true, value: null });
    expect(unwrap(await repo.listSnapshots())).toEqual(snapshots);
  });

  test('a stale revision is refused and the book stays', async () => {
    const repo = await withSnapshot('reset-stale-rev');
    const before = await state(repo);
    expect(await repo.clearActive(1, { expectedBookId: OTHER_BOOK_ID })).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await state(repo)).toEqual(before);
  });

  test('another book with the same revision is refused and the book stays', async () => {
    const repo = await withSnapshot('reset-other-book');
    const before = await state(repo);
    expect(await repo.clearActive(2, { expectedBookId: BOOK_ID })).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await state(repo)).toEqual(before);
  });

  test('facade: resetBook is bound to the basis; afterwards a new book can be created', async () => {
    const repo = await create('reset-facade');
    const app = createApplication(repo);
    const data = unwrap(await app.createBook(makeBook()));
    expect(await app.resetBook({ bookId: data.book.id, revision: data.revision + 1 })).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await app.resetBook(basisOf(data))).toEqual({ ok: true, value: null });
    expect(await app.load()).toEqual({ ok: true, value: null });
    expect(await app.createBook(makeBook())).toMatchObject({ ok: true, value: { revision: 1 } });
  });
});

describe('indexeddb: reset failures keep the book', () => {
  test('a failed delete aborts the reset; the active book is unchanged', async () => {
    const name = uniqueDbName('reset-fail');
    const healthy = await createIndexedRepository(name);
    unwrap(await healthy.commit(null, makeBook()));
    const faulty = await createIndexedRepository(name, { transaction: failingOn({ store: 'datasets', method: 'delete', error: quota }) });
    expect(await faulty.clearActive(1, { expectedBookId: BOOK_ID })).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED' } });
    expect(await healthy.load()).toEqual({ ok: true, value: atRevision(makeBook(), 1) });
  });

  test('a corrupt store is not reset through clearActive (it needs the corrupt-store recovery)', async () => {
    const { name, repo } = await corruptWithSnapshot('reset-corrupt');
    expect(await repo.clearActive(3, { expectedBookId: BOOK_ID })).toMatchObject({ ok: false, error: { code: 'INVALID_BACKUP' } });
    expect(await rawActive(name)).toEqual(CORRUPT);
  });
});

describe('indexeddb: corrupt active store recovery (TECH_SPEC §5)', () => {
  test('the raw stored value can be exported as JSON text before anything is changed', async () => {
    const { name, repo } = await corruptWithSnapshot('corrupt-export');
    const raw = unwrap(await repo.exportActiveRaw());
    expect(raw === null ? null : JSON.parse(raw)).toEqual(CORRUPT);
    expect(await rawActive(name)).toEqual(CORRUPT);
  });

  test('an empty store exports nothing (null)', async () => {
    const repo = await createIndexedRepository(uniqueDbName('corrupt-export-empty'));
    expect(await repo.exportActiveRaw()).toEqual({ ok: true, value: null });
  });

  test('reset deletes only the corrupt active book; the snapshot is preserved', async () => {
    const { name, repo } = await corruptWithSnapshot('corrupt-reset');
    const snapshots = unwrap(await repo.listSnapshots());
    expect(snapshots).toHaveLength(1);
    expect(await repo.recoverCorrupt({ kind: 'reset' })).toEqual({ ok: true, value: null });
    expect(await rawActive(name)).toBeUndefined();
    expect(unwrap(await repo.listSnapshots())).toEqual(snapshots);
  });

  test('a valid backup replaces the corrupt book at local revision 1; the snapshot is preserved', async () => {
    const { repo } = await corruptWithSnapshot('corrupt-backup');
    const snapshots = unwrap(await repo.listSnapshots());
    const candidate = persisted(richBook(), 9);
    const result = await repo.recoverCorrupt({ kind: 'dataset', dataset: candidate });
    expect(result).toEqual({ ok: true, value: atRevision(candidate, 1) });
    expect(await repo.load()).toEqual({ ok: true, value: atRevision(candidate, 1) });
    expect(unwrap(await repo.listSnapshots())).toEqual(snapshots);
  });

  test('the latest valid snapshot replaces the corrupt book with a restore_snapshot audit event', async () => {
    const { repo } = await corruptWithSnapshot('corrupt-snapshot-restore');
    const [info] = unwrap(await repo.listSnapshots());
    if (info === undefined) throw new Error('expected a snapshot');
    const result = unwrap(await repo.recoverCorrupt({ kind: 'snapshot', id: info.id }));
    expect(result?.book.id).toBe(OTHER_BOOK_ID);
    expect(result?.revision).toBe(1);
    expect(result?.auditEvents.at(-1)?.action).toBe('restore_snapshot');
    expect(unwrap(await repo.listSnapshots())).toHaveLength(1);
  });

  test('an invalid replacement dataset is refused and the corrupt value stays for export', async () => {
    const { name, repo } = await corruptWithSnapshot('corrupt-invalid-candidate');
    const result = await repo.recoverCorrupt({ kind: 'dataset', dataset: { ...makeBook(), entries: 'x' } as unknown as Dataset });
    expect(result.ok).toBe(false);
    expect(await rawActive(name)).toEqual(CORRUPT);
  });

  test('a missing snapshot is SNAPSHOT_NOT_FOUND and nothing changes', async () => {
    const { name, repo } = await corruptWithSnapshot('corrupt-missing-snapshot');
    expect(await repo.recoverCorrupt({ kind: 'snapshot', id: '00000000-0000-4000-8000-0000000000aa' })).toMatchObject({ ok: false, error: { code: 'SNAPSHOT_NOT_FOUND' } });
    expect(await rawActive(name)).toEqual(CORRUPT);
  });

  test('a quota failure during recovery leaves the corrupt value and the snapshots exactly as they were', async () => {
    const { name, repo } = await corruptWithSnapshot('corrupt-quota');
    const snapshots = unwrap(await repo.listSnapshots());
    const faulty = await createIndexedRepository(name, { transaction: abortAfterWrite('datasets', quota) });
    expect(await faulty.recoverCorrupt({ kind: 'dataset', dataset: persisted(richBook(), 2) })).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED', fields: { storage: 'quota' } } });
    expect(await rawActive(name)).toEqual(CORRUPT);
    expect(unwrap(await repo.listSnapshots())).toEqual(snapshots);
  });

  test('a failed delete during reset leaves the corrupt value', async () => {
    const { name } = await corruptWithSnapshot('corrupt-reset-fail');
    const faulty = await createIndexedRepository(name, { transaction: failingOn({ store: 'datasets', method: 'delete', error: quota }) });
    expect(await faulty.recoverCorrupt({ kind: 'reset' })).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED' } });
    expect(await rawActive(name)).toEqual(CORRUPT);
  });

  test('a valid active book is never reset through the corrupt path (another tab already fixed it)', async () => {
    const name = uniqueDbName('corrupt-path-valid');
    const repo = await createIndexedRepository(name);
    unwrap(await repo.commit(null, makeBook()));
    expect(await repo.recoverCorrupt({ kind: 'reset' })).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await repo.load()).toEqual({ ok: true, value: atRevision(makeBook(), 1) });
  });

  test('an empty store is not "recovered" either', async () => {
    const repo = await createIndexedRepository(uniqueDbName('corrupt-path-empty'));
    expect(await repo.recoverCorrupt({ kind: 'reset' })).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
  });

  test('facade: after a corrupt load, a backup file replaces the book with a restore audit event', async () => {
    const { repo } = await corruptWithSnapshot('corrupt-facade-backup');
    const app = createApplication(repo);
    expect(await app.load()).toMatchObject({ ok: false, error: { code: 'INVALID_BACKUP' } });
    const text = fileOf(persisted(richBook(), 4));
    const stamp = restoreStamp(3);
    const result = unwrap(await app.recoverCorrupt({ kind: 'backup', text, stamp, candidateDigest: digestOf(text) }));
    expect(result?.revision).toBe(1);
    expect(result?.auditEvents.at(-1)).toMatchObject({ action: 'restore', commandId: stamp.commandId });
    expect(await app.load()).toEqual({ ok: true, value: result });
  });

  test('facade: a file different from the preview is refused without writing', async () => {
    const { name, repo } = await corruptWithSnapshot('corrupt-facade-digest');
    const app = createApplication(repo);
    const text = fileOf(persisted(richBook(), 4));
    expect(await app.recoverCorrupt({ kind: 'backup', text, stamp: restoreStamp(4), candidateDigest: 'f'.repeat(64) })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(await rawActive(name)).toEqual(CORRUPT);
  });

  test('facade: export raw and reset', async () => {
    const { name, repo } = await corruptWithSnapshot('corrupt-facade-reset');
    const app = createApplication(repo);
    expect(unwrap(await app.exportStoredRaw())).toContain('rusak');
    expect(await app.recoverCorrupt({ kind: 'reset' })).toEqual({ ok: true, value: null });
    expect(await rawActive(name)).toBeUndefined();
    expect(await app.load()).toEqual({ ok: true, value: null });
  });
});

describe('memory: the portable session is never corrupt', () => {
  test('recoverCorrupt is refused as stale and the session stays', async () => {
    const [, memory] = IMPLEMENTATIONS;
    if (memory === undefined) throw new Error('fixture');
    const repo = await memory.create('memory-corrupt');
    unwrap(await repo.commit(null, makeBook()));
    expect(await repo.recoverCorrupt({ kind: 'reset' })).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await repo.exportActiveRaw()).toMatchObject({ ok: true });
    expect(await repo.load()).toEqual({ ok: true, value: atRevision(makeBook(), 1) });
  });
});
