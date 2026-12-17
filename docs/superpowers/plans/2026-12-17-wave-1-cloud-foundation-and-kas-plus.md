# Masjid Lokal v2.0 — Gelombang 1 (Pondasi Cloud & Modul A: Kas Plus) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Membangun pondasi Platform Cloud Multi-Masjid (`Cloudflare Workers + Static Assets + D1 SQLite`) beserta seluruh **Modul A (Kas Plus, Laporan 3 Mode, Poster WA PNG, Kuitansi Donasi, Target Dana, Impor CSV/v0.1.0, Ekspor JSON, dan Halaman Publik `/m/:slug`)** dengan pengujian 3 lapis penuh (unit domain, integrasi Worker+D1, dan E2E Playwright).

**Architecture:** Satu deployment Cloudflare Worker (`src/worker/index.ts`) dengan Hono (`src/worker/app.ts`) melayani REST API `/api/*` sekaligus Static Assets SPA React 19 (`src/client/`) pada origin yang sama (nol CORS, cookie `HttpOnly` same-origin). Seluruh aturan integritas kas, kalkulator Rupiah, laporan 3 mode, target dana, dan terbilang hidup sebagai modul murni TypeScript di `src/domain/` yang dipakai bersama oleh Worker dan Frontend; setiap kueri D1 wajib terpagar `masjid_id` lewat *prepared statements*, `commandId` idempoten, dan `expectedRevision` optimistic locking.

**Tech Stack:** TypeScript 6.0.3 (strict), React 19.3.1, Vite 8.4.4, `@cloudflare/vite-plugin@2.1.1`, `hono@5.0.3`, `wrangler@4.175.0`, `@cloudflare/workers-types@5.20261216.1`, `miniflare@5.20261210.1`, `@noble/hashes@2.4.0`, `csv-parse@7.0.3`, Vitest 5.0.5, Playwright 1.64.1 (Windows system Chrome).

**Spec:** `docs/superpowers/specs/2026-12-17-masjid-lokal-v2-cloud-design.md` (bersama `specs/PRODUCT_SPEC.md`, `specs/TECH_SPEC.md`, `specs/DESIGN_SPEC.md`, `specs/USER_FLOW.md`, `specs/SECURITY.md`, `docs/ACCEPTANCE_MATRIX.md`).

---

## Global Constraints

- Node v24.x (`>=24.0.0 <25`); semua dependency dipin eksak (`--save-exact`) dengan lisensi kompatibel open-source (MIT/Apache-2.0/ISC).
- Bahasa Indonesia untuk seluruh narasi/UI/pesan error pengguna; English untuk identifier, error code, nama tabel/kolom SQL, dan path. Jangan pakai em dash (`—`) di copy UI.
- Nominal IDR wajib `integer` rupiah aman (`|amount| <= 1_000_000_000_000`), nol floating-point, transfer atomik 2 posting berjumlah nol, koreksi hanya lewat `reversal` + `replacement`, saldo awal dikoreksi lewat `adjustment`.
- Kata sandi minimal 10 karakter di-hash Web Crypto `PBKDF2-SHA256` (`>= 100_000` iterasi, salt acak 16 byte); token sesi 256-bit disimpan ter-hash SHA-256 di D1, cookie `HttpOnly; Secure; SameSite=Lax; Path=/`.
- Unggahan `logo_data_url` dan `qris_data_url`: hanya raster `image/png`, `image/jpeg`, `image/webp` tervalidasi *magic bytes* (SVG ditolak), ukuran keras `<= 100 KB` (`102_400` byte decoded). Impor CSV/JSON `<= 5 MiB`.
- Antarmuka pengurus: bingkai mobile-app terpusat `max-width: 480px`, palet Alabaster `#F6F5F3` + kartu `#FFFFFF` + Masjid Emerald `#145A45`, 4 tab navigasi pil bawah (`Ringkasan | Catat | Laporan | Masjid`), tombol aksi utama di `.bottom-dock` (statis pada `max-height: 460px` untuk zoom 200%), WCAG AA (`>=4.5:1` teks, `>=3:1` batas kontrol), target sentuh `>=44×44px`, 0 horizontal overflow di `360px`, nol font/script/CDN eksternal.
- API publik `/api/public/:slug/summary` memakai allowlist DTO ketat: dilarang keras mengembalikan `privateNote`, `reason`, `donor_name`, email pengurus, atau data saat toggle publik nonaktif.
- Playwright memakai browser sistem (`channel: 'chrome'`); jangan jalankan `npx playwright install`. Jangan push atau deploy ke Cloudflare produksi tanpa izin eksplisit owner.

## Out of Scope (DILARANG)

- Modul Gelombang 2 (Jadwal Khatib/Kajian, Pengumuman, Inventaris Aset — `friday_schedules`, `regular_studies`, `announcements`, `inventory_*`).
- Modul Gelombang 3 (Zakat, Kurban, Mode Layar TV `/tv/:slug`, kalkulator jadwal sholat, dan Mode Gelap/Dark Mode).
- Payment gateway, integrasi mutasi bank API otomatis, WhatsApp bot/OTP berbayar, AI/OCR cloud, sistem billing/langganan/iklan.
- Mempertahankan atau membangun mode 1-file HTML portable (`build-portable.mjs` dipensiunkan dari `main` v2.0; arsip aman di tag git `v0.1.0`).
- Menjalankan `wrangler deploy` atau `git push` otomatis.

## Hard-Rule Gates (Executable)

Jalankan seluruh gerbang berikut dan pastikan semua exit code `0` sebelum mengklaim Gelombang 1 selesai:

```powershell
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e
```

Gerbang keamanan & aksesibilitas spesifik yang tercakup di dalam `npm test` dan `npm run test:e2e`:
- `npx vitest run tests/unit/contrast.test.ts` (WCAG AA semua pasangan warna)
- `npx vitest run tests/integration/auth-rbac.test.ts` (PBKDF2, rate limit `429`, 4 peran RBAC, last-admin guard, undangan kedaluwarsa/sekali pakai)
- `npx vitest run tests/integration/ledger-api.test.ts` (isolasi cross-tenant, Golden Fixture, idempotensi `commandId`, konflik `409 STALE_REVISION`, transaksi atomik)
- `npx vitest run tests/integration/public-privacy.test.ts` (zero PII leak `privateNote`/`reason`/`donor_name`/`email`, toggle privasi, header CSP)

## Review Focus

Lima kelas input/kegagalan berisiko tinggi yang dipatok langsung ke tes masing-masing task:
1. **Cross-tenant IDOR & eskalasi peran lintas masjid:** User yang menjadi `admin` di Masjid A sekaligus `auditor` di Masjid B mencoba menulis ke Masjid B atau mengirim `fundId`/`entryId` milik Masjid A ke endpoint Masjid B → wajib ditolak `403`/`404` dengan 0 mutasi (Task 3, Task 4, Task 5).
2. **Kebocoran data privat pada API publik:** Masjid memiliki `privateNote`, `reason` transfer, `donor_name`, email admin, dan menonaktifkan `public_show_cash` atau `public_enabled` → `/api/public/:slug/summary` wajib mengembalikan `404` saat nonaktif, mengosongkan kas saat `public_show_cash = 0`, dan 0 kemunculan substring privat di JSON mentah (Task 7).
3. **Edge-case kalkulator nominal Rupiah:** Input `50000*8+20000*15`, `50.000×2`, pecahan `10/3`, bagi nol `100/0`, overflow `1000000000000*2`, trailing `50000+`, dan string berbahaya `alert(1)` → parser murni (tanpa `eval`) wajib menghitung integer valid dan menolak selainnya dengan pesan bahasa Indonesia (Task 2).
4. **Konflik multi-bendahara & retry sinyal lemah:** Bendahara A dan B membuka revisi `5`; B simpan (`revision = 6`); A kirim dengan `expectedRevision = 5` → wajib `409 STALE_REVISION` dengan `currentRevision = 6` dan form A tidak hilang; retry `commandId` yang sama oleh B wajib idempoten tanpa baris ganda (Task 4, Task 9).
5. **Unggahan gambar palsu/oversize & migrasi v0.1.0 cacat:** File SVG diganti ekstensi `.png` (MIME palsu), PNG `> 100 KB`, atau JSON `v0.1.0` dengan referensi rusak → wajib ditolak lewat inspeksi *magic bytes* dan validasi penuh sebelum satu pun baris D1 ditulis, sementara JSON `v0.1.0` valid mereproduksi saldo Golden Fixture `1.120.000` persis (Task 3, Task 6).

