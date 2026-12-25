# Technical Specification — Masjid Lokal v2.0

**Status:** APPROVED v2.0 (2026-12-17 — persetujuan eksplisit owner `'acc'` atas commit `9eb61f6`)  
**Rujukan lengkap:** `docs/superpowers/specs/2026-12-17-masjid-lokal-v2-cloud-design.md`  
**Arsip v0.1.0:** Kontrak dual-build PWA/portable offline lama tersimpan di tag git `v0.1.0`.

## 1. Arsitektur & Stack

### 1.1 Teknologi Utama
- **Runtime & Hosting:** Satu deployment **Cloudflare Workers with Static Assets** (`wrangler.jsonc`) melayani frontend SPA sekaligus REST API `/api/*` pada origin yang sama (nol CORS, cookie `HttpOnly` same-origin).
- **Database:** **Cloudflare D1** (SQLite terkelola, skema migrasi SQL di `migrations/`, selalu menggunakan *prepared statements*).
- **Frontend:** React 19, TypeScript strict (`tsconfig.json`), Vite 8, CSS custom properties, PWA service worker ringan untuk cache shell & baca/TV offline-toleran.
- **Shared Domain:** `src/domain/` berisi logika murni TypeScript (nol ketergantungan React/DOM/D1) yang dijalankan baik di frontend (validasi instan, kalkulator, Canvas) maupun di Worker (otoritas tunggal sebelum tulis D1).
- **Pengujian:** Vitest (unit domain + integrasi Worker/D1 lokal via Miniflare) dan Playwright (E2E Chrome pada dev/preview Worker lokal).
- **Dependency terverifikasi:** `@noble/hashes` (digest SHA-256 deterministik impor/ekspor), `csv-parse` (parser CSV standar). Semua dependency baru dipin dengan `--save-exact` dan diperiksa lisensinya.

### 1.2 Batas Modul (`src/`)
```text
src/
├── domain/        # Pure TS: money, ledger, reports, targets, schedule, inventory, seasonal, prayer
├── shared/        # DTO, Result<T>, ErrorCode, RBAC permission matrix
├── worker/        # Cloudflare Worker: router /api/*, auth (PBKDF2/session/invite/rate-limit), db helpers scoped masjid_id
└── client/        # React 19 PWA: api client, ui kit (480px shell, Canvas PNG), features per modul + public + tv
migrations/        # SQL migrations berurutan untuk D1
tests/             # unit/, integration/ (Worker+D1 Miniflare), e2e/ (Playwright)
```

### 1.3 Mode Distribusi v2.0
- Distribusi tunggal: **Cloud Web/PWA** di Cloudflare Workers + D1.
- Build 1-file HTML portable (`scripts/build-portable.mjs`, `dist-portable/`) dipensiunkan pada `main` v2.0 dan tetap tersedia pada arsip rilis `v0.1.0`.

## 2. Model Data & Invariant

### 2.1 Prinsip Penyimpanan
- Semua ID entitas memakai UUID v4 acak kriptografis.
- Semua tanggal bisnis memakai string `YYYY-MM-DD` tervalidasi kalender; timestamp audit memakai ISO-8601 UTC.
- Zona waktu masjid: `'Asia/Jakarta' | 'Asia/Makassar' | 'Asia/Jayapura'`.
- Semua nominal disimpan sebagai `INTEGER` dalam satuan terkecil mata uang buku; bobot beras Zakat disimpan sebagai `INTEGER` gram (`rice_grams`, mis. 2.5 kg = `2500`) agar bebas galat floating-point.
- Setiap tabel data masjid wajib memiliki `masjid_id TEXT NOT NULL` dan seluruh kueri membaca/menulis wajib memfilter `masjid_id = ?`.

### 2.2 Skema Tabel D1 (Ringkasan — detail kolom di Design Spec §4)
- **Gelombang 1 (Inti & Modul A):** `users`, `sessions`, `masjids`, `memberships`, `invites`, `funds`, `accounts`, `categories`, `entries`, `postings`, `fund_targets`, `audit_events`.
- **Gelombang 2 (Modul B & C):** `friday_schedules`, `regular_studies`, `announcements`, `inventory_items`, `inventory_logs`.
- **Gelombang 3 (Modul D & E):** `zakat_periods`, `zakat_receipts`, `zakat_mustahiks`, `zakat_distributions`, `qurban_periods`, `qurban_animals`, `qurban_participants`, `qurban_distributions`, `tv_settings`.

