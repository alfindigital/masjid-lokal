# Masjid Lokal

Aplikasi buku kas dan transparansi untuk pengurus masjid atau musala: catat pemasukan dan pengeluaran, buat laporan Jumat, dan tampilkan ringkasannya ke jamaah. Gratis, tanpa iklan, open source (MIT).

**Coba langsung: https://masjid-lokal.alfin-pbg.workers.dev**

> Status: versi `2.0.0-alpha.1`. Sudah lolos pengujian otomatis di komputer lokal, tetapi belum diuji di perangkat Android, Smart TV, printer, atau pilot pengurus masjid sungguhan. Aplikasi ini bukan pengganti audit profesional, tidak memindahkan uang, dan tidak mengirim pesan WhatsApp otomatis.

## Coba tanpa akun

[Demo Indonesia](https://masjid-lokal.alfin-pbg.workers.dev/demo) · [English demo](https://masjid-lokal.alfin-pbg.workers.dev/demo?lang=en) · [English app](https://masjid-lokal.alfin-pbg.workers.dev/?lang=en)

Masukkan pemasukan atau pengeluaran fiktif, cek selisihnya, lalu cetak contoh laporan A4. Muat ulang untuk menghapus percobaan.

Saat membuat masjid, pilih IDR, USD, MYR atau SAR jika pengelola server mengaktifkan pilihan tersebut. Mata uang terkunci setelah disimpan. Buku lama tetap rupiah. Zona waktu masih terbatas pada WIB, WITA dan WIT.

Di menu laporan, buka **Laporan Ramadan** dan pilih tanggal setempat. Ringkasan kas, jadwal Jumat dan kajian dapat dicetak bersama rekap zakat terpisah.

## Yang bisa dilakukan

- Akun dengan email dan sandi, satu akun bisa mengelola beberapa masjid, empat peran (admin, bendahara, sekretaris, pengawas), dan undangan lewat tautan.
- Buku kas: catat pemasukan/pengeluaran per dana dan akun (kas, bank, QRIS), transfer antar dana, koreksi tanpa menghapus data lama.
- Laporan Pekan Jumat, per kategori, dan bulanan; salin teks untuk WhatsApp, ekspor CSV, cetak A4, poster kas Jumat PNG, kuitansi donasi.
- Jadwal khatib, kajian, dan pengumuman masjid.
- Inventaris aset dan wakaf (hanya terlihat pengurus).
- Pencatatan zakat dan kurban musiman, terpisah dari kas masjid.
- Halaman publik jamaah `/m/<nama-masjid>` dan layar TV 16:9 `/tv/<nama-masjid>` dengan jadwal sholat hitung lokal (standar Kemenag) dan hitung mundur.
- Target dana, impor CSV (termasuk format BCA/BSI/Mandiri), ekspor JSON, mode gelap.

Detail lengkap fitur dan batasannya ada di [CHANGELOG.md](CHANGELOG.md) dan [docs/ACCEPTANCE_MATRIX.md](docs/ACCEPTANCE_MATRIX.md).

Untuk edisi offline, buka [aplikasi lama](https://masjid-lokal.pages.dev/) atau [unduh berkas HTML](https://github.com/alfindigital/masjid-lokal/releases/tag/v0.1.0). Tag `v0.1.0` menunjuk `43dd8fb`. Lampiran dan situs lama memakai tampilan yang diperbarui pada `39b6191`. Salin cadangan dari peramban asal sebelum berpindah perangkat.

## Jalankan di komputer sendiri

Butuh Node.js 24 dan npm (Google Chrome untuk tes E2E).

```bash
npm install
npm run db:migrate:local   # siapkan database D1 lokal
npm run dev
```

Pengecekan: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, `npm run test:e2e`.

## Teknologi

React 19, TypeScript, Astro 7 (build statis), Hono di Cloudflare Workers dengan Static Assets dan database D1 (SQLite).

## Dokumentasi

- [Desain Ramadan](docs/superpowers/specs/2026-12-25-ramadan-design.md) dan [urutan migrasi serta rilis](specs/ROADMAP.md)

- Rancangan arsitektur: [docs/superpowers/specs/2026-12-17-masjid-lokal-v2-cloud-design.md](docs/superpowers/specs/2026-12-17-masjid-lokal-v2-cloud-design.md)
- Spesifikasi: [specs/PRODUCT_SPEC.md](specs/PRODUCT_SPEC.md), [specs/TECH_SPEC.md](specs/TECH_SPEC.md), [specs/SECURITY.md](specs/SECURITY.md), [specs/ROADMAP.md](specs/ROADMAP.md)
- Konvensi engineering: [AGENTS.md](AGENTS.md)

## Lisensi

[MIT](LICENSE)
