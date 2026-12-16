import 'fake-indexeddb/auto';
import { describe, expect, test } from 'vitest';
import { basisOf, createApplication } from '../../src/app/application';
import type { Dataset } from '../../src/domain/model';
import { decodeBackup, encodeBackup } from '../../src/features/backup/codec';
import { confirmsSourceName, restoreBackup, type RestoreBase, type RestoreStamp } from '../../src/features/backup/restore';
import { datasetDigest } from '../../src/features/status/backup-identity';
import { createIndexedRepository, openBookDatabase, type ConnectionEvents } from '../../src/storage/indexed-db';
import type { Repository } from '../../src/storage/repository';
import { BANK_ID, BOOK_ID, makeBook, unwrap } from '../fixtures/book';
import { APP_VERSION_FIXTURE, EXPORTED_AT, persisted, restoreStamp, richBook } from '../fixtures/backup';
import { abortAfterWrite, failingOn } from '../fixtures/idb-faults';
import { IMPLEMENTATIONS, OTHER_BOOK_ID, otherBook, uniqueDbName, withIncome } from '../fixtures/repository';

// FR-09 / TECH_SPEC §3.1, §3.3, §5.1 / A07, A09: restore validates the whole
// file before writing, replaces atomically with a snapshot of the old book,
// appends a `restore` audit event, binds the write to the book AND revision
// the preview was built from, and any failure leaves the old book and the
// snapshot list exactly as they were. Each failure mode is its own test.

const fileOf = (data: Dataset) => unwrap(encodeBackup(data, APP_VERSION_FIXTURE, EXPORTED_AT));
/** The digest a preview of `text` would capture (TECH_SPEC §5.1 candidateDigest). */
function digestOf(text: string): string {
  const decoded = decodeBackup(text);
  return decoded.ok ? datasetDigest(decoded.value.dataset) : 'not-decodable';
}

/** restoreBackup with the digest of the same text, as the restore page passes it. */
function restoreFile(repo: Repository, text: string, base: Omit<RestoreBase, 'candidateDigest'>, stamp: RestoreStamp) {
  return restoreBackup(repo, text, { ...base, candidateDigest: digestOf(text) }, stamp);
}

const noEvents: ConnectionEvents = { blocked: () => undefined, blocking: () => undefined, terminated: () => undefined };

async function state(repo: Repository) {
  return { active: unwrap(await repo.load()), snapshots: unwrap(await repo.listSnapshots()) };
}

/** A repository holding makeBook at revision 1. */
async function withActiveBook(create: (label: string) => Promise<Repository>, label: string): Promise<Repository> {
  const repo = await create(label);
  unwrap(await repo.commit(null, makeBook()));
  return repo;
}

