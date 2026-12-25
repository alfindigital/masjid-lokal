# Changelog

## Ramadan dan bahasa Inggris

- Demo tanpa akun dengan data fiktif dan cetak A4.
- Laporan Ramadan memisahkan zakat dari kas dan menyertakan jadwal Jumat serta kajian.
- Migrasi 0004 mempertahankan buku lama dalam IDR. Buku baru mendukung USD, MYR dan SAR jika diaktifkan.
- Versi protokol uang, isolasi cache dan pemeriksaan impor mencegah salah satuan.

## 2026-12-22 — Build Astro 7 statis: halaman `/` terbaca mesin pencari dan AI (`2.0.0-alpha.1`)

- **Build:** `astro build` (Astro 7, `@astrojs/react`) menggantikan `vite build` + `@cloudflare/vite-plugin`; output `dist/client`, Worker dibundel `wrangler deploy --dry-run --outdir dist/worker`, E2E menguji artefak yang sama. `cloudflare.config.ts`, `vite.config.ts`, dan `index.html` dihapus; `wrangler.jsonc` memakai `not_found_handling: "404-page"`.
- **Halaman `/`:** layar tamu (form masuk, penjelasan, 4 langkah, tempat data, FAQ 6 pertanyaan) diprarender dari komponen React yang sama dengan aplikasi; pengguna yang pernah masuk tidak melihatnya. Ditambah meta, canonical, Open Graph, JSON-LD (WebApplication + FAQPage), `sitemap.xml`, `robots.txt`, `llms.txt`, `og.png`.
- **Routing Worker:** `/m/:slug`, `/tv/:slug`, `/gabung/:token` mendapat `app-shell` minimal (noindex), bukan halaman `/`; path ngawur mendapat halaman 404 berstatus 404. Logika API tidak berubah.
- **Tes:** `tests/integration/app-shell-routing.test.ts`, `tests/e2e/astro-static-pages.spec.ts`, `scripts/check-build.mjs`; `tests/unit/api-client.test.ts` kini membaca `src/pages`, `src/layouts`, dan memeriksa kunci `public/boot.js` (menggantikan pembacaan `index.html`).

## 2026-12-18 — Implementasi Gelombang 3 v2.0 (`2.0.0-alpha.1`): Zakat & Kurban, Layar TV 16:9 & Mode Gelap WCAG AA

