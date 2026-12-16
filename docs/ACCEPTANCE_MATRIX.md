# Acceptance dan bukti yang wajib dikumpulkan

Versi 0.3 (status T10, 2026-10-24). PASS berarti tes otomatis di Windows Chrome 156 lolos, bukan bukti perangkat nyata, pengguna, atau rilis. Ringkasan bukti: `docs/release/mvp-acceptance.md`.

| Requirement | Task pemilik | Skenario penerimaan | Bukti | Status T10 (2026-10-24) |
|---|---|---|---|---|
| FR-01 | T01,T04 | Tanpa akun, buat buku valid/invalid, persist setelah reopen | `tests/e2e/ledger.spec.ts` (FR-01 ×5), `tests/e2e/acceptance.spec.ts` primary journey | PASS (otomatis, Windows Chrome) |
| FR-02 | T02,T03,T04 | Nominal/tanggal, repeat command, storage error | `tests/unit/money.test.ts`, `primitives.test.ts`, `commands.test.ts`; `tests/integration/repository.test.ts`; `tests/e2e/ledger.spec.ts` (FR-02 ×6) | PASS (otomatis) |
| FR-03 | T02,T04,T05 | Transfer 300k tidak menjadi income; total tetap | `tests/unit/transfer.test.ts`, `report.test.ts`; `acceptance.spec.ts` (laporan 17–23 Okt: income 200.000, transfer masuk/keluar 300.000, Kas/Bank per akun) | PASS (otomatis) |
| FR-04 | T02,T04 | Koreksi 100k→80k, original retained, double reversal ditolak | `tests/unit/correction.test.ts`, `commands.test.ts`; `ledger.spec.ts` (FR-04); `acceptance.spec.ts` (koreksi expense via UI, expense laporan 80.000, 6 entry di file) | PASS (otomatis) |
| FR-05 | T05 | Rentang Jumat, filter dana/akun, year boundary | `tests/unit/report-period.test.ts`, `report-view.test.ts`; `reports.spec.ts` (FR-05 ×3); `acceptance.spec.ts` | PASS (otomatis) |
| FR-06 | T05 | PDF via print, teks, CSV escaping, privateNote disembunyikan | `tests/unit/report-output.test.ts`, `report-print.test.ts`; `reports.spec.ts` (FR-06 ×6, `window.print` distub) | PARTIAL — printer fisik/A4 multi-halaman dan buka CSV di Excel/LibreOffice NOT RUN |
| FR-07 | T07 | BOM/quoted newline/delimiter; invalid batch rollback; repeat import | `tests/unit/csv-parser.test.ts`, `csv-import-preview.test.ts`; `tests/integration/csv-import.test.ts`; `import.spec.ts` | PASS (otomatis) |
| FR-08 | T06 | JSON lengkap; download bukan verified restore | `tests/unit/backup-codec.test.ts`; `backup.spec.ts` (A03); `acceptance.spec.ts` (file = golden, ringkasan domain dari file = laporan UI) | PASS (otomatis) |
| FR-09 | T03,T06 | Perangkat baru, bad schema/reference, forced replace failure | `tests/integration/backup.test.ts`; `backup.spec.ts`; `acceptance.spec.ts` (restore konteks baru PWA + portable, file versi baru/oversize/terpotong ditolak) | PARTIAL — otomatis PASS; drill perangkat nyata/profil bersih manual NOT RUN |
| FR-10 | T08 | Install/cache ready, cold reopen offline dan catat | `offline.spec.ts`; `acceptance.spec.ts` (setelah update, server mati, buka ulang offline) | PARTIAL — emulasi offline + server dimatikan PASS; jaringan fisik putus dan Android NOT RUN |
| FR-11 | T01,T08 | file URL tanpa internet, buka/edit/save/reopen | `distribution.spec.ts`, `portable-save.spec.ts`, `offline.spec.ts` FR-11; `acceptance.spec.ts` (cadangan PWA dipulihkan di portable, 0 request http(s)) | PARTIAL — Windows Chrome otomatis PASS; Edge BLOCKED (policy), file picker OS manual dan Android NOT RUN |
| FR-12 | T03,T09 | Stale tab, quota/DB denied, dirty portable, update waiting | `tests/integration/indexed-db-failures.test.ts`, `recovery.test.ts`; `recovery-ui.spec.ts`; `offline.spec.ts`; `acceptance.spec.ts` failure journey | PARTIAL — simulasi PASS; quota/eviction browser nyata NOT RUN |
| NFR-01–03 | T10 | 10k transaksi biasa ditambah koreksi, file caps, output budget/performance | `tests/fixtures/maximum-book.ts`, `tests/unit/maximum-book.test.ts`, `capacity.test.ts`; `docs/release/capacity-measurements.json`, `docs/release/browser-measurements.json`, `docs/release/mvp-acceptance.md` | NFR-01 PASS (otomatis); NFR-02 **PASS** setelah final fix wave di Chrome desktop headless pada buku maksimum: simpan p95 195 ms (target ≤500 ms; sebelumnya 1.025 ms FAIL) dan Ringkasan p95 63 ms (target ≤2 s; sebelumnya 3,9 s FAIL), restore ≤0,7 s, laporan setahun 1,1 s; Node memory/fake-indexeddb simpan+ringkasan p95 198/270 ms. NFR-03 PASS (ukuran build); Android/perangkat lemah NOT RUN |
| NFR-04 | T08,T10 | Tidak ada runtime dependency jaringan atau data egress | `distribution.spec.ts`, `offline.spec.ts` FR-10/NFR-04, `acceptance.spec.ts` (portable 0 request); `npm run verify:artifacts` | PARTIAL — log request Playwright PASS; network trace perangkat nyata NOT RUN |
| NFR-05 | T03,T06 | Atomic failure preserves original | `tests/integration/indexed-db-failures.test.ts` (`abortAfterWrite`), `backup.test.ts`; `acceptance.spec.ts` (transaksi IDB di-abort setelah put, reload = buku sama) | PASS (otomatis; fake-indexeddb + Chrome IndexedDB) |
| NFR-06 | T04,T09,T10 | Keyboard, contrast, touch, 200% zoom | `tests/unit/contrast.test.ts`; `ledger.spec.ts`, `reports.spec.ts`, `import.spec.ts`, `recovery-ui.spec.ts` (NFR-06) | PARTIAL — keyboard/kontras/360 px/200% otomatis PASS; pembaca layar dan checklist manual NOT RUN |

