import type { DomainError } from '../domain/errors';

// Operator copy for failed writes (DESIGN_SPEC §6). Storage failures always say
// the typed data is still in the form; nothing here claims a save happened.

export const STALE_COPY = 'Buku berubah di tab lain. Salin catatan ini, lalu muat ulang.';
export const QUOTA_COPY = 'Perangkat tidak dapat menyimpan perubahan. Catatanmu masih di formulir. Coba simpan cadangan atau kosongkan ruang perangkat.';

const STORAGE_COPY: Record<string, string> = {
  quota: QUOTA_COPY,
  blocked: 'Penyimpanan sedang ditahan tab lain. Tutup tab Masjid Lokal yang lain, lalu coba lagi. Catatanmu masih di formulir.',
  closed: 'Penyimpanan ditutup karena aplikasi diperbarui di tab lain. Salin catatan ini, lalu muat ulang halaman.',
  denied: 'Browser menolak penyimpanan untuk situs ini. Catatanmu masih di formulir. Izinkan penyimpanan situs, atau simpan cadangan ke file.',
  newer: 'Data buku di browser ini dibuat versi aplikasi yang lebih baru. Catatanmu masih di formulir. Buka versi terbaru aplikasi ini (pasang pembaruan bila ditawarkan).',
  unavailable: 'Perubahan belum tersimpan di perangkat. Catatanmu masih di formulir. Coba lagi atau simpan cadangan ke file.',
};

export function errorCopy(error: DomainError): string {
  switch (error.code) {
    case 'STALE_REVISION': return STALE_COPY;
    case 'STORAGE_FAILED': return STORAGE_COPY[error.fields?.['storage'] ?? 'unavailable'] ?? STORAGE_COPY['unavailable'] ?? error.message;
    case 'DUPLICATE_COMMAND': return 'Catatan ini sudah pernah dikirim dengan isi berbeda. Muat ulang buku untuk melihat catatan terbaru.';
    default: return error.message;
  }
}
