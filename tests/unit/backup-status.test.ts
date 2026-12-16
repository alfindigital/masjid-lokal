import { describe, expect, test } from 'vitest';
import type { AuditEvent, Dataset } from '../../src/domain/model';
import { encodeBackup } from '../../src/features/backup/codec';
import { readBackBackup } from '../../src/features/backup/read-back';
import {
  EMPTY_BACKUP_SESSION, backupIdentity, datasetDigest, downloadRequested, invalidated, needsFileSave, readBackSucceeded,
} from '../../src/features/status/backup-identity';
import {
  BACKUP_REMINDER_COMMANDS, BACKUP_REMINDER_DAYS, backupRecordKey, backupReminder, backupState, backupStatusView, discardChanges,
  financialCommandsSince, portableDirty, reminderCopy, sessionFromRecord, shouldGuardUnload, toBackupRecord,
} from '../../src/features/status/backup-status';
import { goldenBook, unwrap } from '../fixtures/book';
import { APP_VERSION_FIXTURE, EXPORTED_AT, persisted, richBook } from '../fixtures/backup';
import { otherBook } from '../fixtures/repository';

// A03 / TECH_SPEC §5 / FR-08: a download request is not proof that a file was
// saved. Only reading the chosen file back and finding the same
// bookId + revision + datasetDigest marks the current book verified.

const fileOf = (data: Dataset) => unwrap(encodeBackup(data, APP_VERSION_FIXTURE, EXPORTED_AT));

describe('needsFileSave (A03)', () => {
  test('download request without read-back leaves portable dirty', () => {
    const current = { bookId: 'A', revision: 5, datasetDigest: 'hash-A' };
    expect(needsFileSave(current, null)).toBe(true);
  });

  test('same revision from another book is never verified', () => {
    const current = { bookId: 'A', revision: 5, datasetDigest: 'hash-A' };
    const other = { bookId: 'B', revision: 5, datasetDigest: 'hash-B' };
    expect(needsFileSave(current, other)).toBe(true);
  });

  test('the same book and revision with a different digest is not verified', () => {
    const current = { bookId: 'A', revision: 5, datasetDigest: 'hash-A' };
    expect(needsFileSave(current, { ...current, datasetDigest: 'hash-A2' })).toBe(true);
  });

  test('an older revision of the same book is not verified', () => {
    const current = { bookId: 'A', revision: 6, datasetDigest: 'hash-A6' };
    expect(needsFileSave(current, { bookId: 'A', revision: 5, datasetDigest: 'hash-A6' })).toBe(true);
  });

  test('only all three components equal clear the need to save', () => {
    const current = { bookId: 'A', revision: 5, datasetDigest: 'hash-A' };
    expect(needsFileSave(current, { ...current })).toBe(false);
  });
});

describe('backupIdentity / datasetDigest (TECH_SPEC §5)', () => {
  test('identity carries book id, revision and a 64-hex SHA-256 digest', () => {
    const data = persisted(goldenBook(), 4);
    const identity = backupIdentity(data);
    expect(identity.bookId).toBe(data.book.id);
    expect(identity.revision).toBe(4);
    expect(identity.datasetDigest).toMatch(/^[0-9a-f]{64}$/);
  });

  test('the digest ignores key order (canonical JSON)', () => {
    const data = persisted(goldenBook(), 4);
    const reordered = JSON.parse(JSON.stringify({ revision: data.revision, entries: data.entries, book: data.book, funds: data.funds, accounts: data.accounts, categories: data.categories, auditEvents: data.auditEvents })) as Dataset;
    expect(datasetDigest(reordered)).toBe(datasetDigest(data));
  });

  test('changing only a private note changes the digest', () => {
    const data = persisted(richBook(), 4);
    const changed: Dataset = { ...data, entries: data.entries.map((entry, index) => (index === 1 ? { ...entry, privateNote: 'beda' } : entry)) };
    expect(datasetDigest(changed)).not.toBe(datasetDigest(data));
  });

  test('changing entry order changes the digest (array order is kept)', () => {
    const data = persisted(goldenBook(), 4);
    const swapped: Dataset = { ...data, entries: [...data.entries].reverse() };
    expect(datasetDigest(swapped)).not.toBe(datasetDigest(data));
  });
});

