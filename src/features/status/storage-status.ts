import type { DistributionMode } from '../../app/mode';
import type { DomainError } from '../../domain/errors';
import type { Dataset } from '../../domain/model';
import type { StorageFailureKind } from '../../storage/storage-errors';
import { STALE_COPY } from '../../ui/error-copy';
import type { BackupSession } from './backup-identity';
import { backupReminder, backupStateOf, portableDirty, reminderCopy } from './backup-status';

// Storage and backup status view model (T09; FR-12, DESIGN_SPEC §3 "Status
// storage" + §6 copy, TECH_SPEC §3.3 boot states and §5 failure handling).
// Pure: components only render it. Failures are persistent alerts with a
// recovery path; nothing here claims a save that did not happen, and there is
// no copy for a silent memory fallback because there is none.

export type StorageIssue = StorageFailureKind | 'stale';
export type IssueAction = 'open-backup' | 'reload';

export const ISSUE_COPY: Record<StorageIssue, string> = {
  quota: 'Perubahan terakhir tidak disimpan karena ruang penyimpanan perangkat penuh. Isian formulir tidak dihapus. Simpan cadangan ke file, kosongkan ruang perangkat, lalu coba simpan lagi.',
  blocked: 'Perubahan terakhir tidak disimpan karena penyimpanan ditahan tab lain. Tutup tab Masjid Lokal lain, lalu coba simpan lagi. Isian formulir tidak dihapus.',
  denied: 'Perubahan terakhir tidak disimpan karena browser menolak penyimpanan untuk situs ini (misalnya pengaturan privasi). Isian formulir tidak dihapus. Izinkan penyimpanan situs, atau simpan cadangan ke file.',
  closed: 'Perubahan terakhir tidak disimpan karena aplikasi diperbarui di tab lain. Salin isian formulir, lalu muat ulang halaman.',
  unavailable: 'Perubahan terakhir tidak disimpan karena penyimpanan browser gagal. Isian formulir tidak dihapus. Coba simpan lagi, atau simpan cadangan ke file.',
  newer: 'Perubahan terakhir tidak disimpan karena data di browser ini dibuat versi aplikasi yang lebih baru. Salin isian formulir, lalu buka versi terbaru aplikasi ini (pasang pembaruan bila ditawarkan).',
  stale: STALE_COPY,
};

const ISSUE_ACTIONS: Record<StorageIssue, IssueAction[]> = {
  quota: ['open-backup'], blocked: [], denied: ['open-backup'], closed: [], unavailable: ['open-backup'], newer: [], stale: ['reload'],
};

const NO_FALLBACK = 'Aplikasi tidak beralih ke penyimpanan sementara, jadi tidak ada catatan yang seolah tersimpan.';

export const BOOT_COPY: Record<StorageFailureKind | 'corrupt', string> = {
  quota: `Ruang penyimpanan perangkat penuh, jadi buku belum bisa dibuka. Kosongkan ruang perangkat, lalu coba lagi. ${NO_FALLBACK}`,
  blocked: `Penyimpanan ditahan tab Masjid Lokal lain. Tutup tab lain, lalu coba lagi. ${NO_FALLBACK}`,
  denied: `Browser menolak penyimpanan untuk situs ini (misalnya mode penyamaran atau pengaturan privasi). Izinkan penyimpanan situs atau buka di jendela biasa, lalu coba lagi. Tanpa penyimpanan, pakai file offline dan simpan cadangan ke file. ${NO_FALLBACK}`,
  closed: `Penyimpanan ditutup karena aplikasi diperbarui di tab lain. Muat ulang halaman ini. ${NO_FALLBACK}`,
  unavailable: `Penyimpanan browser gagal dibuka. Coba lagi beberapa saat lagi. ${NO_FALLBACK}`,
  newer: `Data buku di browser ini dibuat versi aplikasi yang lebih baru, jadi versi di tab ini tidak membukanya dan tidak mengubahnya. Buka versi terbaru aplikasi ini (pasang pembaruan bila ditawarkan), lalu pilih Coba lagi. Bila perlu, pilih Unduh data tersimpan untuk menyimpan salinan data sebagai file. ${NO_FALLBACK}`,
  corrupt: 'Data buku di perangkat ini tidak lolos pemeriksaan, jadi tidak dibuka dan tidak diubah. Unduh dulu data tersimpan, lalu pulihkan dari file cadangan atau snapshot, atau kosongkan buku.',
};

