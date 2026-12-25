# Product Specification — Masjid Lokal v2.0

**Status:** APPROVED v2.0 (2026-12-17 — persetujuan eksplisit owner `'acc'` atas commit `9eb61f6`)  
**Rujukan utama:** `docs/superpowers/specs/2026-12-17-masjid-lokal-v2-cloud-design.md`  
**Arsip v0.1.0:** Edisi offline-only / 1-file HTML portable tersimpan utuh pada tag git `v0.1.0` dan GitHub Release `v0.1.0`.

## Part 1 — WHY

### 1.1 Tujuan dan target
Menyediakan **platform Cloud Multi-Masjid yang 100% gratis, open-source (MIT), dan mobile-first** bagi pengurus DKM/takmir masjid & musala Indonesia untuk mengelola buku kas transparan, jadwal Jumat/kajian, inventaris aset, zakat & kurban musiman, halaman publik jamaah, dan layar TV masjid dalam satu ekosistem tanpa biaya langganan, tanpa iklan, dan tanpa sandera data.

Target utama: pengurus masjid sukarela (Ketua, Bendahara, Sekretaris, Pengawas) yang mayoritas bekerja dari ponsel, serta jamaah yang membaca transparansi masjid dari tautan grup WhatsApp atau layar TV masjid.

### 1.2 Aturan bisnis inti
- **Model produk:** 100% gratis penuh untuk seluruh 5 modul tanpa paywall, tanpa billing, dan tanpa iklan; berjalan di Cloudflare Free Tier (biaya operasional Rp0 di tahap awal).
- **Mata uang dan integritas kas:**
  - Satu mata uang permanen per masjid. IDR memakai rupiah utuh. USD, MYR dan SAR memakai dua desimal. Tidak ada konversi. Nominal transaksi >0; saldo awal boleh nol atau negatif dengan konfirmasi. Batas maksimum absolut tiap posting dan saldo agregat 1.000.000.000.000 satuan terkecil.
  - Pisahkan dimensi dana (dengan penanda opsional *Dana Terikat* untuk peringatan saat pemindahan dana, tanpa mengklaim fatwa syariah) dan akun (Kas/Bank/QRIS).
  - Transfer bukan pemasukan/pengeluaran (2 posting berlawanan atomik, alasan internal wajib).
  - Transaksi kas tidak dihapus diam-diam; koreksi memakai `reversal` + `replacement` atomik dengan alasan wajib dan identitas pelaku (`actor_user_id`). Koreksi saldo awal memakai `adjustment` terpisah.
  - Saldo negatif boleh tersimpan setelah konfirmasi dengan peringatan jelas.
- **Keterpisahan modul:** Inventaris, Zakat (uang + beras gram/kg), dan Kurban terpisah total dari saldo kas operasional agar tidak mencampur dana amanah; pemindahan kas dari/ke modul musiman hanya lewat pencatatan kas eksplisit.
- **Batasan klaim:** Tidak memindahkan uang sungguhan (nol payment gateway), tidak mengirim WhatsApp otomatis lewat gateway tidak resmi, tidak memakai API AI berbayar, dan tidak mengklaim sertifikasi kepatuhan ISAK 35/PSAK, audit forensik, atau fatwa.
- **Portabilitas & nol sandera data:** Setiap masjid bebas mengunduh cadangan penuh JSON & CSV kapan saja dan mengimpor buku lama dari `masjid-lokal v0.1.0` maupun CSV bank/spreadsheet.

### 1.3 Aktor dan peran (RBAC)
- **`admin` (Ketua/Admin):** kendali penuh masjid, profil/logo/QRIS, pengaturan publikasi, undangan & peran pengurus, serta seluruh modul. Wajib selalu ada minimal 1 `admin` aktif per masjid.
- **`treasurer` (Bendahara):** catat & koreksi kas, master kas, target dana, laporan/poster/kuitansi, impor CSV/v0.1.0, ekspor JSON, serta modul Zakat & Kurban.
- **`secretary` (Sekretaris):** kelola jadwal khatib/imam/muazin, kajian rutin, pengumuman, inventaris aset, layar TV, serta modul Zakat & Kurban.
- **`auditor` (Pengawas):** akses baca penuh seluruh modul, log audit, dan ekspor laporan/JSON tanpa izin ubah.
- **Jamaah Publik (tanpa login):** baca halaman publik `/m/:slug` dan layar TV `/tv/:slug` sesuai pengaturan keterbukaan masjid (hanya data publik/agregat).

