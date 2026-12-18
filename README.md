# Masjid Lokal

Platform web buku kas dan transparansi administrasi masjid **100% gratis, tanpa iklan, tanpa paywall, dan open-source (MIT)** di atas **Cloudflare Workers + Static Assets + D1 SQLite** (v2.0 Gelombang 1 & 2 aktif: `2.0.0-alpha.1`).

Edisi offline-first / 1-file HTML portable sebelumnya (`v0.1.0`) diarsipkan pada tag git `v0.1.0` dan GitHub Release `v0.1.0`.

## Fitur Aktif (v2.0 Gelombang 1 & 2)

- **Akun, Multi-Masjid & RBAC 4 Peran:** pendaftaran/masuk berbasis email dan sandi (PBKDF2-SHA256 + cookie `HttpOnly; Secure; SameSite=Lax`), pembatasan laju (*rate limit*) IP pada pendaftaran & login, satu akun dapat mengelola beberapa masjid ber-slug unik (`/m/:slug`), undangan sekali pakai berbasis tautan WhatsApp (`/gabung/:token`), serta perlindungan admin aktif terakhir. Empat peran yang didukung: `admin` (Ketua/Admin), `treasurer` (Bendahara), `secretary` (Sekretaris), dan `auditor` (Pengawas).
- **Modul A (Kas Plus):** pencatatan cepat Rupiah integer dengan pemisah ribuan otomatis, tombol `+000`, kalkulator inline, saran riwayat lokal, mode *Simpan & catat lagi*, pemisahan **Dana** (termasuk penanda *Dana Terikat*) dan **Akun** (Kas/Bank/QRIS), transfer antar-dana/akun secara atomik tanpa tercatat sebagai pemasukan/pengeluaran, koreksi melalui *reversal + replacement* tanpa hapus permanen, penyesuaian saldo awal terpisah, idempotensi `commandId`, serta pencegahan timpa diam-diam lewat `expectedRevision` (`409 STALE_REVISION`).
- **Ringkasan & Pencarian:** daftar transaksi dikelompokkan per hari dengan ikon kategori, penanda transaksi dikoreksi, banner ringkas jadwal Jumat terdekat, serta pencarian teks dan filter Dana, Akun, dan Kategori.
- **Laporan 3 Mode & Ekspor Publik:** laporan **Pekan Jumat** (opsi Sabtu-Jumat atau Jumat-Kamis), **Per Kategori** (subtotal + grafik batang SVG), dan **Bulanan**; dilengkapi salin teks WhatsApp (termasuk **Pengumuman Jumat Gabungan**), ekspor CSV aman dari *formula injection*, cetak A4, **Poster Kas Jumat PNG** (`1080x1350`), dan **Kuitansi Donasi** lokal berterbilang tanpa membocorkan catatan internal.
- **Modul B (Jadwal Khatib, Kajian & Pengumuman):** jadwal Khatib/Imam/Muazin/Bilal Jumat (wajib tanggal Jumat), kajian rutin mingguan, pengumuman masjid berjadwal publik atau internal, serta tombol **Salin Pengumuman Jumat Gabungan** (Kas Jumat + Khatib + Kajian + Pengumuman) untuk WhatsApp; dapat dikelola oleh Ketua & Sekretaris.
- **Modul C (Inventaris Aset & Daftar Serah Terima):** katalog aset dan wakaf masjid terpisah dari saldo kas (kode unik per masjid, kategori, jumlah, satuan, lokasi, kondisi, sumber, tahun perolehan), modal **Riwayat Perubahan** (`create`, `adjust_qty`, `condition_change`, `update`) tanpa hapus permanen, cetak A4 **Daftar Serah Terima**, serta ekspor CSV aman dari *formula injection*. Data inventaris hanya untuk pengurus dan tidak pernah dipublikasikan.
- **Target Dana, Impor/Ekspor & Halaman Publik:** Target Dana Program yang menghitung progres otomatis dari posting terkait, impor CSV atomik (umum serta preset bank BCA/BSI/Mandiri) dengan deteksi duplikat `sourceSha256`, migrasi file cadangan JSON `v0.1.0`, ekspor JSON penuh masjid (termasuk jadwal, kajian, pengumuman, dan inventaris), unggah Logo/QRIS raster maksimal 100 KB (menolak SVG/oversize), serta Halaman Publik Jamaah `/m/:slug` tanpa login yang mematuhi toggle privasi masjid (kas, target, jadwal/pengumuman) dan bebas PII pengurus maupun catatan internal.

