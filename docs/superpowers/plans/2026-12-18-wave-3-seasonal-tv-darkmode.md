# Masjid Lokal v2.0 — Gelombang 3 (Modul D: Zakat & Kurban + Modul E: Layar TV 16:9 & Mode Gelap WCAG AA) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Membangun seluruh **Modul D (Zakat Fitrah/Mal/Fidyah uang Rp + beras gram/kg dengan 8 asnaf privat & Kurban sapi <=7 / kambing 1)**, **Modul E (Mode Layar TV `/tv/:slug` 16:9 dengan kalkulator jadwal sholat lokal Kemenag RI, auto-slide, QRIS, dan ketahanan putus sinyal)**, serta **Mode Gelap (Dark Mode)** yang lulus seluruh pasangan kontras WCAG AA tanpa regresi Gelombang 1 & 2.

**Architecture:** Menambahkan migrasi D1 forward-safe `migrations/0003_wave3.sql` (9 tabel terpagar `masjid_id`), dua izin RBAC baru (`seasonal:write` untuk `admin`/`treasurer`/`secretary`, `tv:write` untuk `admin`/`secretary`), dua modul domain murni (`src/domain/seasonal.ts`, `src/domain/prayer.ts`), dua modul route Worker (`src/worker/routes/seasonal.ts`, `src/worker/routes/tv.ts`), ekstensi allowlist `/api/public/:slug/summary` (hanya agregat zakat/kurban, nol PII), endpoint baru `GET /api/public/:slug/tv`, ekstensi `GET /api/masjids/:id/export/json`, palet `[data-theme="dark"]` di `src/client/ui/tokens.css`, serta layar `SeasonalPage`, `TvSettingsPage`, `TvDisplayPage`, dan integrasi `/m/:slug`.

**Tech Stack:** TypeScript 6.0.3 (strict), React 19.3.1, Vite 8.4.4, `@cloudflare/vite-plugin@2.1.1`, `hono@5.0.3`, `wrangler@4.175.0`, `miniflare@5.20261210.1`, Vitest 5.0.5, Playwright 1.64.1 (Windows system Chrome). Nol dependency npm baru diperlukan.

**Spec:** `docs/superpowers/specs/2026-12-17-masjid-lokal-v2-cloud-design.md` (§3.2, §4.3, §5.2, §6.1, §6.3, §7.4, §9), bersama `specs/PRODUCT_SPEC.md` (FR-13..FR-15, NFR-01..NFR-06), `specs/TECH_SPEC.md` (§2.4, §3.4), `specs/DESIGN_SPEC.md` (§2, §4.2), `specs/USER_FLOW.md` (FLOW-10, FLOW-11), `specs/SECURITY.md`, dan `docs/ACCEPTANCE_MATRIX.md`.

---

## Global Constraints

- Node v24.x (`>=24.0.0 <25`); nol dependency npm baru; nol API eksternal jadwal sholat di runtime.
- Bahasa Indonesia untuk seluruh narasi/UI/pesan error; English untuk identifier, error code, nama tabel/kolom SQL, dan path. DILARANG memakai em-dash (`—`) di copy UI/error/TV/ekspor.
- **Keterpisahan modul ketat:** Zakat & Kurban terpisah total dari saldo kas operasional (dilarang mengubah `entries`, `postings`, atau `masjids.ledger_revision`).
- **Aritmetika bulat murni:** Nominal IDR disimpan sebagai `INTEGER` rupiah; berat beras Zakat disimpan sebagai `INTEGER` gram (`rice_grams`, mis. 2,5 kg = `2500`, 2,8 kg = `2800`) agar nol galat floating-point.
- **RBAC 4 peran ditegakkan server & UI:**
  - Baca Zakat, Kurban, TV settings: semua 4 peran aktif (`ledger:read`).
  - Tulis Zakat & Kurban (`seasonal:write`): `admin`, `treasurer`, `secretary` (`auditor` wajib ditolak `403 FORBIDDEN`).
  - Tulis Pengaturan Layar TV (`tv:write`): `admin`, `secretary` (`treasurer` & `auditor` wajib ditolak `403 FORBIDDEN`).