describe('backup session transitions (A03, FLOW-03, FLOW-06)', () => {
  const current = backupIdentity(persisted(goldenBook(), 5));

  test('a download request only records the requested identity; the book still needs a file save', () => {
    const session = downloadRequested(EMPTY_BACKUP_SESSION, current, '2026-10-24T08:00:00.000Z');
    expect(session.requested).toEqual(current);
    expect(session.verified).toBeNull();
    expect(needsFileSave(current, session.verified)).toBe(true);
  });

  test('a download request that is later cancelled or fails never verifies the book', () => {
    // The browser reports neither cancel nor failure, so the session only ever sees the request.
    const afterCancelledOrFailed = downloadRequested(EMPTY_BACKUP_SESSION, current, '2026-10-24T09:00:00.000Z');
    expect(afterCancelledOrFailed.verified).toBeNull();
    expect(needsFileSave(current, afterCancelledOrFailed.verified)).toBe(true);
  });

  test('a download request that is later cancelled or fails keeps an earlier verification of another file', () => {
    const earlier = backupIdentity(persisted(goldenBook(), 4));
    const verified = readBackSucceeded(EMPTY_BACKUP_SESSION, earlier, '2026-10-24T08:00:00.000Z');
    const afterCancelledOrFailed = downloadRequested(verified, current, '2026-10-24T09:00:00.000Z');
    expect(afterCancelledOrFailed.verified).toEqual(earlier);
    expect(afterCancelledOrFailed.testedAt).toBe('2026-10-24T08:00:00.000Z');
    expect(needsFileSave(current, afterCancelledOrFailed.verified)).toBe(true);
  });

  test('an identical read-back verifies the current identity', () => {
    const session = readBackSucceeded(downloadRequested(EMPTY_BACKUP_SESSION, current, '2026-10-24T08:00:00.000Z'), current, '2026-10-24T08:05:00.000Z');
    expect(session.verified).toEqual(current);
    expect(session.testedAt).toBe('2026-10-24T08:05:00.000Z');
    expect(needsFileSave(current, session.verified)).toBe(false);
  });

  test('a new edit after verification needs a file save again', () => {
    const session = readBackSucceeded(EMPTY_BACKUP_SESSION, current, '2026-10-24T08:05:00.000Z');
    const edited = backupIdentity(persisted(goldenBook(), 6));
    expect(needsFileSave(edited, session.verified)).toBe(true);
  });

  test('invalidated() is the empty session (App applies it after a restore: tests/e2e/backup.spec.ts)', () => {
    expect(invalidated()).toEqual(EMPTY_BACKUP_SESSION);
  });
});

describe('readBackBackup: verification by reading the saved file (FLOW-03)', () => {
  const current = persisted(richBook(), 7);

  test('the identical file is verified with the current identity', () => {
    expect(readBackBackup(fileOf(current), current)).toEqual({ ok: true, value: { status: 'identical', identity: backupIdentity(current) } });
  });

  test('a valid older file of the same book is reported as not the latest version', () => {
    const older = persisted(goldenBook(), 5);
    expect(readBackBackup(fileOf(older), current)).toMatchObject({ ok: true, value: { status: 'older', identity: { revision: 5 } } });
  });

  test('a file with the same revision but different content is reported as different', () => {
    const tampered: Dataset = { ...current, book: { ...current.book, name: 'Masjid Lain' } };
    expect(readBackBackup(fileOf(tampered), current)).toMatchObject({ ok: true, value: { status: 'different' } });
  });

  test('a file of another book with the same revision is reported as another book', () => {
    const other = persisted(otherBook(), 7);
    expect(readBackBackup(fileOf(other), current)).toMatchObject({ ok: true, value: { status: 'other-book' } });
  });

  test('a broken file is an error and verifies nothing', () => {
    expect(readBackBackup('{"format":"masjid-lokal"', current)).toMatchObject({ ok: false, error: { code: 'INVALID_BACKUP' } });
  });

  test('a newer-version file is UNSUPPORTED_VERSION and verifies nothing', () => {
    expect(readBackBackup(JSON.stringify({ format: 'masjid-lokal', schemaVersion: 3 }), current)).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_VERSION' } });
  });

  test('read-back of a file whose revision is newer than the book (another device) is different, not verified', () => {
    const newer = persisted(richBook(), 8);
    expect(readBackBackup(fileOf(newer), current)).toMatchObject({ ok: true, value: { status: 'different' } });
  });
});

// ---- T09: backupState, age reminder, portable dirty, unload guard, persisted record ----

