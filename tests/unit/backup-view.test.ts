import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { APP_VERSION } from '../../src/app/version';
import type { Dataset } from '../../src/domain/model';
import {
  CORRUPT_SNAPSHOT_COPY, bookFacts, buildRestorePreview, factRows, loadSnapshotItems, readBackMessage, restoreErrorCopy, restoredNotice,
  snapshotListKey, snapshotTriggerLabel, type SnapshotActions,
} from '../../src/features/backup/backup-view';
import { decodeBackup } from '../../src/features/backup/codec';
import { restoreCandidate } from '../../src/features/backup/restore';
import { postEntry } from '../../src/domain/commands';
import { addMaster } from '../../src/domain/masters';
import { fail, ok, type Result } from '../../src/domain/errors';
import type { SnapshotInfo } from '../../src/domain/model';
import { encodeBackup } from '../../src/features/backup/codec';
import { readBackupFile } from '../../src/features/backup/read-file';
import { backupIdentity } from '../../src/features/status/backup-identity';
import { BOOK_ID, cashInput, goldenBook, makeBook, opCash, testUuid, unwrap } from '../fixtures/book';
import { APP_VERSION_FIXTURE, EXPORTED_AT, persisted, restoreStamp, richBook } from '../fixtures/backup';
import { otherBook } from '../fixtures/repository';

// View models of the backup, restore and snapshot pages (DESIGN_SPEC §3
// "Preview restore", §6 copy, FLOW-03/04/09). Figures come from domain
// functions; components only render them.

const fileOf = (data: Dataset) => unwrap(encodeBackup(data, APP_VERSION_FIXTURE, EXPORTED_AT));

describe('bookFacts', () => {
  test('counts every entry, spans first to last business date and sums all postings', () => {
    const facts = bookFacts(persisted(goldenBook(), 6));
    expect(facts).toEqual({
      bookId: BOOK_ID, bookName: 'Masjid Contoh', revision: 6, entryCount: 6,
      firstDate: '2026-10-01', lastDate: '2026-10-19', balance: 1_120_000,
    });
  });

  test('a book without entries has no date range and zero balance', () => {
    const facts = bookFacts(persisted(otherBook(), 7));
    expect(facts).toMatchObject({ entryCount: 0, firstDate: null, lastDate: null, balance: 0 });
  });

  test('fact rows are formatted for display (rupiah, dates, version)', () => {
    const rows = factRows(bookFacts(persisted(goldenBook(), 6)));
    expect(rows).toEqual([
      { label: 'Nama buku', value: 'Masjid Contoh' },
      { label: 'Versi buku', value: '6' },
      { label: 'Jumlah catatan', value: '6' },
      { label: 'Rentang tanggal', value: '1 Okt 2026 – 19 Okt 2026' },
      { label: 'Saldo semua catatan', value: 'Rp1.120.000' },
    ]);
  });
});

describe('buildRestorePreview (FLOW-04, TECH_SPEC §5.1)', () => {
  test('captures the active book basis and the candidate digest at preview time', () => {
    const active = persisted(makeBook(), 3);
    const source = persisted(richBook(), 9);
    const preview = unwrap(buildRestorePreview(fileOf(source), active));
    expect(preview.base).toEqual({ bookId: BOOK_ID, revision: 3 });
    expect(preview.candidateDigest).toBe(backupIdentity(source).datasetDigest);
    expect(preview.source).toMatchObject({ bookName: 'Masjid Contoh', revision: 9, exportedAt: EXPORTED_AT, appVersion: APP_VERSION_FIXTURE });
    expect(preview.active).toMatchObject({ bookId: BOOK_ID, revision: 3 });
  });

  test('an empty store gives a null basis and no active book', () => {
    const preview = unwrap(buildRestorePreview(fileOf(persisted(otherBook(), 7)), null));
    expect(preview.base).toBeNull();
    expect(preview.active).toBeNull();
    expect(preview.notices).toEqual([]);
  });

  test('a different book is announced as a replacement, never a merge', () => {
    const preview = unwrap(buildRestorePreview(fileOf(persisted(otherBook(), 7)), persisted(makeBook(), 3)));
    expect(preview.sameBook).toBe(false);
    expect(preview.notices).toContain('Buku di file berbeda dengan buku aktif. Buku aktif akan diganti seluruhnya, tidak digabung.');
  });

  test('an older backup of the same book warns that newer records will be replaced', () => {
    const preview = unwrap(buildRestorePreview(fileOf(persisted(makeBook(), 2)), persisted(goldenBook(), 8)));
    expect(preview.sameBook).toBe(true);
    expect(preview.notices).toContain('File ini versi buku 2, lebih lama dari buku aktif (versi 8). Catatan setelah versi 2 akan hilang dari buku aktif.');
  });

  test('a decoding failure is passed through and builds no preview', () => {
    expect(buildRestorePreview('[]', null)).toMatchObject({ ok: false, error: { code: 'INVALID_BACKUP' } });
    expect(buildRestorePreview(JSON.stringify({ format: 'masjid-lokal', schemaVersion: 5 }), null)).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_VERSION' } });
  });
});

