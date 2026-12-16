import { describe, expect, test } from 'vitest';
import type { DomainError } from '../../src/domain/errors';
import {
  EMPTY_BACKUP_SESSION, backupIdentity, downloadRequested, readBackSucceeded,
} from '../../src/features/status/backup-identity';
import { discardChanges } from '../../src/features/status/backup-status';
import {
  BOOT_COPY, CORRUPT_ACK_WORD, ISSUE_COPY, PORTABLE_COPY, bootFailureView, corruptBookName, corruptRecoveryGate, issueOf, resetAvailability,
  storageStatusView,
} from '../../src/features/status/storage-status';
import { failureKind, storageFailed } from '../../src/storage/storage-errors';
import { goldenBook } from '../fixtures/book';
import { persisted } from '../fixtures/backup';

// T09 — FR-12 / DESIGN_SPEC §3 "Status storage" and §6 copy / TECH_SPEC §5.
// Every storage and backup state maps to visible copy that says what really
// happened; failures are alerts with a recovery path, never a silent fallback.

const NOW = '2026-11-20T08:00:00.000Z';
const data = persisted(goldenBook(), 5);
const identity = backupIdentity(data);
const storageError = (kind: string): DomainError => ({ code: 'STORAGE_FAILED', message: 'x', fields: { storage: kind } });

describe('issueOf: which write failures become a persistent status', () => {
  test('quota, blocked, denied, closed and unavailable storage failures are issues of their kind', () => {
    for (const kind of ['quota', 'blocked', 'denied', 'closed', 'unavailable'] as const) expect(issueOf(storageError(kind))).toBe(kind);
  });
  test('a stale writer is an issue', () => {
    expect(issueOf({ code: 'STALE_REVISION', message: 'x' })).toBe('stale');
  });
  test('validation errors stay on the form, not in the storage status', () => {
    expect(issueOf({ code: 'VALIDATION_ERROR', message: 'x' })).toBeNull();
    expect(issueOf({ code: 'LIMIT_EXCEEDED', message: 'x' })).toBeNull();
  });
  test('an unknown storage kind is treated as unavailable', () => {
    expect(issueOf(storageError('aneh'))).toBe('unavailable');
  });
});

describe('storageStatusView: PWA', () => {
  const view = (patch: Partial<Parameters<typeof storageStatusView>[0]> = {}) => storageStatusView({
    mode: 'pwa', data, session: EMPTY_BACKUP_SESSION, now: NOW, issue: null, persistFailed: false, loadFailed: false, ...patch,
  });

  test('a persisted book says it is stored in this browser and is not a backup file', () => {
    expect(view().storage).toEqual({ tone: 'info', text: 'Tersimpan di browser perangkat ini. Ini bukan cadangan file.' });
    expect(view().portable).toBeNull();
  });

  test('never exported: the backup line is the reminder', () => {
    expect(view().backup).toEqual({ tone: 'warning', due: true, text: 'Belum ada cadangan file untuk buku ini. Simpan cadangan dan uji filenya.' });
  });

  test('verified: success copy with the revision', () => {
    const session = readBackSucceeded(EMPTY_BACKUP_SESSION, identity, '2026-11-19T08:00:00.000Z');
    expect(view({ session }).backup).toEqual({ tone: 'success', due: false, text: 'Cadangan file versi buku 5 sudah diuji pulih.' });
  });

  test('a recent download request that is not due still says the file is untested', () => {
    const session = downloadRequested(EMPTY_BACKUP_SESSION, identity, '2026-11-18T08:00:00.000Z');
    expect(view({ session }).backup).toEqual({ tone: 'warning', due: false, text: 'Cadangan file terakhir dibuat 2 hari lalu; 0 perubahan keuangan sejak itu. File belum diuji.' });
  });

  test('a download today reads "hari ini"', () => {
    const session = downloadRequested(EMPTY_BACKUP_SESSION, identity, '2026-11-20T07:00:00.000Z');
    expect(view({ session }).backup.text).toContain('dibuat hari ini');
  });

  test('a failed preference write is disclosed', () => {
    expect(view({ persistFailed: true }).note).toBe('Status cadangan tidak dapat disimpan di perangkat ini, jadi hanya berlaku selama halaman ini terbuka.');
    expect(view().note).toBeNull();
  });

  // Fix round 1: a failed read of the stored status is not a failed write.
  test('a failed preference read has its own note, distinct from a failed write', () => {
    expect(view({ loadFailed: true }).loadNote).toBe('Status cadangan yang tersimpan tidak dapat dibaca di perangkat ini, jadi ditampilkan seolah belum ada cadangan selama halaman ini terbuka.');
    expect(view({ loadFailed: true }).note).toBeNull();
    expect(view().loadNote).toBeNull();
  });

  test('quota: alert copy keeps the form, offers external backup and freeing space', () => {
    const issue = view({ issue: 'quota' }).issue;
    expect(issue).toEqual({ kind: 'quota', text: ISSUE_COPY.quota, actions: ['open-backup'] });
    expect(issue?.text).toContain('Isian formulir tidak dihapus');
    expect(issue?.text).toContain('kosongkan ruang');
  });

  test('blocked: close the other tab, then retry', () => {
    expect(view({ issue: 'blocked' }).issue).toEqual({ kind: 'blocked', text: ISSUE_COPY.blocked, actions: [] });
    expect(ISSUE_COPY.blocked).toContain('Tutup tab Masjid Lokal lain');
  });

  test('denied: says the browser refused storage and offers a file backup', () => {
    expect(view({ issue: 'denied' }).issue).toEqual({ kind: 'denied', text: ISSUE_COPY.denied, actions: ['open-backup'] });
  });

  test('stale writer: DESIGN_SPEC §6 copy and a reload action', () => {
    expect(view({ issue: 'stale' }).issue).toEqual({ kind: 'stale', text: 'Buku berubah di tab lain. Salin catatan ini, lalu muat ulang.', actions: ['reload'] });
  });

  test('no failure copy claims a save happened', () => {
    for (const text of Object.values(ISSUE_COPY)) expect(text).not.toMatch(/tersimpan\.|berhasil/i);
  });
});