- **Skema D1 & Domain Murni (`migrations/0003_wave3.sql`, `src/domain/seasonal.ts`, `src/domain/prayer.ts`, `src/shared/`):**
  - Menambahkan 9 tabel D1 Gelombang 3 (`zakat_periods`, `zakat_receipts`, `zakat_mustahiks`, `zakat_distributions`, `qurban_periods`, `qurban_animals`, `qurban_participants`, `qurban_distributions`, `tv_settings`) lengkap dengan indeks serta *constraint* `UNIQUE`, `CHECK`, dan `ON DELETE CASCADE` (total 27 tabel dan 25 indeks di `0001`–`0003`).
  - Menambahkan modul domain murni Zakat & Kurban (rupiah integer & beras gram integer tanpa *floating-point*, 8 golongan asnaf, aturan kuota hewan sapi maks 7 bagian / kambing-domba 1 bagian, agregasi periode) serta kalkulator waktu sholat lokal standar Kemenag RI (Subuh -20°, Syafi'i Ashar, Isya -18°, ihtiyati 2 menit, koreksi per waktu sholat, dan preset kota Indonesia) tanpa API eksternal.
  - Menambahkan izin RBAC Gelombang 3 (`seasonal:write` untuk `admin`/`treasurer`/`secretary`, `tv:write` untuk `admin`/`secretary`; `auditor` baca saja).
- **Worker API, Privasi Nol PII & Ekspor Penuh (`src/worker/routes/seasonal.ts`, `src/worker/routes/tv.ts`, `src/worker/routes/public.ts`, `src/worker/routes/import-export.ts`):**
  - Menyediakan CRUD Zakat (periode, penerimaan idempoten `commandId`, mustahik 8 asnaf, distribusi dengan gerbang konfirmasi `400 OVER_DISTRIBUTION_CONFIRM_REQUIRED`) dan Kurban (periode, hewan dengan sinkronisasi status atomik, peserta dengan batas kuota atomik `409 ANIMAL_FULL`, distribusi kantong daging) yang sepenuhnya terpisah dari kas operasional (`ledger_revision` tidak berubah).
  - Menyediakan pengaturan Layar TV (`GET/PUT /api/masjids/:id/tv-settings`) dan endpoint publik `/api/public/:slug/tv` serta perluasan `/api/public/:slug/summary` dengan allowlist agregat musiman (`publicShowSeasonal`) yang 100% bebas identitas muzaki, mustahik, alamat/wilayah, peserta kurban, atas nama, kelompok penerima daging, maupun catatan internal.
  - Memperluas ekspor JSON penuh masjid (`MasjidExportDto`) dengan seluruh data Zakat, Kurban, dan `tvSettings`.
- **Antarmuka Pengurus, Layar TV 16:9 & Mode Gelap WCAG AA (`src/client/`):**
  - Layar **Zakat & Kurban** (`SeasonalPage.tsx`, `ZakatSection.tsx`, `QurbanSection.tsx`), toggle `publicShowSeasonal` pada Pengaturan Publik (`PublicSettingsPage.tsx`), serta kartu agregat Zakat & Kurban pada `/m/:slug` (`PublicMasjidPage.tsx`).
  - Layar **Pengaturan TV** (`TvSettingsPage.tsx` dengan preset kota Indonesia, koreksi menit, pratinjau jadwal sholat hari ini, durasi slide, dan tema TV) dan **Layar TV 16:9** `/tv/:slug` (`TvDisplayPage.tsx`) dengan jam digital lokal, hitung mundur waktu sholat berikutnya, rotasi slide, panel QRIS opsional, serta ketahanan sinyal putus berbasis snapshot `localStorage` (`read-cache.ts` + lencana `Menunggu sinyal`).
  - Sistem **Mode Gelap WCAG AA** (`src/client/ui/tokens.css`, `src/client/ui/theme.ts`, tombol cepat header & pemilih `Terang`/`Gelap`/`Sistem` di `MasjidHubPage.tsx` yang persisten di `localStorage`) serta pembaruan kontras dua tema TV (`dark_emerald` & `high_contrast_light`).
- **Verifikasi Otomatis (2026-12-18, pasca-perubahan final Gelombang 1–3):**
  - `npm run typecheck`, `npm run lint`, `npm test` (44 file, 788 tes unit + integrasi Worker/D1, termasuk 111 tes kontras WCAG AA terang/gelap/TV), `npm run build` (Worker + Static Assets Cloudflare), dan `npm run test:e2e` (5 suite full-stack Windows Chrome melawan build nyata + Miniflare D1: 3 suite G1 + `wave2-schedules-inventory.spec.ts` + `wave3-seasonal-tv-darkmode.spec.ts`, 0 CSP violation, 0 PII leak, simulasi offline TV, 0 horizontal overflow pada 360px/1280px/683px, target sentuh >=44px). Penyesuaian locator `exact: true` pada tombol `Atur` di `wave1-import-public.spec.ts` & `wave2-schedules-inventory.spec.ts` agar tidak bertabrakan dengan tombol `Pengaturan TV`. Tetap dibatasi oleh `docs/ACCEPTANCE_MATRIX.md §3` (belum diuji di perangkat Android/Smart TV fisik, printer A4/Excel nyata, maupun produksi Cloudflare).

## 2026-12-18 — Implementasi Gelombang 2 v2.0 (`2.0.0-alpha.1`): Jadwal, Pengumuman Gabungan & Inventaris Aset

- **Skema D1 & Domain Murni (`migrations/0002_wave2.sql`, `src/domain/schedule.ts`, `src/domain/inventory.ts`, `src/shared/`):**
  - Menambahkan 5 tabel D1 (`friday_schedules`, `regular_studies`, `announcements`, `inventory_items`, `inventory_logs`) beserta indeks dan *constraint* integritas (`UNIQUE`, `CHECK`, `ON DELETE CASCADE`).
  - Menambahkan helper domain murni untuk validasi hari Jumat, format jam `HH:MM`, pemformatan teks **Pengumuman Jumat Gabungan** WhatsApp bebas baris/catatan internal, ringkasan inventaris aktif (mengabaikan item `disposed`), dan ekspor CSV serah terima aman *formula injection*.
  - Menambahkan izin RBAC Gelombang 2 (`schedules:write`, `inventory:write`) khusus untuk `admin` dan `secretary`, sementara `treasurer` dan `auditor` memiliki akses baca saja.
- **Worker API & Privasi Publik (`src/worker/routes/schedules.ts`, `src/worker/routes/inventory.ts`, `src/worker/routes/public.ts`, `src/worker/routes/import-export.ts`):**
  - Menyediakan CRUD Jadwal Jumat (`PUT` upsert per tanggal Jumat tanpa duplikasi baris), Kajian Rutin, dan Pengumuman Masjid tanpa mengubah `ledger_revision`, serta pencatatan `audit_events`.
  - Menyediakan manajemen Inventaris Aset (`GET/POST/PATCH` tanpa hapus permanen, kode unik per masjid `409 CONFLICT`), pencatatan atomik `inventory_logs` (`create`, `adjust_qty`, `condition_change`, `update`), dan perluasan ekspor JSON penuh masjid (`fridaySchedules`, `regularStudies`, `announcements`, `inventoryItems`, `inventoryLogs`).
  - Memperluas `/api/public/:slug/summary` dengan allowlist `schedules` (dikontrol toggle `publicShowSchedules`, tanpa `notes`, kajian nonaktif, pengumuman internal/kedaluwarsa/mendatang, maupun data inventaris).
- **Antarmuka Pengurus & Halaman Publik (`src/client/`):**
  - Layar **Jadwal & Pengumuman** (`SchedulesPage.tsx`) 3 sub-tab, tombol **Salin Pengumuman Jumat Gabungan** pada layar Jadwal dan Laporan Pekan Jumat, banner mini **Jadwal Jumat Mendatang** pada Ringkasan, serta toggle `publicShowSchedules` pada Pengaturan Publik.
  - Layar **Inventaris Aset & Wakaf** (`InventoryPage.tsx`) lengkap dengan pencarian/filter, modal **Riwayat Perubahan**, cetak A4 **Daftar Serah Terima Inventaris** (`handover-print.ts`) tanpa `innerHTML` maupun inline `style`, dan unduhan CSV aman formula.
  - Pembaruan Halaman Publik `/m/:slug` (`PublicMasjidPage.tsx`) untuk merender Jadwal Khutbah Jumat, Kajian Rutin, dan Pengumuman Masjid secara terpisah dari kas/target (termasuk mode jadwal saja), tanpa pernah menampilkan data inventaris atau catatan internal; Gelombang 3 tetap berstatus `PLANNED`.
- **Verifikasi Otomatis (2026-12-18, pasca-perubahan final):**
  - `npm run typecheck`, `npm run lint`, `npm test` (39 file, 654 tes unit + integrasi Worker/D1), `npm run build` (Worker + Static Assets Cloudflare), dan `npm run test:e2e` (4 suite full-stack Windows Chrome melawan build nyata + Miniflare D1: 3 suite G1 + `wave2-schedules-inventory.spec.ts`, 0 CSP violation, 0 horizontal overflow pada 360px/1280px/683px, target sentuh >=44px). Tetap dibatasi oleh `docs/ACCEPTANCE_MATRIX.md §3` (belum diuji di perangkat Android/TV fisik, printer A4/Excel nyata, maupun produksi Cloudflare).

## 2026-12-17 — Implementasi Gelombang 1 v2.0 (`2.0.0-alpha.1`): Cloud Multi-Masjid & Kas Plus

- **Cloudflare Workers + D1 SQLite (`migrations/0001_wave1.sql`, `src/worker/`):**
  - Autentikasi akun PBKDF2-SHA256 + cookie `HttpOnly; Secure; SameSite=Lax`, pembatasan laju login & pendaftaran IP, dan dukungan multi-masjid ber-slug unik dengan master bawaan.
  - RBAC 4 peran (`admin`, `treasurer`, `secretary`, `auditor`), undangan single-use berbasis tautan WhatsApp (`/gabung/:token`), serta perlindungan admin terakhir (`409 LAST_ADMIN_REQUIRED`).
  - API buku kas (`GET /ledger`, `POST /entries`, `POST /adjustments`, `POST /masters`) dengan CAS revisi atomik (`409 STALE_REVISION`), idempotensi `commandId` ber-fingerprint payload, dan pencatatan `audit_events`.
  - Laporan 3 mode (`friday` `sat_fri`/`fri_thu`, `category`, `monthly`), Target Dana terhitung otomatis dari posting terkait, impor CSV atomik (umum + preset BCA/BSI/Mandiri) anti-duplikat `sourceSha256`, migrasi JSON cadangan `v0.1.0`, ekspor JSON penuh masjid, upload raster Logo/QRIS <=100 KB (tolak SVG/oversize), dan API publik `/api/public/:slug/summary` bebas PII.
  - Header keamanan global (`Content-Security-Policy`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Cache-Control`) diterapkan juga pada rute HTML SPA melalui `runWorkerFirst` / `run_worker_first`.
- **Aplikasi Web PWA & Halaman Publik (`src/client/`):**
  - Shell seluler terpusat, daftar Ringkasan berkelompok harian + ikon kategori, Kas Plus (input Rupiah titik live, `+000`, kalkulator inline, saran riwayat lokal, Simpan & catat lagi, peringatan Dana Terikat, konfirmasi koreksi reversal & adjustment saldo awal).
  - Halaman Laporan (Salin Teks, CSV anti-formula-injection, Cetak A4, Poster Kas Jumat PNG 1080×1350, Kuitansi Donasi lokal berterbilang PNG), Target Dana, Hub Pengelola Masjid, dan Halaman Publik Jamaah `/m/:slug` tanpa login yang menghormati toggle privasi.
- **Pembersihan Legacy `v0.1.0`:**
  - Menghapus modul offline/IndexedDB/portable legacy (`src/app/`, `src/storage/`, `src/offline/`, `src/features/`, `src/ui/`, `scripts/`, `tests/perf/`), dependensi `idb`, `fake-indexeddb`, `parse5`, serta memperbarui `AGENTS.md`, `docs/ACCEPTANCE_MATRIX.md`, dan suite E2E full-stack (`tests/e2e/support/cloud-server.ts` + 3 spec Chrome melawan Worker + Static Assets + Miniflare D1).
  - Arsip offline/portable `v0.1.0` tetap dipertahankan pada tag git `v0.1.0`; fitur Gelombang 2 & 3 tetap berstatus `PLANNED`.
- **Verifikasi Otomatis (2026-12-17, pasca-perubahan final):**
  - `npm run typecheck`, `npm run lint`, `npm test` (36 file, 626 tes unit + integrasi Worker/D1), `npm run build` (Worker + Static Assets Cloudflare), dan `npm run test:e2e` (3 suite full-stack Windows Chrome melawan build nyata + Miniflare D1, 0 CSP violation, 0 horizontal overflow pada 360px/390px/1280px/683px, target sentuh >=44px). Tetap dibatasi oleh `docs/ACCEPTANCE_MATRIX.md §3` (belum diuji di perangkat Android/TV fisik maupun produksi Cloudflare).

## 2026-12-17 — Proposal Spesifikasi v2.0: Platform Cloud Multi-Masjid (5 Modul, Cloudflare Workers + D1)

- Menyelesaikan riset benchmarking mendalam (Crawl 6-engine `run-d2f03cd4-f186-4c08-94d4-31cb069e271e`, 20 sumber primer, metadata GitHub open-source masjid & local-first finance, inspeksi layar referensi) dan memperbarui `docs/research/COMPETITORS.md`.
- Menyusun rancangan arsitektur lengkap v2.0 (status **PROPOSAL — menunggu review tertulis owner**) pada `docs/superpowers/specs/2026-12-17-masjid-lokal-v2-cloud-design.md` untuk merombak `main` menjadi **Platform Cloud Multi-Masjid 100% Gratis & Open-Source (MIT)** di atas Cloudflare Workers + Static Assets + D1 SQLite dalam 3 gelombang:
  - **Gelombang 1:** Akun PBKDF2/cookie HttpOnly, multi-masjid, RBAC 4 peran (`admin`/`treasurer`/`secretary`/`auditor`), undangan WA, Kas Plus (input cepat Rupiah titik live + `000` + kalkulator inline + saran riwayat + Simpan & catat lagi + grup harian berikon + Dana Terikat), Laporan 3 mode, Poster WA (PNG) & Kuitansi lokal, Target Dana, impor CSV (preset bank) & migrasi JSON `v0.1.0`, ekspor JSON penuh, dan Halaman Publik `/m/:slug`.
  - **Gelombang 2:** Jadwal Khatib/Imam/Muazin Jumat, Kajian Rutin, Pengumuman Gabungan WA, dan Inventaris Aset + Daftar Serah Terima.
  - **Gelombang 3:** Modul Zakat (uang + beras, 8 asnaf privat) & Kurban, Mode Layar TV 16:9 `/tv/:slug` (jadwal sholat lokal Kemenag + tahan sinyal putus), dan Mode Gelap WCAG AA.
- Menyelaraskan seluruh kontrak dokumen (`specs/PRODUCT_SPEC.md`, `specs/TECH_SPEC.md`, `specs/DESIGN_SPEC.md`, `specs/USER_FLOW.md`, `specs/SECURITY.md`, `specs/ROADMAP.md`, `docs/ACCEPTANCE_MATRIX.md`, dan catatan transisi `AGENTS.md`). Edisi offline/portable lama tetap diarsipkan pada tag git `v0.1.0` dan GitHub Release `v0.1.0`.

## 2026-12-17 — Rombak tampilan Mobile-App bergaya Todoist + tombol aksi bawah (v0.6)

- Rombak penuh antarmuka menjadi pengalaman **aplikasi mobile terfokus** di semua ukuran layar, mengacu pola **Todoist iOS** (Mobbin MCP) tanpa mengubah kontrak data/storage/keamanan dan tetap 0 aset/font eksternal:
  - **Shell Aplikasi Mobile & Navigasi Pil Mengambang (`src/ui/tokens.css`, `src/ui/global.css`, `src/app/App.tsx`):** bingkai aplikasi `480px` terpusat pada latar alabaster hangat (`#f6f5f3`) dengan kartu grup putih murni (`#ffffff`), tanpa sidebar desktop; bilah navigasi **floating frosted-glass pill** tetap di bawah layar di ponsel maupun desktop.
  - **Tombol Aksi Utama di Area Ibu Jari Bawah (`src/features/ledger/LedgerPage.tsx`, `src/features/ledger/EntryForm.tsx`, `src/features/reports/ReportsPage.tsx`, `src/features/book/BookSetup.tsx`):**
    - **Ringkasan:** dock cepat bawah (`Uang masuk`, `Uang keluar`, `Pindahkan dana`) mengambang rapi di atas bilah navigasi dengan gradasi bawah halus; kartu saldo ringkas + kartu **Akun | Dana** 2 kolom sehingga daftar catatan langsung tampil.
    - **Catat:** pemilih jenis 3 segmen horizontal + tombol penuh `Simpan catatan` di dock bawah.
    - **Laporan:** 3 tombol ekspor (`Salin teks`, `Unduh CSV`, `Cetak / Simpan PDF`) sejajar di dock bawah.
    - **Onboarding & Data:** layar buat buku terpusat ala Todoist dengan tombol pil lebar penuh, dan tab Data bergaya kartu grup putih iOS/Todoist Browse.
  - **Perlindungan Zoom & Aksesibilitas:** pada layar pendek / zoom 200% (`max-height: 460px`), dock bawah otomatis mengalir statis agar tidak menghalangi konten; 0 overflow pada 360px/390px/1280px, target sentuh ≥44px, `impeccable detect` 0 temuan, 16/16 kontras WCAG AA, 1.560/1.560 unit/integration test, `verify:artifacts` exit 0 (`masjid-lokal-offline.html` 474.778 byte), dan 105/105 E2E Windows Chrome 159 lolos.

## 2026-12-17 — Rombak struktural tampilan Open-Canvas Forest & Stone (v0.5)

- Perombakan tata letak dan hierarki visual penuh tanpa mengubah kontrak data/storage/keamanan dan tetap 0 aset/font eksternal, mengacu pola Mobbin (Wise, Mercury, Monzo, N26, Origin, Monarch, Revolut Business, QuickBooks) dan audit `impeccable`/`antislop`/`ui-motion`:
  - **Kanvas & Permukaan (`src/ui/tokens.css`, `src/ui/global.css`, `index.html`, `public/manifest.webmanifest`):** pembalikan kanvas ke putih murni (`#ffffff`) dengan ubin batu lembut (`#f4f6f4`) dan tinta forest-charcoal (`#0e1f1a`); menghapus kotak berlapis tiga dan *ghost card* (bayangan hanya pada modal mengambang & bilah tab bawah mobile), serta menambahkan dasar sentuh native mobile (`viewport-fit=cover`, `overscroll-behavior-y: none`, hover terpagar `@media (hover: hover)`, input 16px pada pointer sentuh).
  - **Onboarding Split-Screen (`src/app/App.tsx`):** panel editorial forest gelap di kiri (desktop `≥900px`) dengan daftar nilai inti bercentang dan formulir buat buku/pulihkan di kanan.
  - **Ringkasan & Subhalaman (`src/app/App.tsx`, `src/features/ledger/LedgerPage.tsx`, `src/features/status/StorageStatus.tsx`):** angka saldo besar langsung di kanvas putih + aksi cepat pill bergaya Wise + strip peringatan cadangan amber bertombol pill gelap kontras tinggi; pada tab `Catat`, `Laporan`, dan `Data`, header mengerucut menjadi 1 baris ringkas tanpa logo ganda di desktop, dan pindah tab otomatis kembali ke puncak halaman.
  - **Workbench Tab Data & Keterbacaan (`src/app/App.tsx`, `src/features/book/MasterSection.tsx`, `src/features/ledger/EntryForm.tsx`):** tata letak 2 kolom seimbang di desktop (`≥1080px`: Cadangan/Pulihkan/Riwayat/Impor/Kosongkan di kiri; Dana/Akun/Kategori/Saldo awal di kanan), baris master antikerut pada layar sempit, radio jenis catatan aksesibel langsung, dan dropdown pemisah CSV proporsional.
  - **Verifikasi:** `impeccable detect` 0 temuan, 16/16 tes kontras WCAG AA, 1.560/1.560 unit/integration test, `verify:artifacts` exit 0 (`masjid-lokal-offline.html` 475.750 byte), dan 105/105 E2E Windows Chrome 159 lolos (0 overflow pada 360px/390px/1280px & zoom 200%).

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
