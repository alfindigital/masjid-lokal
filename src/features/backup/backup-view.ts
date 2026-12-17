import type { Basis } from '../../app/application';
import { ok, type DomainError, type Result } from '../../domain/errors';
import type { AuditAction, Dataset, Id, LocalDate, SnapshotInfo } from '../../domain/model';
import { formatDate, formatRupiah } from '../../ui/format';
import { balances, memoByDataset } from '../ledger/ledger-view';
import { identityOf } from '../status/backup-identity';
import { decodeBackup } from './codec';
import type { ReadBack } from './read-back';

// View models of Data → Cadangan / Pulihkan / Riwayat cadangan lokal
// (DESIGN_SPEC §3 "Preview restore", §6/§7 copy; USER_FLOW FLOW-03/04/09).
// Every figure comes from domain functions (balances → balanceThrough);
// components only render. Copy never claims a file was saved because a
// download started; only an identical read-back is "teruji".

export interface BookFacts {
  bookId: Id; bookName: string; revision: number; entryCount: number;
  firstDate: LocalDate | null; lastDate: LocalDate | null;
  /** Sum of every posting (same figure as the book header). */
  balance: number;
}

export const bookFacts = memoByDataset((data: Dataset): BookFacts => {
  const dates = data.entries.map((entry) => entry.date).sort();
  return {
    bookId: data.book.id, bookName: data.book.name, revision: data.revision, entryCount: data.entries.length,
    firstDate: dates[0] ?? null, lastDate: dates.at(-1) ?? null, balance: balances(data).total,
  };
});

export interface FactRow { label: string; value: string }

export function factRows(facts: BookFacts): FactRow[] {
  const range = facts.firstDate === null || facts.lastDate === null ? 'Belum ada catatan' : `${formatDate(facts.firstDate)} – ${formatDate(facts.lastDate)}`;
  return [
    { label: 'Nama buku', value: facts.bookName },
    { label: 'Versi buku', value: String(facts.revision) },
    { label: 'Jumlah catatan', value: String(facts.entryCount) },
    { label: 'Rentang tanggal', value: range },
    { label: 'Saldo semua catatan', value: formatRupiah(facts.balance) },
  ];
}

export interface SourceFacts extends BookFacts { exportedAt: string; appVersion: string }

/**
 * Everything the confirmation needs (TECH_SPEC §5.1): the file text, what it
 * contains, and the identity of the active book captured NOW (`base`), which
 * the restore write is bound to. Null base = the preview saw no book.
 */
export interface RestorePreview {
  text: string;
  source: SourceFacts;
  timeZone: Dataset['book']['timeZone'];
  active: BookFacts | null;
  base: Basis | null;
  sameBook: boolean;
  candidateDigest: string;
  notices: string[];
}

export function buildRestorePreview(text: string, active: Dataset | null): Result<RestorePreview> {
  const decoded = decodeBackup(text);
  if (!decoded.ok) return decoded;
  const { dataset, exportedAt, appVersion } = decoded.value;
  const source: SourceFacts = { ...bookFacts(dataset), exportedAt, appVersion };
  const current = active === null ? null : bookFacts(active);
  const sameBook = current?.bookId === source.bookId;
  const notices: string[] = [];
  if (current !== null && !sameBook) notices.push('Buku di file berbeda dengan buku aktif. Buku aktif akan diganti seluruhnya, tidak digabung.');
  if (current !== null && sameBook && source.revision < current.revision) {
    notices.push(`File ini versi buku ${String(source.revision)}, lebih lama dari buku aktif (versi ${String(current.revision)}). Catatan setelah versi ${String(source.revision)} akan hilang dari buku aktif.`);
  }
  return ok({
    text, source, timeZone: dataset.book.timeZone, active: current,
    base: active === null ? null : { bookId: active.book.id, revision: active.revision },
    sameBook, candidateDigest: identityOf(dataset).datasetDigest, notices,
  });
}

const STORAGE_HINT: Record<string, string> = {
  quota: 'Ruang penyimpanan perangkat penuh. Kosongkan ruang, lalu coba lagi.',
  blocked: 'Penyimpanan ditahan tab Masjid Lokal lain. Tutup tab lain, lalu coba lagi.',
  closed: 'Aplikasi diperbarui di tab lain. Muat ulang halaman, lalu coba lagi.',
  denied: 'Browser menolak penyimpanan untuk situs ini. Izinkan penyimpanan situs, lalu coba lagi.',
  newer: 'Data di browser ini dibuat versi aplikasi yang lebih baru. Buka versi terbaru aplikasi ini (pasang pembaruan bila ditawarkan).',
  unavailable: 'Coba lagi beberapa saat lagi.',
};

/** Copy for a failed restore (file or snapshot); raw storage messages never reach the UI. */
export function restoreErrorCopy(error: DomainError): string {
  switch (error.code) {
    case 'STALE_REVISION':
      return 'Buku aktif berubah sejak pratinjau dibuat (catatan baru atau tab lain). Buku tidak diganti. Buat pratinjau ulang dari file yang sama.';
    case 'STORAGE_FAILED':
      return `Pemulihan tidak tersimpan; buku lama tetap utuh. ${STORAGE_HINT[error.fields?.['storage'] ?? 'unavailable'] ?? STORAGE_HINT['unavailable'] ?? ''}`;
    default:
      return error.message;
  }
}

