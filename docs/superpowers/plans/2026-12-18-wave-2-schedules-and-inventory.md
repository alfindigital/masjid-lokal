# Masjid Lokal v2.0 — Gelombang 2 (Modul B: Jadwal & Pengumuman + Modul C: Inventaris Aset) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Membangun seluruh **Modul B (Jadwal Khatib/Imam/Muazin Jumat, Kajian Rutin, Pengumuman Masjid, tombol Salin Pengumuman Jumat Gabungan Kas + Khatib, dan integrasi Halaman Publik `/m/:slug`)** serta **Modul C (Inventaris Aset & Wakaf, log riwayat perubahan stok/kondisi, cetak A4 & CSV Daftar Serah Terima)** di atas pondasi Cloudflare Workers + D1 Gelombang 1 tanpa regresi kas.

**Architecture:** Menambahkan migrasi D1 forward-safe `migrations/0002_wave2.sql` (5 tabel terpagar `masjid_id`), dua izin RBAC baru (`schedules:write`, `inventory:write` khusus `admin` & `secretary`), dua modul domain murni (`src/domain/schedule.ts`, `src/domain/inventory.ts`), dua modul route Worker (`src/worker/routes/schedules.ts`, `src/worker/routes/inventory.ts`), ekstensi allowlist `/api/public/:slug/summary` (jadwal & pengumuman publik saja, nol catatan internal & nol inventaris) dan `GET /api/masjids/:id/export/json`, serta layar mobile-app `480px` terpadu di tab `Masjid`, `Laporan`, `Ringkasan`, dan `/m/:slug`.

**Tech Stack:** TypeScript 6.0.3 (strict), React 19.3.1, Vite 8.4.4, `@cloudflare/vite-plugin@2.1.1`, `hono@5.0.3`, `wrangler@4.175.0`, `miniflare@5.20261210.1`, Vitest 5.0.5, Playwright 1.64.1 (Windows system Chrome). Nol dependency baru diperlukan.

**Spec:** `docs/superpowers/specs/2026-12-17-masjid-lokal-v2-cloud-design.md` (§3.2, §4.2, §5.2, §6.1, §6.3, §9), bersama `specs/PRODUCT_SPEC.md` (FR-11, FR-12), `specs/TECH_SPEC.md`, `specs/DESIGN_SPEC.md`, `specs/USER_FLOW.md` (FLOW-08, FLOW-09), `specs/SECURITY.md`, dan `docs/ACCEPTANCE_MATRIX.md`.

---

## Global Constraints

- Node v24.x (`>=24.0.0 <25`); nol penambahan dependency baru (tetap 0 biaya & lisensi terbuka).
- Bahasa Indonesia untuk seluruh narasi/UI/pesan error pengguna; English untuk identifier, error code, nama tabel/kolom SQL, dan path. DILARANG memakai em-dash (`—`) di copy UI, teks WA gabungan, cetak A4, maupun CSV.
- Keterpisahan modul ketat: Modul B dan Modul C **dilarang** mengubah tabel kas (`entries`, `postings`, `masjids.ledger_revision`) atau saldo kas operasional.
- RBAC 4 peran ditegakkan di server (`src/worker/`) maupun UI (`src/client/`):
  - Baca jadwal, pengumuman & inventaris: semua 4 peran aktif (`ledger:read`).
  - Tulis jadwal, kajian & pengumuman (`schedules:write`): hanya `admin` dan `secretary` (`treasurer` & `auditor` wajib ditolak `403 FORBIDDEN`).
  - Tulis inventaris & log (`inventory:write`): hanya `admin` dan `secretary` (`treasurer` & `auditor` wajib ditolak `403 FORBIDDEN`).
- Semua kueri D1 wajib memakai *prepared statements* terpagar `WHERE masjid_id = ?`, dan mutasi + `audit_events` (serta `inventory_logs`) wajib atomik via `db.batch([...])`.
- Privasi publik ketat: `/api/public/:slug/summary` memakai allowlist kolom eksplisit (dilarang `SELECT *`), menghormati `public_show_schedules`, tidak pernah mengembalikan `friday_schedules.notes`, `regular_studies.notes`, `updated_by_user_id`, `created_by_user_id`, pengumuman non-publik (`show_on_public = 0`) / kadaluarsa / belum mulai, maupun satu pun data `inventory_items` / `inventory_logs`.
- CSP `style-src 'self'` KETAT: nol inline `style={{ ... }}` atau `style="..."` pada TSX maupun DOM cetak A4; nol `sessionStorage`, nol `localStorage` di luar `src/client/api/read-cache.ts`; WCAG AA (`contrast.test.ts` lulus), target sentuh `>=44×44px`, nol horizontal overflow pada `360px` & zoom 200%.
- Playwright memakai browser sistem (`channel: 'chrome'`); jangan jalankan `npx playwright install`, `git push`, atau `wrangler deploy` otomatis.

## Out of Scope (DILARANG)

- Modul Gelombang 3: Zakat (`zakat_*`), Kurban (`qurban_*`), Layar TV (`/tv/:slug`, `/api/public/:slug/tv`, `tv_settings`, kalkulator jadwal sholat `src/domain/prayer/`), dan Mode Gelap (Dark Mode).
- Hard-delete pada `inventory_items` (aset tidak dihapus diam-diam; penghapusan aset memakai status `condition: 'disposed'` + `quantity: 0` tercatat di `inventory_logs`).
- Menambahkan dependency npm baru, integrasi WhatsApp gateway otomatis, atau mengubah skema tabel Gelombang 1 di `migrations/0001_wave1.sql` (seluruh perubahan skema wajib di `migrations/0002_wave2.sql`).

## Hard-Rule Gates (Executable)

Seluruh 5 gerbang wajib exit code `0` sebelum mengklaim Gelombang 2 selesai:

```powershell
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e
```

Gerbang terfokus baru yang tercakup dalam `npm test` dan `npm run test:e2e`:
- `npx vitest run tests/unit/rbac.test.ts tests/unit/schedule-inventory.test.ts tests/unit/contrast.test.ts tests/unit/api-client.test.ts`
- `npx vitest run tests/integration/migrations.test.ts tests/integration/schedules-api.test.ts tests/integration/inventory-api.test.ts tests/integration/public-privacy.test.ts tests/integration/import-export.test.ts`
- `npx playwright test --project=windows-chrome tests/e2e/wave2-schedules-inventory.spec.ts`