### 1.4 Privasi dan batas tanggung jawab
- Data internal bendahara (`privateNote`, `reason` transfer/koreksi), email pengurus, serta identitas pribadi `muzaki`, `mustahik`, dan peserta kurban **bersifat privat** dan dilarang keras muncul pada endpoint publik `/api/public/*`.
- Halaman publik hanya menampilkan ringkasan yang diaktifkan secara eksplisit oleh Admin masjid; untuk Zakat & Kurban hanya menampilkan angka agregat total terkumpul & tersalurkan.
- Audit log mencatat aktor & waktu perubahan di server, namun tetap bukan pengganti audit akuntan publik independen.

### 1.5 KPI usulan (belum divalidasi lapangan)
| Metrik | Target usulan | Cara ukur |
|---|---|---|
| Kecepatan catat harian | Median input 1 transaksi berulang <= 10 detik di HP | Uji tugas pengurus |
| Siap bagikan Jumat | Pembuatan Poster WA + Pengumuman Khatib <= 1 menit | Uji tugas pengurus |
| Keandalan multi-tenant | 0 kebocoran lintas masjid & 0 kebocoran PII publik | Tes integrasi D1/Worker otomatis |
| Integritas kas | 100% golden fixture & rekonsiliasi saldo cocok | Tes unit + integrasi + E2E |
| Pemakaian berulang | >= 3 masjid uji menyelesaikan 4 siklus Jumat berturut-turut | Pilot sukarela |

## Part 2 — WHAT (Requirement Fungsional & Non-Fungsional)

### 2.1 Peta Gelombang
- **Gelombang 1:** Fondasi Multi-Masjid (Akun, Peran, Undangan WA, Profil/Logo/QRIS, Halaman Publik `/m/:slug`) + **Modul A** (Kas Plus, Input Cepat Rupiah, Laporan 3 Mode, Poster WA PNG, Kuitansi, Target Dana, Impor CSV/v0.1.0, Ekspor JSON).
- **Gelombang 2:** **Modul B** (Jadwal Khatib/Imam/Muazin Jumat, Kajian Rutin, Pengumuman, Pengumuman Jumat Gabungan) + **Modul C** (Inventaris Aset & Daftar Serah Terima).
- **Gelombang 3:** **Modul D** (Zakat Fitrah/Mal/Fidyah & Kurban) + **Modul E** (Layar TV 16:9 `/tv/:slug` dengan jadwal sholat lokal + tahan sinyal putus + tema gelap WCAG AA).