## Status Gelombang Berikutnya & Arsip

- **Gelombang 3 (`PLANNED`):** Modul Zakat (uang + beras), Modul Kurban, Mode Layar TV 16:9 (`/tv/:slug`), dan Mode Gelap WCAG AA.
- **Arsip `v0.1.0`:** aplikasi offline/IndexedDB/portable single-file HTML terdahulu tetap tersedia pada tag git `v0.1.0` dan GitHub Release `v0.1.0`.

## Batasan yang Perlu Diketahui

- **Bukan gateway pembayaran/pesan & bukan pengganti audit profesional:** aplikasi tidak memindahkan uang sungguhan (nol *payment gateway*), tidak mengirim pesan WhatsApp otomatis, serta tidak mengklaim nol risiko, audit log tahan manipulasi mutlak, sertifikasi kepatuhan ISAK 35/PSAK/UU PDP, maupun fatwa syariah.
- **Lingkup pengujian saat ini:** verifikasi otomatis Gelombang 1 & 2 dijalankan di **Windows Chrome desktop** melawan Worker + Static Assets + Miniflare D1 lokal. Pengujian di perangkat Android nyata, browser Smart TV fisik, printer A4 fisik, maupun pilot lapangan pengurus masjid masih harus dilakukan terpisah (`docs/ACCEPTANCE_MATRIX.md`).

## Menjalankan Secara Lokal

Prasyarat: **Node.js 24.x**, **npm**, dan **Google Chrome** terpasang (untuk suite E2E Playwright).

```bash
# Install dependency
npm install

# Terapkan skema database D1 lokal (migrations/0001_wave1.sql & migrations/0002_wave2.sql)
npm run db:migrate:local

# Jalankan server pengembangan lokal (Vite + Cloudflare Workers plugin)
npm run dev
```

## Verifikasi & Build

```bash
# Cek tipe TypeScript (client, worker, node)
npm run typecheck

# Jalankan ESLint
npm run lint

# Jalankan unit & integration tests (domain, UI helpers, Worker + D1 Miniflare)
npm test

# Build bundle Worker + Static Assets Cloudflare (.cloudflare/output/v1/)
npm run build

# Jalankan E2E tests pada http://localhost:<port> memakai Chrome sistem
npm run test:e2e
```

## Dokumentasi

- Rancangan arsitektur v2.0: [docs/superpowers/specs/2026-12-17-masjid-lokal-v2-cloud-design.md](docs/superpowers/specs/2026-12-17-masjid-lokal-v2-cloud-design.md)
- Spesifikasi inti: [specs/PRODUCT_SPEC.md](specs/PRODUCT_SPEC.md), [specs/TECH_SPEC.md](specs/TECH_SPEC.md), [specs/DESIGN_SPEC.md](specs/DESIGN_SPEC.md), [specs/USER_FLOW.md](specs/USER_FLOW.md), [specs/SECURITY.md](specs/SECURITY.md), [specs/ROADMAP.md](specs/ROADMAP.md)
- Matriks penerimaan & riwayat perubahan: [docs/ACCEPTANCE_MATRIX.md](docs/ACCEPTANCE_MATRIX.md), [CHANGELOG.md](CHANGELOG.md)
- Konvensi engineering: [AGENTS.md](AGENTS.md)

## Lisensi

Proyek ini dirilis di bawah lisensi [MIT](LICENSE).