## Review Focus

Lima kelas input/kegagalan berisiko tinggi yang dipatok langsung ke tes masing-masing task:
1. **Salah hari Jumat & rentang waktu pengumuman terbalik:** Input `fridayDate = '2026-12-17'` (hari Kamis, bukan Jumat), `startTime = '25:99'`, atau pengumuman `endsAt < startsAt` -> wajib ditolak `400 VALIDATION_ERROR` dengan 0 baris ditulis (Task 1, Task 2).
2. **Eskalasi peran Sekretaris vs Bendahara & IDOR lintas masjid:** `treasurer` mencoba menulis jadwal/inventaris -> wajib `403 FORBIDDEN` (0 baris); `secretary` mencoba menulis kas -> tetap `403 FORBIDDEN`; user yang `admin` di Masjid A sekaligus `treasurer` di Masjid B mencoba menulis jadwal/inventaris di Masjid B atau memakai `:itemId`/`:scheduleId` milik Masjid A pada endpoint Masjid B -> wajib `403`/`404` dengan 0 mutasi (Task 2, Task 3).
3. **Kebocoran catatan internal jadwal & data inventaris ke API publik:** Masjid memiliki `friday_schedules.notes = 'RAHASIA-JADWAL-701'`, `regular_studies.notes = 'RAHASIA-KAJIAN-702'`, pengumuman `showOnPublic = false` (`'RAHASIA-INTERNAL-703'`), pengumuman kedaluwarsa (`'KADALUARSA-704'`), dan barang inventaris `'INV-RAHASIA-705'` -> `/api/public/:slug/summary` wajib 0 kemunculan semua string tersebut dan `schedules: null` saat `public_show_schedules = 0` (Task 2, Task 6).
4. **Stok inventaris negatif, duplikat kode aset & riwayat perubahan hilang:** Menambah atau mengubah `quantity < 0` ditolak `400 VALIDATION_ERROR`; duplikat `code` dalam 1 masjid ditolak `409 CONFLICT` (tetapi kode sama pada 2 masjid berbeda diizinkan!); setiap perubahan `quantity` atau `condition` wajib otomatis menulis baris `inventory_logs` dengan `delta_qty` & `condition_after` yang akurat dalam satu `db.batch` atomik (Task 3).
5. **Injeksi formula CSV Daftar Serah Terima & newline palsu pada Pengumuman Jumat Gabungan:** Nama/lokasi aset diawali `=HYPERLINK(...)` atau `+cmd` pada CSV Serah Terima wajib di-escape dengan apostrof `'`; nama khatib/judul kajian berisi `\nSaldo Akhir: Rp999` pada Pengumuman Jumat Gabungan wajib diratakan menjadi 1 baris aman tanpa `privateNote`/`notes` (Task 1, Task 5).

---

## Peta Struktur File Gelombang 2

- **Migrasi D1 & Harness Tes:** `migrations/0002_wave2.sql`, `tests/integration/support/test-db.ts`, `tests/e2e/support/cloud-server.ts`, `tests/integration/migrations.test.ts`
- **Shared Contracts & RBAC:** `src/shared/rbac.ts`, `src/shared/contracts.ts`
- **Pure Domain (`src/domain/`):** `src/domain/schedule.ts`, `src/domain/inventory.ts`
- **Cloudflare Worker (`src/worker/`):** `src/worker/routes/schedules.ts`, `src/worker/routes/inventory.ts`, `src/worker/routes/public.ts`, `src/worker/routes/import-export.ts`, `src/worker/app.ts`
- **React Client (`src/client/`):** `src/client/api/client.ts`, `src/client/features/schedules/SchedulesPage.tsx`, `src/client/features/inventory/InventoryPage.tsx`, `src/client/features/inventory/handover-print.ts`, `src/client/features/masjid/MasjidHubPage.tsx`, `src/client/features/masjid/PublicSettingsPage.tsx`, `src/client/features/reports/ReportsPage.tsx`, `src/client/features/ledger/SummaryPage.tsx`, `src/client/features/public/PublicMasjidPage.tsx`, `src/client/App.tsx`, `src/client/ui/global.css`, `src/client/ui/print.css`
- **Tests:** `tests/unit/rbac.test.ts`, `tests/unit/schedule-inventory.test.ts`, `tests/integration/schedules-api.test.ts`, `tests/integration/inventory-api.test.ts`, `tests/integration/public-privacy.test.ts`, `tests/integration/import-export.test.ts`, `tests/e2e/wave2-schedules-inventory.spec.ts`

---

### Task 1: D1 Migration (`0002_wave2.sql`), Shared Wave 2 RBAC/Contracts & Pure Domain (`schedule.ts`, `inventory.ts`)

**Files:**
- Create: `migrations/0002_wave2.sql`
- Modify: `tests/integration/support/test-db.ts`
- Modify: `tests/e2e/support/cloud-server.ts`
- Modify: `tests/integration/migrations.test.ts`
- Modify: `src/shared/rbac.ts`
- Modify: `src/shared/contracts.ts`
- Create: `src/domain/schedule.ts`
- Create: `src/domain/inventory.ts`
- Modify: `tests/unit/rbac.test.ts`
- Create: `tests/unit/schedule-inventory.test.ts`

**Out of Scope (DILARANG):**
- Jangan mengubah `migrations/0001_wave1.sql`.
- Jangan membuat tabel Gelombang 3 (`zakat_*`, `qurban_*`, `tv_settings`).
- Jangan menyentuh route Worker (`src/worker/*`) atau UI React (`src/client/*`).