- **Privasi publik ZERO PII (kritis):** `/api/public/:slug/summary` dan `/api/public/:slug/tv` dilarang keras memuat `muzaki_name`, `zakat_mustahiks.name`, `area`, `priority_note`, `participant_name`, `on_behalf_of`, `recipient_group`, `privateNote`, `reason`, `notes`, email pengurus, atau data inventaris. Hanya angka agregat total yang boleh keluar saat `public_show_seasonal = 1`.
- **CSP `style-src 'self'` & WCAG AA KETAT:** ZERO inline `style={{ ... }}` pada seluruh komponen (termasuk `TvDisplayPage.tsx` dan `SeasonalPage.tsx` — gunakan `<progress>` dan class CSS); ZERO `sessionStorage`; ZERO `localStorage` di luar `src/client/api/read-cache.ts`; seluruh pasangan warna terang **DAN** gelap (`[data-theme="dark"]`) wajib lulus WCAG AA (`>=4.5:1` teks, `>=3:1` batas kontrol & focus ring) di `tests/unit/contrast.test.ts`; nol horizontal overflow pada `360px`, `1280×720`, & zoom 200%; target sentuh `>=44×44px`.
- Jangan ubah `migrations/0001_wave1.sql` atau `migrations/0002_wave2.sql`. Jangan jalankan `npx playwright install`, `git push`, atau `wrangler deploy` otomatis.

## Out of Scope (DILARANG)

- Payment gateway, gateway WhatsApp otomatis, integrasi API jadwal sholat eksternal (MyQuran/Aladhan), billing/iklan, atau klaim fatwa syariah / sertifikasi ISAK/PSAK/UU PDP.
- Mengubah atau menghapus data kas operasional dari aksi Zakat/Kurban.
- Menambah dependency npm baru.

## Hard-Rule Gates (Executable)

Seluruh 5 gerbang wajib exit code `0` sebelum mengklaim Gelombang 3 selesai:

```powershell
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e
```

## Review Focus

Lima kelas input/kegagalan berisiko tinggi yang dipatok langsung ke tes masing-masing task:
1. **Kebocoran PII Zakat & Kurban di `/api/public/:slug/summary` & `/api/public/:slug/tv`:** Seed `muzaki_name = 'RAHASIA-MUZAKI-801'`, `mustahik.name = 'RAHASIA-MUSTAHIK-802'`, `mustahik.area = 'RAHASIA-ALAMAT-803'`, `participant_name = 'RAHASIA-KURBAN-804'`, `on_behalf_of = 'RAHASIA-ATASNAMA-805'`, `recipient_group = 'RAHASIA-PENERIMA-806'` -> kedua endpoint publik wajib 0 kemunculan semua string tersebut dan hanya menampilkan total agregat (Task 3, Task 7).
2. **Kuota peserta Kurban berlebih & race konkurensi:** Menambah peserta ke-8 pada sapi (`max_shares = 7`) atau ke-2 pada kambing/domba (`max_shares = 1`) — termasuk 2 request paralel bersamaan saat slot tersisa 1 — wajib ditolak `409 ANIMAL_FULL` dengan 0 peserta melebihi `max_shares` (Task 1, Task 2).
3. **Floating-point beras Zakat, idempotensi `commandId`, & over-distribusi:** Input beras `2.8` kg dikonversi eksak ke `2800` gram tanpa galat float (`2800.0000000000005`); pengiriman ulang `POST /zakat/receipts` dengan `commandId` sama bersifat idempoten (`200` tanpa baris ganda); distribusi melebihi total penerimaan uang/beras wajib ditolak `400 OVER_DISTRIBUTION_CONFIRM_REQUIRED` kecuali `confirmOverDistribution: true` (Task 1, Task 2).
4. **Akurasi kalkulator jadwal sholat lokal Kemenag RI & batas koordinat/offset:** Jakarta (`-6.2088, 106.8456`, WIB), Makassar (`-5.1477, 119.4327`, WITA), Jayapura (`-2.5916, 140.6690`, WIT) menghasilkan 5 waktu sholat terurut `subuh < terbit < dzuhur < ashar < maghrib < isya` dalam rentang astronomis wajar + offset menit diterapkan presisi + hitung mundur lintas tengah malam menuju Subuh besok tepat; koordinat luar batas `lat > 90` atau `slideSeconds < 5` ditolak `400` (Task 1, Task 3).
5. **Kontras WCAG AA Mode Gelap & ketahanan sinyal putus `/tv/:slug`:** Seluruh pasangan warna `[data-theme="dark"]` di `src/client/ui/tokens.css` lulus `>=4.5:1` / `>=3:1` di `tests/unit/contrast.test.ts`; saat jaringan putus di Chrome (`setOffline(true)` / aborted `/api/public/:slug/tv`), `/tv/:slug` tetap menampilkan jam, 5 waktu sholat lokal, slide terakhir dari `read-cache.ts`, dan indikator halus `"Menunggu sinyal"` dengan 0 error halaman/CSP (Task 4, Task 6, Task 7).