---

## Peta Struktur File Gelombang 1

- **Konfigurasi & migrasi:** `package.json`, `wrangler.jsonc`, `tsconfig.json`, `tsconfig.worker.json`, `vite.config.ts`, `vitest.config.ts`, `playwright.config.ts`, `migrations/0001_wave1.sql`
- **Shared contracts:** `src/shared/contracts.ts`, `src/shared/rbac.ts`
- **Shared domain (`src/domain/`):** mempertahankan modul ledger inti yang sudah teruji (`model.ts`, `money.ts`, `limits.ts`, `errors.ts`, `primitives.ts`, `balances.ts`, `ledger.ts`, `masters.ts`, `adjustments.ts`, `command-support.ts`, `commands.ts`, `validate.ts`, `schema.ts`, `trusted.ts`, `report.ts`, `digest.ts`) + menambah `src/domain/calculator.ts`, `src/domain/report-modes.ts`, `src/domain/targets.ts`, `src/domain/terbilang.ts`, `src/domain/bank-presets.ts`
- **Cloudflare Worker (`src/worker/`):** `index.ts`, `app.ts`, `env.ts`, `lib/response.ts`, `lib/image-check.ts`, `auth/crypto.ts`, `auth/session.ts`, `auth/rate-limit.ts`, `auth/middleware.ts`, `middleware/security-headers.ts`, `db/masjid-repo.ts`, `db/ledger-repo.ts`, `routes/auth.ts`, `routes/masjids.ts`, `routes/ledger.ts`, `routes/reports.ts`, `routes/targets.ts`, `routes/import-export.ts`, `routes/public.ts`
- **React Client (`src/client/`):** `main.tsx`, `App.tsx`, `api/client.ts`, `api/read-cache.ts`, `ui/tokens.css`, `ui/global.css`, `ui/print.css`, `ui/icons.tsx`, `ui/format.ts`, `ui/clipboard.ts`, `ui/download.ts`, `ui/ConfirmDialog.tsx`, `ui/Modal.tsx`, `ui/StatusBanner.tsx`, `features/auth/`, `features/onboarding/`, `features/ledger/`, `features/reports/` (termasuk `poster-canvas.ts` & `receipt-canvas.ts`), `features/masjid/`, `features/public/PublicMasjidPage.tsx`
- **Tests:** `tests/unit/`, `tests/integration/support/test-db.ts`, `tests/integration/*.test.ts`, `tests/e2e/*.spec.ts`

---

### Task 1: Cloud Tooling, Wrangler/D1 Configuration & SQL Migration (`0001_wave1.sql`)

**Files:**
- Modify: `package.json`
- Modify: `vite.config.ts`
- Modify: `tsconfig.json`
- Modify: `vitest.config.ts`
- Create: `tsconfig.worker.json`
- Create: `wrangler.jsonc`
- Create: `migrations/0001_wave1.sql`
- Create: `src/worker/env.ts`
- Create: `tests/integration/support/test-db.ts`
- Test: `tests/integration/migrations.test.ts`

**Out of Scope (DILARANG):**
- Jangan membuat route API bisnis, UI React baru, atau tabel Gelombang 2/3 (`friday_schedules`, `inventory_*`, `zakat_*`, `qurban_*`, `tv_settings`).
- Jangan menghapus kode `src/domain/` yang sudah ada.
- Jangan menjalankan `wrangler deploy` atau membuat database D1 remote di akun Cloudflare owner dulu (hanya konfigurasi + D1 lokal Miniflare).

**Interfaces:**
- Consumes: `package.json`, `migrations/0001_wave1.sql`
- Produces:
  - `export interface WorkerEnv { DB: D1Database; ASSETS?: Fetcher; APP_ENV?: string; }` (`src/worker/env.ts`)
  - `export async function createTestDb(): Promise<{ db: D1Database; dispose: () => Promise<void> }>` (`tests/integration/support/test-db.ts`)

- [ ] **Step 1: Pasang dependency Cloudflare & Hono dengan `--save-exact` dan pensiunkan skrip portable lama**

Jalankan instalasi dependency tepat versi yang sudah diverifikasi kompatibel dengan Node 24, Vite 8.4, dan Vitest 5.0:

```powershell
npm install --save-exact hono@5.0.3
npm install --save-dev --save-exact wrangler@4.175.0 @cloudflare/vite-plugin@2.1.1 @cloudflare/workers-types@5.20261216.1 miniflare@5.20261210.1
```

Perbarui `package.json` (`version` -> `"2.0.0-alpha.1"`, `description` -> `"Platform cloud multi-masjid gratis & open-source untuk kas, laporan Jumat, dan administrasi masjid."`, `scripts`):

```json
{
  "scripts": {
    "dev": "vite",
    "typecheck": "tsc -p tsconfig.json && tsc -p tsconfig.worker.json && tsc -p tsconfig.node.json",
    "lint": "eslint .",
    "test": "vitest run",
    "test:e2e": "playwright test --project=windows-chrome",
    "build": "vite build",
    "db:migrate:local": "wrangler d1 migrations apply masjid-lokal-db --local"
  }
}
```

- [ ] **Step 2: Buat `wrangler.jsonc`, `tsconfig.worker.json`, `src/worker/env.ts`, dan perbarui `vite.config.ts`**

Tulis `wrangler.jsonc`:

```jsonc
{
  "$schema": "node_modules/wrangler/config-schema.json",
  "name": "masjid-lokal",
  "main": "src/worker/index.ts",
  "compatibility_date": "2026-12-01",
  "assets": {
    "directory": "./dist/client",
    "binding": "ASSETS",
    "not_found_handling": "single-page-application",
    "run_worker_first": ["/api/*"]
  },
  "d1_databases": [
    {
      "binding": "DB",
      "database_name": "masjid-lokal-db",
      "database_id": "00000000-0000-0000-0000-000000000000",
      "migrations_dir": "migrations"
    }
  ]
}
```

Tulis `src/worker/env.ts`:

```ts
export interface WorkerEnv {
  DB: D1Database;
  ASSETS?: Fetcher;
  APP_ENV?: string;
}
```

Tulis `tsconfig.worker.json`:

```json
{
  "compilerOptions": {
    "target": "ES2023",
    "lib": ["ES2023"],
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "types": ["@cloudflare/workers-types"],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "noEmit": true,
    "skipLibCheck": true
  },
  "include": ["src/worker/**/*.ts", "src/domain/**/*.ts", "src/shared/**/*.ts"]
}
```

Perbarui `vite.config.ts` memakai `@cloudflare/vite-plugin` + `@vitejs/plugin-react` (tetap pertahankan `define: { __DISTRIBUTION__: JSON.stringify('pwa') }` sementara sampai legacy `src/app/` dibersihkan pada Task 11 agar `vite build` selalu hijau di setiap task):

```ts
import { cloudflare } from '@cloudflare/vite-plugin';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), cloudflare()],
  define: {
    __DISTRIBUTION__: JSON.stringify('pwa'),
  },
  build: {
    sourcemap: false,
  },
});
```

Buat stub awal `src/worker/index.ts` agar `wrangler.jsonc` dan `tsc -p tsconfig.worker.json` langsung lolos pada Task 1 (akan digantikan wiring Hono penuh pada Task 3):

```ts
import type { WorkerEnv } from './env';

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api/health') {
      return Response.json({ ok: true, data: { status: 'ready' } });
    }
    return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Not Found', { status: 404 });
  },
} satisfies ExportedHandler<WorkerEnv>;
```

- [ ] **Step 3: Tulis `migrations/0001_wave1.sql` dengan seluruh tabel & indeks Gelombang 1**