describe('storageStatusView: portable banner (FLOW-06)', () => {
  const view = (session = EMPTY_BACKUP_SESSION) => storageStatusView({ mode: 'portable', data, session, now: NOW, issue: null, persistFailed: false, loadFailed: false });

  test('dirty uses the DESIGN_SPEC §6 sentence and offers discard', () => {
    expect(view().storage).toEqual({ tone: 'warning', text: PORTABLE_COPY.dirty });
    expect(PORTABLE_COPY.dirty).toBe('Perubahan ada di sesi ini. Simpan cadangan sebelum menutup.');
    expect(view().portable).toEqual({ dirty: true, canDiscard: true });
  });

  test('a download request alone keeps it dirty', () => {
    expect(view(downloadRequested(EMPTY_BACKUP_SESSION, identity, NOW)).portable?.dirty).toBe(true);
  });

  test('an identical read-back makes it clean (banner stays, with the clean copy)', () => {
    const v = view(readBackSucceeded(EMPTY_BACKUP_SESSION, identity, NOW));
    expect(v.storage).toEqual({ tone: 'info', text: PORTABLE_COPY.clean });
    expect(v.portable).toEqual({ dirty: false, canDiscard: false });
  });

  test('an explicit discard is clean but says the changes will be lost', () => {
    const v = view(discardChanges(EMPTY_BACKUP_SESSION, identity));
    expect(v.storage).toEqual({ tone: 'warning', text: PORTABLE_COPY.discarded });
    expect(v.portable).toEqual({ dirty: false, canDiscard: false });
  });
});

describe('bootFailureView: the book cannot be opened (TECH_SPEC §3.3 storage-blocked)', () => {
  test('storage failures get their own copy, a retry and no memory fallback', () => {
    for (const kind of ['quota', 'blocked', 'denied', 'closed', 'unavailable'] as const) {
      const v = bootFailureView(storageError(kind));
      expect(v).toEqual({ kind: 'storage', text: BOOT_COPY[kind], retry: true });
    }
    expect(BOOT_COPY.denied).toContain('tidak beralih ke penyimpanan sementara');
  });

  test('a corrupt stored book leads to the corrupt-store recovery', () => {
    expect(bootFailureView({ code: 'INVALID_BACKUP', message: 'x' })).toEqual({ kind: 'corrupt', text: BOOT_COPY.corrupt, retry: true });
  });
});