describe('restoreErrorCopy', () => {
  test('a stale preview says the book was not replaced and offers a new preview', () => {
    expect(restoreErrorCopy({ code: 'STALE_REVISION', message: 'x' })).toBe(
      'Buku aktif berubah sejak pratinjau dibuat (catatan baru atau tab lain). Buku tidak diganti. Buat pratinjau ulang dari file yang sama.');
  });

  test('a storage failure says the old book is intact and never shows the raw message', () => {
    const copy = restoreErrorCopy({ code: 'STORAGE_FAILED', message: 'C:\\secret path', fields: { storage: 'quota' } });
    expect(copy).toBe('Pemulihan tidak tersimpan; buku lama tetap utuh. Ruang penyimpanan perangkat penuh. Kosongkan ruang, lalu coba lagi.');
    expect(copy).not.toContain('secret');
  });

  test('a newer-version storage failure names the newer app version and never advises reload', () => {
    const copy = restoreErrorCopy({ code: 'STORAGE_FAILED', message: 'raw', fields: { storage: 'newer' } });
    expect(copy).toContain('Pemulihan tidak tersimpan; buku lama tetap utuh.');
    expect(copy).toContain('versi aplikasi yang lebih baru');
    expect(copy).not.toMatch(/muat ulang/i);
    expect(copy).not.toContain('raw');
  });

  test('validation failures show the codec message', () => {
    expect(restoreErrorCopy({ code: 'UNSUPPORTED_VERSION', message: 'Versi baru.' })).toBe('Versi baru.');
  });
});

describe('readBackMessage', () => {
  const current = persisted(goldenBook(), 5);

  test('identical: verified copy', () => {
    expect(readBackMessage({ status: 'identical', identity: backupIdentity(current) })).toEqual({
      tone: 'success', text: 'File cadangan dibaca ulang dan isinya sama persis dengan buku ini (versi buku 5). Cadangan ini teruji pulih.',
    });
  });

  test('older: valid but not the latest', () => {
    expect(readBackMessage({ status: 'older', identity: backupIdentity(persisted(makeBook(), 2)) })).toEqual({
      tone: 'warning', text: 'File ini cadangan yang valid, tetapi versi buku 2, bukan versi terbaru. Simpan cadangan lagi.',
    });
  });

  test('other book: nothing is verified', () => {
    expect(readBackMessage({ status: 'other-book', identity: backupIdentity(persisted(otherBook(), 5)) }).text).toBe('File ini cadangan buku lain, bukan buku yang sedang dibuka. Status cadangan tidak berubah.');
  });

  test('different: same book but other content', () => {
    expect(readBackMessage({ status: 'different', identity: { bookId: BOOK_ID, revision: 5, datasetDigest: 'x' } }).text).toBe('File ini berisi buku yang sama tetapi isinya berbeda dengan buku ini. Simpan cadangan lagi lalu uji file barunya.');
  });
});

describe('snapshotTriggerLabel', () => {
  test('names each trigger in Indonesian', () => {
    expect(snapshotTriggerLabel('restore')).toBe('Sebelum pulihkan cadangan');
    expect(snapshotTriggerLabel('import')).toBe('Sebelum impor CSV');
    expect(snapshotTriggerLabel('restore_snapshot')).toBe('Sebelum pulihkan snapshot');
  });
});

describe('readBackupFile (FR-09 limits before reading)', () => {
  test('a file over 20 MiB is refused without reading its content', async () => {
    let read = false;
    const result = await readBackupFile({ size: 20 * 1024 * 1024 + 1, text: () => { read = true; return Promise.resolve(''); } });
    expect(result).toMatchObject({ ok: false, error: { code: 'LIMIT_EXCEEDED' } });
    expect(read).toBe(false);
  });

  test('a read failure shows only the error name, never a message that may hold a file path', async () => {
    const error = new DOMException('C:\\Users\\pengurus\\rahasia.json', 'NotReadableError');
    const result = await readBackupFile({ size: 10, text: () => Promise.reject(error) });
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_BACKUP' } });
    if (!result.ok) {
      expect(result.error.message).toContain('NotReadableError');
      expect(result.error.message).not.toContain('rahasia');
    }
  });

  test('a readable file returns its text', async () => {
    expect(await readBackupFile({ size: 2, text: () => Promise.resolve('{}') })).toEqual({ ok: true, value: '{}' });
  });
});

describe('APP_VERSION', () => {
  test('equals the package.json version written into every backup', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
    expect(APP_VERSION).toBe(pkg.version);
  });
});

