import { fail, ok, type Result } from '../../domain/errors';
import type { BackupEnvelope } from '../../domain/model';
import { isUtcTimestamp, textLength, validateDataset } from '../../domain/validate';

// Strict BackupEnvelope validation (TECH_SPEC §2.2, §4; SECURITY §4). Order:
// object → format → schema version → exact keys → field types → full dataset
// validation (schema + ledger invariants + limits). A newer schema version is
// refused before any other field is read, so it is never interpreted. Nothing
// is coerced or repaired; every failure is INVALID_BACKUP with field paths,
// except UNSUPPORTED_VERSION.

export const BACKUP_FORMAT = 'masjid-lokal';
export const BACKUP_SCHEMA_VERSION = 1;
/** Ruling T06: an app version label is 1–64 characters (the 1 KiB envelope reserve stays enough). */
export const APP_VERSION_MAX = 64;

const ENVELOPE_KEYS = ['format', 'schemaVersion', 'appVersion', 'exportedAt', 'dataset'] as const;

const INVALID_COPY = 'File ini bukan cadangan Masjid Lokal yang valid. Buku aktif tidak diubah.';

function invalid<T>(fields: Record<string, string>, message = INVALID_COPY): Result<T> {
  return fail('INVALID_BACKUP', message, fields);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function isAppVersion(value: unknown): value is string {
  return typeof value === 'string' && value.trim() === value && textLength(value) >= 1 && textLength(value) <= APP_VERSION_MAX;
}

/** Version gate: only exactly 1 is read; another positive integer is a version this app does not know. */
function checkVersion(version: unknown): Result<null> {
  if (version === BACKUP_SCHEMA_VERSION) return ok(null);
  if (typeof version === 'number' && Number.isSafeInteger(version) && version > 0) {
    return fail('UNSUPPORTED_VERSION', `File cadangan ini memakai format versi ${String(version)} yang belum dikenal aplikasi ini. Perbarui aplikasi lalu coba lagi. File dan buku aktif tidak diubah.`);
  }
  return invalid({ schemaVersion: 'Versi format harus angka 1.' });
}

/** Parses an already-JSON-parsed value into a validated, unaliased BackupEnvelope. */
export function validateBackupEnvelope(value: unknown): Result<BackupEnvelope> {
  if (!isPlainObject(value)) return invalid({ envelope: 'Isi file harus berupa objek JSON.' });
  if (value['format'] !== BACKUP_FORMAT) return invalid({ format: `Format harus "${BACKUP_FORMAT}".` });
  const version = checkVersion(value['schemaVersion']);
  if (!version.ok) return version;

  // Collected as entries: a "__proto__" key must become a reported field, not a prototype assignment.
  const problems: [string, string][] = [];
  for (const key of ENVELOPE_KEYS) if (!Object.hasOwn(value, key)) problems.push([key, 'Kolom wajib tidak ada.']);
  for (const key of Object.keys(value)) if (!(ENVELOPE_KEYS as readonly string[]).includes(key)) problems.push([key, 'Kolom tidak dikenal pada format versi 1.']);
  const { appVersion, exportedAt } = value;
  if (Object.hasOwn(value, 'appVersion') && !isAppVersion(appVersion)) problems.push(['appVersion', `Versi aplikasi harus teks 1–${String(APP_VERSION_MAX)} karakter.`]);
  if (Object.hasOwn(value, 'exportedAt') && !(typeof exportedAt === 'string' && isUtcTimestamp(exportedAt))) {
    problems.push(['exportedAt', 'Waktu ekspor harus ISO UTC, contoh 2026-10-01T00:00:00.000Z.']);
  }
  if (problems.length > 0) return invalid(Object.fromEntries(problems));

  const dataset = validateDataset(value['dataset']);
  if (!dataset.ok) {
    const prefixed: Record<string, string> = {};
    for (const [path, message] of Object.entries(dataset.error.fields ?? { dataset: dataset.error.message })) {
      prefixed[path === 'dataset' ? path : `dataset.${path}`] = message;
    }
    return invalid(prefixed, `${INVALID_COPY} Masalah pertama: ${dataset.error.message}`);
  }
  return ok({
    format: BACKUP_FORMAT, schemaVersion: BACKUP_SCHEMA_VERSION,
    appVersion: appVersion as string, exportedAt: exportedAt as string, dataset: dataset.value,
  });
}