describe.each(IMPLEMENTATIONS)('$name: restoreBackup', ({ create }) => {
  test('a file exported from one repository restores into a distinct empty repository with every field and a local revision', async () => {
    const source = await create('restore-source');
    unwrap(await source.commit(null, richBook()));
    const exported = unwrap(await source.load());
    if (exported === null) throw new Error('source empty');
    const target = await create('restore-target');
    const restored = unwrap(await restoreFile(target, fileOf(exported), { bookId: null, revision: null }, restoreStamp()));
    expect(restored.revision).toBe(1);
    expect({ ...restored, revision: exported.revision, auditEvents: restored.auditEvents.slice(0, -1) }).toEqual(exported);
    expect(unwrap(await target.load())).toEqual(restored);
  });

  test('restore appends exactly one restore audit event with the stamp ids and no entries', async () => {
    const target = await create('restore-audit');
    const source = persisted(richBook(), 9);
    const restored = unwrap(await restoreFile(target, fileOf(source), { bookId: null, revision: null }, restoreStamp(3)));
    expect(restored.auditEvents).toHaveLength(source.auditEvents.length + 1);
    expect(restored.auditEvents.at(-1)).toEqual({
      id: restoreStamp(3).auditId, at: restoreStamp(3).at, action: 'restore', entryIds: [],
      reason: `Pulihkan cadangan ${EXPORTED_AT} (revisi sumber 9, aplikasi ${APP_VERSION_FIXTURE})`, commandId: restoreStamp(3).commandId,
    });
  });

  test('restore over another book replaces it, snapshots the old one (trigger restore) and uses current revision + 1', async () => {
    const repo = await withActiveBook(create, 'restore-over');
    const restored = unwrap(await restoreFile(repo, fileOf(persisted(otherBook(), 7)), { bookId: BOOK_ID, revision: 1 }, restoreStamp()));
    expect(restored.book.id).toBe(OTHER_BOOK_ID);
    expect(restored.revision).toBe(2);
    const snapshots = unwrap(await repo.listSnapshots());
    expect(snapshots.map((item) => [item.bookId, item.sourceRevision, item.trigger])).toEqual([[BOOK_ID, 1, 'restore']]);
  });

  test('a broken file leaves the previous book and the snapshots unchanged', async () => {
    const repo = await withActiveBook(create, 'restore-bad-json');
    const before = await state(repo);
    expect(await restoreFile(repo, '{"format":', { bookId: BOOK_ID, revision: 1 }, restoreStamp())).toMatchObject({ ok: false, error: { code: 'INVALID_BACKUP' } });
    expect(await state(repo)).toEqual(before);
  });

  test('a newer-version file leaves the previous book unchanged', async () => {
    const repo = await withActiveBook(create, 'restore-newer');
    const before = await state(repo);
    const newer = JSON.stringify({ format: 'masjid-lokal', schemaVersion: 2, dataset: otherBook() });
    expect(await restoreFile(repo, newer, { bookId: BOOK_ID, revision: 1 }, restoreStamp())).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_VERSION' } });
    expect(await state(repo)).toEqual(before);
  });

  test('an oversize file leaves the previous book unchanged', async () => {
    const repo = await withActiveBook(create, 'restore-oversize');
    const before = await state(repo);
    const oversize = fileOf(persisted(otherBook(), 7)) + ' '.repeat(21 * 1024 * 1024);
    expect(await restoreFile(repo, oversize, { bookId: BOOK_ID, revision: 1 }, restoreStamp())).toMatchObject({ ok: false, error: { code: 'LIMIT_EXCEEDED' } });
    expect(await state(repo)).toEqual(before);
  });

  test('a file with a dangling reference leaves the previous book unchanged', async () => {
    const repo = await withActiveBook(create, 'restore-reference');
    const before = await state(repo);
    const source = persisted(richBook(), 4);
    const text = fileOf(source).replace(JSON.stringify(source.accounts), JSON.stringify(source.accounts.filter((account) => account.id !== BANK_ID)));
    expect(text).not.toBe(fileOf(source));
    expect(await restoreFile(repo, text, { bookId: BOOK_ID, revision: 1 }, restoreStamp())).toMatchObject({ ok: false, error: { code: 'INVALID_BACKUP' } });
    expect(await state(repo)).toEqual(before);
  });

  test('stale preview: the active revision moved on since the preview, nothing is replaced', async () => {
    const repo = await withActiveBook(create, 'restore-stale-revision');
    unwrap(await repo.commit(1, withIncome(persisted(makeBook(), 1), 2, 50_000)));
    const before = await state(repo);
    const result = await restoreFile(repo, fileOf(persisted(otherBook(), 7)), { bookId: BOOK_ID, revision: 1 }, restoreStamp());
    expect(result).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await state(repo)).toEqual(before);
  });

  test('stale preview: another book became active with the same revision, nothing is replaced', async () => {
    const repo = await create('restore-stale-book');
    unwrap(await repo.commit(null, { ...otherBook(), revision: 0 }));
    const before = await state(repo);
    const result = await restoreFile(repo, fileOf(persisted(richBook(), 4)), { bookId: BOOK_ID, revision: 1 }, restoreStamp());
    expect(result).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await state(repo)).toEqual(before);
  });

  test('stale preview: the preview saw an empty store but a book was created meanwhile', async () => {
    const repo = await withActiveBook(create, 'restore-stale-empty');
    const before = await state(repo);
    const result = await restoreFile(repo, fileOf(persisted(otherBook(), 7)), { bookId: null, revision: null }, restoreStamp());
    expect(result).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await state(repo)).toEqual(before);
  });

  test('a restore stamp whose command id already exists in the file is refused without change', async () => {
    const repo = await withActiveBook(create, 'restore-command-clash');
    const before = await state(repo);
    const source = persisted(richBook(), 4);
    const clashing = { ...restoreStamp(), commandId: source.auditEvents[0]?.commandId ?? '' };
    expect((await restoreFile(repo, fileOf(source), { bookId: BOOK_ID, revision: 1 }, clashing)).ok).toBe(false);
    expect(await state(repo)).toEqual(before);
  });
});

