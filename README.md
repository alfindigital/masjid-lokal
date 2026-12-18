# Masjid Lokal

Platform web buku kas dan transparansi administrasi masjid **100% gratis, tanpa iklan, tanpa paywall, dan open-source (MIT)** di atas **Cloudflare Workers + Static Assets + D1 SQLite** (v2.0 Gelombang 1, 2 & 3 lengkap & terverifikasi lokal: `2.0.0-alpha.1`, mencakup seluruh 5 modul A–E).

Edisi offline-first / 1-file HTML portable sebelumnya (`v0.1.0`) diarsipkan pada tag git `v0.1.0` dan GitHub Release `v0.1.0`.

## Fitur Aktif (v2.0 Gelombang 1–3, Modul A–E)

- **Akun, Multi-Masjid & RBAC 4 Peran:** pendaftaran/masuk berbasis email dan sandi (PBKDF2-SHA256 + cookie `HttpOnly; Secure; SameSite=Lax`), pembatasan laju (*rate limit*) IP pada pendaftaran & login, satu akun dapat mengelola beberapa masjid ber-slug unik (`/m/:slug` & `/tv/:slug`), undangan sekali pakai berbasis tautan WhatsApp (`/gabung/:token`), serta perlindungan admin aktif terakhir. Empat peran yang didukung: `admin` (Ketua/Admin), `treasurer` (Bendahara), `secretary` (Sekretaris), dan `auditor` (Pengawas).
- **Modul A (Kas Plus):** pencatatan cepat Rupiah integer dengan pemisah ribuan otomatis, tombol `+000`, kalkulator inline, saran riwayat lokal, mode *Simpan & catat lagi*, pemisahan **Dana** (termasuk penanda *Dana Terikat*) dan **Akun** (Kas/Bank/QRIS), transfer antar-dana/akun secara atomik tanpa tercatat sebagai pemasukan/pengeluaran, koreksi melalui *reversal + replacement* tanpa hapus permanen, penyesuaian saldo awal terpisah, idempotensi `commandId`, serta pencegahan timpa diam-diam lewat `expectedRevision` (`409 STALE_REVISION`).
- **Ringkasan & Pencarian:** daftar transaksi dikelompokkan per hari dengan ikon kategori, penanda transaksi dikoreksi, banner ringkas jadwal Jumat terdekat, serta pencarian teks dan filter Dana, Akun, dan Kategori.
- **Laporan 3 Mode & Ekspor Publik:** laporan **Pekan Jumat** (opsi Sabtu-Jumat atau Jumat-Kamis), **Per Kategori** (subtotal + grafik batang SVG), dan **Bulanan**; dilengkapi salin teks WhatsApp (termasuk **Pengumuman Jumat Gabungan**), ekspor CSV aman dari *formula injection*, cetak A4, **Poster Kas Jumat PNG** (`1080x1350`), dan **Kuitansi Donasi** lokal berterbilang tanpa membocorkan catatan internal.
- **Modul B (Jadwal Khatib, Kajian & Pengumuman):** jadwal Khatib/Imam/Muazin/Bilal Jumat (wajib tanggal Jumat), kajian rutin mingguan, pengumuman masjid berjadwal publik atau internal, serta tombol **Salin Pengumuman Jumat Gabungan** (Kas Jumat + Khatib + Kajian + Pengumuman) untuk WhatsApp; dapat dikelola oleh Ketua & Sekretaris.
- **Modul C (Inventaris Aset & Daftar Serah Terima):** katalog aset dan wakaf masjid terpisah dari saldo kas (kode unik per masjid, kategori, jumlah, satuan, lokasi, kondisi, sumber, tahun perolehan), modal **Riwayat Perubahan** (`create`, `adjust_qty`, `condition_change`, `update`) tanpa hapus permanen, cetak A4 **Daftar Serah Terima**, serta ekspor CSV aman dari *formula injection*. Data inventaris hanya untuk pengurus dan tidak pernah dipublikasikan.
- **Modul D (Zakat & Kurban Musiman):** pencatatan periode Zakat (uang Rupiah integer + beras gram integer, penerimaan idempoten `commandId`, daftar mustahik 8 asnaf privat, distribusi dengan konfirmasi *over-distribution*) dan periode Kurban (kuota atomik sapi maksimal 7 bagian dan kambing/domba 1 bagian, status pembayaran peserta, distribusi kantong daging) yang 100% terpisah dari kas operasional masjid. Jika publikasi musiman (`publicShowSeasonal`) diaktifkan, hanya angka agregat yang tampil di `/m/:slug` tanpa pernah membocorkan identitas muzaki, mustahik, peserta kurban, maupun kelompok penerima daging.
- **Modul E (Layar TV Masjid 16:9 `/tv/:slug`):** tampilan publik layar lebar 16:9 tanpa login dengan jam digital lokal, perhitungan jadwal sholat lokal standar Kemenag RI + koreksi menit per waktu (tanpa API eksternal), hitung mundur waktu sholat berikutnya, rotasi slide (Kas Jumat, Jadwal Khatib/Kajian, Target Dana, Pengumuman), pilihan 2 tema kontras tinggi (`dark_emerald` & `high_contrast_light`), panel QRIS opsional, serta ketahanan sinyal putus lewat snapshot lokal (`Menunggu sinyal` sambil jam, jadwal sholat, dan slide tetap hidup).
- **Mode Gelap WCAG AA & Tampilan Responsif:** pilihan tema **Terang**, **Gelap** (`[data-theme="dark"]`), atau **Sistem** yang tersimpan lokal dengan kontras terverifikasi WCAG AA, target sentuh >=44px, dan tata letak tanpa luapan horizontal hingga zoom 200%.
- **Target Dana, Impor/Ekspor & Halaman Publik:** Target Dana Program yang menghitung progres otomatis dari posting terkait, impor CSV atomik (umum serta preset bank BCA/BSI/Mandiri) dengan deteksi duplikat `sourceSha256`, migrasi file cadangan JSON `v0.1.0`, ekspor JSON penuh masjid (termasuk jadwal, kajian, pengumuman, inventaris, zakat, kurban, dan pengaturan TV), unggah Logo/QRIS raster maksimal 100 KB (menolak SVG/oversize), serta Halaman Publik Jamaah `/m/:slug` tanpa login yang mematuhi toggle privasi masjid dan bebas PII pengurus maupun catatan internal.

