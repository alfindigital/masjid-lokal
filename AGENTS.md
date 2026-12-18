# Instruksi proyek Masjid Lokal

- Baca `README.md`, `docs/superpowers/specs/2026-12-17-masjid-lokal-v2-cloud-design.md`, core spec (`specs/PRODUCT_SPEC.md`, `specs/TECH_SPEC.md`, `specs/DESIGN_SPEC.md`, `specs/SECURITY.md`), dan `docs/ACCEPTANCE_MATRIX.md` sebelum mengubah kode atau kontrak.
- Pisahkan requirement user dari rekomendasi agent. Jangan menandai APPROVED tanpa bukti persetujuan user atas materi yang direview.
- Gunakan Bahasa Indonesia untuk narasi/UI dan English untuk identifier, error code, serta path.
- Arah produk v2.0 (keputusan owner 2026-12-17): Platform **Cloud Multi-Masjid 100% Gratis & Open-Source (MIT)** di atas Cloudflare Workers + Static Assets + D1 SQLite (5 modul A–E dalam 3 gelombang). Edisi offline/portable lama diarsipkan di tag git `v0.1.0` dan GitHub Release `v0.1.0`. Pertahankan integritas kas ketat (rupiah integer, koreksi reversal tanpa hard delete, nol sandera data, zero PII leak pada API publik, dan nol paywall/iklan/billing).
- Jangan klaim nol risiko, audit log tahan manipulasi, sertifikasi ISAK/PSAK/UU PDP, atau fatwa syariah yang belum diuji.
- Bangun fitur berdasarkan perilaku publik kompetitor. Jangan menyalin aset, merek, data pengguna, atau source tanpa memeriksa lisensinya.
- Sebelum mengubah kontrak, tampilkan dampak pada PRODUCT_SPEC, TECH_SPEC, DESIGN_SPEC, USER_FLOW, SECURITY, ROADMAP, plan dan acceptance matrix; ubah yang terdampak bersamaan dan catat CHANGELOG.
- Saat implementasi, gunakan strict typing, modul kecil, pemisahan UI/domain/worker/db, dan TDD pada integritas data & isolasi tenant. Jangan menaruh kalkulasi saldo dalam komponen.
- Jalankan satu writer per path. Commit hanya path sendiri; jangan push/deploy otomatis tanpa izin eksplisit owner.
- Perbarui dokumen ini saat mengubah tooling/script/test; perbarui `CHANGELOG.md` pada perubahan penting.
- Gunakan tes independen per invariant/failure, tanpa kuota jumlah test. Jangan menafsirkan validasi struktur dokumen sebagai bukti runtime.

## Tooling v2.0 (Cloudflare Workers + Static Assets + D1 — Gelombang 1 & 2)

- Status: Gelombang 1 & Gelombang 2 Platform Cloud Multi-Masjid (`2.0.0-alpha.1`) aktif; edisi offline/portable lama diarsipkan pada tag git `v0.1.0`. Gelombang 3 (Zakat, Kurban, Layar TV, Mode Gelap) berstatus `PLANNED`.
- Node v24.x (diverifikasi di v24.15.0 & v24.22.1), npm 11.19.0; semua dependency `--save-exact` (`package.json`). TypeScript dipin 6.0.3 karena `typescript-eslint` 8.76.0 butuh `<6.1`. Runtime utama memakai Hono 5.0.3, React 19.3.1, `@noble/hashes` 2.4.0, dan `csv-parse` 7.0.3 (`csv-parse/browser/esm/sync`).
- 5 Gate wajib sebelum commit:
  1. `npm run typecheck` (`tsc -p tsconfig.json && tsc -p tsconfig.worker.json && tsc -p tsconfig.node.json`)
  2. `npm run lint` (`eslint .`)
  3. `npm test` (`vitest run`: domain unit, UI contrast/helpers, Worker+D1 Miniflare integration)
  4. `npm run build` (`vite build` + `@cloudflare/vite-plugin` menghasilkan `.cloudflare/output/v1/workers/default/bundle/index.js` & `.cloudflare/output/v1/workers/default/assets/`)
  5. `npm run test:e2e` (`playwright test --project=windows-chrome` melawan built Worker + Static Assets + Miniflare D1 pada `http://localhost:<port>`)
- Playwright memakai browser Chrome sistem (`channel: 'chrome'`); jangan jalankan `npx playwright install`. Selalu layani & buka E2E pada origin `http://localhost:<port>` (bukan `127.0.0.1`) agar cookie sesi `HttpOnly; Secure; SameSite=Lax` berfungsi di Chrome.
- Konfigurasi Cloudflare (`cloudflare.config.ts` & `wrangler.jsonc`): `runWorkerFirst` / `run_worker_first` wajib merutekan route HTML SPA (`/`, `/m/:slug`, `/gabung/:token`) serta `/api/*` lewat Worker `src/worker/app.ts` agar header `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `X-Frame-Options`, dan `Cache-Control` diterapkan (`!/assets/*` tetap langsung ke static assets).
- Pemisahan modul ketat: `src/domain/*` murni tanpa DOM/network/D1; `src/shared/*` DTO & RBAC; `src/worker/*` Hono API + D1 SQLite + PBKDF2/cookie auth + isolasi tenant; `src/client/*` React PWA (`apiClient` + cache baca opsional di `src/client/api/read-cache.ts`).
- Aturan UI & kode klien: nol inline `style={{ ... }}`, nol em-dash (`—`) di UI, nol `sessionStorage`, dan nol `localStorage` di luar `read-cache.ts` (dikawal oleh `tests/unit/api-client.test.ts`). Jalankan `tests/unit/contrast.test.ts` setiap kali mengubah token warna di `src/client/ui/tokens.css`.
- Integritas data & isolasi tenant: nominal rupiah integer, koreksi lewat reversal + replacement tanpa hard delete, mutasi buku wajib membawa `expectedRevision` (`409 STALE_REVISION`) + `commandId` idempoten, jadwal Jumat wajib jatuh pada hari Jumat, inventaris tanpa hard delete dengan kode unik per masjid + log riwayat perubahan, upload raster Logo/QRIS maksimal 100 KB (tolak SVG/oversize), impor CSV & migrasi JSON `v0.1.0` maksimal 5 MiB atomik + anti-duplikat `sourceSha256`, dan `/api/public/:slug/summary` dilarang membocorkan `privateNote`, `donorName`, `reason`, `notes`, pengumuman internal, data inventaris, maupun email pengurus.
- Migrasi D1 lokal: skema Gelombang 1 & 2 berada di `migrations/0001_wave1.sql` dan `migrations/0002_wave2.sql`; skrip `npm run db:migrate:local` hanya menyentuh D1 lokal Wrangler, sedangkan `git push` dan `wrangler deploy` tetap terlarang tanpa izin eksplisit owner.
- Perlakukan setiap dataset hasil validator domain (`validateDataset`, `collectDatasetIssues`, semua perintah domain) sebagai objek beku-dalam bermerek trusted (`src/domain/trusted.ts`, WeakSet privat modul): jangan memutasinya (di tes buat salinan yang bisa diubah dengan `structuredClone`), dan turunkan revision tersimpan hanya lewat `withRevision`; jangan pernah menambah jalur yang memberi merek tanpa validasi penuh.
- Hitung ukuran dataset hanya lewat `serializedByteLength` (`src/domain/capacity.ts`, cache per dataset trusted, loop `charCodeAt` yang benar untuk surrogate); jangan menghitung ulang `JSON.stringify` untuk kapasitas di UI atau worker.