```sql
PRAGMA foreign_keys = ON;

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE auth_rate_limits (
  key TEXT PRIMARY KEY,
  failures INTEGER NOT NULL DEFAULT 0,
  window_start_ms INTEGER NOT NULL
);

CREATE TABLE masjids (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  city TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  time_zone TEXT NOT NULL CHECK (time_zone IN ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura')),
  friday_week_mode TEXT NOT NULL DEFAULT 'sat_fri' CHECK (friday_week_mode IN ('sat_fri', 'fri_thu')),
  start_date TEXT NOT NULL,
  ledger_revision INTEGER NOT NULL DEFAULT 1,
  logo_data_url TEXT,
  qris_data_url TEXT,
  qris_label TEXT NOT NULL DEFAULT '',
  public_enabled INTEGER NOT NULL DEFAULT 1 CHECK (public_enabled IN (0, 1)),
  public_show_cash INTEGER NOT NULL DEFAULT 1 CHECK (public_show_cash IN (0, 1)),
  public_show_targets INTEGER NOT NULL DEFAULT 1 CHECK (public_show_targets IN (0, 1)),
  public_show_schedules INTEGER NOT NULL DEFAULT 1 CHECK (public_show_schedules IN (0, 1)),
  public_show_seasonal INTEGER NOT NULL DEFAULT 0 CHECK (public_show_seasonal IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE TABLE memberships (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'treasurer', 'secretary', 'auditor')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  created_at TEXT NOT NULL,
  UNIQUE (masjid_id, user_id)
);
CREATE INDEX idx_memberships_user ON memberships(user_id, status);
CREATE INDEX idx_memberships_masjid ON memberships(masjid_id, status);

CREATE TABLE invites (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'treasurer', 'secretary', 'auditor')),
  created_by_user_id TEXT NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL,
  used_by_user_id TEXT REFERENCES users(id),
  used_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_invites_masjid ON invites(masjid_id);

CREATE TABLE funds (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  is_restricted INTEGER NOT NULL DEFAULT 0 CHECK (is_restricted IN (0, 1)),
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_funds_masjid ON funds(masjid_id, sort_order);

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_accounts_masjid ON accounts(masjid_id, sort_order);

CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('income', 'expense')),
  icon TEXT NOT NULL DEFAULT 'tag',
  color TEXT NOT NULL DEFAULT 'emerald',
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_categories_masjid ON categories(masjid_id, kind, sort_order);

CREATE TABLE entries (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  command_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('opening', 'income', 'expense', 'transfer', 'reversal', 'adjustment')),
  date TEXT NOT NULL,
  category_id TEXT REFERENCES categories(id),
  public_note TEXT NOT NULL DEFAULT '',
  private_note TEXT NOT NULL DEFAULT '',
  reversal_of TEXT REFERENCES entries(id),
  replaces_id TEXT REFERENCES entries(id),
  adjustment_of TEXT REFERENCES entries(id),
  reason TEXT,
  donor_name TEXT NOT NULL DEFAULT '',
  created_by_user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  UNIQUE (masjid_id, command_id)
);
CREATE INDEX idx_entries_masjid_date ON entries(masjid_id, date, created_at, id);

CREATE TABLE postings (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  fund_id TEXT NOT NULL REFERENCES funds(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  amount INTEGER NOT NULL
);
CREATE INDEX idx_postings_entry ON postings(entry_id);
CREATE INDEX idx_postings_masjid_cell ON postings(masjid_id, fund_id, account_id);

CREATE TABLE fund_targets (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  fund_id TEXT REFERENCES funds(id),
  category_id TEXT REFERENCES categories(id),
  target_amount INTEGER NOT NULL CHECK (target_amount > 0),
  start_date TEXT NOT NULL,
  end_date TEXT,
  is_public INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'archived')),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_targets_masjid ON fund_targets(masjid_id, status);

CREATE TABLE audit_events (
  id TEXT PRIMARY KEY,
  masjid_id TEXT NOT NULL REFERENCES masjids(id) ON DELETE CASCADE,
  actor_user_id TEXT NOT NULL REFERENCES users(id),
  module TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_ids_json TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  command_id TEXT NOT NULL,
  revision_after INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_audit_masjid_time ON audit_events(masjid_id, created_at);
```

- [ ] **Step 4: Tulis failing test migrasi D1 (`tests/integration/migrations.test.ts`) lalu harness `tests/integration/support/test-db.ts`**

Tulis `tests/integration/migrations.test.ts`:

```ts
import { afterEach, describe, expect, test } from 'vitest';
import { createTestDb } from './support/test-db';

describe('0001_wave1.sql D1 migration', () => {
  let dispose: (() => Promise<void>) | null = null;
  afterEach(async () => {
    if (dispose) await dispose();
    dispose = null;
  });

  test('creates all 13 Wave 1 tables and enforces unique constraints', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const rows = await ctx.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all<{ name: string }>();
    expect(rows.results.map((r) => r.name)).toEqual([
      'accounts',
      'audit_events',
      'auth_rate_limits',
      'categories',
      'entries',
      'fund_targets',
      'funds',
      'invites',
      'masjids',
      'memberships',
      'postings',
      'sessions',
      'users',
    ]);
  });
});
```

Jalankan `npx vitest run tests/integration/migrations.test.ts` — pastikan FAIL karena `support/test-db.ts` belum dibuat.

Lalu tulis `tests/integration/support/test-db.ts`:

```ts
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Miniflare } from 'miniflare';

const MIGRATION_SQL = readFileSync(resolve(process.cwd(), 'migrations/0001_wave1.sql'), 'utf8');

export async function createTestDb(): Promise<{ db: D1Database; dispose: () => Promise<void> }> {
  const mf = new Miniflare({
    modules: true,
    script: 'export default { fetch() { return new Response("ok"); } }',
    d1Databases: { DB: 'test-masjid-db' },
    d1Persist: false,
  });
  const db = (await mf.getD1Database('DB')) as unknown as D1Database;
  await db.exec(MIGRATION_SQL);
  return {
    db,
    dispose: async () => {
      await mf.dispose();
    },
  };
}
```

- [ ] **Step 5: Verifikasi lulus dan commit**

Jalankan: `npx vitest run tests/integration/migrations.test.ts && npm run typecheck && npm run build` — Expected: PASS & exit 0.
Commit:

```powershell
git add package.json package-lock.json wrangler.jsonc tsconfig.json tsconfig.worker.json vite.config.ts vitest.config.ts migrations/0001_wave1.sql src/worker/env.ts src/worker/index.ts tests/integration/support/test-db.ts tests/integration/migrations.test.ts
git commit -m "chore(cloud): setup Cloudflare Workers, D1 Wave 1 migration, and Miniflare test harness"
```

---

### Task 2: Shared Contracts, RBAC Matrix & Pure Domain Extensions

**Files:**
- Create: `src/shared/contracts.ts`
- Create: `src/shared/rbac.ts`
- Create: `src/domain/calculator.ts`
- Create: `src/domain/report-modes.ts`
- Create: `src/domain/targets.ts`
- Create: `src/domain/terbilang.ts`
- Create: `src/domain/bank-presets.ts`
- Test: `tests/unit/rbac.test.ts`
- Test: `tests/unit/calculator.test.ts`
- Test: `tests/unit/report-modes.test.ts`
- Test: `tests/unit/targets-terbilang.test.ts`
- Test: `tests/unit/bank-presets.test.ts`

**Out of Scope (DILARANG):**
- Jangan menyentuh file `src/worker/` atau `src/client/`.
- Jangan menggunakan `eval`, `new Function`, atau library matematika eksternal di `calculator.ts`.
- Jangan merusak invariant di `src/domain/commands.ts`, `src/domain/validate.ts`, atau `src/domain/report.ts`.

**Interfaces:**
- Consumes: `src/domain/model.ts`, `src/domain/money.ts`, `src/domain/report.ts`, `src/domain/limits.ts`, `src/domain/errors.ts`
- Produces:
  - `export type Role = 'admin' | 'treasurer' | 'secretary' | 'auditor'` (`src/shared/rbac.ts`)
  - `export type Permission = 'ledger:read' | 'ledger:write' | 'masters:write' | 'targets:write' | 'import:write' | 'export:read' | 'masjid:admin' | 'members:admin'` (`src/shared/rbac.ts`)
  - `export function canPerform(role: Role, permission: Permission): boolean`
  - `export function evaluateRupiahExpression(expr: string): Result<number>` (`src/domain/calculator.ts`)
  - `export function formatRupiahInput(raw: string): string` (`src/domain/calculator.ts`)
  - `export type FridayWeekMode = 'sat_fri' | 'fri_thu'` (`src/domain/report-modes.ts`)
  - `export function proposeFridayRange(today: LocalDate, startDate: LocalDate, mode: FridayWeekMode): PeriodProposal`
  - `export function proposeMonthRange(year: number, month: number, startDate: LocalDate): Period`
  - `export function summarizeByCategory(data: Dataset, period: Period): Result<CategoryBreakdown>`
  - `export function computeTargetProgress(target: FundTargetRule, data: Dataset): TargetProgress` (`src/domain/targets.ts`)
  - `export function rupiahTerbilang(amount: number): string` (`src/domain/terbilang.ts`)
  - `export function detectBankCsvPreset(headers: string[]): BankPresetMatch | null` (`src/domain/bank-presets.ts`)