describe.each(IMPLEMENTATIONS)('$name: candidate digest captured at preview (TECH_SPEC §5.1)', ({ create }) => {
  test('a candidate whose digest differs from the preview is refused before anything is written', async () => {
    const repo = await withActiveBook(create, 'digest-mismatch');
    const before = await state(repo);
    const previewed = fileOf(persisted(otherBook(), 7));
    const confirmed = fileOf(persisted({ ...otherBook(), book: { ...otherBook().book, name: 'Masjid Diubah' } }, 7));
    const result = await restoreBackup(repo, confirmed, { bookId: BOOK_ID, revision: 1, candidateDigest: digestOf(previewed) }, restoreStamp());
    expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fields: { candidateDigest: expect.any(String) as string } } });
    expect(await state(repo)).toEqual(before);
  });

  test('the facade refuses a confirmation whose file content is not the previewed content', async () => {
    const repo = await withActiveBook(create, 'digest-facade');
    const app = createApplication(repo);
    const book = unwrap(await app.load());
    if (book === null) throw new Error('no book');
    const before = await state(repo);
    const previewed = fileOf(persisted(otherBook(), 7));
    const result = await app.restoreBackup(fileOf(persisted(richBook(), 7)), basisOf(book), restoreStamp(), digestOf(previewed));
    expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(await state(repo)).toEqual(before);
  });
});

describe('indexeddb: storage failures during restore (TECH_SPEC §3.3, §5)', () => {
  const quota = () => new DOMException('C:\\private\\path quota', 'QuotaExceededError');

  async function seededFaulty(label: string, transaction: Parameters<typeof createIndexedRepository>[1]) {
    const name = uniqueDbName(label);
    const healthy = await createIndexedRepository(name);
    unwrap(await healthy.commit(null, makeBook()));
    unwrap(await healthy.replace(1, otherBook(), { expectedBookId: BOOK_ID, trigger: 'restore' }));
    const faulty = await createIndexedRepository(name, transaction);
    return { healthy, faulty, before: await state(healthy) };
  }

  test('forced abort mid-restore (commit-time abort after the write) leaves the old book and snapshots', async () => {
    const { healthy, faulty, before } = await seededFaulty('restore-abort', { transaction: abortAfterWrite('datasets', () => new DOMException('injected', 'AbortError')) });
    const result = await restoreFile(faulty, fileOf(persisted(richBook(), 4)), { bookId: OTHER_BOOK_ID, revision: 2 }, restoreStamp());
    expect(result).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED' } });
    expect(await state(healthy)).toEqual(before);
  });

  test('quota while writing the snapshot of the old book cancels the restore without change', async () => {
    const { healthy, faulty, before } = await seededFaulty('restore-snapshot-quota', { transaction: failingOn({ store: 'snapshots', method: 'put', error: quota }) });
    const result = await restoreFile(faulty, fileOf(persisted(richBook(), 4)), { bookId: OTHER_BOOK_ID, revision: 2 }, restoreStamp());
    expect(result).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED', fields: { storage: 'quota' } } });
    if (!result.ok) expect(result.error.message).not.toContain('private');
    expect(await state(healthy)).toEqual(before);
  });

  test('quota at commit time of the new book cancels the restore without change', async () => {
    const { healthy, faulty, before } = await seededFaulty('restore-commit-quota', { transaction: abortAfterWrite('datasets', quota) });
    const result = await restoreFile(faulty, fileOf(persisted(richBook(), 4)), { bookId: OTHER_BOOK_ID, revision: 2 }, restoreStamp());
    expect(result).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED', fields: { storage: 'quota' } } });
    expect(await state(healthy)).toEqual(before);
  });

  test('ruling T06: a corrupt active store is not overwritten by restore (INVALID_BACKUP); reset belongs to T09', async () => {
    const name = uniqueDbName('restore-corrupt-active');
    const db = await openBookDatabase(name, noEvents);
    await db.put('datasets', { ...makeBook(), revision: 3, entries: 'rusak' }, 'active');
    db.close();
    const repo = await createIndexedRepository(name);
    const result = await restoreFile(repo, fileOf(persisted(otherBook(), 7)), { bookId: null, revision: null }, restoreStamp());
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_BACKUP' } });
    const raw = await openBookDatabase(name, noEvents);
    expect(await raw.get('datasets', 'active')).toMatchObject({ entries: 'rusak' });
    raw.close();
  });
});