describe('backupState (T09 brief, A03)', () => {
  test('a download request is different from restore verification', () => {
    const current = { bookId: 'book-A', revision: 5, datasetDigest: 'digest-A' };
    expect(backupState(current, current, null)).toBe('download-requested');
    expect(backupState(current, current, current)).toBe('verified');
    expect(backupState({ ...current, revision: 6 }, current, current)).toBe('stale');
  });

  test('nothing requested or verified is missing', () => {
    expect(backupState({ bookId: 'A', revision: 1, datasetDigest: 'd' }, null, null)).toBe('missing');
  });

  test('a cancelled or failed download (only the request is known) stays download-requested, never verified', () => {
    const current = { bookId: 'A', revision: 5, datasetDigest: 'd5' };
    expect(backupState(current, current, null)).toBe('download-requested');
  });

  test('a read-back with a different digest (same book and revision) is not verified', () => {
    const current = { bookId: 'A', revision: 5, datasetDigest: 'd5' };
    expect(backupState(current, null, { ...current, datasetDigest: 'other' })).toBe('stale');
  });

  test('an older valid file of the same book is stale, not verified', () => {
    const current = { bookId: 'A', revision: 6, datasetDigest: 'd6' };
    expect(backupState(current, null, { bookId: 'A', revision: 5, datasetDigest: 'd5' })).toBe('stale');
  });

  test('another book with the same revision is never verified and never stale for this book', () => {
    const current = { bookId: 'A', revision: 5, datasetDigest: 'dA' };
    const other = { bookId: 'B', revision: 5, datasetDigest: 'dB' };
    expect(backupState(current, other, other)).toBe('missing');
  });
});

describe('backupStatusView (FR-08 copy)', () => {
  const data = persisted(goldenBook(), 5);
  const identity = backupIdentity(data);

  test('nothing yet: the untested backup copy of DESIGN_SPEC §6', () => {
    expect(backupStatusView(EMPTY_BACKUP_SESSION, data)).toEqual({ state: 'missing', tone: 'warning', text: 'Cadangan belum pernah diuji pulih di perangkat ini.' });
  });

  test('a download request alone stays a warning', () => {
    const status = backupStatusView(downloadRequested(EMPTY_BACKUP_SESSION, identity, '2026-10-24T08:00:00.000Z'), data);
    expect(status).toMatchObject({ state: 'download-requested', tone: 'warning' });
    expect(status.text).toContain('belum diuji');
  });

  test('an identical read-back is verified', () => {
    const status = backupStatusView(readBackSucceeded(EMPTY_BACKUP_SESSION, identity, '2026-10-24T08:05:00.000Z'), data);
    expect(status).toMatchObject({ state: 'verified', tone: 'success' });
    expect(status.text).toContain('versi buku 5');
  });

  test('a verified older revision after a new edit is stale', () => {
    const status = backupStatusView(readBackSucceeded(EMPTY_BACKUP_SESSION, identity, '2026-10-24T08:05:00.000Z'), persisted(goldenBook(), 6));
    expect(status).toMatchObject({ state: 'stale', tone: 'warning' });
  });

  test('a verified identity of another book never shows as verified', () => {
    const other = backupIdentity(persisted(otherBook(), 5));
    expect(backupStatusView(readBackSucceeded(EMPTY_BACKUP_SESSION, other, '2026-10-24T08:05:00.000Z'), data).state).toBe('missing');
  });
});

const EXPORT_AT = '2026-11-10T08:00:00.000Z';
const DAY = 24 * 60 * 60 * 1000;
const after = (ms: number) => new Date(Date.parse(EXPORT_AT) + ms).toISOString();

function event(action: AuditEvent['action'], at: string, n: number): AuditEvent {
  return { id: `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`, at, action, entryIds: [], reason: '', commandId: `cmd-${String(n)}` };
}

/** `count` audit events of `action`, one minute apart, starting one minute after the export. */
function withEvents(data: Dataset, action: AuditEvent['action'], count: number, offset = 0): Dataset {
  const events = Array.from({ length: count }, (_, i) => event(action, after((i + 1) * 60_000), 0x900 + offset + i));
  return { ...data, revision: data.revision + count, auditEvents: [...data.auditEvents, ...events] };
}

