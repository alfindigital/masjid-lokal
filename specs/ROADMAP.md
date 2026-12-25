# Delivery Roadmap — Masjid Lokal v2.0

**Status:** APPROVED v2.0 (2026-12-17 — persetujuan eksplisit owner `'acc'` atas commit `9eb61f6`)  
**Rujukan arsitektur:** `docs/superpowers/specs/2026-12-17-masjid-lokal-v2-cloud-design.md`  
**Arsip v0.1.0:** Edisi offline/portable MVP (M0–M3 / T00–T10) selesai di Windows Chrome dan tersimpan aman di tag git `v0.1.0` & GitHub Release `v0.1.0`.

## Peta Gelombang v2.0 (Cloudflare Workers + D1 + React PWA)

Setiap gelombang memiliki rencana implementasi (`writing-plans`), gerbang pengujian 3 lapis (Unit Domain + Integrasi Worker/D1 + E2E Playwright), dan rilis terverifikasi sendiri.

| Gelombang | Cakupan Modul | Prasyarat | Exit Gate Wajib |
|---|---|---|---|
| **Gelombang 1 — Pondasi Cloud & Modul A (Kas Plus)** | Migrasi tooling ke Cloudflare Workers + Static Assets + D1; Auth (PBKDF2/cookie HttpOnly), Multi-Masjid, RBAC 4 Peran, Undangan WA; Profil Masjid + Logo/QRIS; **Kas Plus** (input cepat Rupiah titik live + `000` + kalkulator inline, saran riwayat lokal, Simpan & catat lagi, grup per hari + ikon kategori + cari, Dana Terikat); Laporan 3 Mode (Pekan Jumat Sabtu–Jumat/Jumat–Kamis, Per Kategori + grafik SVG, Bulanan); **Poster WA (PNG)** & **Kuitansi Donasi**; **Target Dana Program**; Impor CSV (preset BCA/BSI/Mandiri) & Impor JSON `v0.1.0`; Ekspor JSON penuh; **Halaman Publik `/m/:slug`** | Persetujuan owner atas Spec v2.0 & Plan Gelombang 1 | Semua tes unit domain, integrasi cross-tenant/RBAC/public-leak D1, E2E Chrome (termasuk 360px & zoom 200%), dan uji live Cloudflare Workers + D1 lolos |
| **Gelombang 2 — Modul B & Modul C (Rutinitas & Aset)** | **Modul B:** Jadwal Khatib/Imam/Muazin Jumat, Kajian Rutin, Pengumuman Masjid, tombol **Salin Pengumuman Jumat Gabungan** (Kas + Khatib), integrasi otomatis ke `/m/:slug`. **Modul C:** Inventaris Aset & Wakaf, log riwayat perubahan stok/kondisi, cetak/CSV **Daftar Serah Terima Inventaris** | Gelombang 1 live & stabil + Plan Gelombang 2 disetujui | Tes unit/integrasi RBAC Sekretaris vs Bendahara, E2E alur Jadwal + Pengumuman Gabungan + Inventaris lolos tanpa regresi kas |
| **Gelombang 3 — Modul D & Modul E (Musiman & Layar TV)** | **Modul D:** Zakat Fitrah/Mal/Fidyah (uang Rp + beras gram/kg, muzaki/mustahik 8 asnaf privat, distribusi, agregat publik) & Kurban (sapi <=7 / kambing 1, setoran, distribusi). **Modul E:** **Layar TV `/tv/:slug`** 16:9 (hitung jadwal sholat lokal Kemenag + koreksi menit, auto-slide kas/jadwal/target/pengumuman + QRIS, cache tahan putus sinyal) + **Mode Gelap (Dark Mode)** lulus WCAG AA | Gelombang 2 live & stabil + Plan Gelombang 3 disetujui | Tes integrasi zero-PII-leak Zakat/Kurban publik, tes akurasi jadwal sholat lokal, E2E `/tv/:slug` termasuk simulasi sinyal putus, dan tes kontras WCAG AA terang+gelap lolos |
| **Gelombang 4 — Validasi Lapangan & Rilis v2.0 Publik** | Uji perangkat nyata HP Android & TV masjid, observasi 3–5 pengurus masjid selama siklus Jumat nyata, panduan penggunaan bahasa awam, audit lisensi penuh | Gelombang 1–3 selesai | Hasil uji nyata dicatat jujur; isu prioritas dibereskan sebelum menaikkan label rilis publik `v2.0.0` |