describe.each(IMPLEMENTATIONS)('$name: facade restoreBackup and snapshots (src/app/application.ts)', ({ create }) => {
  async function facadeWithBook(label: string) {
    const repo = await withActiveBook(create, label);
    const app = createApplication(repo);
    const book = unwrap(await app.load());
    if (book === null) throw new Error('no book');
    return { repo, app, book };
  }

  test('restore with the preview basis replaces the book and the facade then holds the restored book', async () => {
    const { app, book } = await facadeWithBook('facade-restore');
    const restored = unwrap(await app.restoreBackup(fileOf(persisted(otherBook(), 7)), basisOf(book), restoreStamp(), digestOf(fileOf(persisted(otherBook(), 7)))));
    expect(restored.book.id).toBe(OTHER_BOOK_ID);
    const income = await app.post(
      { kind: 'income', id: '00000000-0000-4000-8000-00000000a001', commandId: '00000000-0000-4000-8000-00000000a002', date: '2026-10-17', categoryId: otherBook().categories[0]?.id ?? '', publicNote: '', privateNote: '', createdAt: '2026-10-17T00:00:00.000Z', postings: [{ fundId: otherBook().funds[0]?.id ?? '', accountId: otherBook().accounts[0]?.id ?? '', amount: 1000 }] },
      basisOf(restored),
    );
    expect(income.ok).toBe(true);
  });

  test('restore into an empty store needs a null basis', async () => {
    const app = createApplication(await create('facade-empty'));
    expect(unwrap(await app.load())).toBeNull();
    const restored = unwrap(await app.restoreBackup(fileOf(persisted(otherBook(), 7)), null, restoreStamp(), digestOf(fileOf(persisted(otherBook(), 7)))));
    expect(restored.revision).toBe(1);
  });

  test('a basis from another book is STALE_REVISION before anything is written', async () => {
    const { repo, app } = await facadeWithBook('facade-stale-book');
    const before = await state(repo);
    const result = await app.restoreBackup(fileOf(persisted(otherBook(), 7)), { bookId: OTHER_BOOK_ID, revision: 1 }, restoreStamp(), digestOf(fileOf(persisted(otherBook(), 7))));
    expect(result).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await state(repo)).toEqual(before);
  });

  test('a basis from an older revision is STALE_REVISION; the facade never reloads to write the old candidate', async () => {
    const { repo, app, book } = await facadeWithBook('facade-stale-revision');
    const posted = unwrap(await app.post(
      { kind: 'income', id: '00000000-0000-4000-8000-00000000a011', commandId: '00000000-0000-4000-8000-00000000a012', date: '2026-10-17', categoryId: makeBook().categories[0]?.id ?? '', publicNote: '', privateNote: '', createdAt: '2026-10-17T00:00:00.000Z', postings: [{ fundId: makeBook().funds[0]?.id ?? '', accountId: makeBook().accounts[0]?.id ?? '', amount: 1000 }] },
      basisOf(book),
    ));
    const before = await state(repo);
    const result = await app.restoreBackup(fileOf(persisted(otherBook(), 7)), basisOf(book), restoreStamp(), digestOf(fileOf(persisted(otherBook(), 7))));
    expect(result).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await state(repo)).toEqual(before);
    expect(before.active).toEqual(posted);
  });

  test('a null basis while a book is active is STALE_REVISION', async () => {
    const { repo, app } = await facadeWithBook('facade-stale-null');
    const before = await state(repo);
    expect(await app.restoreBackup(fileOf(persisted(otherBook(), 7)), null, restoreStamp(), digestOf(fileOf(persisted(otherBook(), 7))))).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await state(repo)).toEqual(before);
  });

  test('a retry of the same confirmation (same stamp) after success returns the restored book without a second replace', async () => {
    const { repo, app, book } = await facadeWithBook('facade-retry');
    const file = fileOf(persisted(otherBook(), 7));
    const first = unwrap(await app.restoreBackup(file, basisOf(book), restoreStamp(5), digestOf(file)));
    const again = unwrap(await app.restoreBackup(file, basisOf(book), restoreStamp(5), digestOf(file)));
    expect(again).toEqual(first);
    expect(unwrap(await repo.listSnapshots())).toHaveLength(1);
  });

  test('listSnapshots and readSnapshot go through the facade and do not mutate', async () => {
    const { repo, app, book } = await facadeWithBook('facade-snapshots');
    unwrap(await app.restoreBackup(fileOf(persisted(otherBook(), 7)), basisOf(book), restoreStamp(), digestOf(fileOf(persisted(otherBook(), 7)))));
    const before = await state(repo);
    const [info] = unwrap(await app.listSnapshots());
    expect(info).toMatchObject({ bookId: BOOK_ID, trigger: 'restore' });
    expect(unwrap(await app.readSnapshot(info?.id ?? ''))).toEqual(book);
    expect(await state(repo)).toEqual(before);
  });

  test('restoreSnapshot with the preview basis brings the old book back and records restore_snapshot', async () => {
    const { app, book } = await facadeWithBook('facade-restore-snapshot');
    const replaced = unwrap(await app.restoreBackup(fileOf(persisted(otherBook(), 7)), basisOf(book), restoreStamp(), digestOf(fileOf(persisted(otherBook(), 7)))));
    const [info] = unwrap(await app.listSnapshots());
    const back = unwrap(await app.restoreSnapshot(info?.id ?? '', basisOf(replaced)));
    expect(back.book.id).toBe(BOOK_ID);
    expect(back.revision).toBe(3);
    expect(back.auditEvents.at(-1)?.action).toBe('restore_snapshot');
  });

  test('restoreSnapshot of a missing snapshot is SNAPSHOT_NOT_FOUND and changes nothing', async () => {
    const { repo, app, book } = await facadeWithBook('facade-snapshot-missing');
    const replaced = unwrap(await app.restoreBackup(fileOf(persisted(otherBook(), 7)), basisOf(book), restoreStamp(), digestOf(fileOf(persisted(otherBook(), 7)))));
    const before = await state(repo);
    const result = await app.restoreSnapshot('00000000-0000-4000-8000-00000000ffff', basisOf(replaced));
    expect(result).toMatchObject({ ok: false, error: { code: 'SNAPSHOT_NOT_FOUND' } });
    expect(await state(repo)).toEqual(before);
  });

  test('restoreSnapshot with a stale preview basis is STALE_REVISION and changes nothing', async () => {
    const { repo, app, book } = await facadeWithBook('facade-snapshot-stale');
    unwrap(await app.restoreBackup(fileOf(persisted(otherBook(), 7)), basisOf(book), restoreStamp(), digestOf(fileOf(persisted(otherBook(), 7)))));
    const before = await state(repo);
    const [info] = unwrap(await app.listSnapshots());
    const result = await app.restoreSnapshot(info?.id ?? '', basisOf(book));
    expect(result).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(await state(repo)).toEqual(before);
  });
});