export function readBackMessage(result: ReadBack): { tone: 'success' | 'warning'; text: string } {
  const revision = String(result.identity.revision);
  switch (result.status) {
    case 'identical':
      return { tone: 'success', text: `File cadangan dibaca ulang dan isinya sama persis dengan buku ini (versi buku ${revision}). Cadangan ini teruji pulih.` };
    case 'older':
      return { tone: 'warning', text: `File ini cadangan yang valid, tetapi versi buku ${revision}, bukan versi terbaru. Simpan cadangan lagi.` };
    case 'other-book':
      return { tone: 'warning', text: 'File ini cadangan buku lain, bukan buku yang sedang dibuka. Status cadangan tidak berubah.' };
    case 'different':
      return { tone: 'warning', text: 'File ini berisi buku yang sama tetapi isinya berbeda dengan buku ini. Simpan cadangan lagi lalu uji file barunya.' };
  }
}

const TRIGGER_LABEL: Record<SnapshotInfo['trigger'], string> = {
  restore: 'Sebelum pulihkan cadangan',
  import: 'Sebelum impor CSV',
  restore_snapshot: 'Sebelum pulihkan snapshot',
};

export function snapshotTriggerLabel(trigger: SnapshotInfo['trigger']): string {
  return TRIGGER_LABEL[trigger];
}

export interface SnapshotActions {
  list: () => Promise<Result<SnapshotInfo[]>>;
  read: (id: Id) => Promise<Result<Dataset>>;
  restore: (id: Id, basis: Basis) => Promise<Result<Dataset>>;
}

/** One listed snapshot: its dataset when readable, otherwise why it is not shown. */
export interface SnapshotItem { info: SnapshotInfo; dataset: Dataset | null; problem: string | null }

export type SnapshotListState = { phase: 'loading' } | { phase: 'failed'; message: string } | { phase: 'ready'; items: SnapshotItem[] };

export const CORRUPT_SNAPSHOT_COPY = 'Snapshot rusak, tidak dapat dibaca atau dipulihkan.';

/** Why one snapshot cannot be shown: only INVALID_BACKUP means corrupt; a storage failure is transient. */
export function snapshotReadCopy(error: DomainError): string {
  if (error.code === 'INVALID_BACKUP') return CORRUPT_SNAPSHOT_COPY;
  if (error.code === 'STORAGE_FAILED') {
    return `Snapshot tidak dapat dibaca saat ini; ini bukan tanda snapshot rusak. ${STORAGE_HINT[error.fields?.['storage'] ?? 'unavailable'] ?? STORAGE_HINT['unavailable'] ?? ''}`;
  }
  return restoreErrorCopy(error);
}

const REPLACING: readonly AuditAction[] = ['import', 'restore', 'restore_snapshot'];

/**
 * F6: changes only when another book is open or the active book was replaced
 * (import, restore, snapshot restore: the only writes that take or evict
 * snapshots, each appending a fresh audit event). An ordinary write keeps the
 * key, so the snapshot list is not re-read and re-validated on every revision.
 */
export const snapshotListKey = memoByDataset((data: Dataset): string => {
  for (let index = data.auditEvents.length - 1; index >= 0; index -= 1) {
    const event = data.auditEvents[index];
    if (event !== undefined && REPLACING.includes(event.action)) return `${data.book.id}:${event.id}`;
  }
  return `${data.book.id}:`;
});

export type RestoreSource = 'backup' | 'snapshot';

/** Notice after a restore replaced the book (Minor 6): a snapshot restore never claims a backup file. */
export function restoredNotice(restored: Dataset, portable: boolean, source: RestoreSource): string {
  const version = `versi buku ${String(restored.revision)} di perangkat ini`;
  if (source === 'snapshot') {
    const tail = portable ? 'Simpan cadangan file sebelum menutup sesi ini.' : 'Snapshot bukan cadangan eksternal; simpan cadangan file baru.';
    return `Buku "${restored.book.name}" dipulihkan dari snapshot lokal (${version}). ${tail}`;
  }
  const tail = portable ? 'Simpan cadangan file sebelum menutup sesi ini.' : 'Simpan cadangan file baru setelah ada perubahan.';
  return `Buku "${restored.book.name}" dipulihkan dari cadangan (${version}). ${tail}`;
}

/** Lists snapshots and reads each one for its balance; never mutates. */
export async function loadSnapshotItems(actions: SnapshotActions): Promise<SnapshotListState> {
  const listed = await actions.list();
  if (!listed.ok) return { phase: 'failed', message: restoreErrorCopy(listed.error) };
  const items: SnapshotItem[] = [];
  for (const info of listed.value) {
    const read = await actions.read(info.id);
    items.push(read.ok ? { info, dataset: read.value, problem: null } : { info, dataset: null, problem: snapshotReadCopy(read.error) });
  }
  return { phase: 'ready', items };
}
