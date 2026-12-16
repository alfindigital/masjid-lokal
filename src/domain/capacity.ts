import { fail, ok, type Result } from './errors';
import { isRegularTransaction } from './ledger';
import {
  BACKUP_MAX_BYTES, CAPACITY_CRITICAL_PERCENT, CAPACITY_WARNING_PERCENT, ENVELOPE_RESERVE_BYTES,
  INTAKE_BYTE_LIMIT, REGULAR_TRANSACTION_QUOTA,
} from './limits';
import type { Dataset } from './model';
import { cachedByteLength, rememberByteLength } from './trusted';

// Capacity policy (TECH_SPEC §4, A04, NFR-01). The 10.000 quota counts only
// regular transactions and limits only new intake. Bytes are measured on the
// serialized candidate before it is returned for commit: above 18 MiB new
// intake stops, above 20 MiB every write that grows the dataset is refused.
// Reading, reports, backup and restore never consult these limits.

export { isRegularTransaction } from './ledger';

export type CapacityLevel = 'ok' | 'warning' | 'critical' | 'full';

export interface CapacityStatus {
  regularCount: number; regularQuota: number; byteLength: number;
  intakeOpen: boolean; writeOpen: boolean; level: CapacityLevel;
}

/**
 * UTF-8 length without TextEncoder, so the domain stays free of platform APIs.
 * A charCodeAt loop (F3): a high surrogate followed by a low surrogate is one
 * 4-byte code point; a lone surrogate counts 3 bytes, like TextEncoder's U+FFFD.
 */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  const length = text.length;
  for (let index = 0; index < length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < length) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/**
 * Backup-size estimate: compact JSON of the dataset plus a fixed envelope
 * reserve. The backup codec must encode compact JSON for this to hold.
 * F3: counted once per trusted (deep-frozen) dataset and cached; withRevision
 * carries the cached value to the persisted revision.
 */
export function serializedByteLength(data: Dataset): number {
  const cached = cachedByteLength(data);
  if (cached !== undefined) return cached;
  const bytes = utf8ByteLength(JSON.stringify(data)) + ENVELOPE_RESERVE_BYTES;
  rememberByteLength(data, bytes);
  return bytes;
}

export function regularTransactionCount(data: Dataset): number {
  return data.entries.filter(isRegularTransaction).length;
}

export function intakeBytesAllowed(bytes: number): boolean {
  return bytes <= INTAKE_BYTE_LIMIT;
}

export function writeBytesAllowed(bytes: number): boolean {
  return bytes <= BACKUP_MAX_BYTES;
}

/** Warning level from the larger of quota use and intake-byte use. */
export function capacityLevel(regularCount: number, byteLength: number): CapacityLevel {
  if (regularCount >= REGULAR_TRANSACTION_QUOTA || byteLength >= INTAKE_BYTE_LIMIT) return 'full';
  const reaches = (percent: number) => regularCount * 100 >= REGULAR_TRANSACTION_QUOTA * percent
    || byteLength * 100 >= INTAKE_BYTE_LIMIT * percent;
  if (reaches(CAPACITY_CRITICAL_PERCENT)) return 'critical';
  return reaches(CAPACITY_WARNING_PERCENT) ? 'warning' : 'ok';
}

export function capacityStatus(data: Dataset): CapacityStatus {
  const regularCount = regularTransactionCount(data);
  const byteLength = serializedByteLength(data);
  return {
    regularCount, regularQuota: REGULAR_TRANSACTION_QUOTA, byteLength,
    intakeOpen: regularCount < REGULAR_TRANSACTION_QUOTA && byteLength < INTAKE_BYTE_LIMIT,
    writeOpen: byteLength < BACKUP_MAX_BYTES,
    level: capacityLevel(regularCount, byteLength),
  };
}

/** Quota for one more regular transaction, checked on the dataset before the write. */
export function checkIntakeQuota(data: Dataset): Result<null> {
  if (regularTransactionCount(data) < REGULAR_TRANSACTION_QUOTA) return ok(null);
  return fail('LIMIT_EXCEEDED', `Kuota ${String(REGULAR_TRANSACTION_QUOTA)} transaksi biasa penuh. Koreksi, laporan dan backup tetap tersedia; arsipkan dan buat buku baru untuk catatan baru.`);
}

/** Byte budget of a validated candidate: 18 MiB for intake, 20 MiB for other writes. */
export function checkCandidateBytes(candidate: Dataset, mode: 'intake' | 'write'): Result<null> {
  const bytes = serializedByteLength(candidate);
  if (mode === 'intake' && !intakeBytesAllowed(bytes)) {
    return fail('LIMIT_EXCEEDED', 'Ukuran buku mencapai 18 MiB; catatan baru dihentikan agar koreksi tetap muat. Arsipkan dan buat buku baru.');
  }
  if (!writeBytesAllowed(bytes)) {
    return fail('LIMIT_EXCEEDED', 'Ukuran buku mencapai batas backup 20 MiB; perubahan ini tidak dapat disimpan. Ekspor arsip dan pindah ke buku baru.');
  }
  return ok(null);
}