## Status Gelombang Berikutnya & Arsip

- **Gelombang 1–3 (`VERIFIED LOKAL`):** seluruh 5 modul A–E selesai dan terverifikasi otomatis secara lokal (`migrations/0001_wave1.sql`–`0003_wave3.sql`).
- **Gelombang 4 (`PLANNED`):** uji lapangan pada perangkat Android & Smart TV fisik, cetak printer A4/Excel nyata, dan pilot pengurus masjid sebelum rilis produksi Cloudflare.
- **Arsip `v0.1.0`:** aplikasi offline/IndexedDB/portable single-file HTML terdahulu tetap tersedia pada tag git `v0.1.0` dan GitHub Release `v0.1.0`.

## Batasan yang Perlu Diketahui

- **Bukan gateway pembayaran/pesan & bukan pengganti audit profesional:** aplikasi tidak memindahkan uang sungguhan (nol *payment gateway*), tidak mengirim pesan WhatsApp otomatis, serta tidak mengklaim nol risiko, audit log tahan manipulasi mutlak, sertifikasi kepatuhan ISAK 35/PSAK/UU PDP, maupun fatwa syariah.
- **Lingkup pengujian saat ini:** verifikasi otomatis Gelombang 1–3 dijalankan di **Windows Chrome desktop** melawan Worker + Static Assets + Miniflare D1 lokal. Pengujian di perangkat Android nyata, browser Smart TV fisik, printer A4 fisik, maupun pilot lapangan pengurus masjid masih harus dilakukan terpisah (`docs/ACCEPTANCE_MATRIX.md`).

## Menjalankan Secara Lokal

Prasyarat: **Node.js 24.x**, **npm**, dan **Google Chrome** terpasang (untuk suite E2E Playwright).

```bash
# Install dependency
npm install

# Terapkan skema database D1 lokal (migrations/0001_wave1.sql, 0002_wave2.sql & 0003_wave3.sql)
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
