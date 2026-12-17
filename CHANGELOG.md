# Changelog

## 2026-12-17 — Redesain UI berbasis referensi Mobbin

- Redesain tampilan menyeluruh tanpa mengubah kontrak data/storage/keamanan dan tanpa aset/font eksternal (referensi pola layout Mobbin: Mercury, N26, Monzo, YNAB, GoPay, QuickBooks, Revolut Business):
  - **Shell & Navigasi:** sidebar kiri penuh berikon pada desktop (`≥768px`, sticky), tab bar bawah berikon + pill aktif pada mobile (`<768px`), serta layar onboarding terpusat dengan emblem `BrandMark` inline SVG (`src/ui/icons.tsx`).
  - **Ringkasan:** kartu saldo hero emerald (`header.book-header`) dengan badge versi buku, strip status penyimpanan/cadangan menyatu dengan tombol pill `Simpan cadangan`, aksi cepat 3 kolom berikon (`Uang masuk`, `Uang keluar`, `Pindahkan dana`), kartu pecahan **Akun** & **Dana** sejajar tabular, serta baris transaksi bergaya aplikasi perbankan dengan ikon bulat berwarna & tombol `Koreksi` ringkas.
  - **Catat & Laporan:** kontrol pilihan jenis catatan tersegmentasi tetap berbasis radio aksesibel + input nominal menonjol; lembar **Laporan Jumat** terstruktur dengan sorotan baris **Saldo akhir** dan tombol aksi berikon.
  - **Token & Spesifikasi:** pembaruan token warna hangat + elevasi halus di `src/ui/tokens.css`, `src/ui/global.css`, dan `specs/DESIGN_SPEC.md` (16/16 tes kontras WCAG AA lolos, 1.560 unit/integration test lolos, 105/105 E2E Chrome lolos termasuk 360px & zoom 200%).

## 2026-12-17 — Kandidat rilis v0.1.0

- Naikkan versi aplikasi dari `0.0.0` ke `0.1.0` (`package.json` dan `src/app/version.ts`).
- Perbaikan kerentanan keamanan devDependencies (`vite` 8.4.4, `eslint` 10.17.0, `typescript-eslint` 8.76.0, serta `cross-spawn`/`semver` transitif) hingga `npm audit` (penuh & produksi) 0 kerentanan.
- Tambahkan ikon PWA PNG (`public/icon-192.png`, `public/icon-512.png`), tautkan di `public/manifest.webmanifest` serta `apple-touch-icon` di `index.html`.
- Perbaikan keandalan & UX minor (TDD):
  - Seragamkan pesan error penyimpanan `newer` (`VersionError`) dan `denied` di `src/ui/error-copy.ts`, `src/features/import/import-view.ts`, dan `src/features/backup/backup-view.ts`.
  - Normalisasi otomatis pilihan dana/akun yang baru diarsipkan pada `OpeningForm` (`src/features/book/setup-draft.ts`, `src/features/book/Masters.tsx`) plus proteksi klik ganda (`busy` + `yieldToPaint()`).
  - Pertahankan indikator "Membaca file cadangan…" selama uji baca-ulang di `src/features/backup/BackupPage.tsx` (`yieldToPaint()` sebelum baca dan `setChecking(false)` setelah verifikasi).
  - Koreksi komentar upgrade `DB_VERSION` v1→v2 di `src/storage/indexed-db.ts` dan penyesuaian lint `@typescript-eslint/prefer-optional-chain`.
- Perkuat sinkronisasi tes E2E pada Chrome 159 (menunggu region `Laporan Jumat` setelah klik tab `Laporan` dan `expect.poll(() => guarded(page))` sebelum uji `beforeunload`, tanpa mengubah ekspektasi penerimaan).
- Sinkronisasi dokumentasi rilis & dukungan (`docs/release/support-guide.md`, `docs/release/mvp-acceptance.md`, `docs/validation/user-observations.md`, `AGENTS.md`).
- Batas bukti tetap jujur: uji perangkat nyata Android (G-PLATFORM), Windows Edge, printer fisik, Excel/LibreOffice, putus jaringan fisik, pembaca layar, dan 3 sesi uji pengguna (G-USER) masih belum dijalankan.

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