---

### Task 1: D1 Migration (`0003_wave3.sql`), Shared Wave 3 RBAC/Contracts & Pure Domain (`seasonal.ts`, `prayer.ts`)

**Files:**
- Create: `migrations/0003_wave3.sql`
- Modify: `tests/integration/migrations.test.ts` (27 tabel total: 13 W1 + 5 W2 + 9 W3 + constraint checks)
- Modify: `src/shared/rbac.ts` (tambahkan `'seasonal:write'` dan `'tv:write'`)
- Modify: `src/shared/contracts.ts` (seluruh DTO Zakat, Kurban, TV Settings, `PublicSeasonalAggregateDto`, `PublicTvDto`, plus error codes `'ANIMAL_FULL'`, `'OVER_DISTRIBUTION_CONFIRM_REQUIRED'`, `'PERIOD_CLOSED'`)
- Create: `src/domain/seasonal.ts`
- Create: `src/domain/prayer.ts`
- Modify: `tests/unit/rbac.test.ts`
- Create: `tests/unit/seasonal-prayer.test.ts`

**Out of Scope (DILARANG):**
- Jangan mengubah `migrations/0001_wave1.sql`, `migrations/0002_wave2.sql`, `src/worker/*`, `src/client/*`, atau `package.json`.

**Interfaces:**
- Produces: `migrations/0003_wave3.sql`, `seasonal:write` & `tv:write` permissions, all Wave 3 DTOs, `src/domain/seasonal.ts` (`ZAKAT_ASNAF`, `ZAKAT_KINDS`, `QURBAN_SPECIES`, `parseKgToGrams`, `formatRiceGrams`, `defaultMaxSharesForSpecies`, `summarizeZakatPeriod`, `summarizeQurbanPeriod`), and `src/domain/prayer.ts` (`calculatePrayerTimes`, `findNextPrayer`, `INDONESIAN_CITY_PRESETS`).

- [ ] **Step 1: Tulis failing tests (`tests/unit/rbac.test.ts`, `tests/unit/seasonal-prayer.test.ts`, `tests/integration/migrations.test.ts`)**
- [ ] **Step 2: Jalankan tes — pastikan FAIL**
- [ ] **Step 3: Tulis `migrations/0003_wave3.sql`, perbarui `src/shared/rbac.ts` & `src/shared/contracts.ts`, implementasikan `src/domain/seasonal.ts` & `src/domain/prayer.ts`**
- [ ] **Step 4: Jalankan `npx vitest run tests/unit/rbac.test.ts tests/unit/seasonal-prayer.test.ts tests/integration/migrations.test.ts && npm run typecheck && npm run lint && npm test`**
- [ ] **Step 5: Commit** (`feat(wave3): add 0003_wave3 D1 migration, Wave 3 RBAC/contracts, and pure seasonal/prayer domain modules`)

---

### Task 2: Worker API Modul D — Zakat & Kurban (`src/worker/routes/seasonal.ts`)

**Files:**
- Create: `src/worker/routes/seasonal.ts`
- Modify: `src/worker/app.ts`
- Create: `tests/integration/seasonal-api.test.ts`

**Out of Scope (DILARANG):**
- Jangan membangun `tv-settings` atau `/api/public/:slug/tv` di task ini (Task 3).
- Jangan mengubah tabel kas (`entries`, `postings`, `masjids.ledger_revision`).

