# Acceptance Matrix — Masjid Lokal v2.0

**Status:** APPROVED v2.0 (2026-12-17 — persetujuan eksplisit owner `'acc'` atas commit `9eb61f6`)  
**Rujukan spec:** `docs/superpowers/specs/2026-12-17-masjid-lokal-v2-cloud-design.md`  
**Arsip v0.1.0:** Seluruh status penerimaan otomatis MVP offline `v0.1.0` (T10, 1.560 unit/integration + 105 E2E Chrome) tersimpan pada `docs/release/mvp-acceptance.md` dan tag git `v0.1.0`.

## 1. Matriks Penerimaan v2.0 (Per Gelombang)

| ID | Gelombang | Skenario penerimaan utama | Lapisan bukti wajib | Status |
|---|---|---|---|---|
| FR-01 | G1 | Daftar akun (sandi <10 ditolak), login/logout cookie HttpOnly, buat masjid dengan slug unik & master bawaan | Integration Worker+D1 (`auth-rbac.test.ts`) + E2E Chrome (`wave1-auth-rbac.spec.ts`) | VERIFIED (2026-12-17) |
| FR-02 | G1 | Buat link undangan WA, gabung peran berbeda, cek matriks RBAC 4 peran, tolak hapus/turunkan admin terakhir | Integration Worker+D1 (`auth-rbac.test.ts`) + E2E Chrome (`wave1-auth-rbac.spec.ts`) | VERIFIED (2026-12-17) |
| FR-03 | G1 | Input Rupiah dengan titik live, tombol `000`, kalkulator inline (`50000*8+20000*12`), saran riwayat lokal, Simpan & catat lagi, retry `commandId` sama = 1 entry | Unit domain (`commands.test.ts`, `calculator.test.ts`, `history-suggest.test.ts`) + Integration D1 (`ledger-api.test.ts`) + E2E Chrome (`wave1-ledger-reports.spec.ts`) | VERIFIED (2026-12-17) |
| FR-04 | G1 | Transfer antar-dana/akun atomik (tidak jadi income/expense), peringatan Dana Terikat, koreksi reversal+replacement, adjustment saldo awal, konflik `409 STALE_REVISION` | Unit domain (`correction.test.ts`, `transfer.test.ts`, `adjustments.test.ts`) + Integration D1 (`ledger-api.test.ts`) + E2E multi-tab (`wave1-ledger-reports.spec.ts`) | VERIFIED (2026-12-17) |
| FR-05 | G1 | Ringkasan kelompok per hari, ikon kategori berwarna, pencarian teks & filter dana/akun/kategori | Unit view-model (`group-entries.test.ts`, `ledger-helpers.test.ts`) + Integration D1 (`ledger-api.test.ts`) + E2E Chrome (`wave1-ledger-reports.spec.ts`) | VERIFIED (2026-12-17) |
| FR-06 | G1 | Laporan 3 mode (Pekan Jumat `sat_fri` & `fri_thu`, Per Kategori + subtotal + grafik SVG, Bulanan), salin teks, CSV anti-formula-injection, cetak A4 tanpa catatan internal | Unit report/csv (`report-modes.test.ts`, `report-counting.test.ts`) + Integration D1 (`reports-targets.test.ts`) + E2E Chrome (`wave1-ledger-reports.spec.ts`) | VERIFIED (2026-12-17) |
| FR-07 | G1 | Poster Kas Jumat PNG 1080×1350 & Kuitansi Donasi berterbilang dirender lokal tanpa `privateNote`/`reason`, dapat diunduh/dibagikan | Unit formatter/terbilang (`poster-receipt-model.test.ts`, `targets-terbilang.test.ts`) + E2E Canvas PNG check (`wave1-ledger-reports.spec.ts`) | VERIFIED (2026-12-17) |
| FR-08 | G1 | Target Dana Program menghitung progres otomatis dari posting dana/kategori terkait dan tampil di Ringkasan + `/m/:slug` | Unit targets (`targets-terbilang.test.ts`) + Integration D1 (`reports-targets.test.ts`) + E2E Chrome (`wave1-import-public.spec.ts`) | VERIFIED (2026-12-17) |
| FR-09 | G1 | Impor CSV (umum + preset BCA/BSI/Mandiri) atomik & idempoten, migrasi cadangan JSON `v0.1.0` cocok saldo golden fixture, ekspor JSON penuh masjid | Unit parser/digest (`digest.test.ts`, `bank-presets.test.ts`) + Integration D1 (`import-export.test.ts`) + E2E Chrome (`wave1-import-public.spec.ts`) | VERIFIED (2026-12-17) |
| FR-10 | G1 | Halaman Publik `/m/:slug` tanpa login menghormati toggle privasi masjid, menampilkan QRIS/saldo/target, 0 kebocoran `privateNote`/`reason`/email | Integration negative leak test (`public-privacy.test.ts`) + E2E Chrome (`wave1-import-public.spec.ts`) | VERIFIED (2026-12-17) |
| FR-11 | G2 | Jadwal Khatib/Imam/Muazin Jumat, Kajian Rutin, Pengumuman, Salin Pengumuman Jumat Gabungan (Kas + Khatib), sinkron ke `/m/:slug` | Unit schedule/WA (`schedule-inventory.test.ts`, `api-client.test.ts`) + Integration D1/RBAC/Privacy (`schedules-api.test.ts`, `public-privacy.test.ts`) + E2E Chrome (`wave2-schedules-inventory.spec.ts`) | VERIFIED (2026-12-18) |
| FR-12 | G2 | Inventaris Aset + riwayat log perubahan stok/kondisi + cetak/CSV Daftar Serah Terima; terpisah dari saldo kas | Unit inventory/CSV/print (`schedule-inventory.test.ts`) + Integration D1/RBAC/Export/Privacy (`inventory-api.test.ts`, `import-export.test.ts`, `public-privacy.test.ts`) + E2E Chrome (`wave2-schedules-inventory.spec.ts`) | VERIFIED (2026-12-18) |
| FR-13 | G3 | Modul Zakat per musim (uang Rp + beras gram integer), muzaki & mustahik 8 asnaf privat, distribusi & konfirmasi over-distribution, terpisah dari kas, hanya angka agregat di `/m/:slug` | Unit zakat (`seasonal-prayer.test.ts`, `seasonal-helpers.test.ts`) + Integration D1/RBAC/Export/Privacy (`seasonal-api.test.ts`, `import-export.test.ts`, `public-privacy.test.ts`, `migrations.test.ts`) + E2E Chrome (`wave3-seasonal-tv-darkmode.spec.ts`) | VERIFIED (2026-12-18) |
| FR-14 | G3 | Modul Kurban per tahun (tolak peserta ke-8 pada sapi & peserta ke-2 pada kambing secara atomik), status setoran & distribusi daging, terpisah dari kas, nol PII di API publik | Unit qurban (`seasonal-prayer.test.ts`, `seasonal-helpers.test.ts`) + Integration D1/RBAC/Race/Privacy (`seasonal-api.test.ts`, `import-export.test.ts`, `public-privacy.test.ts`) + E2E Chrome (`wave3-seasonal-tv-darkmode.spec.ts`) | VERIFIED (2026-12-18) |
| FR-15 | G3 | Layar TV `/tv/:slug` 16:9: akurasi jadwal sholat lokal Kemenag + koreksi menit, rotasi slide, QRIS, tetap tampil saat jaringan diputus sementara (`Menunggu sinyal` + snapshot lokal) | Unit prayer-times & TV (`seasonal-prayer.test.ts`, `tv-helpers.test.ts`, `api-client.test.ts`) + Integration D1/RBAC/Privacy (`tv-public-api.test.ts`, `public-privacy.test.ts`) + E2E viewport 1280×720 + offline emulation (`wave3-seasonal-tv-darkmode.spec.ts`) | VERIFIED (2026-12-18) |
| NFR-01 | G1–G3 | Isolasi cross-tenant 100% (user Masjid A ditolak di seluruh endpoint Masjid B) & 0 PII leak pada `/api/public/*` (termasuk Zakat/Kurban & TV) | Integration negative security suite (`auth-rbac.test.ts`, `ledger-api.test.ts`, `reports-targets.test.ts`, `import-export.test.ts`, `schedules-api.test.ts`, `inventory-api.test.ts`, `seasonal-api.test.ts`, `tv-public-api.test.ts`, `public-privacy.test.ts`) + E2E Chrome (`wave1-import-public.spec.ts`, `wave2-schedules-inventory.spec.ts`, `wave3-seasonal-tv-darkmode.spec.ts`) | VERIFIED G1–G3 (2026-12-18) |
| NFR-02 | G1–G3 | Golden financial fixture lulus 100%, 0 floating-point, 0 double post, 0 silent overwrite, isolasi kas operasional dari Zakat/Kurban | Unit + Integration D1 (`ledger-api.test.ts`, `reports-targets.test.ts`, `import-export.test.ts`, `seasonal-api.test.ts`) + E2E Chrome (`wave1-ledger-reports.spec.ts`, `wave1-import-public.spec.ts`, `wave3-seasonal-tv-darkmode.spec.ts`) | VERIFIED G1–G3 (2026-12-18) |
| NFR-03 | G1–G3 | Validasi batas unggah logo/QRIS <=100 KB (tolak SVG/oversize), impor <=5 MiB, nol panggilan API pihak ketiga | Integration upload/import (`auth-rbac.test.ts`, `import-export.test.ts`) + E2E network audit (5 suite Chrome) | VERIFIED G1–G3 (2026-12-18) |
| NFR-05 | G1–G3 | WCAG AA kontras (terang, gelap `[data-theme="dark"]`, dan tema TV `dark_emerald`/`high_contrast_light`), target sentuh >=44px, 0 overflow pada 360px & zoom 200%, navigasi keyboard | `contrast.test.ts` (111 tes terang + gelap + 2 tema TV) + E2E multi-viewport 360x800, 390x844, 1280x720, 683x384 (`wave1-import-public.spec.ts`, `wave2-schedules-inventory.spec.ts`, `wave3-seasonal-tv-darkmode.spec.ts`) | VERIFIED G1–G3 (2026-12-18) |
| NFR-06 | G1–G3 | Rate limit login (`429`), token undangan kedaluwarsa/terpakai ditolak, header CSP/nosniff pada seluruh SPA (`/`, `/m/:slug`, `/tv/:slug`, `/gabung/:token`), XSS & formula CSV dinetralkan | Integration (`auth-rbac.test.ts`, `schedules-api.test.ts`, `inventory-api.test.ts`, `seasonal-api.test.ts`, `tv-public-api.test.ts`, `public-privacy.test.ts`) + E2E CSP/invite/CSV (`wave1-auth-rbac.spec.ts`, `wave1-ledger-reports.spec.ts`, `wave1-import-public.spec.ts`, `wave2-schedules-inventory.spec.ts`, `wave3-seasonal-tv-darkmode.spec.ts`) | VERIFIED G1–G3 (2026-12-18) |