## Model Biaya Operasional (Rp0 di Tahap Awal)

| Komponen | Rancangan v2.0 | Batas Free Tier & Mitigasi |
|---|---|---|
| Frontend + API | Cloudflare Workers + Static Assets | Gratis 100.000 request/hari; arsitektur stateless + cache publik ringan |
| Database | Cloudflare D1 (SQLite) | Gratis 5 GB penyimpanan, 5 juta baca/hari, 100.000 tulis/hari; indeks ketat per `masjid_id` |
| Gambar (Logo/QRIS) | Disimpan terkompresi <=100 KB di D1 | Tidak memerlukan aktivasi kartu kredit/R2 di tahap awal |
| Poster WA & Kuitansi | Render HTML `<canvas>` lokal di browser | 0 beban CPU/storage server |
| Jadwal Sholat TV | Kalkulasi astronomi lokal di browser | 0 biaya API pihak ketiga |
| Undangan Tim | Link undangan disalin ke WA manual | 0 biaya OTP SMS/WA & 0 risiko ban nomor |
| Domain | `*.workers.dev` / `masjid-lokal.pages.dev` (custom domain opsional di masa depan) | Nol biaya tambahan kecuali owner memilih beli domain |

## Kriteria Henti & Rollback
- Jika ditemukan kebocoran data lintas masjid atau kebocoran PII pada endpoint publik: hentikan deploy segera, blokir endpoint terdampak, tambahkan tes regresi integrasi sebelum deploy ulang.
- Migrasi D1 wajib bersifat *forward-safe* (ekspor backup D1 sebelum migrasi produksi); setiap masjid tetap memiliki tombol ekspor JSON penuh agar data tidak pernah terkunci.
- Fitur yang tetap dikecualikan: payment gateway, WA bot tidak resmi, AI berbayar, billing/paywall, dan iklan.

## Urutan rilis Ramadan

1. Jalankan lima pemeriksaan di AGENTS.md. Cocokkan akun, Worker dan ID D1 dengan wrangler.jsonc. Verifikasi titik pemulihan lewat `npx wrangler d1 time-travel info masjid-lokal-db`. Uji pemulihan terisolasi dan migrasi salinan. Hentikan jika ada selisih nominal.
2. Pastikan hanya 0004_currency.sql yang tertunda pada produksi versi 0003. Setelah izin rilis, jalankan `npx wrangler d1 migrations apply masjid-lokal-db --remote`. Periksa kembali jumlah buku, transaksi dan saldo tanpa mencetak data privat.
3. Jalankan `npx wrangler deploy --var ENABLE_FOREIGN_CURRENCY:false`. Uji pembaca kompatibel, halaman publik dan demo dua bahasa.
4. Jalankan `npx wrangler deploy --var ENABLE_FOREIGN_CURRENCY:true` untuk mengaktifkan pembuatan buku asing. Pertahankan opsi ini pada rilis berikutnya selama fitur aktif. Periksa versi Worker dan demo tanpa menulis transaksi produksi.
5. Jika bermasalah, gunakan pembaca kompatibel terakhir dengan sakelar false. Jangan menghapus kolom atau mengembalikan pembaca khusus IDR setelah ada buku asing. Pemulihan D1 ke waktu lampau berisiko membuang transaksi berikutnya dan memerlukan keputusan tersendiri.
