import { fail, type Result } from '../domain/errors';

// Sanitized storage failures (TECH_SPEC §5, SECURITY): every browser storage
// error becomes STORAGE_FAILED with fixed Indonesian copy and a coarse kind in
// `fields.storage` for the recovery UI. Raw error messages never reach the UI,
// and there is no silent fallback to memory.

export type StorageFailureKind = 'quota' | 'blocked' | 'closed' | 'denied' | 'unavailable' | 'newer';

/** An error captured from a promise so it is never left as an unhandled rejection. */
export interface StorageFailure { failure: unknown }

const MESSAGES: Record<StorageFailureKind, string> = {
  quota: 'Ruang penyimpanan browser penuh, perubahan tidak disimpan. Simpan cadangan ke file, lalu kosongkan ruang dan coba lagi.',
  blocked: 'Penyimpanan sedang ditahan tab lain yang memakai versi aplikasi berbeda. Tutup tab lain, lalu coba lagi.',
  closed: 'Penyimpanan ditutup karena aplikasi diperbarui di tab lain. Muat ulang halaman, lalu coba lagi.',
  denied: 'Browser menolak penyimpanan untuk situs ini, perubahan tidak disimpan. Izinkan penyimpanan situs atau simpan cadangan ke file.',
  unavailable: 'Penyimpanan browser gagal, perubahan tidak disimpan. Coba lagi atau simpan cadangan ke file.',
  newer: 'Data buku di browser ini dibuat versi aplikasi yang lebih baru, jadi versi di tab ini tidak membukanya dan tidak mengubahnya. Buka versi terbaru aplikasi ini (pasang pembaruan bila ditawarkan), atau unduh data tersimpan sebagai file.',
};

function errorName(error: unknown): string {
  return typeof error === 'object' && error !== null && typeof (error as { name?: unknown }).name === 'string'
    ? (error as { name: string }).name
    : '';
}

export function failureKind(error: unknown): StorageFailureKind {
  if (error === 'blocked') return 'blocked';
  const name = errorName(error);
  if (name === 'QuotaExceededError') return 'quota';
  // T09: storage refused by the browser (privacy settings, blocked site data, no IndexedDB).
  if (name === 'SecurityError' || name === 'NotAllowedError') return 'denied';
  // Minor 4: the stored database has a higher version than this app knows (TECH_SPEC §5: no downgrade).
  if (name === 'VersionError') return 'newer';
  if (name === 'InvalidStateError') return 'closed';
  return 'unavailable';
}

export function storageFailed<T>(error: unknown): Result<T> {
  const kind = failureKind(error);
  return fail('STORAGE_FAILED', MESSAGES[kind], { storage: kind });
}