- [ ] **Step 1: Tulis failing tests untuk RBAC, kalkulator Rupiah (Review Focus #3), mode laporan, target dana, terbilang, dan preset bank**

Tulis `tests/unit/calculator.test.ts` (mematok seluruh Review Focus #3):

```ts
import { describe, expect, test } from 'vitest';
import { evaluateRupiahExpression, formatRupiahInput } from '../../src/domain/calculator';

describe('evaluateRupiahExpression (Review Focus #3)', () => {
  test('evaluates mosque cash counting expressions with precedence and dot grouping', () => {
    expect(evaluateRupiahExpression('50000*8 + 20000*15')).toEqual({ ok: true, value: 700_000 });
    expect(evaluateRupiahExpression('50.000×2 - 15.000')).toEqual({ ok: true, value: 85_000 });
    expect(evaluateRupiahExpression('(10000 + 25000) * 3')).toEqual({ ok: true, value: 105_000 });
    expect(evaluateRupiahExpression('1.500.000')).toEqual({ ok: true, value: 1_500_000 });
  });

  test('rejects non-integer division, divide-by-zero, overflow, trailing operator, and code injection', () => {
    expect(evaluateRupiahExpression('10/3').ok).toBe(false);
    expect(evaluateRupiahExpression('50000/0').ok).toBe(false);
    expect(evaluateRupiahExpression('1000000000000*2').ok).toBe(false);
    expect(evaluateRupiahExpression('50000+').ok).toBe(false);
    expect(evaluateRupiahExpression('alert(1)').ok).toBe(false);
    expect(evaluateRupiahExpression('-5000').ok).toBe(false);
  });

  test('formats raw digits with Indonesian thousand dots live', () => {
    expect(formatRupiahInput('1500000')).toBe('1.500.000');
    expect(formatRupiahInput('00050000')).toBe('50.000');
    expect(formatRupiahInput('')).toBe('');
  });
});
```

Tulis `tests/unit/rbac.test.ts`, `tests/unit/report-modes.test.ts`, `tests/unit/targets-terbilang.test.ts`, dan `tests/unit/bank-presets.test.ts` yang menguji:
- Matriks 4 peran (`admin`, `treasurer`, `secretary`, `auditor`) atas seluruh `Permission`.
- Konvensi Jumat `sat_fri` vs `fri_thu` (mis. hari Kamis `2026-11-12` menghasilkan `2026-11-06..2026-11-12` pada mode `fri_thu`, dan `2026-10-31..2026-11-06` pada `sat_fri`), `proposeMonthRange`, dan `summarizeByCategory` (memastikan transaksi yang direversal tidak ikut subtotal kategori).
- `computeTargetProgress` (persen 0..100+, hanya menghitung pemasukan bersih sesuai `fundId`/`categoryId` sejak `startDate` target).
- `rupiahTerbilang(1_120_000)` -> `'Satu juta seratus dua puluh ribu rupiah'`.
- `detectBankCsvPreset` mengenali header ekspor umum BCA (`Tanggal`, `Keterangan`, `Jumlah`), BSI (`Tanggal`, `Deskripsi`, `Debit`, `Kredit`), dan Mandiri (`Post Date`, `Remarks`, `Debit`, `Credit`).

- [ ] **Step 2: Jalankan tes baru — pastikan semuanya FAIL**

Run: `npx vitest run tests/unit/rbac.test.ts tests/unit/calculator.test.ts tests/unit/report-modes.test.ts tests/unit/targets-terbilang.test.ts tests/unit/bank-presets.test.ts`
Expected: FAIL (modul belum ada).

- [ ] **Step 3: Implementasikan `src/shared/contracts.ts`, `src/shared/rbac.ts`, dan 5 modul domain murni**

Implementasi `src/domain/calculator.ts` memakai recursive-descent parser murni (`parseExpr` -> `parseTerm` -> `parseFactor`) mendukung `+`, `-`, `*`/`×`/`x`, `/`/`÷` (hanya lolos jika habis dibagi bulat), tanda kurung `()`, dan titik pemisah ribuan; mengecek `isPositiveRupiah` pada hasil akhir dan `isRupiah` pada setiap hasil antara.
Implementasi `src/shared/rbac.ts`:

```ts
export type Role = 'admin' | 'treasurer' | 'secretary' | 'auditor';
export type Permission =
  | 'ledger:read'
  | 'ledger:write'
  | 'masters:write'
  | 'targets:write'
  | 'import:write'
  | 'export:read'
  | 'masjid:admin'
  | 'members:admin';

const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  admin: new Set(['ledger:read', 'ledger:write', 'masters:write', 'targets:write', 'import:write', 'export:read', 'masjid:admin', 'members:admin']),
  treasurer: new Set(['ledger:read', 'ledger:write', 'masters:write', 'targets:write', 'import:write', 'export:read']),
  secretary: new Set(['ledger:read']),
  auditor: new Set(['ledger:read', 'export:read']),
};

export function canPerform(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}
```

Implementasikan `src/domain/report-modes.ts`, `src/domain/targets.ts`, `src/domain/terbilang.ts`, `src/domain/bank-presets.ts`, dan `src/shared/contracts.ts`.

- [ ] **Step 4: Jalankan seluruh unit tests & typecheck**

Run: `npx vitest run tests/unit/rbac.test.ts tests/unit/calculator.test.ts tests/unit/report-modes.test.ts tests/unit/targets-terbilang.test.ts tests/unit/bank-presets.test.ts && npm run typecheck`
Expected: PASS & exit 0.

- [ ] **Step 5: Commit**

```powershell
git add src/shared/ src/domain/calculator.ts src/domain/report-modes.ts src/domain/targets.ts src/domain/terbilang.ts src/domain/bank-presets.ts tests/unit/rbac.test.ts tests/unit/calculator.test.ts tests/unit/report-modes.test.ts tests/unit/targets-terbilang.test.ts tests/unit/bank-presets.test.ts
git commit -m "feat(domain): add RBAC matrix, Rupiah calculator, 3-mode reports, targets, terbilang, and bank CSV presets"
```

---

### Task 3: Worker Core, Auth (PBKDF2 + Cookie + Rate Limit), Multi-Masjid & WA Invites

**Files:**
- Create: `src/worker/lib/response.ts`
- Create: `src/worker/lib/image-check.ts`
- Create: `src/worker/auth/crypto.ts`
- Create: `src/worker/auth/session.ts`
- Create: `src/worker/auth/rate-limit.ts`
- Create: `src/worker/auth/middleware.ts`
- Create: `src/worker/db/masjid-repo.ts`
- Create: `src/worker/routes/auth.ts`
- Create: `src/worker/routes/masjids.ts`
- Create: `src/worker/app.ts`
- Create: `src/worker/index.ts`
- Test: `tests/integration/auth-rbac.test.ts`

**Out of Scope (DILARANG):**
- Jangan membuat route transaksi kas (`/ledger`, `/entries`) atau `/api/public/*` di task ini.
- Jangan memakai library bcrypt Node-only (wajib Web Crypto API `crypto.subtle` yang jalan native di Cloudflare Workers).

**Interfaces:**
- Consumes: `src/worker/env.ts`, `src/shared/rbac.ts`, `src/shared/contracts.ts`, `migrations/0001_wave1.sql`
- Produces:
  - `export function createWorkerApp(): Hono<{ Bindings: WorkerEnv; Variables: WorkerVars }>` (`src/worker/app.ts`)
  - `export function requireUser(...)` & `export function requireMasjidRole(permission: Permission)` (`src/worker/auth/middleware.ts`)
  - `export function validateRasterDataUrl(dataUrl: string, maxBytes?: number): Result<string>` (`src/worker/lib/image-check.ts`)

- [ ] **Step 1: Tulis failing integration tests `tests/integration/auth-rbac.test.ts` (FR-01, FR-02, Review Focus #1 & #5)**

Tulis `tests/integration/auth-rbac.test.ts` dengan 7 kasus wajib (register sandi <10 ditolak, 10x gagal login -> `429 RATE_LIMITED`, buat masjid + master default, undangan WA sekali pakai & kedaluwarsa, guard `409 LAST_ADMIN_REQUIRED`, cross-tenant `403`, dan SVG tersamar sebagai PNG ditolak):

```ts
import { afterEach, describe, expect, test } from 'vitest';
import { createWorkerApp } from '../../src/worker/app';
import { createTestDb } from './support/test-db';

const PNG_1X1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const FAKE_SVG_AS_PNG = `data:image/png;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64')}`;

describe('Worker Auth, Multi-Masjid RBAC, Invites & Raster Upload', () => {
  let dispose: (() => Promise<void>) | null = null;
  afterEach(async () => { if (dispose) await dispose(); dispose = null; });

  test('enforces password floor, login rate limit (429), RBAC, invite reuse, last-admin, and fake PNG rejection', async () => {
    const ctx = await createTestDb();
    dispose = ctx.dispose;
    const app = createWorkerApp();
    const env = { DB: ctx.db };

    const badReg = await app.fetch(new Request('http://localhost/api/auth/register', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Ketua', email: 'ketua@test.id', password: 'short' }),
    }), env);
    expect(badReg.status).toBe(400);

    const reg = await app.fetch(new Request('http://localhost/api/auth/register', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Ketua', email: 'ketua@test.id', password: 'sandi-panjang-123' }),
    }), env);
    expect(reg.status).toBe(201);
    const cookie = reg.headers.get('set-cookie') ?? '';
    expect(cookie).toContain('HttpOnly');

    for (let i = 0; i < 10; i++) {
      const failLogin = await app.fetch(new Request('http://localhost/api/auth/login', {
        method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.10' },
        body: JSON.stringify({ email: 'ketua@test.id', password: 'salah-terus-123' }),
      }), env);
      expect(failLogin.status).toBe(401);
    }
    const limited = await app.fetch(new Request('http://localhost/api/auth/login', {
      method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.10' },
      body: JSON.stringify({ email: 'ketua@test.id', password: 'salah-terus-123' }),
    }), env);
    expect(limited.status).toBe(429);

    const created = await app.fetch(new Request('http://localhost/api/masjids', {
      method: 'POST', headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name: 'Masjid Al-Ikhlas', slug: 'al-ikhlas', city: 'Bekasi', timeZone: 'Asia/Jakarta', startDate: '2026-10-01' }),
    }), env);
    expect(created.status).toBe(201);
    const masjidId = ((await created.json()) as { data: { id: string } }).data.id;

    const fakeUpload = await app.fetch(new Request(`http://localhost/api/masjids/${masjidId}`, {
      method: 'PATCH', headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ logoDataUrl: FAKE_SVG_AS_PNG }),
    }), env);
    expect(fakeUpload.status).toBe(400);

    const okUpload = await app.fetch(new Request(`http://localhost/api/masjids/${masjidId}`, {
      method: 'PATCH', headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ logoDataUrl: PNG_1X1 }),
    }), env);
    expect(okUpload.status).toBe(200);
  });
});
```

Tambahkan kasus terpisah dalam file yang sama untuk: (a) accept invite sekali pakai + tolak `410 INVITE_USED` & `410 INVITE_EXPIRED`, (b) tolak hapus/turunkan admin terakhir (`409 LAST_ADMIN_REQUIRED`), dan (c) user yang `admin` di Masjid A sekaligus `auditor` di Masjid B mendapat `403 FORBIDDEN` pada `PATCH /api/masjids/:masjidB` & `POST /api/masjids/:masjidB/invites`.

- [ ] **Step 2: Jalankan tes — pastikan FAIL**

Run: `npx vitest run tests/integration/auth-rbac.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implementasikan crypto, session, rate limit, magic-byte image validator, middleware, dan routes auth/masjid**