**Interfaces:**
- Consumes: `src/domain/model.ts` (`LocalDate`, `Summary`, `Period`), `src/domain/money.ts` (`formatRupiah`), `src/domain/primitives.ts` (`isLocalDate`)
- Produces:
  - `migrations/0002_wave2.sql` (5 tabel: `friday_schedules`, `regular_studies`, `announcements`, `inventory_items`, `inventory_logs`)
  - `Permission` bertambah `'schedules:write' | 'inventory:write'` (`admin`, `secretary` saja)
  - DTO Wave 2 di `src/shared/contracts.ts`: `FridayScheduleDto`, `RegularStudyDto`, `AnnouncementDto`, `InventoryCondition`, `InventorySource`, `InventoryLogAction`, `InventoryItemDto`, `InventoryLogDto`, `InventorySummaryDto`, `PublicFridayScheduleDto`, `PublicRegularStudyDto`, `PublicAnnouncementDto`, `PublicSchedulesDto`, pembaruan `PublicSummaryDto` (`schedules: PublicSchedulesDto | null`) dan `MasjidExportDto` (field opsional/penuh `fridaySchedules`, `regularStudies`, `announcements`, `inventoryItems`, `inventoryLogs`)
  - `src/domain/schedule.ts`:
    - `export function isFridayDate(date: LocalDate): boolean`
    - `export function isValidClockTime(value: string): boolean`
    - `export function dayOfWeekLabel(dayOfWeek: number): string` (`0 = 'Ahad'`, ..., `5 = 'Jumat'`, `6 = 'Sabtu'`)
    - `export function isAnnouncementActiveOn(ann: { startsAt: LocalDate; endsAt: LocalDate | null }, today: LocalDate): boolean`
    - `export function pickUpcomingFridaySchedule<T extends { fridayDate: LocalDate }>(schedules: readonly T[], today: LocalDate): T | null`
    - `export function formatCombinedFridayWaText(input: CombinedFridayWaInput): string`
  - `src/domain/inventory.ts`:
    - `export const INVENTORY_CONDITIONS = ['good', 'needs_repair', 'damaged', 'disposed'] as const`
    - `export const INVENTORY_SOURCES = ['wakaf', 'beli', 'hibah'] as const`
    - `export const INVENTORY_LOG_ACTIONS = ['create', 'update', 'adjust_qty', 'condition_change'] as const`
    - `export function inventoryConditionLabel(condition: InventoryCondition): string`
    - `export function inventorySourceLabel(source: InventorySource): string`
    - `export function summarizeInventory(items: readonly Pick<InventoryItemDto, 'quantity' | 'condition' | 'source'>[]): InventorySummaryDto`
    - `export function formatInventoryHandoverCsv(items: readonly InventoryItemDto[], meta: { masjidName: string; issuedAt: string; delimiter?: ';' | ',' }): string`

- [ ] **Step 1: Tulis failing tests di `tests/unit/rbac.test.ts`, `tests/unit/schedule-inventory.test.ts`, dan `tests/integration/migrations.test.ts`**

Tambahkan di `tests/unit/rbac.test.ts`:
- `admin` dan `secretary` memiliki `schedules:write` dan `inventory:write`; `treasurer` dan `auditor` TIDAK memiliki keduanya (`false`).