**Interfaces:**
- Produces:
  - `GET/POST/PATCH /api/masjids/:id/zakat/periods`
  - `GET/POST /api/masjids/:id/zakat/receipts` (`commandId` UUID v4 idempoten, integer IDR + integer `riceGrams`)
  - `GET/POST/PATCH /api/masjids/:id/zakat/mustahiks` (8 asnaf)
  - `GET/POST/PATCH /api/masjids/:id/zakat/distributions` (`400 OVER_DISTRIBUTION_CONFIRM_REQUIRED` bila melebihi penerimaan tanpa `confirmOverDistribution: true`)
  - `GET/POST/PATCH /api/masjids/:id/qurban/periods`
  - `GET/POST/PATCH /api/masjids/:id/qurban/animals` (`cow` max 7, `goat`/`sheep` max 1)
  - `GET/POST/PATCH /api/masjids/:id/qurban/participants` (guard atomik `409 ANIMAL_FULL` termasuk race konkurensi `Promise.all`!)
  - `GET/POST /api/masjids/:id/qurban/distributions`

- [ ] **Step 1: Tulis failing integration tests `tests/integration/seasonal-api.test.ts` (FR-13, FR-14, Review Focus #2 & #3)**
- [ ] **Step 2: Jalankan tes — pastikan FAIL**
- [ ] **Step 3: Implementasikan `src/worker/routes/seasonal.ts` dan daftarkan di `src/worker/app.ts`**
- [ ] **Step 4: Jalankan `npx vitest run tests/integration/seasonal-api.test.ts && npm run typecheck && npm run lint && npm test`**
- [ ] **Step 5: Commit** (`feat(worker): add Wave 3 Zakat and Kurban APIs with idempotent receipts and atomic share caps`)

---

### Task 3: Worker API Modul E — TV Settings, Public `/api/public/:slug/tv`, Public Seasonal Aggregate & Full JSON Export Extension

**Files:**
- Create: `src/worker/routes/tv.ts`
- Modify: `src/worker/routes/public.ts` (perluas `/api/public/:slug/summary` dengan `seasonal` agregat nol PII + tambahkan `GET /api/public/:slug/tv`)
- Modify: `src/worker/routes/import-export.ts` (perluas `GET /api/masjids/:id/export/json` menyertakan seluruh 9 tabel Wave 3)
- Modify: `src/worker/app.ts`
- Modify: `src/shared/contracts.ts` (ketatkan `PublicSummaryDto.seasonal: PublicSeasonalAggregateDto | null` dan field Wave 3 pada `MasjidExportDto`)
- Create: `tests/integration/tv-public-api.test.ts`
- Modify: `tests/integration/public-privacy.test.ts` (perbarui ekspektasi `/api/public/:slug/tv` dari 404 out-of-scope ke 200 saat aktif / 404 saat nonaktif + uji 0 PII leak Zakat & Kurban!)
- Modify: `tests/integration/import-export.test.ts` (verifikasi 9 tabel Wave 3 terekspor penuh & terisolasi per masjid)

**Out of Scope (DILARANG):**
- Jangan mengubah `src/domain/*`, `migrations/*`, atau UI client fitur baru.

**Interfaces:**
- Produces: `GET/PUT /api/masjids/:id/tv-settings` (`tv:write`), `GET /api/public/:slug/tv` (`PublicTvDto`), `PublicSummaryDto.seasonal` (strict aggregate, zero PII), extended `MasjidExportDto`.

- [ ] **Step 1: Tulis failing integration tests `tests/integration/tv-public-api.test.ts` dan perluas `public-privacy.test.ts` & `import-export.test.ts` (Review Focus #1 & #4)**
- [ ] **Step 2: Jalankan tes — pastikan FAIL**
- [ ] **Step 3: Implementasikan `src/worker/routes/tv.ts`, perbarui `public.ts`, `import-export.ts`, `app.ts`, `contracts.ts`**
- [ ] **Step 4: Jalankan `npx vitest run tests/integration/ && npm run typecheck && npm run lint && npm test`**
- [ ] **Step 5: Commit** (`feat(worker): add Wave 3 TV settings/public TV API, zero-PII seasonal aggregates, and full JSON export`)

---

### Task 4: Mode Gelap WCAG AA (`tokens.css` + `contrast.test.ts`), Theme Switcher, Routing `/tv/:slug` & Wave 3 API Client

**Files:**
- Modify: `src/client/ui/tokens.css` (tambahkan blok `[data-theme="dark"]` lulus WCAG AA untuk seluruh pasangan warna)
- Modify: `src/client/ui/global.css` (dukungan tema gelap pada kartu, nav pil, badge kategori, form, dan fokus)
- Modify: `tests/unit/contrast.test.ts` (verifikasi otomatis seluruh pasangan WCAG AA untuk **Light DAN Dark** theme!)
- Modify: `src/client/api/read-cache.ts` (tambahkan `readThemePreference`/`writeThemePreference` serta `readTvSnapshot`/`writeTvSnapshot` — tetap nol token/sandi!)
- Modify: `src/client/api/client.ts` (tambahkan seluruh typed methods Wave 3: Zakat, Kurban, TV Settings, `getPublicTv`, plus `publicShowSeasonal` pada `updateMasjid`)
- Modify: `src/client/routing.ts` (tambahkan route `{ kind: 'tv', slug }`)
- Modify: `src/client/App.tsx` (terapkan preferensi tema ke `document.documentElement.dataset.theme`, sediakan toggle tema di shell/MasjidHub, dan hubungkan slot rute `/tv/:slug`)
- Modify: `tests/unit/api-client.test.ts` (uji helper tema/TV snapshot + tetap tegakkan guard nol inline `style`, nol em-dash, nol `localStorage` luar `read-cache.ts`)

**Out of Scope (DILARANG):**
- Jangan membangun `SeasonalPage.tsx`, `TvSettingsPage.tsx`, atau `TvDisplayPage.tsx` penuh di task ini (Task 5–6).

- [ ] **Step 1: Perluas `tests/unit/contrast.test.ts` untuk mengukur tema gelap + perbarui `tests/unit/api-client.test.ts` — pastikan FAIL**
- [ ] **Step 2: Implementasikan token `[data-theme="dark"]`, theme preference + TV snapshot cache di `read-cache.ts`, typed Wave 3 `apiClient`, routing `/tv/:slug`, dan theme switcher di `App.tsx`**
- [ ] **Step 3: Jalankan `npx vitest run tests/unit/ && npm run typecheck && npm run lint && npm run build`**
- [ ] **Step 4: Commit** (`feat(client): add WCAG AA dark mode tokens, theme switcher, /tv/:slug route, and Wave 3 API client`)

---

### Task 5: Frontend Modul D UI — Zakat & Kurban (`SeasonalPage.tsx`) + Toggle Publik Musiman

**Files:**
- Create: `src/client/features/seasonal/SeasonalPage.tsx`
- Modify: `src/client/features/masjid/MasjidHubPage.tsx` (aktifkan kartu *"Zakat & Kurban"* untuk semua peran)
- Modify: `src/client/features/masjid/PublicSettingsPage.tsx` (aktifkan toggle `publicShowSeasonal` dengan catatan privasi agregat)
- Modify: `src/client/features/masjid/ImportExportPage.tsx` (perbarui deskripsi ekspor JSON mencakup Zakat, Kurban & pengaturan TV)
- Modify: `src/client/ui/global.css`

**Out of Scope (DILARANG):**
- Jangan membangun `TvSettingsPage.tsx` atau `TvDisplayPage.tsx` di task ini (Task 6).
- Nol inline `style={{ ... }}`, nol em-dash (`—`), nol perubahan pada saldo kas operasional.

- [ ] **Step 1: Implementasikan `src/client/features/seasonal/SeasonalPage.tsx` (tab `Zakat` & `Kurban`, RBAC `seasonal:write`, konversi kg->gram via `parseKgToGrams`, idempotensi `commandId`, konfirmasi over-distribusi, kuota sapi <=7 / kambing 1 via `<progress>`)**
- [ ] **Step 2: Hubungkan `SeasonalPage` di `MasjidHubPage.tsx`, toggle `publicShowSeasonal` di `PublicSettingsPage.tsx`, dan perbarui deskripsi `ImportExportPage.tsx`**
- [ ] **Step 3: Jalankan `npx vitest run tests/unit/ && npm run typecheck && npm run lint && npm run build`**
- [ ] **Step 4: Commit** (`feat(client): add Wave 3 Zakat and Kurban management UI and public seasonal toggle`)

---

### Task 6: Frontend Modul E UI — Pengaturan Layar TV (`TvSettingsPage.tsx`), Layar TV 16:9 (`/tv/:slug`, `TvDisplayPage.tsx`) & Agregat Publik `/m/:slug`

**Files:**
- Create: `src/client/features/tv/TvSettingsPage.tsx`
- Create: `src/client/features/tv/TvDisplayPage.tsx`
- Modify: `src/client/features/masjid/MasjidHubPage.tsx` (aktifkan kartu *"Layar TV Masjid (/tv/:slug)"* + salin link `/tv/:slug` + buka layar TV)
- Modify: `src/client/features/public/PublicMasjidPage.tsx` (tampilkan kartu agregat Zakat/Kurban saat `summary.seasonal !== null`, nol PII!)
- Modify: `src/client/App.tsx` (mount `<TvDisplayPage slug={route.slug} />` pada rute `/tv/:slug`)
- Modify: `src/client/ui/global.css` (tata letak widescreen 16:9 TV kontras tinggi untuk tema `dark_emerald` dan `high_contrast_light`, nol inline `style`!)

**Out of Scope (DILARANG):**
- Jangan memanggil API eksternal untuk jadwal sholat (100% lokal lewat `src/domain/prayer.ts`).
- Jangan menampilkan data pribadi `muzaki`/`mustahik`/peserta kurban/inventaris/`privateNote`/`notes` di `TvDisplayPage` maupun `PublicMasjidPage`.
- Nol inline `style={{ ... }}`, nol em-dash (`—`).

- [ ] **Step 1: Implementasikan `TvSettingsPage.tsx` (preset kota Indonesia + lat/lng, offset 5 waktu sholat, durasi slide, toggle slide & QRIS, tema TV, salin link `/tv/:slug`, RBAC `tv:write`)**
- [ ] **Step 2: Implementasikan `TvDisplayPage.tsx` (16:9 widescreen, jam digital lokal, 5 waktu sholat + hitung mundur berikutnya via `calculatePrayerTimes` & `findNextPrayer`, rotasi slide otomatis, panel QRIS, refresh 5 menit, snapshot fallback `readTvSnapshot`/`writeTvSnapshot` + indikator halus `"Menunggu sinyal"` saat offline)**
- [ ] **Step 3: Perbarui `MasjidHubPage.tsx`, `PublicMasjidPage.tsx`, `App.tsx`, dan `global.css`**
- [ ] **Step 4: Jalankan `npx vitest run tests/unit/ && npm run typecheck && npm run lint && npm run build`**
- [ ] **Step 5: Commit** (`feat(client): add Wave 3 TV settings, 16:9 offline-resilient TV display, and public seasonal aggregates`)

---

### Task 7: Full-Stack Wave 3 Playwright Chrome E2E Suite (`wave3-seasonal-tv-darkmode.spec.ts`) & Final Documentation Sync

**Files:**
- Create: `tests/e2e/wave3-seasonal-tv-darkmode.spec.ts`
- Modify: `docs/ACCEPTANCE_MATRIX.md` (perbarui FR-13, FR-14, FR-15 & NFR-05 Mode Gelap ke `VERIFIED (2026-12-18)`; pertahankan batas uji lapangan di §3)
- Modify: `CHANGELOG.md`, `README.md`, `AGENTS.md` (selaraskan seluruh 5 modul A–E dalam 3 gelombang selesai & terverifikasi lokal, `0003_wave3.sql`)

**Out of Scope (DILARANG):**
- Jangan jalankan `npx playwright install`, `git push`, atau `wrangler deploy`.

- [ ] **Step 1: Tulis `tests/e2e/wave3-seasonal-tv-darkmode.spec.ts` menguji Zakat, Kurban (7/1 share cap), RBAC (`auditor`/`treasurer`/`secretary`), `/m/:slug` zero PII leak, `/tv/:slug` 16:9 (`1280×720`) + simulasi sinyal putus (`setOffline(true)` -> `"Menunggu sinyal"` + jam/sholat/slide tetap hidup), dan Mode Gelap (`[data-theme="dark"]`) + 0 CSP/page/console error + 0 overflow `360px`/`1280px`/`683×384` + target sentuh `>= 44px`**
- [ ] **Step 2: Selaraskan `docs/ACCEPTANCE_MATRIX.md`, `CHANGELOG.md`, `README.md`, dan `AGENTS.md`**
- [ ] **Step 3: Jalankan SEMUA 5 Hard-Rule Gates (wajib exit 0, 5/5 Playwright specs lulus!)**

```powershell
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e
```

- [ ] **Step 4: Commit final Gelombang 3** (`feat(v2): complete Wave 3 Zakat, Kurban, 16:9 offline-resilient TV display, and WCAG AA dark mode`)