Detail penting `src/worker/lib/image-check.ts`:
- Parse `^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$`.
- Decode base64 ke `Uint8Array`, pastikan `bytes.byteLength > 0 && bytes.byteLength <= 102_400`.
- Verifikasi header byte asli:
  - PNG: `89 50 4E 47 0D 0A 1A 0A`
  - JPEG: `FF D8 FF`
  - WebP: `52 49 46 46` (`RIFF`) di offset 0 dan `57 45 42 50` (`WEBP`) di offset 8.
- Tolak selainnya (termasuk SVG tersamar).

Detail penting `src/worker/auth/crypto.ts`:
- `hashPassword(password, saltBytes)`: `crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100_000 }, keyMaterial, 256)`.
- `timingSafeEqual(a, b)`: XOR konstan waktu per byte.
- `sha256Hex(raw)`: `crypto.subtle.digest('SHA-256', ...)`.

- [ ] **Step 4: Jalankan tes & typecheck**

Run: `npx vitest run tests/integration/auth-rbac.test.ts && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/worker/ tests/integration/auth-rbac.test.ts
git commit -m "feat(worker): add PBKDF2 auth, rate limit, multi-masjid RBAC, WA invites, and raster image validation"
```

---

### Task 4: Worker Ledger API — Masters, Atomic Entries, Transfer, Correction, Adjustment & Optimistic Locking

**Files:**
- Create: `src/worker/db/ledger-repo.ts`
- Create: `src/worker/routes/ledger.ts`
- Modify: `src/worker/app.ts`
- Test: `tests/integration/ledger-api.test.ts`

**Out of Scope (DILARANG):**
- Jangan membangun endpoint laporan/target/impor/publik di task ini (Task 5–7).
- Jangan menaruh logika validasi akuntansi di luar `src/domain/` — Worker wajib memanggil validator domain murni sebelum commit D1.

**Interfaces:**
- Consumes: `src/domain/commands.ts`, `src/domain/validate.ts`, `src/domain/report.ts`, `src/worker/auth/middleware.ts`
- Produces:
  - `export async function loadMasjidDataset(db: D1Database, masjidId: string): Promise<MasjidDatasetEnvelope>` (`src/worker/db/ledger-repo.ts`)
  - Endpoints: `GET /api/masjids/:id/ledger`, `POST /api/masjids/:id/entries`, `POST /api/masjids/:id/entries/:entryId/correct`, `POST /api/masjids/:id/openings/:openingId/adjust`, `POST /api/masjids/:id/masters`, `PATCH /api/masjids/:id/masters/:type/:itemId`