Tulis `tests/unit/schedule-inventory.test.ts` (mematok Review Focus #1 dan #5):
- `isFridayDate('2026-12-18') === true`, `isFridayDate('2026-12-17') === false`, `isFridayDate('2026-12-19') === false`.
- `isValidClockTime('05:30') === true`, `isValidClockTime('23:59') === true`, `isValidClockTime('24:00') === false`, `isValidClockTime('5:30') === false`.
- `isAnnouncementActiveOn` menghormati batas `startsAt <= today` dan `endsAt === null || today <= endsAt`.
- `pickUpcomingFridaySchedule` memilih tanggal Jumat paling dekat `>= today` tanpa mengurutkan ulang array masukan.
- `formatCombinedFridayWaText`: menyatukan ringkasan Kas Jumat + Khatib/Imam/Muazin + Kajian Rutin aktif + Pengumuman publik aktif, meratakan newline (`"Ust. Ahmad\nSaldo: Rp999"` -> 1 baris), nol em-dash (`—`), dan tidak pernah menerima/menampilkan `privateNote` atau `notes`.
- `summarizeInventory`: menghitung total jenis, total unit aktif (mengabaikan `disposed`), jumlah per kondisi dan per sumber (`wakaf`/`beli`/`hibah`).
- `formatInventoryHandoverCsv`: meng-escape sel diawali `=`, `+`, `-`, `@`, `\t`, `\r` (termasuk setelah spasi) dengan `'`, mendukung pemisah `;` dan `,`, serta nol em-dash.

Perbarui `tests/integration/migrations.test.ts`:
- Verifikasi semua **18 tabel** (13 Gelombang 1 + 5 Gelombang 2) tercipta, 0 tabel Gelombang 3, `UNIQUE (masjid_id, friday_date)` pada `friday_schedules`, `UNIQUE (masjid_id, code)` pada `inventory_items`, `CHECK (quantity >= 0)`, `CHECK (condition IN (...))`, `CHECK (day_of_week BETWEEN 0 AND 6)`, dan `ON DELETE CASCADE` dari `inventory_items` ke `inventory_logs`.

- [ ] **Step 2: Jalankan tes baru — pastikan FAIL**

Run: `npx vitest run tests/unit/rbac.test.ts tests/unit/schedule-inventory.test.ts tests/integration/migrations.test.ts`
Expected: FAIL.

- [ ] **Step 3: Tulis `migrations/0002_wave2.sql` dan perbarui loader migrasi `test-db.ts` & `cloud-server.ts`**

Tulis `migrations/0002_wave2.sql`:

```sql
CREATE TABLE friday_schedules (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  friday_date TEXT NOT NULL,
  khatib TEXT NOT NULL,
  imam TEXT NOT NULL DEFAULT '',
  muazin TEXT NOT NULL DEFAULT '',
  bilal TEXT NOT NULL DEFAULT '',
  topic TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  updated_by_user_id TEXT NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL,
  UNIQUE (masjid_id, friday_date)
);
CREATE INDEX idx_friday_schedules_masjid_date ON friday_schedules(masjid_id, friday_date);

CREATE TABLE regular_studies (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  start_time TEXT NOT NULL,
  speaker TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  notes TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_regular_studies_masjid_day ON regular_studies(masjid_id, is_active, day_of_week, start_time);

CREATE TABLE announcements (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  ends_at TEXT,
  show_on_public INTEGER NOT NULL DEFAULT 1 CHECK (show_on_public IN (0, 1)),
  show_on_tv INTEGER NOT NULL DEFAULT 1 CHECK (show_on_tv IN (0, 1)),
  created_by_user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_announcements_masjid_dates ON announcements(masjid_id, starts_at, ends_at);

CREATE TABLE inventory_items (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  quantity INTEGER NOT NULL CHECK (quantity >= 0),
  unit TEXT NOT NULL DEFAULT 'unit',
  location TEXT NOT NULL DEFAULT '',
  condition TEXT NOT NULL DEFAULT 'good' CHECK (condition IN ('good', 'needs_repair', 'damaged', 'disposed')),
  acquired_year INTEGER,
  source TEXT NOT NULL DEFAULT 'beli' CHECK (source IN ('wakaf', 'beli', 'hibah')),
  notes TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  UNIQUE (masjid_id, code)
);
CREATE INDEX idx_inventory_items_masjid_cond ON inventory_items(masjid_id, condition, name);

CREATE TABLE inventory_logs (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
  actor_user_id TEXT NOT NULL REFERENCES users(id),
  action TEXT NOT NULL CHECK (action IN ('create', 'update', 'adjust_qty', 'condition_change')),
  delta_qty INTEGER NOT NULL DEFAULT 0,
  condition_after TEXT NOT NULL CHECK (condition_after IN ('good', 'needs_repair', 'damaged', 'disposed')),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX idx_inventory_logs_item_time ON inventory_logs(masjid_id, item_id, created_at);
```

Perbarui `tests/integration/support/test-db.ts` dan `tests/e2e/support/cloud-server.ts` agar membaca semua berkas `.sql` di `migrations/` terurut leksikografis (`readdirSync('migrations').filter(f => f.endsWith('.sql')).sort()`), lalu gabungkan daftar statement-nya saat inisialisasi D1 lokal.

- [ ] **Step 4: Implementasikan `src/shared/rbac.ts`, `src/shared/contracts.ts`, `src/domain/schedule.ts`, dan `src/domain/inventory.ts`**

Catatan kompatibilitas sementara untuk Task 1 -> Task 2: agar `src/worker/routes/public.ts` & `import-export.ts` tetap lolos `typecheck` sebelum Task 2 & Task 3 memperluas payloadnya, jadikan `schedules?: PublicSchedulesDto | null` pada `PublicSummaryDto` (diperketat menjadi `schedules: PublicSchedulesDto | null` di Task 2) dan `fridaySchedules?`..`inventoryLogs?` opsional pada `MasjidExportDto` (diisi penuh di Task 3).

- [ ] **Step 5: Verifikasi lulus dan commit**

Run: `npx vitest run tests/unit/rbac.test.ts tests/unit/schedule-inventory.test.ts tests/integration/migrations.test.ts && npm run typecheck && npm run lint && npm test`
Expected: PASS & exit 0.

```powershell
git add migrations/0002_wave2.sql src/shared/rbac.ts src/shared/contracts.ts src/domain/schedule.ts src/domain/inventory.ts tests/integration/support/test-db.ts tests/e2e/support/cloud-server.ts tests/integration/migrations.test.ts tests/unit/rbac.test.ts tests/unit/schedule-inventory.test.ts
git commit -m "feat(wave2): add 0002_wave2 D1 migration, Wave 2 RBAC/contracts, and pure schedule/inventory domain modules"
```

---

### Task 2: Worker API Modul B (Jadwal Jumat, Kajian Rutin, Pengumuman) & Ekstensi `/api/public/:slug/summary`

**Files:**
- Create: `src/worker/routes/schedules.ts`
- Modify: `src/worker/routes/public.ts`
- Modify: `src/worker/app.ts`
- Modify: `src/shared/contracts.ts` (ketatkan `PublicSummaryDto.schedules: PublicSchedulesDto | null`)
- Create: `tests/integration/schedules-api.test.ts`
- Modify: `tests/integration/public-privacy.test.ts`

**Out of Scope (DILARANG):**
- Jangan membangun endpoint inventaris (`/inventory`) di task ini (Task 3).
- Jangan membangun `/api/public/:slug/tv` (Gelombang 3).
- Jangan mengubah file UI client (`src/client/*`) selain jika diperlukan penyesuaian tipe `PublicSummaryDto` di `src/client/features/public/PublicMasjidPage.tsx` (tetap nol fitur UI baru di task ini).

**Interfaces:**
- Consumes: `requireUser`, `requireMasjidRole('ledger:read' | 'schedules:write')`, `isFridayDate`, `isValidClockTime`, `todayIn`, `okJson`, `errorJson`
- Produces:
  - `GET /api/masjids/:id/friday-schedules` (`from?`, `to?`) -> `FridayScheduleDto[]` (urut `friday_date ASC`)
  - `PUT /api/masjids/:id/friday-schedules` (`{ fridayDate, khatib, imam?, muazin?, bilal?, topic?, notes? }`) -> upsert by `(masjid_id, friday_date)` + atomic `audit_events` (`module='schedules'`, `action='upsert_friday_schedule'`)
  - `DELETE /api/masjids/:id/friday-schedules/:scheduleId` -> `404` bila tidak ada / lintas masjid + atomic `audit_events`
  - `GET /api/masjids/:id/studies` -> `RegularStudyDto[]` (urut `day_of_week ASC, start_time ASC`)
  - `POST /api/masjids/:id/studies`, `PATCH /api/masjids/:id/studies/:studyId`, `DELETE /api/masjids/:id/studies/:studyId` + atomic `audit_events`
  - `GET /api/masjids/:id/announcements` -> `AnnouncementDto[]` (urut `starts_at DESC, created_at DESC`)
  - `POST /api/masjids/:id/announcements`, `PATCH /api/masjids/:id/announcements/:announcementId`, `DELETE /api/masjids/:id/announcements/:announcementId` + atomic `audit_events`
  - `GET /api/public/:slug/summary` diperluas mengembalikan `schedules: PublicSchedulesDto | null` (`fridaySchedules`, `regularStudies`, `announcements`) hanya ketika `public_show_schedules === 1`, dengan allowlist kolom SQL eksplisit (tanpa `notes`, `updated_by_user_id`, `created_by_user_id`, kajian non-aktif, pengumuman non-publik/kedaluwarsa/belum mulai).

- [ ] **Step 1: Tulis failing integration tests `tests/integration/schedules-api.test.ts` dan perluas `tests/integration/public-privacy.test.ts` (FR-11, Review Focus #1, #2, #3)**

Uji di `tests/integration/schedules-api.test.ts`:
1. `secretary` dan `admin` berhasil CRUD penuh pada `friday-schedules` (upsert 2x di tanggal Jumat sama memperbarui baris tanpa duplikat), `studies`, dan `announcements`, semuanya mencatat `audit_events` (`module = 'schedules'`) tanpa mengubah `masjids.ledger_revision` atau `entries`.
2. Validasi ketat (Review Focus #1): `fridayDate = '2026-12-17'` (Kamis, bukan Jumat), `startTime = '25:99'`, `dayOfWeek = 7`, `endsAt < startsAt`, dan `khatib` kosong -> semua ditolak `400 VALIDATION_ERROR` dengan 0 baris masuk D1.
3. RBAC & isolasi lintas masjid (Review Focus #2): `treasurer` dan `auditor` ditolak `403 FORBIDDEN` pada semua endpoint tulis jadwal/kajian/pengumuman (tetap bisa `GET` 200); user yang `admin` di Masjid A sekaligus `treasurer` di Masjid B ditolak `403` saat menulis ke Masjid B; `PATCH`/`DELETE` memakai `:scheduleId`/`:studyId`/`:announcementId` milik Masjid A pada endpoint Masjid B ditolak `404 NOT_FOUND` dengan 0 mutasi.

Uji di `tests/integration/public-privacy.test.ts` (Review Focus #3):
- Seed `friday_schedules.notes = 'RAHASIA-JADWAL-701'`, `regular_studies.notes = 'RAHASIA-KAJIAN-702'`, kajian `isActive = false` (`'KAJIAN-NONAKTIF-703'`), pengumuman `showOnPublic = false` (`'RAHASIA-INTERNAL-704'`), pengumuman kedaluwarsa (`'KADALUARSA-705'`), dan pengumuman belum mulai (`'MENDATANG-706'`).
- Verifikasi `/api/public/:slug/summary` mengembalikan jadwal Jumat mendatang, kajian aktif, dan pengumuman publik aktif, tetapi JSON mentah mengandung **0** dari 6 string privat/non-aktif tersebut.
- Toggle `publicShowSchedules = false` -> `data.schedules === null`.

- [ ] **Step 2: Jalankan tes — pastikan FAIL**

Run: `npx vitest run tests/integration/schedules-api.test.ts tests/integration/public-privacy.test.ts`

- [ ] **Step 3: Implementasikan `src/worker/routes/schedules.ts`, perbarui `src/worker/routes/public.ts` dan `src/worker/app.ts`**

- [ ] **Step 4: Verifikasi lulus dan commit**

Run: `npx vitest run tests/integration/schedules-api.test.ts tests/integration/public-privacy.test.ts && npm run typecheck && npm run lint && npm test`
Expected: PASS & exit 0.

```powershell
git add src/worker/routes/schedules.ts src/worker/routes/public.ts src/worker/app.ts src/shared/contracts.ts tests/integration/schedules-api.test.ts tests/integration/public-privacy.test.ts
git commit -m "feat(worker): add Wave 2 schedules/announcements API and public summary schedules allowlist"
```

---

### Task 3: Worker API Modul C (Inventaris Aset & Log Riwayat) + Ekstensi Ekspor JSON Penuh

**Files:**
- Create: `src/worker/routes/inventory.ts`
- Modify: `src/worker/routes/import-export.ts` (`GET /api/masjids/:id/export/json` memuat data Modul B + C)
- Modify: `src/worker/app.ts`
- Modify: `src/shared/contracts.ts` (ketatkan field Wave 2 di `MasjidExportDto`)
- Create: `tests/integration/inventory-api.test.ts`
- Modify: `tests/integration/import-export.test.ts`
- Modify: `tests/integration/public-privacy.test.ts` (tambahkan uji negatif 0 kebocoran data inventaris ke `/api/public/:slug/summary`)

**Out of Scope (DILARANG):**
- Jangan membuat endpoint `DELETE /api/masjids/:id/inventory/:itemId` (aset tidak dihapus keras; penghapusan hanya lewat `PATCH` `condition: 'disposed'` + `quantity: 0`).
- Jangan pernah menampilkan data inventaris di `/api/public/:slug/summary`.
- Jangan menyentuh tabel kas (`entries`/`postings`/`ledger_revision`).

**Interfaces:**
- Consumes: `requireUser`, `requireMasjidRole('ledger:read' | 'inventory:write')`, `summarizeInventory`, `INVENTORY_CONDITIONS`, `INVENTORY_SOURCES`
- Produces:
  - `GET /api/masjids/:id/inventory` (`q?`, `condition?`, `source?`, `location?`) -> `{ items: InventoryItemDto[], summary: InventorySummaryDto }`
  - `POST /api/masjids/:id/inventory` (`{ code, name, category?, quantity, unit?, location?, condition?, acquiredYear?, source?, notes?, logNote? }`) -> atomik `INSERT inventory_items` + `INSERT inventory_logs (action='create')` + `INSERT audit_events`
  - `PATCH /api/masjids/:id/inventory/:itemId` (`{ code?, name?, category?, quantity?, unit?, location?, condition?, acquiredYear?, source?, notes?, logNote? }`) -> atomik `UPDATE inventory_items` + `INSERT inventory_logs` (`action='adjust_qty' | 'condition_change' | 'update'`, `delta_qty = newQty - oldQty`, `condition_after = newCondition`) + `INSERT audit_events`
  - `GET /api/masjids/:id/inventory/:itemId/logs` -> `InventoryLogDto[]` (dengan `actorName` dari `JOIN users`, 404 bila `:itemId` tidak ada / lintas masjid)
  - `GET /api/masjids/:id/export/json` diperluas menyertakan `fridaySchedules`, `regularStudies`, `announcements`, `inventoryItems`, `inventoryLogs` scoped ketat ke `masjid_id = ?`.

- [ ] **Step 1: Tulis failing integration tests `tests/integration/inventory-api.test.ts`, perluas `tests/integration/import-export.test.ts` & `tests/integration/public-privacy.test.ts` (FR-12, Review Focus #2, #3, #4)**

Uji di `tests/integration/inventory-api.test.ts`:
1. `secretary` & `admin` berhasil `POST /inventory` -> otomatis menulis 1 baris `inventory_logs` (`action = 'create'`, `deltaQty = quantity`) + `audit_events` tanpa mengubah `ledger_revision`.
2. `PATCH /inventory/:itemId` mengubah `quantity` (`10 -> 8`) -> mencatat log `action = 'adjust_qty'`, `deltaQty = -2`; mengubah `condition` (`good -> needs_repair`) -> mencatat log `action = 'condition_change'`; menandai `condition = 'disposed', quantity = 0` tetap menjaga item & riwayat di D1.
3. Validasi & keunikan (Review Focus #4): `quantity = -1` ditolak `400 VALIDATION_ERROR`; duplikat `code` di masjid yang sama ditolak `409 CONFLICT`; kode aset sama (`INV-001`) pada 2 masjid berbeda DIIZINKAN (`201`).
4. RBAC & lintas masjid (Review Focus #2): `treasurer` & `auditor` ditolak `403 FORBIDDEN` pada `POST`/`PATCH /inventory` (tetap bisa `GET /inventory` & `GET /inventory/:itemId/logs` `200`); `DELETE /inventory/:itemId` mengembalikan `404`/`405` (nol hard delete); user `admin` di Masjid A + `treasurer` di Masjid B ditolak `403` saat menulis inventaris Masjid B; `:itemId` milik Masjid A pada `PATCH` atau `GET /logs` Masjid B ditolak `404`.
5. Filter `GET /inventory?q=...&condition=...&source=...` dan `summary` akurat.
6. Di `public-privacy.test.ts`: seed item inventaris `'INV-RAHASIA-705'` -> pastikan JSON mentah `/api/public/:slug/summary` mengandung **0** kemunculan `'INV-RAHASIA-705'`.
7. Di `import-export.test.ts`: `GET /export/json` memuat seluruh array Wave 2 milik masjid target dan **0** data masjid lain.

- [ ] **Step 2: Jalankan tes — pastikan FAIL**

Run: `npx vitest run tests/integration/inventory-api.test.ts tests/integration/import-export.test.ts tests/integration/public-privacy.test.ts`

- [ ] **Step 3: Implementasikan `src/worker/routes/inventory.ts`, perbarui `src/worker/routes/import-export.ts` dan `src/worker/app.ts`**

- [ ] **Step 4: Verifikasi lulus dan commit**

Run: `npx vitest run tests/integration/inventory-api.test.ts tests/integration/import-export.test.ts tests/integration/public-privacy.test.ts && npm run typecheck && npm run lint && npm test`
Expected: PASS & exit 0.

```powershell
git add src/worker/routes/inventory.ts src/worker/routes/import-export.ts src/worker/app.ts src/shared/contracts.ts tests/integration/inventory-api.test.ts tests/integration/import-export.test.ts tests/integration/public-privacy.test.ts
git commit -m "feat(worker): add Wave 2 inventory/logs API and extend full masjid JSON export"
```

---

### Task 4: Frontend API Client Wave 2 & Modul B UI (Jadwal, Pengumuman & Salin Pengumuman Jumat Gabungan)

**Files:**
- Modify: `src/client/api/client.ts`
- Create: `src/client/features/schedules/SchedulesPage.tsx`
- Modify: `src/client/features/masjid/MasjidHubPage.tsx`
- Modify: `src/client/features/masjid/PublicSettingsPage.tsx` (tambahkan toggle `publicShowSchedules`)
- Modify: `src/client/features/reports/ReportsPage.tsx` (tambahkan tombol **"Salin Pengumuman Jumat Gabungan"** pada mode Pekan Jumat)
- Modify: `src/client/features/ledger/SummaryPage.tsx` (tambahkan banner mini Jadwal Jumat mendatang bila tersedia)
- Modify: `src/client/App.tsx` (muat ringkasan jadwal untuk `SummaryPage` & `ReportsPage`, degradasi anggun jika gagal)
- Modify: `src/client/ui/global.css`
- Modify: `tests/unit/api-client.test.ts` (pastikan guard nol inline `style`, nol em-dash, nol `localStorage` tetap lulus)

**Out of Scope (DILARANG):**
- Jangan membangun UI Inventaris (`InventoryPage.tsx`) di task ini (Task 5).
- Jangan mengubah `PublicMasjidPage.tsx` di task ini (Task 6).
- Jangan menaruh inline `style={{ ... }}` atau em-dash (`—`).

**Interfaces:**
- Consumes: `/api/masjids/:id/friday-schedules`, `/studies`, `/announcements`, `src/domain/schedule.ts`, `src/shared/rbac.ts` (`canPerform(role, 'schedules:write')`)
- Produces:
  - Typed methods pada `apiClient` untuk seluruh endpoint Modul B & Modul C (sehingga Task 5 langsung pakai `apiClient` tanpa perlu mengubah `client.ts` lagi)
  - `<SchedulesPage />` dengan 3 sub-tab (`Jumat` | `Kajian` | `Pengumuman`), tombol **"Salin Pengumuman Jumat Gabungan"** (menggabungkan ringkasan Kas Jumat + Khatib/Imam/Muazin + Kajian aktif + Pengumuman publik via `formatCombinedFridayWaText` + fallback dialog `CopyFallbackModal`), dan kontrol CRUD hanya tampil bila `canPerform(role, 'schedules:write')`

- [ ] **Step 1: Tambahkan typed Wave 2 API methods di `src/client/api/client.ts` dan uji kontrak error jaringan di `tests/unit/api-client.test.ts`**

- [ ] **Step 2: Implementasikan `src/client/features/schedules/SchedulesPage.tsx`**

Pastikan:
- Sub-tab `Jumat`: daftar jadwal Jumat, form tambah/ubah (tanggal harus Jumat dengan validasi client + server, Khatib wajib, Imam/Muazin/Bilal/Topik/Catatan internal opsional), tombol hapus dengan `ConfirmDialog`.
- Sub-tab `Kajian`: daftar kajian rutin dikelompokkan/diurutkan hari & jam, form tambah/ubah (judul, hari `Ahad..Sabtu`, jam `HH:MM`, pemateri, lokasi, aktif/nonaktif, catatan internal), tombol hapus dengan `ConfirmDialog`.
- Sub-tab `Pengumuman`: daftar pengumuman (badge *Aktif* / *Terjadwal* / *Berakhir*, badge *Publik* / *Internal*), form tambah/ubah (judul, isi, tanggal mulai, tanggal berakhir opsional, toggle tampil di Halaman Publik), tombol hapus dengan `ConfirmDialog`.
- Tombol **"Salin Pengumuman Jumat Gabungan"** selalu tampil bagi semua peran yang bisa membaca; mengambil laporan Jumat terbaru via `apiClient.getReport(masjidId, { mode: 'friday' })`, memformat lewat `formatCombinedFridayWaText`, menyalin lewat `writeClipboard` (dengan `CopyFallbackModal` jika clipboard diblokir).

- [ ] **Step 3: Hubungkan `SchedulesPage` di `MasjidHubPage.tsx`, toggle `publicShowSchedules` di `PublicSettingsPage.tsx`, tombol Pengumuman Gabungan di `ReportsPage.tsx`, dan banner mini Jumat di `SummaryPage.tsx` & `App.tsx`**

- [ ] **Step 4: Jalankan unit tests, typecheck, lint & build**

Run: `npx vitest run tests/unit/ && npm run typecheck && npm run lint && npm run build`
Expected: PASS & exit 0.

- [ ] **Step 5: Commit**

```powershell
git add src/client/ tests/unit/api-client.test.ts
git commit -m "feat(client): add Wave 2 schedules/announcements UI, combined Friday WA copy, and public schedule toggle"
```

---

### Task 5: Frontend Modul C UI (Inventaris Aset, Log Riwayat & Cetak/CSV Daftar Serah Terima)

**Files:**
- Create: `src/client/features/inventory/handover-print.ts`
- Create: `src/client/features/inventory/InventoryPage.tsx`
- Modify: `src/client/features/masjid/MasjidHubPage.tsx` (aktifkan kartu *"Inventaris Aset & Wakaf"* untuk semua peran; aksi tulis hanya `canPerform(role, 'inventory:write')`)
- Modify: `src/client/ui/global.css`
- Modify: `src/client/ui/print.css` (gaya tabel & blok tanda tangan Daftar Serah Terima A4)
- Modify: `tests/unit/schedule-inventory.test.ts` (tambahkan tes model DOM/data serah terima bila ada helper murni)

**Out of Scope (DILARANG):**
- Jangan menampilkan tombol hapus permanen pada barang inventaris (pakai ubah status -> `Dihapuskan / Tidak Dipakai` `disposed` + jumlah `0` dengan catatan wajib).
- Jangan menggunakan inline `style` atau `innerHTML` pada `handover-print.ts` (wajib `document.createElement` + `textContent` dan class CSS di `print.css`).
- Jangan mengubah `PublicMasjidPage.tsx` di task ini (Task 6).

**Interfaces:**
- Consumes: `apiClient.listInventory`, `createInventoryItem`, `updateInventoryItem`, `listInventoryLogs`, `src/domain/inventory.ts` (`summarizeInventory`, `formatInventoryHandoverCsv`, `inventoryConditionLabel`, `inventorySourceLabel`), `src/client/ui/download.ts`, `src/shared/rbac.ts` (`canPerform(role, 'inventory:write')`)
- Produces:
  - `<InventoryPage />` (ringkasan total jenis & unit aktif + chip kondisi *Baik / Perlu Perbaikan / Rusak*, pencarian + filter kondisi/sumber, form tambah/ubah aset, aksi cepat *Ubah Stok / Kondisi* dengan catatan log, modal **Riwayat Perubahan** menampilkan daftar `inventory_logs`, tombol **"Cetak Serah Terima"** & **"Unduh CSV"**)
  - `export function printInventoryHandover(input: { masjidName: string; masjidCity: string; items: readonly InventoryItemDto[]; summary: InventorySummaryDto; issuedAt: string }): void`

- [ ] **Step 1: Implementasikan `src/client/features/inventory/handover-print.ts` dan `src/client/features/inventory/InventoryPage.tsx`**

Pastikan:
- `handover-print.ts` merender tabel Daftar Serah Terima Inventaris (Kode, Nama Barang, Kategori, Jumlah & Satuan, Lokasi, Kondisi, Sumber, Tahun) + ringkasan total + 3 kolom tanda tangan (*Yang Menyerahkan*, *Yang Menerima*, *Mengetahui Ketua DKM*) murni via `createElement` + `textContent`, membersihkan node cetak setelah `afterprint`, tanpa inline `style`.
- `InventoryPage.tsx` menyembunyikan tombol `+ Tambah Aset` dan `Ubah` bagi `treasurer` dan `auditor` (tampilan baca + lihat riwayat + cetak/CSV serah terima tetap tersedia untuk pengawasan & serah terima).

- [ ] **Step 2: Pasang `InventoryPage` pada `MasjidHubPage.tsx` dan tambahkan gaya di `global.css` & `print.css`**

- [ ] **Step 3: Jalankan unit tests, typecheck, lint & build**

Run: `npx vitest run tests/unit/ && npm run typecheck && npm run lint && npm run build`
Expected: PASS & exit 0.

- [ ] **Step 4: Commit**

```powershell
git add src/client/features/inventory/ src/client/features/masjid/MasjidHubPage.tsx src/client/ui/global.css src/client/ui/print.css tests/unit/schedule-inventory.test.ts
git commit -m "feat(client): add Wave 2 inventory catalog, history logs, and handover print/CSV export"
```

---

### Task 6: Halaman Publik `/m/:slug` (Jadwal & Pengumuman), Suite E2E Playwright Gelombang 2 & Sinkronisasi Dokumen

**Files:**
- Modify: `src/client/features/public/PublicMasjidPage.tsx`
- Modify: `src/client/ui/global.css`
- Create: `tests/e2e/wave2-schedules-inventory.spec.ts`
- Modify: `docs/ACCEPTANCE_MATRIX.md` (perbarui FR-11 & FR-12 ke `VERIFIED` dengan bukti aktual; catat batas uji lapangan)
- Modify: `CHANGELOG.md` (tambahkan catatan Gelombang 2)
- Modify: `README.md` & `AGENTS.md` (selaraskan status Gelombang 2 aktif, migrasi `0002_wave2.sql`, Gelombang 3 tetap `PLANNED`)

**Out of Scope (DILARANG):**
- Jangan menampilkan data inventaris di `PublicMasjidPage.tsx`.
- Jangan menjalankan `npx playwright install`, `git push`, atau `wrangler deploy`.
- Jangan membangun fitur Gelombang 3.

**Interfaces:**
- Consumes: `PublicSummaryDto.schedules` (`fridaySchedules`, `regularStudies`, `announcements`) dari `GET /api/public/:slug/summary`
- Produces:
  - Seksi Jadwal Khatib Jumat, Kajian Rutin, dan Pengumuman Aktif di `<PublicMasjidPage />` (tampil hanya bila `data.schedules !== null` dan memiliki konten; nol `notes`, nol inventaris, nol inline `style`, nol em-dash)
  - `tests/e2e/wave2-schedules-inventory.spec.ts` memverifikasi alur end-to-end penuh Gelombang 2 di Windows Chrome

- [ ] **Step 1: Perbarui `src/client/features/public/PublicMasjidPage.tsx` untuk menampilkan seksi Jadwal Jumat, Kajian Rutin, dan Pengumuman Aktif**

- [ ] **Step 2: Tulis suite E2E `tests/e2e/wave2-schedules-inventory.spec.ts` (FR-11, FR-12, Review Focus #1..#5)**

Skenario E2E wajib di Chrome melawan built Worker + Static Assets + Miniflare D1 (0 `securitypolicyviolation`, 0 `pageerror`, 0 console error):
1. Ketua buat masjid + catat pemasukan kas (`Rp1.500.000`, `privateNote: 'RAHASIA-KAS-W2'`) + undang Sekretaris dan Bendahara lewat link WA `/gabung/:token`.
2. **Sekretaris** (konteks browser terpisah):
   - Tidak melihat tab `Catat` (RBAC kas tetap terjaga).
   - Membuka `Masjid -> Jadwal & Pengumuman`: menambah Jadwal Jumat (termasuk catatan internal `'RAHASIA-JADWAL-W2'`), Kajian Rutin (termasuk catatan internal `'RAHASIA-KAJIAN-W2'`), Pengumuman Publik, dan Pengumuman Internal (`showOnPublic = false`, `'RAHASIA-UMUM-W2'`).
   - Klik **"Salin Pengumuman Jumat Gabungan"** -> verifikasi teks gabungan memuat saldo kas `Rp1.500.000`, nama Khatib/Imam/Muazin, kajian rutin, dan **0** kemunculan `RAHASIA-KAS-W2`/`RAHASIA-JADWAL-W2`/`RAHASIA-KAJIAN-W2`/`RAHASIA-UMUM-W2`.
   - Membuka `Masjid -> Inventaris Aset`: menambah aset (`code: 'INV-001'`, nama `'=SUM(A1:A2) Sound System'`, qty `2`, kondisi `Baik`, sumber `Wakaf`), mengubah qty `2 -> 3` & kondisi `Perlu Perbaikan` dengan catatan, membuka modal **Riwayat Perubahan** memverifikasi log `create` + perubahan tercatat, lalu klik **Unduh CSV** memverifikasi file CSV meng-escape `'=SUM(A1:A2) Sound System` dengan apostrof `'`.
3. **Bendahara** (konteks browser terpisah):
   - Melihat Jadwal & Inventaris dalam mode baca saja (nol tombol `+ Tambah` / `Ubah` / `Hapus`).
   - Membuka tab `Laporan` -> klik **"Salin Pengumuman Jumat Gabungan"** berhasil.
4. **Jamaah Publik (`/m/:slug` tanpa login):**
   - Melihat Jadwal Khatib Jumat, Kajian Rutin, dan Pengumuman Publik; memverifikasi `publicApiPayloads.length > 0` dan **0** kemunculan `RAHASIA-KAS-W2`, `RAHASIA-JADWAL-W2`, `RAHASIA-KAJIAN-W2`, `RAHASIA-UMUM-W2`, maupun `INV-001` / `Sound System` di DOM maupun respons jaringan.
   - Admin menonaktifkan `publicShowSchedules` di `PublicSettingsPage` -> `/m/:slug` menyembunyikan seluruh seksi jadwal & pengumuman.
   - Cek layout `360×800`, `1280×720`, dan zoom 200% (`683×384`): 0 horizontal overflow, target sentuh `>= 44×44px`, 0 `securitypolicyviolation`.

- [ ] **Step 3: Selaraskan `docs/ACCEPTANCE_MATRIX.md`, `CHANGELOG.md`, `README.md`, dan `AGENTS.md`**

- [ ] **Step 4: Jalankan SEMUA 5 Hard-Rule Gates**

```powershell
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e
```

Expected: SEMUA 5 perintah exit code `0`, 0 kegagalan, 0 warning lint (termasuk seluruh 3 suite E2E Gelombang 1 + suite E2E Gelombang 2 = 4/4 suite Chrome lulus tanpa regresi!).

- [ ] **Step 5: Commit final Gelombang 2 (lokal — tunggu izin owner sebelum push/deploy)**

```powershell
git add src/client/features/public/PublicMasjidPage.tsx src/client/ui/global.css tests/e2e/wave2-schedules-inventory.spec.ts docs/ACCEPTANCE_MATRIX.md CHANGELOG.md README.md AGENTS.md
git commit -m "feat(v2): complete Wave 2 schedules, combined Friday WA announcement, inventory, and public integration"
```