### 2.3 Ledger Invariants (Wajib Ditegakkan Domain & Worker)
- **`opening`:** 1 posting bertanda (boleh 0 atau negatif dengan konfirmasi), 1 per sel `(fund_id, account_id)`, `date = masjid.start_date`.
- **`income` / `expense`:** 1 posting positif (`income`) atau negatif (`expense`) sesuai `category.kind`.
- **`transfer`:** tepat 2 posting bukan-nol dengan jumlah 0 pada 2 sel berbeda, `reason` internal wajib, `category_id = null`. Bila dana sumber `is_restricted = 1`, klien wajib meminta konfirmasi eksplisit sebelum kirim.
- **`reversal` & `replacement` (koreksi):** atomik dalam 1 batch/transaksi D1; target bukan `reversal`/`opening`/`adjustment`; 1 target maksimal 1 reversal; target asli tetap di histori; `reason` wajib.
- **`adjustment` (koreksi saldo awal):** append-only pada `start_date`, `adjustment_of = opening.id`, delta != 0, `reason` wajib; tidak pernah dihitung sebagai `income`/`expense`.
- **Rekonsiliasi laporan:** `closingBalance = openingBalance + openingMovements + adjustments + income - expense + transferIn - transferOut` wajib selalu sama dengan jumlah seluruh posting `<= to` untuk filter dana/akun yang sama.
- **Konvensi Pekan Jumat:** mendukung `sat_fri` (Sabtu–Jumat, default) dan `fri_thu` (Jumat–Kamis) per pengaturan masjid; tanggal mulai/akhir selalu tampil eksplisit dan dapat diubah.

### 2.4 Invariant Modul Non-Kas
- **Target Dana:** progres dihitung deterministik dari posting pada `fund_id` dan/atau `category_id` terkait sejak `start_date` target (atau saldo dana terkait bila mode saldo) — tidak disimpan sebagai angka manual yang bisa meleset.
- **Zakat:** memisahkan `money_amount` (satuan terkecil) dan `rice_grams` (gram); distribusi tidak boleh melebihi penerimaan yang tercatat kecuali dengan peringatan konfirmasi; identitas `muzaki_name` dan `zakat_mustahiks.name` tidak pernah diproyeksikan ke DTO publik.
- **Kurban:** `qurban_participants` per hewan tidak boleh melampaui `max_shares` (`7` untuk sapi, `1` untuk kambing/domba).
- **Jadwal Sholat TV:** dihitung murni di `src/domain/prayer/` dari `(latitude, longitude, date, time_zone)` memakai parameter sudut Kemenag RI + offset menit per waktu sholat, tanpa memanggil API eksternal.

## 3. Kontrak API, Idempotensi & Konkurensi

### 3.1 Format Respons Kanonik
```ts
export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: ErrorCode; message: string; fieldErrors?: Record<string, string> } };
```

### 3.2 Idempotensi & Optimistic Locking
- Setiap mutasi kas (`POST /entries`, `POST /correct`, `POST /adjust`) dan penerimaan zakat membawa `commandId` (UUID v4). Jika `commandId` sudah tercatat pada `masjid_id` yang sama, Worker mengembalikan hasil yang sudah tersimpan tanpa menulis ulang.
- Mutasi kas wajib menyertakan `expectedRevision`. Worker mengeksekusi pembaruan bersyarat `UPDATE masjids SET ledger_revision = ledger_revision + 1 WHERE id = ? AND ledger_revision = ?` secara atomik bersama penulisan entry/postings/audit; jika 0 baris berubah, Worker menolak dengan `409 STALE_REVISION` dan menyertakan `currentRevision`.

### 3.3 Batas Ukuran & Kuota Free-Tier Safe
- Unggahan `logo_data_url` dan `qris_data_url`: format PNG/JPEG/WebP tervalidasi header byte, dikompres di browser, batas keras server <= 100 KB per gambar.
- Impor CSV & JSON `v0.1.0`: batas keras ukuran payload <= 5 MiB per batch impor, validasi penuh sebelum commit atomik, idempoten lewat fingerprint SHA-256 sumber.

### 3.4 Ketahanan Sinyal Lemah & Layar TV
- Service worker men-cache aset statis build dan menyimpan respons baca terakhir (stale-while-revalidate untuk tampilan baca saja); mutasi selalu jaringan-wajib dengan pesan error eksplisit bila offline.
- Halaman `/tv/:slug` menyimpan snapshot payload terakhir di storage lokal browser TV, melakukan refresh berkala setiap 5 menit saat online, dan tetap menjalankan jam + jadwal sholat + slide terakhir secara lokal bila koneksi terputus sementara.

## Protokol nominal versi 2

Migrasi 0004 menambahkan masjids.currency dengan nilai awal IDR, pembatas empat kode dan trigger penolak perubahan. Angka 1250 berarti IDR 1250 atau USD 12.50 sesuai buku. Klien mengirim X-Money-Version bernilai 2 dan X-Currency saat menulis. Server memeriksa kode buku dan membatasi klien lama ke IDR. Impor CSV asing memakai satu kolom nominal desimal tanpa pemisah ribuan dan kolom currency yang cocok. Cadangan lama hanya untuk IDR.