### 2.2 Requirement Fungsional (FR)
| ID | Gelombang | Kebutuhan | Acceptance terukur |
|---|---|---|---|
| FR-01 | G1 | Daftar akun, login, buat masjid & profil publik | Email+password PBKDF2-SHA256, cookie HttpOnly, slug unik `/m/:slug`, default dana/akun/kategori |
| FR-02 | G1 | Undang pengurus lewat link WA & RBAC 4 peran | Token undangan berbatas waktu, 4 peran ditegakkan server, admin terakhir tidak bisa dihapus |
| FR-03 | G1 | Catat kas cepat ramah Rupiah & idempoten | Pemisah titik live, tombol `000`, kalkulator inline, saran riwayat lokal, Simpan & catat lagi, `commandId` anti-duplikat |
| FR-04 | G1 | Multi-dana (Dana Terikat), transfer & koreksi | Transfer atomik + peringatan Dana Terikat; koreksi reversal+replacement + adjustment saldo awal + `revision` CAS |
| FR-05 | G1 | Ringkasan pencarian, filter & kelompok harian | Daftar dikelompokkan per hari, ikon kategori berwarna, cari teks, filter dana/akun/kategori |
| FR-06 | G1 | Laporan 3 mode (Pekan Jumat, Kategori, Bulanan) | Pilihan konvensi Sabtu–Jumat atau Jumat–Kamis, subtotal per kategori + grafik SVG, salin teks, CSV aman formula, cetak A4 |
| FR-07 | G1 | Poster Kas Jumat (PNG) & Kuitansi Donasi lokal | Render Canvas 1080×1350 & kuitansi berterbilang tanpa server, tanpa catatan internal, siap share WA / unduh PNG |
| FR-08 | G1 | Target Dana Program | Progres otomatis dari dana/kategori terkait, tampil di Ringkasan & opsional di Halaman Publik |
| FR-09 | G1 | Impor CSV/v0.1.0 & Ekspor JSON penuh | Preset CSV BCA/BSI/Mandiri + umum, migrasi JSON `masjid-lokal v0.1.0`, ekspor JSON masjid kapan saja |
| FR-10 | G1 | Halaman Publik Jamaah `/m/:slug` | Tanpa login, menghormati toggle privasi masjid, tampilkan QRIS/kas/target/jadwal sesuai izin, 0 kebocoran data privat |
| FR-11 | G2 | Jadwal Khatib/Imam/Muazin Jumat & Kajian | Jadwal mingguan & rutin, pengumuman aktif, tombol Salin Pengumuman Jumat Gabungan (Kas + Khatib) |
| FR-12 | G2 | Inventaris Aset & Serah Terima | Katalog aset, jumlah, lokasi, kondisi, log perubahan, cetak/CSV Daftar Serah Terima |
| FR-13 | G3 | Modul Zakat (Fitrah, Mal, Fidyah) | Periode per musim, catat uang (Rp) & beras (gram/kg), data muzaki/mustahik 8 asnaf privat, rekap distribusi & agregat publik |
| FR-14 | G3 | Modul Kurban | Periode per tahun, sapi (maks 7 peserta) / kambing (1 peserta), status setoran, distribusi kantong daging |
| FR-15 | G3 | Mode Layar TV `/tv/:slug` 16:9 | Hitung jadwal sholat lokal dari koordinat (Kemenag + koreksi menit), auto-slide kas/jadwal/target/pengumuman + QRIS, tetap hidup saat sinyal putus sementara |

### 2.3 Requirement Non-Fungsional (NFR)
| ID | Target | Cara membuktikan |
|---|---|---|
| NFR-01 | Isolasi multi-tenant 100% & zero PII leak di API publik | Tes integrasi negatif Worker+D1 antar-masjid & audit payload `/api/public/*` |
| NFR-02 | Integritas finansial & CAS atomik (0 floating-point, 0 double post, 0 silent overwrite) | Unit domain + integrasi D1 (`commandId`, `revision`, transaksi atomik) |
| NFR-03 | Operasional Rp0 di Cloudflare Free Tier (unggah logo/QRIS <= 100 KB, query terindeks, nol API berbayar) | Audit konfigurasi `wrangler`, ukuran payload, dan tes batas unggahan |
| NFR-04 | Kinerja mobile cepat (muat awal & simpan kas responsif di jaringan seluler, TV tahan putus sinyal) | Pengukuran Playwright & uji offline fallback `/tv/:slug` |
| NFR-05 | Aksesibilitas WCAG AA (kontras teks >=4.5:1, kontrol >=3:1, target sentuh >=44px, 0 overflow 360px & zoom 200%, termasuk mode gelap di G3) | `contrast.test.ts` + Playwright E2E multi-viewport |
| NFR-06 | Keamanan aplikasi dasar (PBKDF2-SHA256, HttpOnly cookie, prepared statements, CSP ketat, rate limit login, plain-text rendering anti-XSS) | Tes integrasi keamanan + inspeksi header CSP |