export const PORTABLE_COPY = {
  dirty: 'Perubahan ada di sesi ini. Simpan cadangan sebelum menutup.',
  clean: 'Sesi ini sama dengan file cadangan yang sudah diuji. Simpan cadangan lagi setelah ada perubahan.',
  discarded: 'Kamu memilih tidak menyimpan perubahan sesi ini. Menutup file akan menghilangkan perubahan sejak cadangan terakhir yang diuji.',
} as const;

const PWA_STORED = 'Tersimpan di browser perangkat ini. Ini bukan cadangan file.';
const PERSIST_FAILED = 'Status cadangan tidak dapat disimpan di perangkat ini, jadi hanya berlaku selama halaman ini terbuka.';
const LOAD_FAILED = 'Status cadangan yang tersimpan tidak dapat dibaca di perangkat ini, jadi ditampilkan seolah belum ada cadangan selama halaman ini terbuka.';

/** Which failed write becomes a persistent status; validation errors stay on their form. */
export function issueOf(error: DomainError): StorageIssue | null {
  if (error.code === 'STALE_REVISION') return 'stale';
  if (error.code !== 'STORAGE_FAILED') return null;
  const kind = error.fields?.['storage'];
  return kind === 'quota' || kind === 'blocked' || kind === 'denied' || kind === 'closed' || kind === 'newer' ? kind : 'unavailable';
}

export interface StorageStatusInput {
  mode: DistributionMode; data: Dataset; session: BackupSession; now: string;
  issue: StorageIssue | null; persistFailed: boolean;
  /** Fix round 1: reading the stored backup status failed (not the same as a failed write). */
  loadFailed: boolean;
}

export interface StorageStatusView {
  storage: { tone: 'info' | 'warning'; text: string };
  backup: { tone: 'success' | 'warning'; due: boolean; text: string };
  issue: { kind: StorageIssue; text: string; actions: IssueAction[] } | null;
  note: string | null;
  loadNote: string | null;
  portable: { dirty: boolean; canDiscard: boolean } | null;
}

function backupLine(data: Dataset, session: BackupSession, now: string): StorageStatusView['backup'] {
  const state = backupStateOf(data, session);
  if (state === 'verified') return { tone: 'success', due: false, text: `Cadangan file versi buku ${String(data.revision)} sudah diuji pulih.` };
  const reminder = backupReminder(session, data, now);
  const due = reminderCopy(reminder);
  if (due !== null) return { tone: 'warning', due: true, text: due };
  const when = reminder.days === 0 ? 'hari ini' : `${String(reminder.days)} hari lalu`;
  const untested = state === 'download-requested' ? ' File belum diuji.' : '';
  return { tone: 'warning', due: false, text: `Cadangan file terakhir dibuat ${when}; ${String(reminder.commands)} perubahan keuangan sejak itu.${untested}` };
}

function storageLine(mode: DistributionMode, data: Dataset, session: BackupSession): Pick<StorageStatusView, 'storage' | 'portable'> {
  if (mode === 'pwa') return { storage: { tone: 'info', text: PWA_STORED }, portable: null };
  const dirty = portableDirty(data, session);
  if (dirty) return { storage: { tone: 'warning', text: PORTABLE_COPY.dirty }, portable: { dirty, canDiscard: true } };
  const verified = backupStateOf(data, session) === 'verified';
  return {
    storage: verified ? { tone: 'info', text: PORTABLE_COPY.clean } : { tone: 'warning', text: PORTABLE_COPY.discarded },
    portable: { dirty, canDiscard: false },
  };
}