## 2. Golden Financial Fixture (Tetap Berlaku di v2.0)
Tanggal mulai `2026-10-01`; dana `Operasional` dan `Pembangunan` (`is_restricted = true`); akun `Kas` dan `Bank`.
- Opening `Operasional/Kas`: `1.000.000`.
- Income `Operasional/Kas` (`2026-10-17`): `200.000`.
- Expense `Operasional/Kas` (`2026-10-18`): `100.000`, kemudian dikoreksi menjadi `80.000` (reversal + replacement).
- Transfer (`2026-10-19`): `Operasional/Kas -300.000` → `Operasional/Bank +300.000` (reason internal).
- **Hasil wajib:** Total `1.120.000` (`Kas 820.000`, `Bank 300.000`). Laporan `2026-10-17..2026-10-23`: `openingBalance 1.000.000`, `openingMovements 0`, `adjustments 0`, `income 200.000`, `expense 80.000`, `transferIn/Out` konsolidasi net `0`, `closingBalance 1.120.000`.
- **Migrasi v0.1.0:** Mengimpor file JSON cadangan `v0.1.0` berisi fixture ini ke v2.0 wajib menghasilkan saldo & laporan yang persis sama.

## 3. Gerbang Rilis Lapangan (Tetap Jujur)
Tes otomatis di komputer pengembangan membuktikan logika, isolasi tenant, keamanan API, dan tata letak browser, tetapi **tidak menggantikan**: uji HP Android nyata, uji Smart TV/browser TV fisik, cek cetak printer A4 & buka CSV di Excel/LibreOffice, serta pilot pengurus masjid nyata (Gelombang 4).

## Pemeriksaan Ramadan

| Perilaku | Bukti yang harus diperiksa |
|---|---|
| Nominal lama tetap, kode terkunci | tests/integration/currency.test.ts |
| Hak akses dan satuan buku | tests/integration/ledger-api.test.ts dan tests/e2e/currency.spec.ts |
| Antarmuka Inggris dan laporan Jumat | tests/e2e/english.spec.ts dan tests/unit/english-wa.test.ts |
| Koreksi, rentang, agenda dan zakat terpisah | tests/unit/ramadan.test.ts |
| Demo tanpa API transaksi, PDF dan laporan pengurus | tests/e2e/ramadan.spec.ts |

PDF otomatis belum membuktikan hasil printer fisik.
