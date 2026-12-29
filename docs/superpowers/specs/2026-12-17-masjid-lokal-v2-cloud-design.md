# Design Specification — Masjid Lokal v2.0 (Platform Cloud Multi-Masjid)

**Status** Disetujui pada 17 Desember 2026. Lihat revisi `9eb61f6`.
**Tanggal:** 2026-12-17  
**Repositori** [alfindigital/masjid-lokal](https://github.com/alfindigital/masjid-lokal). Edisi offline tersedia dalam [pra-rilis v0.1.0](https://github.com/alfindigital/masjid-lokal/releases/tag/v0.1.0).
**Dasar rancangan** [Kajian 20 sumber primer](../../research/COMPETITORS.md). Versi 2 memakai Cloudflare Workers, D1 SQLite, dan React untuk lima modul dalam tiga tahap.

---

## 1. Tujuan, Prinsip & Batasan Produk

### 1.1 Tujuan
Menyediakan platform administrasi dan transparansi masjid **100% gratis, open-source (MIT), dan mobile-first** yang dapat langsung dipakai oleh banyak masjid di Indonesia tanpa biaya langganan, tanpa iklan, tanpa server rumit untuk dipasang sendiri, dan tanpa mengunci data masjid.

### 1.2 Prinsip Inti (Tidak Boleh Dilanggar)
1. **Gratis penuh & nol paywall:** Seluruh 5 modul (A–E) terbuka untuk setiap masjid tanpa batasan fitur pro, tanpa billing, dan tanpa iklan.
2. **Biaya operasional Rp0 di tahap awal:** Seluruh aplikasi, API, dan database berjalan di **Cloudflare Free Tier** (`Workers + Static Assets + D1 SQLite`) tanpa mewajibkan kartu kredit, tanpa R2 wajib, dan tanpa layanan SMS/WA OTP berbayar.
3. **Integritas keuangan ketat (warisan `v0.1.0`):**
   - Seluruh nominal IDR disimpan dan dihitung sebagai bilangan bulat (`integer` rupiah, rentang aman `<= Rp1.000.000.000.000`).
   - Transfer antar-dana/akun selalu berupa 2 posting berlawanan atomik (tidak pernah dihitung sebagai pemasukan/pengeluaran).
   - Transaksi kas yang sudah tercatat **tidak pernah dihapus diam-diam** — koreksi selalu melalui `reversal` + `replacement` atomik dengan alasan wajib dan identitas pelaku (`actor_user_id`).
   - Koreksi saldo awal memakai `adjustment` terpisah, bukan pemasukan/pengeluaran.
   - Tidak memindahkan uang sungguhan dan tidak mengklaim sertifikasi kepatuhan ISAK 35/PSAK, audit forensik, atau fatwa syariah atas penandaan dana terikat.
4. **Tidak ada sandera data:** Admin dan Bendahara dapat mengunduh cadangan penuh seluruh data masjid dalam format JSON terbuka & CSV kapan saja. Buku lama dari `masjid-lokal v0.1.0` dapat diimpor langsung.
5. **Privasi ketat antara internal pengurus dan publik jamaah:** Halaman Publik (`/m/:slug`) dan Layar TV (`/tv/:slug`) hanya menerima data agregat/publik yang secara eksplisit diizinkan masjid. Catatan internal bendahara (`privateNote`), alasan internal transfer/koreksi (`reason`), email pengurus, dan identitas pribadi `muzaki`/`mustahik` **tidak pernah** dikirim ke API publik.
6. **Rasa aplikasi mobile (Todoist-style):** Antarmuka pengurus selalu terpusat pada shell mobile-app (`max-width: 480px`), navigasi pil mengambang bawah 4 tab, dan tombol aksi utama di area ibu jari bawah.

### 1.3 Non-Goals (Eksplisit Di Luar Cakupan v2.0)
- Payment gateway / pemrosesan dana otomatis / mutasi bank API real-time.
- Pengiriman WhatsApp otomatis lewat gateway tidak resmi (risiko pemblokiran nomor).
- OCR / AI berbasis API cloud berbayar.
- Sistem billing, langganan berbayar, atau multi-mata uang selain IDR.
- Mode distribusi 1-file HTML portable (`dist-portable/masjid-lokal-offline.html` dipensiunkan pada `main` v2.0; tetap tersedia pada arsip tag `v0.1.0`).

---

## 2. Arsitektur Sistem & Batas Modul

### 2.1 Topologi Cloudflare Tunggal

```text
Browser Pengurus (PWA Mobile-App 480px)
Browser Jamaah (/m/:slug)
Browser TV Masjid (/tv/:slug)
          │
          │ HTTPS (Same-Origin, zero CORS)
          ▼
┌──────────────────────────────────────────────────────────┐
│  Cloudflare Worker (Single Deployment: masjid-lokal)     │
│  ├─ Static Assets (React 19 + Vite SPA + Service Worker) │
│  ├─ /api/auth/*      (Daftar, Masuk, Keluar, Profil)     │
│  ├─ /api/masjids/*   (Admin/Pengurus Terautentikasi)     │
│  └─ /api/public/*    (Read-only Allowlist Publik & TV)   │
└──────────────────────────┬───────────────────────────────┘
                           │ D1 Binding (SQLite, Prepared Statements)
                           ▼
┌──────────────────────────────────────────────────────────┐
│  Cloudflare D1 (SQLite Multi-Tenant, scoped by masjid_id)│
└──────────────────────────────────────────────────────────┘
```

### 2.2 Pemisahan Lapisan Kode (`src/`)

Setiap lapisan punya tanggung jawab tunggal dan batas impor ketat:

```text
src/
├── domain/                  # 100% pure TypeScript (dipakai bersama Frontend & Worker)
│   ├── money.ts             # Format, parse, safe-integer IDR, inline calculator evaluator
│   ├── ledger/              # Aturan buku kas, posting, transfer, reversal, adjustment, validasi
│   ├── reports/             # Laporan Pekan Jumat (Sabtu-Jumat / Jumat-Kamis), Per Kategori, Bulanan, CSV
│   ├── targets/             # Kalkulasi progres target dana program
│   ├── schedule/            # Validasi jadwal khatib/imam/muazin, kajian, pengumuman, format teks WA gabungan
│   ├── inventory/           # Aturan status & log aset/wakaf
│   ├── seasonal/            # Aturan Zakat (uang Rp + beras gram/kg) & Kurban (sapi <=7, kambing 1)
│   └── prayer/              # Kalkulasi jadwal sholat 5 waktu lokal berbasis koordinat + koreksi menit
├── worker/                  # Backend Cloudflare Worker (Hono atau router ringan Web Standard)
│   ├── index.ts             # Entry fetch Worker + routing /api/* + fallback Static Assets
│   ├── auth/                # PBKDF2-SHA256, session cookie HttpOnly, rate limiter, invite tokens
│   ├── db/                  # Migrations SQL D1 + query helpers terpagar masjid_id
│   └── routes/              # Handler per domain (auth, masjid, ledger, reports, targets, schedules, inventory, seasonal, tv, public)
├── client/                  # Frontend React 19 PWA
│   ├── api/                 # Typed fetch client + idempotent commandId + error mapping + offline read cache
│   ├── ui/                  # Tokens CSS (light + dark-ready), mobile shell 480px, bottom pill nav, thumb dock, Canvas PNG renderer (Poster & Kuitansi)
│   └── features/            # auth, onboarding, ledger, quick-entry, reports, targets, schedules, inventory, seasonal, tv-settings, team, import-export, public-page, tv-display
└── shared/                  # Shared DTO types, Result/ErrorCode contracts, RBAC permission matrix
```

**Aturan isolasi:**
- `src/domain/` tidak boleh mengimpor React, DOM, `fetch`, atau API Cloudflare/D1.
- `src/worker/` hanya mengakses D1 melalui query helper yang mewajibkan parameter `masjidId` untuk setiap operasi data tenant.
- `src/client/` tidak pernah menyimpan rahasia/token sesi di `localStorage` (sesi hanya via cookie `HttpOnly`).

---

## 3. Autentikasi, Multi-Tenant & RBAC (4 Peran)

### 3.1 Akun & Sesi
- **Registrasi & Login:** Email (dinormalisasi lowercase, unik) + kata sandi (minimal 10 karakter) di-hash menggunakan Web Crypto `PBKDF2-SHA256` (>= 100.000 iterasi, salt acak 16 byte per user).
- **Sesi:** Token acak 256-bit (disimpan ter-hash SHA-256 di tabel `sessions`), dikirim lewat cookie `HttpOnly; Secure; SameSite=Lax; Path=/` dengan masa aktif 30 hari (sliding refresh aman).
- **Undangan Tim via WA:** Ketua/Admin membuat token undangan berbatas waktu (default 7 hari, maksimal 1 kali pakai atau jumlah terbatas) dengan peran terikat. Link undangan berbentuk `/gabung/<token>` siap disalin ke WhatsApp. Pengguna yang membuka link dapat login atau membuat akun baru lalu otomatis tergabung ke masjid tersebut sesuai peran undangan.
- **Satu akun boleh mengurus >1 masjid:** Tabel `memberships` mendukung relasi banyak-ke-banyak; pengurus yang mengurus lebih dari satu masjid/musala memilih masjid aktif dari menu **Masjid**.

### 3.2 Matriks Hak Akses (RBAC)

| Kemampuan | `admin` (Ketua) | `treasurer` (Bendahara) | `secretary` (Sekretaris) | `auditor` (Pengawas) | Publik (`/m/:slug`, `/tv/:slug`) |
|---|---|---|---|---|---|
| Lihat kas, laporan, jadwal, inventaris, zakat, kurban | Ya | Ya | Ya | Ya | Hanya ringkasan yang diaktifkan publik |
| Catat & koreksi transaksi kas, saldo awal, master kas | Ya | Ya | Tidak | Tidak | Tidak |
| Kelola Target Dana & buat Kuitansi/Poster WA | Ya | Ya | Tidak | Tidak | Lihat progres target publik |
| Impor CSV/v0.1.0 & Ekspor Cadangan JSON penuh | Ya | Ya | Tidak | Ekspor saja (tanpa impor) | Tidak |
| Kelola Jadwal Khatib, Kajian, Pengumuman & Layar TV | Ya | Tidak | Ya | Tidak | Lihat jadwal & TV |
| Kelola Inventaris Aset & Daftar Serah Terima | Ya | Tidak | Ya | Tidak | Tidak |
| Kelola Zakat (muzaki/mustahik/distribusi) & Kurban | Ya | Ya | Ya | Lihat saja | Hanya angka total rekap (nol PII) |
| Profil Masjid, Logo/QRIS, Slug, Pengaturan Publikasi | Ya | Tidak | Tidak | Tidak | Lihat profil & QRIS publik |
| Undang, ubah peran, atau nonaktifkan pengurus | Ya | Tidak | Tidak | Tidak | Tidak |

**Invariant keamanan:** Masjid wajib selalu memiliki minimal 1 pengurus berstatus `active` dengan peran `admin` (penghapusan/penurunan peran admin terakhir ditolak server).

---

## 4. Model Data & Skema D1 SQLite

Seluruh tabel tenant memuat kolom `masjid_id TEXT NOT NULL` dengan indeks majemuk `(masjid_id, ...)` untuk memastikan performa tinggi dan isolasi kueri.

### 4.1 Gelombang 1 — Inti Multi-Masjid & Modul A (Kas Plus)
- **`users`**: `id`, `email` (UNIQUE), `name`, `password_hash`, `password_salt`, `created_at`
- **`sessions`**: `id`, `user_id`, `token_hash` (UNIQUE), `expires_at`, `created_at`
- **`masjids`**: `id`, `slug` (UNIQUE), `name`, `city`, `address`, `time_zone` (`Asia/Jakarta`|`Asia/Makassar`|`Asia/Jayapura`), `friday_week_mode` (`sat_fri`|`fri_thu`), `start_date`, `ledger_revision` (INTEGER DEFAULT 1), `logo_data_url` (maks 100 KB), `qris_data_url` (maks 100 KB), `qris_label`, `public_enabled` (0/1), `public_show_cash` (0/1), `public_show_targets` (0/1), `public_show_schedules` (0/1), `public_show_seasonal` (0/1), `created_at`
- **`memberships`**: `id`, `masjid_id`, `user_id`, `role` (`admin`|`treasurer`|`secretary`|`auditor`), `status` (`active`|`revoked`), `created_at` — UNIQUE `(masjid_id, user_id)`
- **`invites`**: `id`, `masjid_id`, `token_hash` (UNIQUE), `role`, `created_by_user_id`, `expires_at`, `used_by_user_id`, `used_at`, `revoked_at`, `created_at`
- **`funds`**: `id`, `masjid_id`, `name`, `is_restricted` (0/1 — penanda Dana Terikat untuk peringatan pindah dana), `archived` (0/1), `sort_order`
- **`accounts`**: `id`, `masjid_id`, `name`, `archived` (0/1), `sort_order`
- **`categories`**: `id`, `masjid_id`, `name`, `kind` (`income`|`expense`), `icon` (nama ikon SVG lokal), `color` (token warna kategori), `archived` (0/1), `sort_order`
- **`entries`**: `id`, `masjid_id`, `command_id` (UNIQUE per `masjid_id`), `kind` (`opening`|`income`|`expense`|`transfer`|`reversal`|`adjustment`), `date` (`YYYY-MM-DD`), `category_id`, `public_note`, `private_note`, `reversal_of`, `replaces_id`, `adjustment_of`, `reason`, `donor_name` (opsional untuk kuitansi; tidak tampil di laporan publik bila kosong/privat), `created_by_user_id`, `created_at`
- **`postings`**: `id`, `masjid_id`, `entry_id`, `fund_id`, `account_id`, `amount` (INTEGER IDR bertanda)
- **`fund_targets`**: `id`, `masjid_id`, `title`, `description`, `fund_id` (opsional, terikat ke dana tertentu), `category_id` (opsional), `target_amount` (INTEGER >0), `start_date`, `end_date` (opsional), `is_public` (0/1), `status` (`active`|`completed`|`archived`), `created_at`
- **`audit_events`**: `id`, `masjid_id`, `actor_user_id`, `module`, `action`, `entity_ids_json`, `reason`, `command_id`, `revision_after`, `created_at`

### 4.2 Gelombang 2 — Modul B (Jadwal & Pengumuman) & Modul C (Inventaris)
- **`friday_schedules`**: `id`, `masjid_id`, `friday_date` (`YYYY-MM-DD`, UNIQUE per `masjid_id`), `khatib`, `imam`, `muazin`, `bilal`, `topic`, `notes`, `updated_by_user_id`, `updated_at`
- **`regular_studies`**: `id`, `masjid_id`, `title`, `day_of_week` (0–6), `start_time` (`HH:MM`), `speaker`, `location`, `is_active` (0/1), `notes`, `updated_at`
- **`announcements`**: `id`, `masjid_id`, `title`, `body`, `starts_at`, `ends_at`, `show_on_public` (0/1), `show_on_tv` (0/1), `created_by_user_id`, `created_at`
- **`inventory_items`**: `id`, `masjid_id`, `code`, `name`, `category`, `quantity` (INTEGER >=0), `unit`, `location`, `condition` (`good`|`needs_repair`|`damaged`|`disposed`), `acquired_year`, `source` (`wakaf`|`beli`|`hibah`), `notes`, `updated_at`
- **`inventory_logs`**: `id`, `masjid_id`, `item_id`, `actor_user_id`, `action` (`create`|`update`|`adjust_qty`|`condition_change`), `delta_qty`, `condition_after`, `note`, `created_at`

### 4.3 Gelombang 3 — Modul D (Zakat & Kurban) & Modul E (Layar TV)
- **`zakat_periods`**: `id`, `masjid_id`, `title` (mis. `Ramadhan 1448H`), `year`, `fitrah_money_per_person` (INTEGER IDR), `fitrah_rice_grams_per_person` (INTEGER, default `2500` atau `2800`), `status` (`open`|`closed`), `created_at`
- **`zakat_receipts`**: `id`, `masjid_id`, `period_id`, `command_id` (UNIQUE per `masjid_id`), `date`, `kind` (`fitrah`|`mal`|`fidyah`|`infak_zakat`), `muzaki_name` (**privat**), `soul_count` (INTEGER), `money_amount` (INTEGER IDR), `rice_grams` (INTEGER gram agar bebas floating-point), `note`, `created_by_user_id`, `created_at`
- **`zakat_mustahiks`**: `id`, `masjid_id`, `period_id`, `name` (**privat**), `asnaf` (8 asnaf), `area`, `priority_note`, `created_at`
- **`zakat_distributions`**: `id`, `masjid_id`, `period_id`, `mustahik_id`, `date`, `money_amount` (INTEGER IDR), `rice_grams` (INTEGER), `status` (`planned`|`distributed`), `distributed_at`, `actor_user_id`
- **`qurban_periods`**: `id`, `masjid_id`, `title` (mis. `Iduladha 1448H`), `year`, `status` (`open`|`closed`), `created_at`
- **`qurban_animals`**: `id`, `masjid_id`, `period_id`, `code`, `species` (`cow`|`goat`|`sheep`), `max_shares` (`7` untuk sapi, `1` untuk kambing/domba), `price_per_share` (INTEGER IDR), `status` (`open`|`full`|`slaughtered`|`distributed`), `notes`
- **`qurban_participants`**: `id`, `masjid_id`, `animal_id`, `participant_name` (**privat**), `on_behalf_of`, `paid_amount` (INTEGER IDR), `payment_status` (`unpaid`|`partial`|`paid`), `created_at`
- **`qurban_distributions`**: `id`, `masjid_id`, `period_id`, `recipient_group`, `packet_count` (INTEGER), `distributed_at`, `note`
- **`tv_settings`**: `masjid_id` (PRIMARY KEY), `latitude` (REAL), `longitude` (REAL), `calc_method` (`kemenag`), `offset_subuh`/`dzuhur`/`ashar`/`maghrib`/`isya` (INTEGER menit), `slide_seconds` (INTEGER default 12), `show_cash` (0/1), `show_schedules` (0/1), `show_targets` (0/1), `show_announcements` (0/1), `show_qris` (0/1), `theme` (`dark_emerald`|`high_contrast_light`), `updated_at`

---

## 5. Kontrak API & Keamanan Endpoint

### 5.1 Konvensi Umum
- Semua respons memakai JSON `{ ok: true, data }` atau `{ ok: false, error: { code, message, fieldErrors? } }`.
- Semua operasi mutasi kas dan penerimaan zakat mewajibkan `commandId` (UUID v4) untuk idempotensi dan `expectedRevision` pada mutasi kas untuk mencegah *stale overwrite* antar-pengurus.
- Login dibatasi 10 kegagalan per IP dan email serta 30 per jaringan dalam 15 menit. Pendaftaran dibatasi 10 kegagalan per jaringan dalam 15 menit dan 15 akun baru per jaringan per jam. Jaringan memakai IPv4 utuh atau IPv6 /64. Batas ini memakai jendela tetap (429 RATE_LIMITED). Pembuatan masjid ditolak jika akun sudah membuat atau mengelola sebagai admin aktif sedikitnya 5 masjid berbeda (409 LIMIT_EXCEEDED).
- Semua kueri D1 memakai *prepared statements* (parameter binding `?`), nol interpolasi string SQL.

### 5.2 Peta Endpoint Utama
- **Auth:** `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`
- **Masjid & Tim (Gelombang 1):**
  - `POST /api/masjids`, `GET /api/masjids/:id`, `PATCH /api/masjids/:id`
  - `GET /api/masjids/:id/members`, `PATCH /api/masjids/:id/members/:memberId`
  - `POST /api/masjids/:id/invites`, `GET /api/invites/:token`, `POST /api/invites/:token/accept`
- **Modul A — Kas, Laporan, Target, Impor/Ekspor (Gelombang 1):**
  - `GET /api/masjids/:id/ledger` (memuat master, revisi, transaksi dengan filter/pencarian & paginasi)
  - `POST /api/masjids/:id/entries` (opening/income/expense/transfer), `POST /api/masjids/:id/entries/:entryId/correct`, `POST /api/masjids/:id/openings/:openingId/adjust`
  - `POST /api/masjids/:id/masters` (funds/accounts/categories), `PATCH /api/masjids/:id/masters/:type/:itemId`
  - `GET /api/masjids/:id/reports` (`mode=friday|category|monthly`, `from`, `to`, `fundId`, `accountId`)
  - `GET/POST/PATCH /api/masjids/:id/targets`
  - `POST /api/masjids/:id/import/csv`, `POST /api/masjids/:id/import/v1-json`, `GET /api/masjids/:id/export/json`
- **Modul B & C (Gelombang 2):**
  - `GET/PUT/DELETE /api/masjids/:id/friday-schedules`
  - `GET/POST/PATCH/DELETE /api/masjids/:id/studies`
  - `GET/POST/PATCH/DELETE /api/masjids/:id/announcements`
  - `GET/POST/PATCH /api/masjids/:id/inventory`, `GET /api/masjids/:id/inventory/:itemId/logs`
- **Modul D & E (Gelombang 3):**
  - `GET/POST/PATCH /api/masjids/:id/zakat/periods`, `POST /api/masjids/:id/zakat/receipts`, `GET/POST/PATCH /api/masjids/:id/zakat/mustahiks`, `POST /api/masjids/:id/zakat/distributions`
  - `GET/POST/PATCH /api/masjids/:id/qurban/periods`, `POST /api/masjids/:id/qurban/animals`, `POST/PATCH /api/masjids/:id/qurban/participants`, `POST /api/masjids/:id/qurban/distributions`
  - `GET/PUT /api/masjids/:id/tv-settings`
- **Publik & TV (Read-only Allowlist, tanpa login):**
  - `GET /api/public/:slug/summary` (profil publik, QRIS, saldo/laporan publik sesuai toggle masjid, target dana publik, jadwal khatib & kajian, pengumuman aktif, **hanya angka agregat** zakat/kurban — nol PII)
  - `GET /api/public/:slug/tv` (payload ringkas untuk `/tv/:slug` termasuk `tv_settings` + slide aktif + `etag`/timestamp)

---

## 6. Pengalaman UI/UX & Alur Utama

### 6.1 Shell Pengurus (Mobile-App 480px ala Todoist)
- **Bingkai tunggal terpusat (`max-width: 480px`)** pada semua layar, latar Alabaster (`#F6F5F3`), kartu grup putih (`#FFFFFF`), aksen Masjid Emerald (`#145A45`), teks charcoal hangat (`#1C1C1A`), kontras WCAG AA (`>=4.5:1` teks, `>=3:1` batas kontrol), target sentuh `>=44×44px`, nol overflow pada `360px` & zoom 200%.
- **4 Tab Navigasi Pil Mengambang Bawah:**
  1. **`Ringkasan`**: saldo total + chip dana/akun, kolom pencarian cepat, daftar transaksi **dikelompokkan per hari** (*Hari ini*, *Kemarin*, tanggal) dengan **lingkaran ikon kategori berwarna**, ringkasan singkat jadwal Jumat/target aktif, dan dock aksi bawah `+ Masuk · − Keluar · ⇄ Pindah`.
  2. **`Catat`**: input cepat Rupiah:
     - Pemilih jenis 3 segmen (`Masuk | Keluar | Pindah`).
     - Kolom nominal besar dengan **pemisah titik ribuan live** (`1.500.000`), tombol cepat **`000`**, dan **mode kalkulator inline** (`50000*8+20000*12` langsung menampilkan hasil integer sebelum simpan).
     - Kolom keterangan dengan **saran otomatis dari riwayat transaksi masjid** (1 ketuk mengisi Kategori + Dana + Akun; nol AI).
     - Penanda peringatan otomatis bila sumber transfer adalah *Dana Terikat*.
     - Dock aksi bawah: **`Simpan`** (primer) + **`Simpan & catat lagi`** (sekunder, tetap di layar Catat untuk input nota beruntun).
  3. **`Laporan`**: switcher 3 mode (**Pekan Jumat** dengan preset `Sabtu–Jumat` atau `Jumat–Kamis` · **Per Kategori** dengan subtotal & grafik SVG ringkas · **Bulanan** `Bulan Ini / Lalu`), dengan dock aksi bawah **`Poster WA (PNG)`**, **`Salin Teks`** (termasuk opsi gabung Jadwal Khatib pekan ini), serta menu **`Cetak A4 / CSV / Kuitansi`**.
  4. **`Masjid`**: hub bergaya Todoist *Browse* (kartu grup putih rapi):
     - *Target Dana Program* (Modul A)
     - *Jadwal Khatib, Kajian & Pengumuman* (Modul B)
     - *Inventaris Aset* (Modul C)
     - *Zakat & Kurban* (Modul D)
     - *Halaman Publik & Layar TV* (salin link `/m/:slug` & `/tv/:slug`, toggle privasi publik, logo & QRIS)
     - *Tim Pengurus (Undangan WA), Master Kas, Impor CSV/v0.1.0, Ekspor JSON & Akun*

### 6.2 Generator Poster WA (PNG) & Kuitansi (100% Lokal di Browser)
- **Poster Ringkasan Kas Jumat (`1080×1350` px, rasio 4:5 siap WA/IG):** digambar di `<canvas>` browser memakai data `ReportModel` terverifikasi (nama masjid, periode Jumat, saldo awal, uang masuk, uang keluar, saldo akhir, rincian singkat per dana/kategori, dan tanggal terbit — tanpa `privateNote`/`reason`). Mendukung Web Share API (`navigator.share` dengan file gambar di HP Android) + fallback unduh PNG langsung.
- **Kuitansi Donasi (PNG & Cetak):** nomor referensi, nama masjid, tanggal, nominal rupiah + terbilang, kategori/dana, nama donatur (opsional), dan keterangan publik.

### 6.3 Halaman Publik (`/m/:slug`) & Layar TV (`/tv/:slug`)
- **`/m/:slug`:** responsif mobile-first (tanpa shell admin), menampilkan kartu saldo & laporan Jumat terbaru, grafik kategori, progress bar Target Dana, Jadwal Khatib/Kajian, Pengumuman, QRIS donasi, dan angka total Zakat/Kurban (bila diaktifkan masjid).
- **`/tv/:slug`:** tata letak lebar 16:9 kontras tinggi, jam digital besar + hitung mundur sholat berikutnya (algoritma astronomi lokal di `src/domain/prayer/` dengan metode Kemenag RI + koreksi menit per masjid), rotasi slide otomatis, panel QRIS tetap, auto-refresh API tiap 5 menit, dan penyimpanan snapshot terakhir di `IndexedDB`/`Cache` TV agar tetap hidup walau Wi-Fi putus sementara.

---

## 7. Penanganan Error, Sinyal Lemah & Konflik

1. **Anti gagal diam-diam:** Setiap aksi simpan menampilkan label sibuk (*Menyimpan…*). Kegagalan jaringan/5xx tidak pernah mengosongkan formulir dan menawarkan tombol *Coba lagi* dengan `commandId` yang sama (dijamin idempoten di server).
2. **Konflik multi-pengurus (`409 STALE_REVISION`):** Mutasi kas menyertakan `expectedRevision`. Jika pengurus lain sudah mengubah kas lebih dulu, server menolak dengan revisi terbaru; UI menampilkan banner konflik dengan tombol *Muat ulang data terbaru* sambil menjaga teks input pengguna.
3. **Sinyal lemah (PWA):** Service worker men-cache shell aplikasi dan respons baca terakhir untuk navigasi/peninjauan saat sinyal turun; aksi tulis selalu mensyaratkan konfirmasi server (tidak ada auto-merge diam-diam yang berisiko merusak saldo).
4. **Layar TV tahan putus internet:** `/tv/:slug` menyimpan payload terakhir lokal di browser TV; jika refresh 5-menitan gagal, layar tetap menampilkan jam lokal, hitung mundur waktu sholat, dan slide terakhir dengan indikator halus *"Menunggu sinyal"*.

---

## 8. Strategi Pengujian & Gerbang Rilis Per Gelombang

Setiap gelombang wajib lulus seluruh gerbang sebelum rilis:
1. `npm run typecheck` (TypeScript strict pada `domain`, `worker`, dan `client`)
2. `npm run lint` (ESLint tanpa peringatan)
3. `npm test` — meliputi:
   - **Unit Domain (`Vitest`):** seluruh invariant ledger (`money`, `transfer`, `correction`, `adjustments`, `report`, `calculator`, `targets`, `schedule`, `inventory`, `zakat`, `qurban`, `prayer-times`, `contrast`).
   - **Integrasi Worker + D1 (`Vitest` + Miniflare/Cloudflare Workers test pool):** isolasi ketat antar-masjid (uji negatif cross-tenant read/write), matriks RBAC 4 peran, keamanan endpoint publik (uji negatif zero leak `privateNote`, `reason`, `muzaki`, `mustahik`), idempotensi `commandId`, konflik `revision`, rate limit login, dan migrasi impor JSON `v0.1.0`.
4. `npm run build` (build SPA + bundle Worker)
5. `npm run test:e2e` (`Playwright` Windows Chrome terhadap Worker + D1 lokal): alur penuh per gelombang, cek 0 overflow pada `360px` & zoom 200%, target sentuh `>=44px`, dan uji offline fallback `/tv/:slug`.

---

## 9. Dekomposisi Implementasi (3 Gelombang Terpisah)

Setiap gelombang akan mendapat rencana implementasi (`writing-plans`) dan rilis terverifikasi sendiri:
- **Gelombang 1 (Pondasi Cloud + Modul A — Kas Plus & Publik):** Migrasi tooling ke Cloudflare Workers + D1, Auth/RBAC/Undangan WA, Profil Masjid & Logo/QRIS, Kas Plus (input cepat Rupiah, kalkulator inline, saran riwayat, Simpan & catat lagi, grup per hari + ikon kategori + pencarian), Laporan 3 mode, Poster WA (PNG) & Kuitansi, Target Dana, Impor CSV (preset bank) & Impor JSON `v0.1.0`, Ekspor JSON, dan Halaman Publik `/m/:slug`.
- **Gelombang 2 (Modul B + Modul C):** Jadwal Khatib/Imam/Muazin Jumat, Kajian Rutin, Pengumuman Masjid, Salin Pengumuman Jumat Gabungan (Kas + Khatib), integrasi ke Halaman Publik, serta Inventaris Aset + riwayat + cetak Daftar Serah Terima.
- **Gelombang 3 (Modul D + Modul E):** Modul Zakat (uang + beras, 8 asnaf, distribusi, privasi ketat) & Kurban (hewan, peserta, distribusi), plus Mode Layar TV `/tv/:slug` 16:9 (jadwal sholat lokal Kemenag + auto-slide + QRIS + tahan sinyal putus) dan dukungan tema gelap (Dark Mode) yang lulus WCAG AA.