describe('loadSnapshotItems: a read failure keeps its cause (A09)', () => {
  const info: SnapshotInfo = {
    id: '00000000-0000-4000-8000-000000005000', bookId: BOOK_ID, bookName: 'Masjid Contoh', sourceRevision: 2,
    createdAt: '2026-10-24T08:00:00.000Z', trigger: 'restore', entryCount: 1, byteLength: 2000,
  };
  const actionsReading = (read: Result<Dataset>): SnapshotActions => ({
    list: () => Promise.resolve(ok([info])),
    read: () => Promise.resolve(read),
    restore: () => Promise.resolve(fail('VALIDATION_ERROR', 'unused')),
  });

  test('a readable snapshot carries its dataset and no problem', async () => {
    const state = await loadSnapshotItems(actionsReading(ok(persisted(makeBook(), 2))));
    expect(state).toMatchObject({ phase: 'ready', items: [{ info, problem: null }] });
  });

  test('INVALID_BACKUP (corrupt snapshot) shows the corrupt copy', async () => {
    const state = await loadSnapshotItems(actionsReading(fail('INVALID_BACKUP', 'Snapshot rusak.')));
    expect(state).toEqual({ phase: 'ready', items: [{ info, dataset: null, problem: CORRUPT_SNAPSHOT_COPY }] });
  });

  test('a transient STORAGE_FAILED is not reported as corruption', async () => {
    const state = await loadSnapshotItems(actionsReading(fail('STORAGE_FAILED', 'C:/Users/secret/path', { storage: 'quota' })));
    expect(state).toEqual({ phase: 'ready', items: [{
      info, dataset: null,
      problem: 'Snapshot tidak dapat dibaca saat ini; ini bukan tanda snapshot rusak. Ruang penyimpanan perangkat penuh. Kosongkan ruang, lalu coba lagi.',
    }] });
  });

  test('another error (snapshot evicted meanwhile) shows its own copy', async () => {
    const state = await loadSnapshotItems(actionsReading(fail('SNAPSHOT_NOT_FOUND', 'Snapshot tidak ditemukan.')));
    expect(state).toMatchObject({ phase: 'ready', items: [{ dataset: null, problem: 'Snapshot tidak ditemukan.' }] });
  });
});

describe('snapshotListKey (F6: reload the snapshot list only when the book was replaced)', () => {
  const envelope = (data: Dataset) => unwrap(decodeBackup(fileOf(data)));

  test('an ordinary write (entry, master) keeps the key', () => {
    const book = makeBook();
    const posted = unwrap(postEntry(book, cashInput('income', 2, '2026-10-17', opCash(1000))));
    const mastered = unwrap(addMaster(posted, { collection: 'funds', name: 'Zakat', id: testUuid(0x0f1), commandId: testUuid(0x2f1), at: '2026-10-18T00:00:00.000Z' }));
    expect(snapshotListKey(posted)).toBe(snapshotListKey(book));
    expect(snapshotListKey(mastered)).toBe(snapshotListKey(book));
    expect(snapshotListKey({ ...mastered, revision: 9 })).toBe(snapshotListKey(book));
  });

  test('a restore, a second restore of the same file, a snapshot restore and another book each change the key', () => {
    const book = makeBook();
    const restored = unwrap(restoreCandidate(envelope(book), restoreStamp(1)));
    const again = unwrap(restoreCandidate(envelope(book), restoreStamp(2)));
    const keys = [book, restored, again, otherBook()].map(snapshotListKey);
    expect(new Set(keys).size).toBe(4);
    const imported = { ...book, auditEvents: [...book.auditEvents, { ...unwrap(restoreCandidate(envelope(book), restoreStamp(3))).auditEvents.at(-1), action: 'import' } as Dataset['auditEvents'][number]] };
    const snapshotRestored = { ...book, auditEvents: [...book.auditEvents, { ...unwrap(restoreCandidate(envelope(book), restoreStamp(4))).auditEvents.at(-1), action: 'restore_snapshot' } as Dataset['auditEvents'][number]] };
    expect(snapshotListKey(imported)).not.toBe(snapshotListKey(book));
    expect(snapshotListKey(snapshotRestored)).not.toBe(snapshotListKey(imported));
  });
});

describe('restoredNotice (Minor 6: copy per source)', () => {
  const book = persisted(goldenBook(), 4);

  test('a backup restore names the backup file', () => {
    expect(restoredNotice(book, false, 'backup')).toBe('Buku "Masjid Contoh" dipulihkan dari cadangan (versi buku 4 di perangkat ini). Simpan cadangan file baru setelah ada perubahan.');
    expect(restoredNotice(book, true, 'backup')).toContain('Simpan cadangan file sebelum menutup sesi ini.');
  });

  test('a snapshot restore never claims it came from a backup file', () => {
    const pwa = restoredNotice(book, false, 'snapshot');
    expect(pwa).toBe('Buku "Masjid Contoh" dipulihkan dari snapshot lokal (versi buku 4 di perangkat ini). Snapshot bukan cadangan eksternal; simpan cadangan file baru.');
    expect(pwa).not.toContain('dari cadangan');
    expect(restoredNotice(book, true, 'snapshot')).toContain('Simpan cadangan file sebelum menutup sesi ini.');
    expect(restoredNotice(book, true, 'snapshot')).not.toContain('dari cadangan');
  });
});
