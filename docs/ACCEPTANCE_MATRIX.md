# Acceptance Matrix — Masjid Lokal v2.0

**Status:** APPROVED v2.0 (2026-12-17 — persetujuan eksplisit owner `'acc'` atas commit `9eb61f6`)  
**Rujukan spec:** `docs/superpowers/specs/2026-12-17-masjid-lokal-v2-cloud-design.md`  
**Arsip v0.1.0:** Seluruh status penerimaan otomatis MVP offline `v0.1.0` (T10, 1.560 unit/integration + 105 E2E Chrome) tersimpan pada `docs/release/mvp-acceptance.md` dan tag git `v0.1.0`.

## 1. Matriks Penerimaan v2.0 (Per Gelombang)

| ID | Gelombang | Skenario penerimaan utama | Lapisan bukti wajib | Status |
|---|---|---|---|---|
| FR-01 | G1 | Daftar akun (sandi <10 ditolak), login/logout cookie HttpOnly, buat masjid dengan slug unik & master bawaan | Integration Worker+D1 + E2E Chrome | PLANNED |
| FR-02 | G1 | Buat link undangan WA, gabung peran berbeda, cek matriks RBAC 4 peran, tolak hapus/turunkan admin terakhir | Integration Worker+D1 (positif + negatif) + E2E | PLANNED |
| FR-03 | G1 | Input Rupiah dengan titik live, tombol `000`, kalkulator inline (`50000*8+20000*12`), saran riwayat lokal, Simpan & catat lagi, retry `commandId` sama = 1 entry | Unit domain + Integration D1 + E2E | PLANNED |
| FR-04 | G1 | Transfer antar-dana/akun atomik (tidak jadi income/expense), peringatan Dana Terikat, koreksi reversal+replacement, adjustment saldo awal, konflik `409 STALE_REVISION` | Unit domain + Integration D1 + E2E multi-tab/user | PLANNED |
| FR-05 | G1 | Ringkasan kelompok per hari, ikon kategori berwarna, pencarian teks & filter dana/akun/kategori | Unit view-model + E2E | PLANNED |
| FR-06 | G1 | Laporan 3 mode (Pekan Jumat `sat_fri` & `fri_thu`, Per Kategori + subtotal + grafik SVG, Bulanan), salin teks, CSV anti-formula-injection, cetak A4 tanpa catatan internal | Unit report/csv + E2E | PLANNED |
| FR-07 | G1 | Poster Kas Jumat PNG 1080×1350 & Kuitansi Donasi berterbilang dirender lokal tanpa `privateNote`/`reason`, dapat diunduh/dibagikan | Unit formatter/terbilang + E2E Canvas PNG check | PLANNED |
| FR-08 | G1 | Target Dana Program menghitung progres otomatis dari posting dana/kategori terkait dan tampil di Ringkasan + `/m/:slug` | Unit targets + Integration D1 + E2E | PLANNED |
| FR-09 | G1 | Impor CSV (umum + preset BCA/BSI/Mandiri) atomik & idempoten, migrasi cadangan JSON `v0.1.0` cocok saldo golden fixture, ekspor JSON penuh masjid | Unit parser + Integration D1 + E2E | PLANNED |
| FR-10 | G1 | Halaman Publik `/m/:slug` tanpa login menghormati toggle privasi masjid, menampilkan QRIS/saldo/target, 0 kebocoran `privateNote`/`reason`/email | Integration negative leak test + E2E | PLANNED |
| FR-11 | G2 | Jadwal Khatib/Imam/Muazin Jumat, Kajian Rutin, Pengumuman, Salin Pengumuman Jumat Gabungan (Kas + Khatib), sinkron ke `/m/:slug` | Unit schedule/text + Integration RBAC + E2E | PLANNED |
| FR-12 | G2 | Inventaris Aset + riwayat log perubahan stok/kondisi + cetak/CSV Daftar Serah Terima; terpisah dari saldo kas | Unit inventory + Integration RBAC + E2E | PLANNED |
| FR-13 | G3 | Modul Zakat per musim (uang Rp + beras gram integer), muzaki & mustahik 8 asnaf privat, distribusi, hanya angka agregat di `/m/:slug` | Unit zakat + Integration negative PII leak + E2E | PLANNED |
| FR-14 | G3 | Modul Kurban per tahun (tolak peserta ke-8 pada sapi & peserta ke-2 pada kambing), status setoran & distribusi daging | Unit qurban + Integration D1 + E2E | PLANNED |
| FR-15 | G3 | Layar TV `/tv/:slug` 16:9: akurasi jadwal sholat lokal Kemenag + koreksi menit, rotasi slide, QRIS, tetap tampil saat jaringan diputus sementara | Unit prayer-times + E2E viewport 1280×720 + offline emulation | PLANNED |
| NFR-01 | G1–G3 | Isolasi cross-tenant 100% (user Masjid A ditolak di seluruh endpoint Masjid B) & 0 PII leak pada `/api/public/*` | Integration negative security suite | PLANNED |
| NFR-02 | G1–G3 | Golden financial fixture lulus 100%, 0 floating-point, 0 double post, 0 silent overwrite | Unit + Integration D1 | PLANNED |
| NFR-03 | G1–G3 | Validasi batas unggah logo/QRIS <=100 KB (tolak SVG/oversize), impor <=5 MiB, nol panggilan API pihak ketiga | Integration upload/import + E2E network audit | PLANNED |
| NFR-05 | G1–G3 | WCAG AA kontras (terang di G1, + gelap di G3), target sentuh >=44px, 0 overflow pada 360px & zoom 200%, navigasi keyboard | `contrast.test.ts` + E2E multi-viewport | PLANNED |
| NFR-06 | G1–G3 | Rate limit login (`429`), token undangan kedaluwarsa/terpakai ditolak, header CSP/nosniff, XSS dirender teks polos | Integration security + E2E XSS | PLANNED |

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