export function storageStatusView(input: StorageStatusInput): StorageStatusView {
  const { mode, data, session, now, issue, persistFailed, loadFailed } = input;
  return {
    ...storageLine(mode, data, session),
    backup: backupLine(data, session, now),
    issue: issue === null ? null : { kind: issue, text: ISSUE_COPY[issue], actions: ISSUE_ACTIONS[issue] },
    note: persistFailed ? PERSIST_FAILED : null,
    loadNote: loadFailed ? LOAD_FAILED : null,
  };
}

export interface BootFailureView { kind: 'storage' | 'corrupt' | 'newer'; text: string; retry: boolean }

export function bootFailureView(error: DomainError): BootFailureView {
  if (error.code === 'INVALID_BACKUP') return { kind: 'corrupt', text: BOOT_COPY.corrupt, retry: true };
  const kind = issueOf(error);
  const storage = kind === null || kind === 'stale' ? 'unavailable' : kind;
  if (storage === 'newer') return { kind: 'newer', text: BOOT_COPY.newer, retry: true };
  return { kind: 'storage', text: BOOT_COPY[storage], retry: true };
}

/** Word typed to reset a corrupt store when no book name can be read from it. */
export const CORRUPT_RESET_WORD = 'HAPUS';

/** The book name inside a corrupt raw value, if readable; otherwise the fixed word. */
export function corruptBookName(raw: string | null): string {
  if (raw === null) return CORRUPT_RESET_WORD;
  try {
    const value: unknown = JSON.parse(raw);
    const book = typeof value === 'object' && value !== null ? (value as { book?: unknown }).book : undefined;
    const name = typeof book === 'object' && book !== null ? (book as { name?: unknown }).name : undefined;
    return typeof name === 'string' && name.trim() !== '' ? name.trim() : CORRUPT_RESET_WORD;
  } catch {
    return CORRUPT_RESET_WORD;
  }
}

/** TECH_SPEC §5: clearing a book is offered only after its export was proven by an identical read-back. */
export function resetAvailability(data: Dataset, session: BackupSession): { available: boolean; reason: string | null } {
  if (backupStateOf(data, session) === 'verified') return { available: true, reason: null };
  return { available: false, reason: 'Kosongkan buku baru tersedia setelah file cadangan versi buku ini diuji pulih di bagian Simpan cadangan.' };
}

// ---- Fix round 1: raw export before any replacement of a corrupt book ------

/** Typed when the raw data cannot be exported and the operator still wants to replace it. */
export const CORRUPT_ACK_WORD = 'TANPA SALINAN';

export type RawExportPhase = 'idle' | 'requested' | 'empty' | 'failed';

export interface CorruptRecoveryGate { open: boolean; needsAck: boolean; hint: string | null }

/**
 * Backup replace, snapshot restore and reset all overwrite the corrupt value, which may
 * hold entries newer than any backup or snapshot. They open only after the raw export was
 * requested (or nothing is stored); if the export failed, only after the typed acknowledgement.
 */
export function corruptRecoveryGate(phase: RawExportPhase, acknowledgement: string): CorruptRecoveryGate {
  switch (phase) {
    case 'idle':
      return { open: false, needsAck: false, hint: 'Unduh data tersimpan dulu (langkah 1).' };
    case 'requested':
    case 'empty':
      return { open: true, needsAck: false, hint: null };
    case 'failed': {
      const open = acknowledgement.trim() === CORRUPT_ACK_WORD;
      return { open, needsAck: true, hint: open ? null : `Data rusak tidak dapat diunduh. Untuk tetap melanjutkan tanpa salinan, ketik ${CORRUPT_ACK_WORD} di kolom konfirmasi.` };
    }
  }
}
