// Single source of text for the signed-out screen. Rendered by React (IntroSection)
// during prerender and in the app, and by Astro for meta tags, JSON-LD and llms.txt.

export interface FaqItem {
  readonly question: string;
  readonly answer: string;
}

export const SITE_URL = 'https://masjid-lokal.alfin-pbg.workers.dev';
export const SITE_TITLE = 'Masjid Lokal: buku kas dan laporan Jumat untuk pengurus masjid';
export const SITE_DESCRIPTION =
  'Aplikasi gratis dan open source untuk pengurus masjid atau musala: catat pemasukan dan pengeluaran, buat laporan Jumat, dan tampilkan ringkasan ke jamaah.';
export const APP_VERSION = '2.0.0-alpha.1';

export const INTRO_HEADING = 'Apa itu Masjid Lokal';

export const INTRO_PARAGRAPHS: readonly string[] = [
  'Masjid Lokal adalah buku kas dan alat transparansi untuk pengurus masjid atau musala. Pengurus mencatat pemasukan dan pengeluaran, membuat laporan Jumat, lalu menampilkan ringkasannya kepada jamaah.',
  'Aplikasi ini gratis, tanpa iklan, dan open source dengan lisensi MIT. Satu akun bisa mengelola beberapa masjid.',
];

export const FEATURES_HEADING = 'Yang bisa dilakukan';

export const FEATURES: readonly string[] = [
  'Buku kas per dana dan akun (kas, bank, QRIS), termasuk transfer antar dana.',
  'Koreksi dicatat sebagai entri baru, jadi catatan lama tidak dihapus.',
  'Laporan Jumat, per kategori, dan bulanan: salin untuk WhatsApp, ekspor CSV, atau cetak.',
  'Jadwal khatib, kajian, dan pengumuman masjid.',
  'Inventaris aset, serta pencatatan zakat dan kurban yang terpisah dari kas.',
  'Halaman publik untuk jamaah dan layar TV 16:9 dengan jadwal sholat.',
];

export const STEPS_HEADING = 'Cara memakai';

export const STEPS: readonly string[] = [
  'Daftar dengan email dan kata sandi, atau masuk jika sudah punya akun.',
  'Buat masjid Anda: isi nama dan tautan publik.',
  'Catat pemasukan dan pengeluaran, lalu buat laporan Jumat.',
  'Bagikan tautan publik ke jamaah atau tampilkan di layar TV masjid.',
];

export const DATA_HEADING = 'Di mana data disimpan';

export const DATA_PARAGRAPHS: readonly string[] = [
  'Data masjid disimpan di database Cloudflare D1 yang dikelola platform ini, bukan di perangkat Anda. Browser hanya menyimpan salinan baca sementara dan pilihan tema.',
  'Halaman publik hanya menampilkan ringkasan. Nama donatur dan catatan pengurus tidak ditampilkan di sana.',
];

export const FAQ_HEADING = 'Pertanyaan umum';

export const FAQ: readonly FaqItem[] = [
  {
    question: 'Apakah Masjid Lokal gratis?',
    answer:
      'Ya. Tidak ada biaya, iklan, atau paket berbayar. Kode sumbernya terbuka dengan lisensi MIT.',
  },
  {
    question: 'Siapa yang bisa melihat data kas?',
    answer:
      'Di dalam aplikasi, hanya pengurus yang diundang ke masjid tersebut, sesuai perannya: admin, bendahara, sekretaris, atau pengawas. Jamaah hanya melihat ringkasan di halaman publik. Pengelola platform punya akses teknis ke database.',
  },
  {
    question: 'Apakah bisa dipakai saat sinyal putus?',
    answer:
      'Mencatat transaksi memerlukan internet. Saat sinyal putus, layar TV dan tampilan baca yang masih terbuka tetap menampilkan data terakhir. Kalau halamannya ditutup atau dimuat ulang, internet diperlukan lagi.',
  },
  {
    question: 'Bisakah pengurus lain ikut mengelola?',
    answer:
      'Bisa. Admin membuat tautan undangan, lalu pengurus lain bergabung dengan akunnya sendiri.',
  },
  {
    question: 'Bagaimana memindahkan catatan yang sudah ada?',
    answer:
      'Setelah masuk, Anda bisa mengimpor berkas CSV, termasuk format BCA, BSI, dan Mandiri, atau berkas cadangan JSON dari edisi lama 0.1.',
  },
  {
    question: 'Apakah ini pengganti audit atau pemindah uang?',
    answer:
      'Bukan. Masjid Lokal hanya mencatat dan menampilkan laporan. Aplikasi ini tidak memindahkan uang, tidak mengirim pesan WhatsApp otomatis, dan bukan pengganti audit profesional.',
  },
];

export const STATUS_NOTE = `Status: versi ${APP_VERSION}. Sudah lolos pengujian otomatis, tetapi belum diuji di perangkat Android, Smart TV, printer, atau pilot pengurus masjid sungguhan.`;