describe('backupReminder: 7 days or 20 financial commands since export (T09)', () => {
  const base = persisted(goldenBook(), 5);
  const exported = (data: Dataset) => downloadRequested(EMPTY_BACKUP_SESSION, backupIdentity(data), EXPORT_AT);

  test('the thresholds are explicit constants', () => {
    expect(BACKUP_REMINDER_DAYS).toBe(7);
    expect(BACKUP_REMINDER_COMMANDS).toBe(20);
  });

  test('never exported: the reminder is due', () => {
    expect(backupReminder(EMPTY_BACKUP_SESSION, base, after(0))).toMatchObject({ due: true, reason: 'never-exported' });
  });

  test('exactly 7 days after the export the reminder is due', () => {
    const data = withEvents(base, 'post', 1);
    expect(backupReminder(exported(base), data, after(7 * DAY))).toMatchObject({ due: true, reason: 'age', days: 7 });
  });

  test('one millisecond before 7 days it is not due by age', () => {
    const data = withEvents(base, 'post', 1);
    expect(backupReminder(exported(base), data, after(7 * DAY - 1))).toMatchObject({ due: false, reason: null, days: 6 });
  });

  test('exactly 20 financial commands since the export make it due', () => {
    const data = withEvents(base, 'post', 20);
    expect(backupReminder(exported(base), data, after(DAY))).toMatchObject({ due: true, reason: 'commands', commands: 20 });
  });

  test('19 financial commands since the export are not due', () => {
    const data = withEvents(base, 'post', 19);
    expect(backupReminder(exported(base), data, after(DAY))).toMatchObject({ due: false, commands: 19 });
  });

  test('corrections, opening adjustments and imports count as financial commands', () => {
    let data = withEvents(base, 'correct', 7);
    data = withEvents(data, 'adjust_opening', 7, 0x20);
    data = withEvents(data, 'import', 6, 0x40);
    expect(financialCommandsSince(data, EXPORT_AT)).toBe(20);
  });

  test('master changes, restores and snapshot restores are not financial commands', () => {
    let data = withEvents(base, 'add_master', 10);
    data = withEvents(data, 'archive_master', 10, 0x20);
    data = withEvents(data, 'restore_snapshot', 10, 0x40);
    data = withEvents(data, 'restore', 10, 0x60);
    expect(financialCommandsSince(data, EXPORT_AT)).toBe(0);
  });

  test('commands before the export do not count', () => {
    const earlier = { ...base, auditEvents: [...base.auditEvents, ...Array.from({ length: 25 }, (_, i) => event('post', '2026-11-09T08:00:00.000Z', 0xa00 + i))] };
    expect(financialCommandsSince(earlier, EXPORT_AT)).toBe(0);
  });

  test('snapshots never satisfy the reminder: a snapshot restore after the export keeps the export as anchor', () => {
    // A local snapshot (taken by import/restore) is not an external backup (USER_FLOW cross-flow rules).
    const data = withEvents(withEvents(base, 'restore_snapshot', 1), 'post', 20, 0x10);
    expect(backupReminder(exported(base), data, after(DAY))).toMatchObject({ due: true, reason: 'commands' });
  });

  test('an import (which takes a snapshot) is one command and does not reset the age', () => {
    const data = withEvents(base, 'import', 1);
    expect(backupReminder(exported(base), data, after(8 * DAY))).toMatchObject({ due: true, reason: 'age', commands: 1 });
  });

  test('a verified, unchanged book needs no reminder even after 7 days', () => {
    const session = readBackSucceeded(exported(base), backupIdentity(base), after(60_000));
    expect(backupReminder(session, base, after(30 * DAY))).toMatchObject({ due: false });
  });

  test('without a download request the read-back time is the anchor', () => {
    const session = readBackSucceeded(EMPTY_BACKUP_SESSION, backupIdentity(base), EXPORT_AT);
    const data = withEvents(base, 'post', 20);
    expect(backupReminder(session, data, after(DAY))).toMatchObject({ due: true, reason: 'commands' });
  });

  test('reminder copy names the age or the command count and never claims a saved file', () => {
    expect(reminderCopy({ due: true, reason: 'age', days: 9, commands: 2 })).toBe('Cadangan file terakhir dibuat 9 hari lalu. Simpan cadangan baru dan uji filenya.');
    expect(reminderCopy({ due: true, reason: 'commands', days: 1, commands: 21 })).toBe('Ada 21 perubahan keuangan sejak cadangan file terakhir. Simpan cadangan baru dan uji filenya.');
    expect(reminderCopy({ due: true, reason: 'never-exported', days: null, commands: 0 })).toBe('Belum ada cadangan file untuk buku ini. Simpan cadangan dan uji filenya.');
    expect(reminderCopy({ due: false, reason: null, days: 1, commands: 0 })).toBeNull();
  });
});

