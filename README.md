# Masjid Lokal

Aplikasi buku kas dan transparansi untuk pengurus masjid atau musala: catat pemasukan dan pengeluaran, buat laporan Jumat, dan tampilkan ringkasannya ke jamaah. Gratis, tanpa iklan, open source (MIT).

**Coba langsung: https://masjid-lokal.alfin-pbg.workers.dev**

> Status: versi `2.0.0-alpha.1`. Sudah lolos pengujian otomatis di komputer lokal, tetapi belum diuji di perangkat Android, Smart TV, printer, atau pilot pengurus masjid sungguhan. Aplikasi ini bukan pengganti audit profesional, tidak memindahkan uang, dan tidak mengirim pesan WhatsApp otomatis.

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

Edisi lama yang berjalan offline di browser (satu file HTML) tersimpan di tag git `v0.1.0`.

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

- Rancangan arsitektur: [docs/superpowers/specs/2026-12-17-masjid-lokal-v2-cloud-design.md](docs/superpowers/specs/2026-12-17-masjid-lokal-v2-cloud-design.md)
- Spesifikasi: [specs/PRODUCT_SPEC.md](specs/PRODUCT_SPEC.md), [specs/TECH_SPEC.md](specs/TECH_SPEC.md), [specs/SECURITY.md](specs/SECURITY.md), [specs/ROADMAP.md](specs/ROADMAP.md)
- Konvensi engineering: [AGENTS.md](AGENTS.md)

## Lisensi

[MIT](LICENSE)
