# Changelog

## 2026-12-16 — Rilis open source (MIT License)

- Publikasi source code Masjid Lokal sebagai proyek open source berlisensi MIT.
- Memperkuat `.gitignore` untuk file lokal dan secret, serta merapikan dokumentasi publik.

## 2026-10-24 — MVP (M1–M3) selesai di Windows Chrome

- Domain ledger: transaksi pemasukan, pengeluaran, transfer antar-akun/dana, saldo awal dan koreksi atomik (`reversal` + `replacement`), batas kapasitas 10.000 transaksi / 18 MiB intake / 20 MiB batas file cadangan.
- Penyimpanan lokal: adapter IndexedDB (`DB_VERSION` 2 dengan record `active-meta` untuk CAS buku + revisi dan snapshot pemulihan) serta adapter memori untuk mode portable.
- Laporan Jumat & ekspor publik: usulan periode Jumat deterministik, ringkasan salin teks, CSV publik aman formula (`;` default, opsi `,`), dan tampilan cetak A4 tanpa catatan internal.
- Cadangan & pemulihan: codec JSON terbuka berversi dengan digest SHA-256 lokal (`@noble/hashes`), pratinjau pemulihan atomik, uji baca-ulang cadangan terverifikasi, dan snapshot pemulihan.
- Impor CSV (`csv-parse`) dengan pemetaan kolom, pratinjau, dan fingerprint deterministik.
- Distribusi ganda: PWA offline (service worker dengan precache manifest + update aman saat tidak dirty) dan 1 file HTML portable (`dist-portable/masjid-lokal-offline.html`) dengan CSP ketat dan pemeriksaan artefak otomatis (`npm run verify:artifacts`).
- Optimasi performa buku maksimum (10.000 transaksi): simpan p95 195 ms, buka Ringkasan p95 63 ms di Windows Chrome headless.
- Belum diuji pada perangkat nyata: Android, Edge, printer fisik, putus jaringan fisik, pembaca layar, quota/eviction nyata, Excel/LibreOffice, dan sesi uji pengguna (G-USER).

## 2026-10-23 — Spesifikasi dan fondasi M0

- Spesifikasi produk, teknis, desain, alur pengguna, keamanan, roadmap, dan matriks penerimaan (`specs/`, `docs/ACCEPTANCE_MATRIX.md`).
- Fondasi React + TypeScript strict + Vite untuk dua mode distribusi build-time (`pwa` dan `portable`).
