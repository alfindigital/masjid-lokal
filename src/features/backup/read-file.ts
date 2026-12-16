import { fail, ok, type Result } from '../../domain/errors';
import { BACKUP_MAX_BYTES } from '../../domain/limits';

// Reads a chosen backup file (<input type=file>, TECH_SPEC §4 portable rule).
// The 20 MiB cap is checked on File.size before the content is read at all;
// decodeBackup checks the UTF-8 length again. A read failure (e.g.
// NotReadableError from an Android content provider) becomes a visible
// error showing only the error name, since browser messages may hold paths.

/** The parts of a File this reads; a plain object keeps it testable without a DOM. */
export interface BackupFileSource {
  readonly size: number;
  text(): Promise<string>;
}

export async function readBackupFile(file: BackupFileSource): Promise<Result<string>> {
  if (file.size > BACKUP_MAX_BYTES) {
    return fail('LIMIT_EXCEEDED', 'File cadangan lebih dari 20 MiB, jadi tidak dibaca. Buku aktif tidak diubah.');
  }
  try {
    return ok(await file.text());
  } catch (error: unknown) {
    const name = error instanceof Error && error.name !== '' ? error.name : 'kesalahan tidak dikenal';
    return fail('INVALID_BACKUP', `Gagal membaca file (${name}). Pilih ulang file, atau salin dulu ke penyimpanan perangkat. Buku aktif tidak diubah.`);
  }
}