describe('corruptBookName: the name to type before resetting a corrupt store', () => {
  test('a readable book name in the raw value is used', () => {
    expect(corruptBookName(JSON.stringify({ book: { name: ' Masjid Rusak ' }, entries: 'x' }))).toBe('Masjid Rusak');
  });
  test('without a readable name the fixed word is used', () => {
    expect(corruptBookName(null)).toBe('HAPUS');
    expect(corruptBookName('{"book":3}')).toBe('HAPUS');
    expect(corruptBookName('not json')).toBe('HAPUS');
    expect(corruptBookName(JSON.stringify({ book: { name: '   ' } }))).toBe('HAPUS');
  });
});

describe('resetAvailability: reset only after export is proven (TECH_SPEC §5)', () => {
  test('without a verified backup the reset is not offered, with the reason', () => {
    expect(resetAvailability(data, EMPTY_BACKUP_SESSION)).toEqual({ available: false, reason: 'Kosongkan buku baru tersedia setelah file cadangan versi buku ini diuji pulih di bagian Simpan cadangan.' });
    expect(resetAvailability(data, downloadRequested(EMPTY_BACKUP_SESSION, identity, NOW)).available).toBe(false);
  });
  test('a verified backup of the current version makes it available', () => {
    expect(resetAvailability(data, readBackSucceeded(EMPTY_BACKUP_SESSION, identity, NOW))).toEqual({ available: true, reason: null });
  });
  test('a portable discard is not a proven export', () => {
    expect(resetAvailability(data, discardChanges(EMPTY_BACKUP_SESSION, identity)).available).toBe(false);
  });
});

// Fix round 1: every write that overwrites a corrupt book (backup, snapshot, reset) waits for the raw export.
describe('corruptRecoveryGate: export the raw data before anything replaces it', () => {
  test('before the export step every replacement is closed, with the step-1 hint', () => {
    expect(corruptRecoveryGate('idle', '')).toEqual({ open: false, needsAck: false, hint: 'Unduh data tersimpan dulu (langkah 1).' });
  });
  test('after the download was requested the replacements are open', () => {
    expect(corruptRecoveryGate('requested', '')).toEqual({ open: true, needsAck: false, hint: null });
  });
  test('when nothing is stored there is nothing to lose', () => {
    expect(corruptRecoveryGate('empty', '')).toEqual({ open: true, needsAck: false, hint: null });
  });
  test('an export that failed stays closed until the typed acknowledgement', () => {
    const closed = corruptRecoveryGate('failed', '');
    expect(closed).toEqual({ open: false, needsAck: true, hint: `Data rusak tidak dapat diunduh. Untuk tetap melanjutkan tanpa salinan, ketik ${CORRUPT_ACK_WORD} di kolom konfirmasi.` });
    expect(corruptRecoveryGate('failed', 'tanpa salinan').open).toBe(false);
    expect(corruptRecoveryGate('failed', ` ${CORRUPT_ACK_WORD} `)).toEqual({ open: true, needsAck: true, hint: null });
  });
});

describe('Minor 4: a database made by a newer app version (VersionError)', () => {
  test('VersionError is its own kind, not "closed"; InvalidStateError stays "closed"', () => {
    expect(failureKind(new DOMException('x', 'VersionError'))).toBe('newer');
    expect(failureKind(new DOMException('x', 'InvalidStateError'))).toBe('closed');
    const failed = storageFailed(new DOMException('C:/Users/secret-path', 'VersionError'));
    expect(failed).toMatchObject({ ok: false, error: { code: 'STORAGE_FAILED', fields: { storage: 'newer' } } });
    expect(JSON.stringify(failed)).not.toContain('secret');
  });

  test('the copy names the newer version, offers the stored-data export and never sends the operator into a reload loop', () => {
    expect(issueOf(storageError('newer'))).toBe('newer');
    const boot = bootFailureView(storageError('newer'));
    expect(boot).toEqual({ kind: 'newer', text: BOOT_COPY.newer, retry: true });
    for (const text of [BOOT_COPY.newer, ISSUE_COPY.newer]) {
      expect(text).toContain('versi aplikasi yang lebih baru');
      expect(text).not.toMatch(/muat ulang/i);
    }
    expect(BOOT_COPY.newer).toContain('Unduh data tersimpan');
    expect(BOOT_COPY.newer).not.toBe(BOOT_COPY.closed);
  });
});
