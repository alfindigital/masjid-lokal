# Benchmarking Kompetitor & Repo Open-Source — Masjid Lokal

**Tanggal pembaruan:** 2026-12-17  
**Sumber terverifikasi:** Crawl 6-engine (`run-d2f03cd4-f186-4c08-94d4-31cb069e271e`, status `partial`: 20 halaman primer dibaca penuh, 7 klaim tervalidasi via `ingest`/`finalize`), metadata GitHub API langsung (`2026-12-17`), dan inspeksi visual 4 tangkapan layar publik (`buku-masjid`, `zero`), melengkapi observasi awal 2026-10-23.  
**Batas bukti:** Analisis bersumber dari halaman web publik, README/dokumen repo, listing Play Store, dan tangkapan layar publik; dashboard terautentikasi dan aplikasi Android native belum dijalankan langsung. Jangan menyalin kode/aset/merek kompetitor; bangun fitur hanya dari perilaku publik.

## 1. Repo Open-Source Masjid (GitHub Live, 2026-12-17)

| Repo | Stars / Forks | Stack & Lisensi | Status | Fitur & Catatan Arsitektur |
|---|---:|---|---|---|
| [buku-masjid/buku-masjid](https://github.com/buku-masjid/buku-masjid) ([docs](https://docs.bukumasjid.com/)) | 333★ / 143f | PHP 8.1 (Laravel 10) + MySQL · MIT | Aktif (`2026-12-13`) | Multi-buku kas, **3 mode laporan (Bulanan, Per Kategori + subtotal, Per Pekan)** + tombol cepat `Bulan Ini/Sblm/Brkt`, halaman publik jamaah, **Jadwal Khatib Jumat & Pengajian Rutin**, REST API. Butuh server PHP+MySQL & UI desktop lama |
| [Dev4w4n/e-masjid.my](https://github.com/Dev4w4n/e-masjid.my) | 94★ / 42f | TypeScript + Supabase · Tanpa lisensi | Aktif (`2026-12-13`) | SaaS multi-masjid Malaysia, approval peran admin, profil publik masjid |
| [noplanalderson/simasjid](https://github.com/noplanalderson/simasjid) | 43★ / 12f | PHP + MariaDB · Tanpa lisensi | Arsip (`2023-02-14`) | Keuangan + audit, zakat fitrah/mal, kalkulator zakat, inventaris, mustahik, agenda; tidak lagi dirawat |
| [OpenMasjid-Solutions/OpenMasjidOS](https://github.com/OpenMasjid-Solutions/OpenMasjidOS) | 27★ / 2f | TypeScript + Docker · AGPL-3.0 | Aktif (`2026-12-08`) | Platform self-hosted mini-PC/Raspberry Pi (ala umbrelOS), App Store 1-klik, backup GDrive/SFTP/WebDAV, dark/light, integrasi WA opt-in dengan peringatan risiko ban |
| [motiolabs-space/open-masjid](https://github.com/motiolabs-space/open-masjid) | 9★ / 2f | PHP (CI4) + Tailwind + MySQL · README MIT | Aktif (`2026-09-08`) | **Import mutasi CSV BCA/BSI/Mandiri**, pendanaan program, profil publik, TV Display mode, mustahik + bukti distribusi |

## 2. Repo Open-Source Offline / Local-First Finance (Benchmark UI/UX)

| Repo | Stars | Stack & Lisensi | Pelajaran UX yang Diadopsi |
|---|---:|---|---|
| [lossless-protocols-org/zero](https://github.com/lossless-protocols-org/zero) | 156★ | RN + TS + SQLite · GPL-3.0 (`2026-12-14`) | **Kalkulator langsung di kolom nominal**, auto-kategori dari riwayat lokal (nol AI), daftar dikelompokkan per hari + ikon kategori berwarna, laporan donut + pil bulan |
| [jameskokoska/Cashew](https://github.com/jameskokoska/Cashew) | 4.897★ | Flutter + SQLite (+ PWA) · GPL-3.0 | **Custom Titles** (autocomplete isi kategori otomatis), pencarian & filter kaya, **Goals / Target Dana** dengan progress bar, tema terang/gelap |
| [actualbudget/actual](https://github.com/actualbudget/actual) ([RFC #804](https://github.com/actualbudget/actual/issues/804)) | 30.901★ | TypeScript · MIT (`2026-12-16`) | Pelajaran mobile web: fokus terasa seperti aplikasi native untuk input cepat di layar kecil (`375px`), bukan mengecilkan tabel desktop |

## 3. Aplikasi Kas Masjid Indonesia (Komersial & Play Store)

| Produk | Model & Biaya | Fitur Kunci & Implikasi untuk Masjid Lokal v2.0 |
|---|---|---|
| [Taqmir](https://taqmir.com/) | Cloud Freemium (Starter gratis 1 admin; **Amanah Rp149rb/bln**; **Amanah Pro Rp450rb/bln**) | Suite penuh + **Infografis Transparansi Publik siap share WA** (dikunci di paket berbayar Rp1,49 jt/thn) dan ISAK 35 (Rp4,5 jt/thn). Kita hadirkan **Poster WA PNG 100% gratis** di browser |
| [Maskunting](https://maskunting.com/) | Cloud Freemium (Ummah gratis, 20 AI/minggu; Karim Rp12rb/bln) | Menekankan **Laporan Jumat periode Jumat–Kamis**, narasi jamaah, scan nota AI, dan panduan serah terima. Kita dukung kedua konvensi Jumat (`Sabtu–Jumat` dan `Jumat–Kamis`) |
| [Masjidku](https://masjidku.app/) | Cloud Freemium | Suite luas (website, infaq, zakat muzaki/mustahik, kurban, inventaris, layar TV QRIS, kajian) + peringatan dana menganggur |
| [MasjidCloud](https://masjidcloud.com/fitur) | Cloud Supabase | Grafik pemasukan vs pengeluaran, impor Excel/CSV, audit trail, multi-role |
| [SiROQIB](https://www.siroqib.id/) | Cloud Gratis (donasi) | Jurnal PSAK, Laporan Jumatan, Neraca Bulanan, multi-masjid |
| [Imarah](https://play.google.com/store/apps/details?id=com.finzaiko.imarah&hl=id) | Android Gratis **beriklan** (100+ unduhan, update 30 Nov 2026) | Offline multi-dana, **peringatan transfer dana terikat/zakat**, tutup periode, PDF/Excel, tema gelap — namun closed-source, beriklan, dan Play Store mencatat pengumpulan/pembagian data pihak ketiga |

## 4. Studi Kasus UX Input Kas Mobile & Tata Kelola Masjid
- **[Morning (superbrian.dev)](https://superbrian.dev/writings/morning-expense-input.md):** Untuk mata uang berdigit banyak (VND/IDR), pemisah titik ribuan otomatis + tombol `000`, autocomplete riwayat berulang, dan tombol **"Save and add another"** memangkas friksi input harian secara drastis.
- **[Catatmak](https://www.restufiqih.com/work/catatmak) & [BIKIN KAS](https://kas.bikin.studio/en/overview):** Retensi gagal terutama karena terlalu banyak field saat mencatat di sela aktivitas; kolom nominal besar + saran kategori dari catatan + tombol satu tangan menaikkan kebiasaan mencatat.
- **[IMM.ac.id](https://imm.ac.id/blog/laporan-kas-masjid-panduan-lengkap-transparansi-akuntabilitas):** Menekankan pemisahan **Dana Terikat vs Tidak Terikat**, laporan per kategori operasional/sosial, dan transparansi rutin *(catatan independensi: artikel memuat rekomendasi komersial ke Taqmir sehingga klaim statistiknya tidak dijadikan acuan independen)*.

## 5. Implikasi Keputusan Produk (Basis v2.0)
Berdasarkan peta pasar di atas, owner memutuskan menaikkan `masjid-lokal` ke **v2.0 Platform Cloud Multi-Masjid 100% Gratis & Open-Source (MIT)** di atas Cloudflare Workers + D1 yang menggabungkan: (1) integritas pembukuan ketat v0.1.0, (2) kenyamanan mobile-app Todoist + kecepatan input Rupiah (`zero`/`Cashew`/`Morning`), (3) seluruh 5 modul pengurus masjid (Kas Plus + Poster WA, Jadwal Khatib/Kajian, Inventaris, Zakat/Kurban, Layar TV 16:9), dan (4) nol iklan, nol paywall, nol sandera data.