- [ ] **Step 1: Tulis failing integration tests `tests/integration/ledger-api.test.ts` (FR-03, FR-04, Review Focus #1 & #4)**

Tulis `tests/integration/ledger-api.test.ts` dengan pola nyata terhadap `createWorkerApp()` + `createTestDb()` untuk 6 skenario wajib:

```ts
test('enforces Golden Fixture, commandId idempotency, 409 STALE_REVISION, restricted fund confirm, and cross-tenant 403', async () => {
  // 1. Seed Masjid A (admin + treasurer + secretary + auditor) & Masjid B (admin)
  // 2. Opening 1.000.000, income 200.000, expense 100.000 -> correct 80.000, transfer 300.000 Kas->Bank
  //    expect(summary.closingBalance).toBe(1_120_000); expect(cashBalance).toBe(820_000); expect(bankBalance).toBe(300_000);
  // 3. Repeat POST /entries with identical commandId -> status 200, entry count unchanged
  // 4. POST /entries with expectedRevision = currentRevision - 1 -> status 409, error.code === 'STALE_REVISION'
  // 5. Transfer from is_restricted=1 fund without confirmRestrictedTransfer -> status 400 RESTRICTED_FUND_CONFIRM_REQUIRED
  // 6. POST /entries on Masjid A using fundId from Masjid B -> status 400/404, 0 rows written
  // 7. secretary & auditor POST /entries -> status 403 FORBIDDEN
  // 8. POST /openings/:openingId/adjust (+200.000) -> adjustments === 200_000, income unchanged
});
```

- [ ] **Step 2: Jalankan tes — pastikan FAIL**

Run: `npx vitest run tests/integration/ledger-api.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implementasikan `src/worker/db/ledger-repo.ts` dan `src/worker/routes/ledger.ts`**

Pastikan commit atomik memakai `db.batch([...])` dengan statement pertama mengecek CAS `UPDATE masjids SET ledger_revision = ledger_revision + 1 WHERE id = ? AND ledger_revision = ?` (atau verifikasi `changes === 1` / transaksi D1 konsisten; jika revisi berubah, batalkan/rollback dan kembalikan `409 STALE_REVISION`). Cek `command_id` di awal untuk mengembalikan hasil idempoten sebelum memeriksa revisi (sesuai urutan kanonik `AGENTS.md`).

- [ ] **Step 4: Jalankan tes & typecheck**

Run: `npx vitest run tests/integration/ledger-api.test.ts && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/worker/db/ledger-repo.ts src/worker/routes/ledger.ts src/worker/app.ts tests/integration/ledger-api.test.ts
git commit -m "feat(worker): add atomic ledger API with CAS revision locking, commandId idempotency, and RBAC"
```

---

### Task 5: Worker Reports (3 Mode) & Fund Targets API

**Files:**
- Create: `src/worker/routes/reports.ts`
- Create: `src/worker/routes/targets.ts`
- Modify: `src/worker/app.ts`
- Test: `tests/integration/reports-targets.test.ts`

**Out of Scope (DILARANG):**
- Jangan membuat Canvas PNG di Worker (Poster PNG & Kuitansi 100% dirender di browser client pada Task 10).
- Jangan membuat endpoint `/api/public/*` di task ini (Task 7).

**Interfaces:**
- Consumes: `loadMasjidDataset`, `src/domain/report.ts`, `src/domain/report-modes.ts`, `src/domain/targets.ts`
- Produces:
  - `GET /api/masjids/:id/reports` (`mode=friday|category|monthly`, `from`, `to`, `fundId`, `accountId`)
  - `GET /api/masjids/:id/targets`, `POST /api/masjids/:id/targets`, `PATCH /api/masjids/:id/targets/:targetId`

- [ ] **Step 1: Tulis failing integration tests `tests/integration/reports-targets.test.ts` (FR-06, FR-08)**

Uji:
- Mode `friday` menghormati `friday_week_mode` (`sat_fri` vs `fri_thu`), rekonsiliasi saldo Golden Fixture `1.120.000`, dan tidak menyertakan `privateNote`/`reason` pada array baris publik laporan.
- Mode `category` mengembalikan subtotal per kategori pemasukan dan pengeluaran (mengecualikan pasangan reversal).
- Mode `monthly` mengembalikan ringkasan bulan yang diminta.
- `POST /targets` terikat ke dana `Pembangunan` → `GET /targets` menghitung progres otomatis dari transaksi masuk pada dana tersebut (mis. 10 jt dari 25 jt = 40%); `secretary`/`auditor` ditolak `403` saat `POST /targets`; cross-tenant `fundId` ditolak `400`.

- [ ] **Step 2: Jalankan tes — pastikan FAIL**

Run: `npx vitest run tests/integration/reports-targets.test.ts`

- [ ] **Step 3: Implementasikan `src/worker/routes/reports.ts` & `src/worker/routes/targets.ts`, pasang di `src/worker/app.ts`**

- [ ] **Step 4: Jalankan tes & typecheck**

Run: `npx vitest run tests/integration/reports-targets.test.ts && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/worker/routes/reports.ts src/worker/routes/targets.ts src/worker/app.ts tests/integration/reports-targets.test.ts
git commit -m "feat(worker): add 3-mode reports API and automated fund targets API"
```

---

### Task 6: Worker Import (CSV Bank Presets + v0.1.0 JSON Migration) & Full JSON Export API

**Files:**
- Create: `src/worker/routes/import-export.ts`
- Modify: `src/worker/app.ts`
- Test: `tests/integration/import-export.test.ts`

**Out of Scope (DILARANG):**
- Jangan mengimpor binary `.xlsx` di server (tetap arahkan ekspor CSV).
- Jangan pernah memutasi sebagian baris ketika ada 1 baris CSV/JSON yang tidak valid.

**Interfaces:**
- Consumes: `csv-parse/browser/esm/sync`, `@noble/hashes`, `src/domain/validate.ts`, `src/domain/bank-presets.ts`, `loadMasjidDataset`
- Produces:
  - `POST /api/masjids/:id/import/csv` (preview & commit dengan batas `<= 5 MiB`, source SHA-256 anti-duplikat)
  - `POST /api/masjids/:id/import/v1-json` (validasi penuh `BackupEnvelope` `schemaVersion: 1` dari `masjid-lokal v0.1.0`, impor atomik ke masjid kosong)
  - `GET /api/masjids/:id/export/json` (ekspor terbuka lengkap seluruh data masjid; boleh diakses `admin`, `treasurer`, `auditor`; ditolak `secretary` 403)

- [ ] **Step 1: Tulis failing integration tests `tests/integration/import-export.test.ts` (FR-09, Review Focus #5)**

Uji:
1. Impor CSV format BCA/BSI/Mandiri (UTF-8 BOM, delimiter `;` dan `,`) -> commit atomik + tolak impor ulang sumber yang sama (`409 DUPLICATE_IMPORT`).
2. CSV dengan 1 baris nominal rusak -> 0 baris masuk ke D1 (`400 VALIDATION_ERROR`).
3. Payload `> 5 MiB` ditolak `413 PAYLOAD_TOO_LARGE`.
4. Migrasi `v0.1.0` JSON berisi Golden Fixture (`contoh-cadangan-musala-al-fiktif.json`) ke masjid kosong -> `GET /ledger` & `GET /reports` menghasilkan saldo konsolidasi `1.120.000` (Kas `820.000`, Bank `300.000`) persis.
5. Migrasi `v0.1.0` JSON dengan dangling `categoryId` ditolak `400` dengan 0 baris ditulis; migrasi ke masjid yang sudah punya transaksi ditolak `409 MASJID_NOT_EMPTY`.
6. `GET /export/json` berhasil untuk `admin`/`treasurer`/`auditor`, ditolak `403` untuk `secretary` dan user masjid lain.

- [ ] **Step 2: Jalankan tes — pastikan FAIL**

Run: `npx vitest run tests/integration/import-export.test.ts`

- [ ] **Step 3: Implementasikan `src/worker/routes/import-export.ts` dan daftarkan di `src/worker/app.ts`**

- [ ] **Step 4: Jalankan tes & typecheck**

Run: `npx vitest run tests/integration/import-export.test.ts && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/worker/routes/import-export.ts src/worker/app.ts tests/integration/import-export.test.ts
git commit -m "feat(worker): add atomic CSV import, v0.1.0 JSON migration, and full masjid JSON export"
```

---

### Task 7: Worker Public API (`/api/public/:slug/summary`) & Security Headers

**Files:**
- Create: `src/worker/routes/public.ts`
- Create: `src/worker/middleware/security-headers.ts`
- Modify: `src/worker/app.ts`
- Test: `tests/integration/public-privacy.test.ts`

**Out of Scope (DILARANG):**
- Jangan membuat `/api/public/:slug/tv` di task ini (Gelombang 3).
- Jangan pernah melakukan `SELECT *` langsung ke respons publik.

**Interfaces:**
- Consumes: `loadMasjidDataset`, `src/domain/report-modes.ts`, `src/domain/targets.ts`
- Produces:
  - `GET /api/public/:slug/summary` -> `{ masjid: PublicMasjidProfile, cash: PublicCashSummary | null, targets: PublicTarget[] }`
  - Middleware header keamanan (`Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `X-Frame-Options: DENY`)

- [ ] **Step 1: Tulis failing security test `tests/integration/public-privacy.test.ts` (FR-10, NFR-01, NFR-06, Review Focus #2)**

```ts
test('public summary never leaks privateNote, transfer reason, donorName, or admin email and respects toggles', async () => {
  // Seed masjid slug='al-falah' with:
  // - admin email 'rahasia-admin@masjid.test'
  // - income entry: privateNote='RAHASIA-CATATAN-991', donorName='RAHASIA-DONATUR-993'
  // - transfer entry: reason='RAHASIA-ALASAN-992'
  const res = await app.fetch(new Request('http://localhost/api/public/al-falah/summary'), env);
  expect(res.status).toBe(200);
  expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  expect(res.headers.get('x-frame-options')).toBe('DENY');
  expect(res.headers.get('content-security-policy')).toContain("default-src 'self'");
  const raw = await res.text();
  expect(raw).not.toContain('RAHASIA-CATATAN-991');
  expect(raw).not.toContain('RAHASIA-ALASAN-992');
  expect(raw).not.toContain('RAHASIA-DONATUR-993');
  expect(raw).not.toContain('rahasia-admin@masjid.test');
  // Toggle publicShowCash=false -> data.cash === null
  // Toggle publicEnabled=false -> status 404
});
```

- [ ] **Step 2: Jalankan tes — pastikan FAIL**

Run: `npx vitest run tests/integration/public-privacy.test.ts`

- [ ] **Step 3: Implementasikan `src/worker/routes/public.ts` dan `src/worker/middleware/security-headers.ts`**

- [ ] **Step 4: Jalankan seluruh integration tests & typecheck**

Run: `npx vitest run tests/integration/ && npm run typecheck`
Expected: ALL integration suites PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/worker/routes/public.ts src/worker/middleware/security-headers.ts src/worker/app.ts tests/integration/public-privacy.test.ts
git commit -m "feat(worker): add strict allowlist public masjid summary API and security headers"
```

---

### Task 8: Frontend Shell (480px Todoist 4-Tab), Typed API Client, Auth, Onboarding & Invite Flow

**Files:**
- Modify: `index.html`
- Modify: `public/manifest.webmanifest`
- Create: `src/client/api/client.ts`
- Create: `src/client/api/read-cache.ts`
- Create: `src/client/ui/tokens.css` (adopsi token WCAG AA v0.6 + warna kategori)
- Create: `src/client/ui/global.css` (shell 480px Todoist + 4-tab bottom pill + `.bottom-dock` + zoom 200% + halaman publik responsif)
- Create: `src/client/ui/print.css`
- Create: `src/client/ui/icons.tsx` (ikon SVG inline kategori & navigasi, nol aset eksternal)
- Create: `src/client/ui/format.ts`, `clipboard.ts`, `download.ts`, `ConfirmDialog.tsx`, `Modal.tsx`, `StatusBanner.tsx`
- Create: `src/client/features/auth/AuthPage.tsx`
- Create: `src/client/features/auth/AcceptInvitePage.tsx`
- Create: `src/client/features/onboarding/CreateMasjidPage.tsx`
- Create: `src/client/App.tsx`
- Create: `src/client/main.tsx`
- Test: `tests/unit/contrast.test.ts` (diperbarui ke `src/client/ui/tokens.css`)
- Test: `tests/unit/api-client.test.ts`

**Out of Scope (DILARANG):**
- Jangan memasukkan fitur Ringkasan lengkap/Catat/Laporan/Masjid Hub pada task ini (Task 9–11; di sini cukup shell routing & slot tab).
- Jangan menyimpan sesi atau password di `localStorage`.

**Interfaces:**
- Consumes: `/api/auth/*`, `/api/masjids`, `/api/invites/:token`, `src/shared/contracts.ts`, `src/shared/rbac.ts`
- Produces:
  - `export const apiClient` (`src/client/api/client.ts`) dengan typed helpers dan penanganan error jaringan jujur (`NETWORK_ERROR`, `STALE_REVISION`)
  - `<App />` routing bersih untuk `/`, `/m/:slug`, `/gabung/:token`

- [ ] **Step 1: Tulis failing unit tests `tests/unit/api-client.test.ts` & perbarui `tests/unit/contrast.test.ts` ke `src/client/ui/tokens.css`**

Uji di `tests/unit/api-client.test.ts`:
- Error jaringan mengembalikan `{ ok: false, error: { code: 'NETWORK_ERROR', message: 'Belum tersimpan ke server...' } }` tanpa throw tak tertangani.
- Status `409 STALE_REVISION` memetakan `currentRevision` dengan utuh.
- `read-cache.ts` hanya menyimpan payload baca untuk fallback tampilan saat sinyal lemah, tidak pernah menyimpan token/kredensial.

- [ ] **Step 2: Jalankan tes — pastikan FAIL**

Run: `npx vitest run tests/unit/api-client.test.ts tests/unit/contrast.test.ts`

- [ ] **Step 3: Implementasikan `src/client/ui/`, `src/client/api/`, Auth/Onboarding/Invite screens, dan `src/client/App.tsx` (4 tab bawah: `Ringkasan | Catat | Laporan | Masjid`)**

- [ ] **Step 4: Jalankan unit tests, typecheck & build**

Run: `npx vitest run tests/unit/api-client.test.ts tests/unit/contrast.test.ts && npm run typecheck && npm run build`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add index.html public/manifest.webmanifest src/client/ tests/unit/api-client.test.ts tests/unit/contrast.test.ts
git commit -m "feat(client): add 480px mobile-app shell, typed API client, auth, onboarding, and WA invite flow"
```

---

### Task 9: Frontend Ringkasan (Grup Harian + Ikon Kategori + Cari) & Catat Cepat Rupiah

**Files:**
- Create: `src/client/features/ledger/history-suggest.ts`
- Create: `src/client/features/ledger/group-entries.ts`
- Create: `src/client/features/ledger/SummaryPage.tsx`
- Create: `src/client/features/ledger/QuickEntryPage.tsx`
- Create: `src/client/features/ledger/CorrectionDialog.tsx`
- Create: `src/client/features/ledger/OpeningAdjustmentDialog.tsx`
- Modify: `src/client/App.tsx`
- Test: `tests/unit/history-suggest.test.ts`
- Test: `tests/unit/group-entries.test.ts`

**Out of Scope (DILARANG):**
- Jangan menaruh kalkulasi saldo di dalam komponen React (panggil `src/domain/report.ts` / `balances.ts`).
- Jangan mereset isian formulir saat request gagal atau `409 STALE_REVISION` (Review Focus #4).

**Interfaces:**
- Consumes: `apiClient`, `src/domain/calculator.ts`, `src/domain/report.ts`, `src/shared/rbac.ts`
- Produces:
  - `export function suggestFromHistory(query: string, entries: Entry[], kind: 'income' | 'expense'): HistorySuggestion[]`
  - `export function groupEntriesByDay(entries: Entry[], today: LocalDate): DayEntryGroup[]`
  - `<SummaryPage />`, `<QuickEntryPage />`

- [ ] **Step 1: Tulis failing unit tests `tests/unit/history-suggest.test.ts` dan `tests/unit/group-entries.test.ts`**

Uji:
- Mengetik `"kotak"` menyarankan catatan sebelumnya dengan frekuensi tertinggi beserta `categoryId`, `fundId`, `accountId` terakhir (nol AI, murni riwayat lokal).
- `groupEntriesByDay` mengelompokkan tanggal `today` sebagai `"Hari ini"`, `today - 1` sebagai `"Kemarin"`, dan tanggal lain format Indonesia (`"Jumat, 16 Okt 2026"`).

- [ ] **Step 2: Jalankan tes — pastikan FAIL**

Run: `npx vitest run tests/unit/history-suggest.test.ts tests/unit/group-entries.test.ts`

- [ ] **Step 3: Implementasikan `SummaryPage.tsx`, `QuickEntryPage.tsx`, `CorrectionDialog.tsx`, `OpeningAdjustmentDialog.tsx`**

Pastikan detail UX berikut terpasang persis sesuai `DESIGN_SPEC.md`:
- **Ringkasan:** kartu saldo + chip Akun/Dana 2 kolom, banner mini Target Dana aktif (jika ada), kolom cari teks + filter dana/akun/kategori, grup harian dengan lingkaran ikon kategori berwarna, tombol `Koreksi` & `Kuitansi` (pada pemasukan), dock bawah `+ Masuk · − Keluar · ⇄ Pindah` (tersembunyi bagi `secretary`/`auditor`).
- **Catat:** segmen horizontal `Masuk | Keluar | Pindah`, kolom nominal besar dengan `formatRupiahInput` live + tombol cepat `+000` + toggle/bar kalkulator inline memakai `evaluateRupiahExpression` yang menampilkan hasil bulat real-time, autocomplete riwayat 1 ketuk, konfirmasi eksplisit transfer dari *Dana Terikat*, dan dock bawah **`Simpan`** + **`Simpan & catat lagi`** (mempertahankan `commandId` pada retry bila jaringan error; membuat `commandId` baru setelah commit sukses).

- [ ] **Step 4: Jalankan unit tests, typecheck & build**

Run: `npx vitest run tests/unit/history-suggest.test.ts tests/unit/group-entries.test.ts && npm run typecheck && npm run build`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/client/features/ledger/ src/client/App.tsx tests/unit/history-suggest.test.ts tests/unit/group-entries.test.ts
git commit -m "feat(client): add daily-grouped summary with search and fast Rupiah quick-entry with inline calculator"
```

---

### Task 10: Frontend Laporan 3 Mode, Canvas WA Poster (PNG), Kuitansi Donasi & Masjid Hub

**Files:**
- Create: `src/client/features/reports/poster-canvas.ts`
- Create: `src/client/features/reports/receipt-canvas.ts`
- Create: `src/client/features/reports/CategoryChartSvg.tsx`
- Create: `src/client/features/reports/ReportsPage.tsx`
- Create: `src/client/features/masjid/MasjidHubPage.tsx`
- Create: `src/client/features/masjid/TargetsPage.tsx`
- Create: `src/client/features/masjid/TeamInvitesPage.tsx`
- Create: `src/client/features/masjid/PublicSettingsPage.tsx`
- Create: `src/client/features/masjid/MastersPage.tsx`
- Create: `src/client/features/masjid/ImportExportPage.tsx`
- Create: `src/client/features/masjid/image-compress.ts`
- Modify: `src/client/App.tsx`
- Test: `tests/unit/poster-receipt-model.test.ts`

**Out of Scope (DILARANG):**
- Jangan memuat font eksternal saat menggambar Canvas (pakai system sans-serif stack lokal).
- Jangan menaruh `privateNote` atau `reason` pada model Poster WA, Kuitansi, Salin Teks, CSV, maupun Cetak A4.
- Jangan membuat layar Jadwal/Inventaris/Zakat/Kurban/TV di Gelombang 1 (pada `MasjidHubPage`, tampilkan label jujur status *Gelombang 2/3* hanya jika perlu, atau hanya tampilkan menu aktif Gelombang 1 — pilih **hanya menu aktif Gelombang 1** agar nol tombol mati / placeholder!).

**Interfaces:**
- Consumes: `apiClient`, `src/domain/report-modes.ts`, `src/domain/terbilang.ts`, `src/domain/bank-presets.ts`, `src/features/reports/csv.ts` (diport ke `src/client/features/reports/csv.ts`)
- Produces:
  - `export function renderFridayPosterPng(model: PosterReportData): Promise<Blob>` (`1080×1350`)
  - `export function renderDonationReceiptPng(model: ReceiptData): Promise<Blob>`
  - `<ReportsPage />`, `<MasjidHubPage />` dan sub-layar Target Dana, Tim & Undangan WA, Pengaturan Publik/Logo/QRIS, Master Kas (termasuk toggle *Dana Terikat*), Impor CSV/v0.1.0 & Ekspor JSON.

- [ ] **Step 1: Tulis failing unit test `tests/unit/poster-receipt-model.test.ts`**

Uji:
- Model Poster WA menyusun teks ringkas bebas newline palsu, menampilkan saldo awal, masuk, keluar, saldo akhir, top kategori, tanggal terbit, dan tidak pernah memuat `privateNote`/`reason`.
- Model Kuitansi Donasi menyertakan nominal terformat + `rupiahTerbilang(amount)` + keterangan publik.

- [ ] **Step 2: Jalankan tes — pastikan FAIL**

Run: `npx vitest run tests/unit/poster-receipt-model.test.ts`

- [ ] **Step 3: Implementasikan `ReportsPage.tsx`, `CategoryChartSvg.tsx`, `poster-canvas.ts`, `receipt-canvas.ts`, dan seluruh layar `MasjidHubPage`**

Pastikan `PublicSettingsPage.tsx` mengompres gambar logo & QRIS di browser via `image-compress.ts` menjadi WebP/PNG `<= 100 KB` sebelum mengirim ke `PATCH /api/masjids/:id`, serta menyediakan tombol 1 ketuk salin link `/m/<slug>`.
Pastikan `MasjidHubPage.tsx` hanya menampilkan kartu menu yang fungsional di Gelombang 1 (nol tombol "Coming soon" mati) dan menyembunyikan aksi di luar izin peran pengguna.

- [ ] **Step 4: Jalankan unit tests, typecheck & build**

Run: `npx vitest run tests/unit/ && npm run typecheck && npm run build`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/client/features/reports/ src/client/features/masjid/ src/client/App.tsx tests/unit/poster-receipt-model.test.ts
git commit -m "feat(client): add 3-mode reports, local Canvas WA poster & receipt, and Masjid Hub screens"
```

---

### Task 11: Halaman Publik (`/m/:slug`), Full-Stack Playwright E2E Suite & Cleanup Legacy Code/Docs

**Files:**
- Create: `src/client/features/public/PublicMasjidPage.tsx`
- Modify: `src/client/App.tsx`
- Modify: `playwright.config.ts`
- Create: `tests/e2e/support/cloud-server.ts` (menjalankan Worker + D1 lokal bersih untuk E2E)
- Create: `tests/e2e/wave1-auth-rbac.spec.ts`
- Create: `tests/e2e/wave1-ledger-reports.spec.ts`
- Create: `tests/e2e/wave1-import-public.spec.ts`
- Remove: file legacy v0.1.0 offline/portable yang sudah tergantikan di `src/app/`, `src/storage/`, `src/offline/`, `src/features/`, `scripts/build-portable.mjs`, `scripts/verify-artifacts.mjs`, dan tes lama khusus portable (arsip tetap utuh di tag git `v0.1.0` & commit `39b6191`)
- Modify: `AGENTS.md` (perbarui seksi tooling ke gerbang v2.0), `docs/ACCEPTANCE_MATRIX.md` (catat hasil uji aktual Gelombang 1), `CHANGELOG.md`

**Out of Scope (DILARANG):**
- Jangan menjalankan `npx playwright install`.
- Jangan push ke GitHub atau deploy ke Cloudflare produksi tanpa izin eksplisit owner.

**Interfaces:**
- Consumes: `GET /api/public/:slug/summary`, `CategoryChartSvg.tsx`, seluruh layar Gelombang 1
- Produces:
  - `<PublicMasjidPage slug={slug} />` (responsif HP & desktop, tanpa login, menampilkan profil, QRIS, kas Jumat, grafik kategori, progress Target Dana, dan status bersih saat masjid menyembunyikan halaman publik)
  - Suite E2E lengkap memverifikasi FR-01..FR-10, NFR-01..NFR-06, 0 overflow `360px` & zoom 200%, dan target sentuh `>=44px`

- [ ] **Step 1: Tulis `PublicMasjidPage.tsx` & hubungkan rute `/m/:slug` di `src/client/App.tsx`**

- [ ] **Step 2: Tulis 3 suite E2E Playwright (`wave1-auth-rbac.spec.ts`, `wave1-ledger-reports.spec.ts`, `wave1-import-public.spec.ts`)**

Pastikan skenario E2E menguji:
1. Daftar Ketua → Buat Masjid → Buat link undangan WA untuk Bendahara & Pengawas → buka link undangan di konteks browser terpisah → verifikasi Bendahara bisa catat kas, Pengawas hanya baca tanpa tombol catat.
2. Catat cepat pakai tombol `000` + kalkulator `50000*8+20000*15` (= `Rp700.000`) + saran riwayat lokal + `Simpan & catat lagi`, koreksi reversal, dan konflik 2 tab `409 STALE_REVISION`.
3. Laporan 3 mode (Pekan Jumat `sat_fri`/`fri_thu`, Per Kategori + grafik SVG, Bulanan), klik `Poster WA (PNG)` menghasilkan blob PNG non-kosong valid (`89 50 4E 47`), buat Kuitansi Donasi berterbilang, salin teks, dan CSV bebas formula.
4. Target Dana tampil di Ringkasan & `/m/:slug`; impor JSON `v0.1.0` Golden Fixture cocok saldo `Rp1.120.000`; ekspor JSON berhasil.
5. Halaman publik `/m/:slug` tanpa login memuat saldo & target, tidak memuat teks `privateNote`/`reason`/email, dan 0 horizontal overflow di `360×800`, `390×844`, `1280×720`, serta zoom 200% (`683×384`), dengan target sentuh `>=44px`.

- [ ] **Step 3: Bersihkan file legacy offline/portable v0.1.0 yang sudah digantikan & selaraskan `vite.config.ts`, `eslint.config.js`, `vitest.config.ts`, `package.json` (`idb`/`fake-indexeddb`/`parse5` dihapus jika tidak lagi dipakai), `AGENTS.md`, `docs/ACCEPTANCE_MATRIX.md`, `CHANGELOG.md`**

- [ ] **Step 4: Jalankan SEMUA 5 Hard-Rule Gates**

```powershell
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e
```

Expected: SEMUA 5 perintah exit code `0`, 0 kegagalan, 0 warning lint.

- [ ] **Step 5: Commit final Gelombang 1 (lokal — tunggu izin owner sebelum push/deploy)**

```powershell
git add src/ tests/ scripts/ playwright.config.ts eslint.config.js vitest.config.ts AGENTS.md docs/ACCEPTANCE_MATRIX.md CHANGELOG.md
git commit -m "feat(v2): complete Wave 1 Cloud Multi-Masjid foundation, Kas Plus, WA poster, targets, and public page"
```