describe('portable dirty and "Buang perubahan" (FLOW-06, DESIGN_SPEC §7)', () => {
  const data = persisted(goldenBook(), 5);
  const identity = backupIdentity(data);

  test('a fresh session is dirty', () => {
    expect(portableDirty(data, EMPTY_BACKUP_SESSION)).toBe(true);
  });

  test('a download request leaves the session dirty', () => {
    expect(portableDirty(data, downloadRequested(EMPTY_BACKUP_SESSION, identity, EXPORT_AT))).toBe(true);
  });

  test('an identical read-back clears it', () => {
    expect(portableDirty(data, readBackSucceeded(EMPTY_BACKUP_SESSION, identity, EXPORT_AT))).toBe(false);
  });

  test('an explicit discard clears it for the current identity without verifying anything', () => {
    const session = discardChanges(EMPTY_BACKUP_SESSION, identity);
    expect(portableDirty(data, session)).toBe(false);
    expect(backupState(identity, session.requested, session.verified)).toBe('missing');
  });

  test('a new edit after a discard is dirty again', () => {
    const session = discardChanges(EMPTY_BACKUP_SESSION, identity);
    expect(portableDirty(persisted(goldenBook(), 6), session)).toBe(true);
  });

  test('invalidated() also drops a discard', () => {
    expect(invalidated().discarded).toBeNull();
  });
});

describe('shouldGuardUnload (TECH_SPEC §5: editorDirty OR needsFileSave)', () => {
  test('clean editor and nothing to save: no prompt', () => {
    expect(shouldGuardUnload({ editorDirty: false, needsFileSave: false })).toBe(false);
  });
  test('a dirty editor alone prompts', () => {
    expect(shouldGuardUnload({ editorDirty: true, needsFileSave: false })).toBe(true);
  });
  test('needsFileSave alone prompts (portable)', () => {
    expect(shouldGuardUnload({ editorDirty: false, needsFileSave: true })).toBe(true);
  });
});

describe('persisted backup record per bookId (TECH_SPEC §2.3 preferences)', () => {
  const data = persisted(goldenBook(), 5);
  const identity = backupIdentity(data);
  const session = readBackSucceeded(downloadRequested(EMPTY_BACKUP_SESSION, identity, EXPORT_AT), identity, after(60_000));

  test('the key names the book', () => {
    expect(backupRecordKey(data.book.id)).toBe(`backup:${data.book.id}`);
  });

  test('a record round-trips into the same session (discard is session-only)', () => {
    const record = toBackupRecord(data.book.id, discardChanges(session, identity));
    expect(record).toEqual({
      bookId: data.book.id, backupRequestedIdentity: identity, backupVerifiedIdentity: identity,
      lastDownloadRequestedAt: EXPORT_AT, lastRestoreTestedAt: after(60_000),
    });
    expect(sessionFromRecord(record, data.book.id)).toEqual(session);
  });

  test('a record stored for another book is ignored', () => {
    expect(sessionFromRecord(toBackupRecord(data.book.id, session), 'book-lain')).toEqual(EMPTY_BACKUP_SESSION);
  });

  test('an identity of another book inside the record is dropped (same revision never verifies)', () => {
    const other = backupIdentity(persisted(otherBook(), 5));
    const record = { ...toBackupRecord(data.book.id, session), backupVerifiedIdentity: other };
    const loaded = sessionFromRecord(record, data.book.id);
    expect(loaded.verified).toBeNull();
    expect(loaded.testedAt).toBeNull();
    expect(backupState(identity, loaded.requested, loaded.verified)).toBe('download-requested');
  });

  test('a malformed record becomes the empty session', () => {
    const malformed: unknown[] = [undefined, null, 'x', 7, { bookId: data.book.id, backupVerifiedIdentity: { bookId: data.book.id, revision: 'lima', datasetDigest: 'x' } }];
    for (const value of malformed) expect(sessionFromRecord(value, data.book.id).verified).toBeNull();
    expect(sessionFromRecord(undefined, data.book.id)).toEqual(EMPTY_BACKUP_SESSION);
  });
});