## Golden financial fixture

Tanggal mulai 2026-10-01; dana operational dan building; akun cash dan bank. Opening operational/cash 1.000.000. Income operational/cash 200.000 tanggal 2026-10-17. Expense operational/cash 100.000 tanggal 2026-10-18. Transfer tanggal 2026-10-19: operational/cash -300.000, operational/bank +300.000. Koreksi expense menjadi 80.000 melalui reversal + replacement pada tanggal 2026-10-18. Saldo consolidated 1.120.000; cash 820.000; bank 300.000. Report 17–23 Oktober: opening 1.000.000, income 200.000, expense 80.000, consolidated transfer net nol, closing 1.120.000.

## Release gate

Catat build ID, lockfile hash, Node/browser/OS versions, desktop dan Android device, perintah/exit code, fixture checksum, hasil print, ukuran asset, performa dan known issues. Sukses unit/build bukan bukti offline portable/recovery. Pilot manusia belum termasuk sebelum peserta direkrut.

## Audit v0.2 — additional mandatory scenarios

| Finding | Owner task | Acceptance yang akan dibuktikan | Status |
|---|---|---|---|
| A01 | T02,T05 | Opening tepat tanggal from dan periode setelah startDate sama-sama merekonsiliasi | PASS (otomatis) — `tests/unit/opening-report.test.ts` |
| A02 | T02,T04,T05 | Opening salah +200k memakai adjustment, income/expense tetap nol, histori utuh | PASS (otomatis) — `tests/unit/adjustments.test.ts`, `ledger.spec.ts` A02 |
| A03 | T06,T09 | Request/cancel/fail download tetap dirty; read-back identik baru verified; bookId/digest berbeda ditolak | PASS (otomatis) — `backup.spec.ts` A03, `recovery-ui.spec.ts`, `portable-save.spec.ts`, `acceptance.spec.ts` |
| A04 | T02,T07,T10 | 9.999 transaksi+koreksi lolos; 10k intake ditolak tetapi koreksi lolos; byte cap/arsip eksplisit | PASS (otomatis) — `capacity.test.ts`, `maximum-book.test.ts`, `carry-forward.test.ts`, `acceptance.spec.ts` A04, `docs/release/archive-guide.md` |
| A05 | T02,T04,T05 | Reason transfer wajib, tersimpan internal dan tidak bocor ke laporan | PASS (otomatis) — `transfer.test.ts`, `report-output.test.ts`, `ledger.spec.ts` A05 |
| A06 | T01,T10 | G-PLATFORM Android/Windows berbukti; Android gagal berarti disclosure komputer dan owner review | NOT RUN — Android/G-PLATFORM belum diuji; risiko diterima owner (DL-004). Disclosure komputer Windows di `docs/release/support-guide.md` |
| A07 | Semua | Setiap failure penting tes independen, tidak dibatasi kuota testcase | PASS (otomatis) — tes per failure mode di unit/integration/E2E (lihat jumlah di mvp-acceptance) |
| A08 | T00 | Observasi tiga pengurus/walkthrough sebelum engineering penuh atau acceptance risiko eksplisit | UNVALIDATED — 0 sesi observasi; risiko diterima owner (DL-004) |
| A09 | T03,T06,T09 | List/read/export/restore snapshot, retensi tiga, corrupt/missing/stale/quota tetap atomik | PASS (otomatis) — `tests/integration/snapshots.test.ts`, `snapshot-retention.test.ts`, `snapshots.spec.ts` |

