import { fail, ok, type Result } from '../../domain/errors';
import { BACKUP_MAX_BYTES } from '../../domain/limits';
import type { BackupEnvelope, Dataset } from '../../domain/model';
import { isUtcTimestamp, validateDataset } from '../../domain/validate';
import { BACKUP_FORMAT, BACKUP_SCHEMA_VERSION, isAppVersion, validateBackupEnvelope } from './validate-backup';

// Backup codec (TECH_SPEC §3.2 signatures, §4; FR-08/FR-09). The file is
// compact UTF-8 JSON of the BackupEnvelope: compact so the T02 byte budget
// (compact dataset + 1 KiB envelope reserve) is the real file size. It is
// plaintext and carries every field, private notes and reasons included
// (SECURITY §2/§10); the UI discloses this before download.
// decodeBackup measures UTF-8 bytes BEFORE parsing and refuses anything over
// 20 MiB; then the strict envelope/version/dataset validation applies.

const encoder = new TextEncoder();

/** UTF-8 byte length of a backup text. */
export function backupByteLength(text: string): number {
  return encoder.encode(text).byteLength;
}

function tooLarge<T>(): Result<T> {
  return fail('LIMIT_EXCEEDED', 'File cadangan lebih dari 20 MiB, jadi tidak dibaca. Buku aktif tidak diubah.');
}

export function encodeBackup(data: Dataset, appVersion: string, at: string): Result<string> {
  if (!isAppVersion(appVersion)) return fail('VALIDATION_ERROR', 'Versi aplikasi tidak valid.', { appVersion: 'Versi aplikasi wajib 1–64 karakter.' });
  if (!isUtcTimestamp(at)) return fail('VALIDATION_ERROR', 'Waktu ekspor tidak valid.', { exportedAt: 'Waktu harus ISO UTC.' });
  const valid = validateDataset(data);
  if (!valid.ok) return valid;
  const envelope: BackupEnvelope = { format: BACKUP_FORMAT, schemaVersion: BACKUP_SCHEMA_VERSION, appVersion, exportedAt: at, dataset: valid.value };
  const text = JSON.stringify(envelope);
  if (backupByteLength(text) <= BACKUP_MAX_BYTES) return ok(text);
  // TECH_SPEC §4: at the byte limit point to archive + carry-forward, not to the decode wording.
  return fail('LIMIT_EXCEEDED', 'Buku ini terlalu besar untuk satu file cadangan (lebih dari 20 MiB), jadi file tidak dibuat. Buku aktif tidak diubah. Cetak rekap laporan, lalu pindah ke buku baru dengan saldo awal dari saldo akhir; buku lama tetap tersimpan di perangkat ini.');
}

export function decodeBackup(text: string): Result<BackupEnvelope> {
  // UTF-8 never has fewer bytes than UTF-16 code units, so a long string is refused without encoding it.
  if (text.length > BACKUP_MAX_BYTES || backupByteLength(text) > BACKUP_MAX_BYTES) return tooLarge();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fail('INVALID_BACKUP', 'File ini bukan JSON yang utuh, mungkin terpotong atau bukan file cadangan. Buku aktif tidak diubah.', { file: 'Bukan JSON yang valid.' });
  }
  return validateBackupEnvelope(parsed);
}

function slug(name: string): string {
  const value = name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return value === '' ? 'buku' : value.slice(0, 60).replace(/-+$/, '');
}

/** "cadangan-<book>-versi-<revision>-<YYYY-MM-DD>.json" (UTC export date). */
export function backupFileName(data: Dataset, at: string): string {
  return `cadangan-${slug(data.book.name)}-versi-${String(data.revision)}-${at.slice(0, 10)}.json`;
}