describe('indexeddb facade: corrupt snapshot and quota during snapshot restore', () => {
  const quota = () => new DOMException('quota', 'QuotaExceededError');

  async function replacedBook(name: string) {
    const repo = await createIndexedRepository(name);
    const app = createApplication(repo);
    unwrap(await app.load());
    const book = unwrap(await app.createBook(makeBook()));
    const replaced = unwrap(await app.restoreBackup(fileOf(persisted(otherBook(), 7)), basisOf(book), restoreStamp(), digestOf(fileOf(persisted(otherBook(), 7)))));
    const [info] = unwrap(await app.listSnapshots());
    if (info === undefined) throw new Error('no snapshot');
    return { repo, app, replaced, info };
  }

  test('a corrupt snapshot is INVALID_BACKUP on read and restore; the active book stays', async () => {
    const name = uniqueDbName('facade-snapshot-corrupt');
    const { repo, app, replaced, info } = await replacedBook(name);
    const db = await openBookDatabase(name, noEvents);
    await db.put('snapshots', { ...info, dataset: { ...makeBook(), funds: 'rusak' } });
    db.close();
    const before = await state(repo);
    expect(await app.readSnapshot(info.id)).toMatchObject({ ok: false, error: { code: 'INVALID_BACKUP' } });
    expect(await app.restoreSnapshot(info.id, basisOf(replaced))).toMatchObject({ ok: false, error: { code: 'INVALID_BACKUP' } });
    expect(await state(repo)).toEqual(before);
  });

  test('quota while snapshotting the active book cancels restoreSnapshot without change', async () => {
    const name = uniqueDbName('facade-snapshot-quota');
    const { repo, replaced, info } = await replacedBook(name);
    const faulty = createApplication(await createIndexedRepository(name, { transaction: failingOn({ store: 'snapshots', method: 'put', error: quota }) }));
    unwrap(await faulty.load());
    const before = await state(repo);
    expect(await faulty.restoreSnapshot(info.id, basisOf(replaced))).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED', fields: { storage: 'quota' } } });
    expect(await state(repo)).toEqual(before);
  });
});

describe('typed source-name confirmation (FLOW-04)', () => {
  test('the exact book name confirms', () => {
    expect(confirmsSourceName('Masjid Al-Ikhlas', 'Masjid Al-Ikhlas')).toBe(true);
  });

  test('outer spaces typed by the operator are ignored', () => {
    expect(confirmsSourceName('  Masjid Al-Ikhlas ', 'Masjid Al-Ikhlas')).toBe(true);
  });

  test('a different case does not confirm', () => {
    expect(confirmsSourceName('masjid al-ikhlas', 'Masjid Al-Ikhlas')).toBe(false);
  });

  test('a prefix or empty text does not confirm', () => {
    expect(confirmsSourceName('Masjid', 'Masjid Al-Ikhlas')).toBe(false);
    expect(confirmsSourceName('', 'Masjid Al-Ikhlas')).toBe(false);
  });
});