Tambahkan pula stale import/restore preview setelah perubahan tab lain; commit wajib memakai identitas preview asli, bukan revision terbaru. Golden fixture lama tetap valid dan Summary kini menyertakan openingMovements=0 serta adjustments=0 untuk rentang 17–23 Oktober.

## Status M0 (2026-10-23, digantikan kolom status T10 di atas)

| Item | Status | Bukti |
|---|---|---|
| FR-11 (shell portable file URL) | PARTIAL — Windows Chrome otomatis (offline emulation, file cycle probe); Edge, mesin tanpa jaringan fisik, file picker asli NOT RUN | `tests/e2e/distribution.spec.ts`, `docs/release/m0-distribution.md` |
| NFR-04 (tanpa request runtime) | PARTIAL — portable 0 request http(s) + CSP connect-src 'none'; PWA hanya same-origin; belum ada fitur data | E2E distribution + `npm run verify:artifacts` |
| Mode build-time (TECH_SPEC §1.2 v0.3) | PARTIAL — unit 20 kasus `resolveMode`; E2E portable via `http:` tetap "Mode portable" + peringatan; verify menolak IndexedDB/SW di portable; `content://` Android NOT RUN | `tests/unit/mode.test.ts`, E2E distribution |
| G-PLATFORM / A06 | NOT RUN — menunggu uji Android owner | checklist `docs/release/m0-distribution.md` |
| G-USER / A08 | UNVALIDATED — 0 sesi | `docs/validation/` |

FR lain tetap NOT RUN.

## Status T10 (2026-10-24)

- Bukti lengkap, perintah dan exit code: `docs/release/mvp-acceptance.md`. Tidak ada klaim rilis; review owner wajib sebelum deployment atau publikasi source.
- NFR-02 (final fix wave, 2026-10-24): PASS di Chrome desktop headless untuk simpan (p95 195 ms) dan Ringkasan (p95 63 ms) pada buku maksimum (10.000 transaksi biasa + 100 koreksi); bukti di `docs/release/mvp-acceptance.md` §5. Perangkat Android/lemah NOT RUN.
- NOT RUN: Android (G-PLATFORM), Edge (BLOCKED policy), printer fisik, jaringan fisik putus, pembaca layar, quota/eviction nyata, buka CSV di Excel/LibreOffice, G-USER (UNVALIDATED).
