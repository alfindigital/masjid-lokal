# Design Specification — Masjid Lokal v2.0

**Status:** APPROVED v2.0 (2026-12-17 — persetujuan eksplisit owner `'acc'` atas commit `9eb61f6`)  
**Rujukan lengkap:** `docs/superpowers/specs/2026-12-17-masjid-lokal-v2-cloud-design.md`

## 1. Prinsip & Bahasa Desain
- **Mobile-App Pertama (Todoist-style):** Antarmuka pengurus selalu berbentuk bingkai aplikasi mobile terpusat (`max-width: 480px` pada desktop, lebar penuh di ponsel) dengan kanvas alabaster hangat (`#F6F5F3`), kartu grup putih murni (`#FFFFFF`), aksen **Masjid Emerald (`#145A45`)**, navigasi pil kaca mengambang di bawah, dan tombol aksi utama nempel di area ibu jari bawah.
- **Bahasa awam Indonesia:** Dana, Akun kas/bank, Uang masuk, Uang keluar, Pindahkan dana, Laporan Jumat, Poster WA, Target Dana, Jadwal Khatib, Inventaris, Zakat & Kurban, Layar TV. Hindari istilah teknis (SQL, revision, token, hash) di layar utama.
- **Nol aset eksternal:** System font lokal tanpa CDN font, ikon SVG inline (`aria-hidden="true"`), grafik laporan SVG murni, dan Poster WA / Kuitansi dirender lokal lewat HTML `<canvas>`.
- **Kejujuran visual:** Tidak ada klaim "100% aman", "sesuai standar akuntansi", atau badge palsu.

## 2. Token Warna & Tipografi

| Token | Nilai (Terang) | Fungsi |
|---|---|---|
| `--background` | `#F6F5F3` | Kanvas aplikasi mobile alabaster hangat |
| `--surface` | `#FFFFFF` | Kartu grup & lembar putih murni |
| `--text` | `#1C1C1A` | Teks utama charcoal hangat |
| `--muted-text` | `#595854` | Teks pendukung |
| `--primary` | `#145A45` | Aksi utama & aksen Masjid Emerald |
| `--on-primary` | `#FFFFFF` | Teks pada tombol utama |
| `--border` | `#E8E6E2` | Garis pemisah dekoratif (<3:1, bukan untuk kontrol form) |
| `--control-border` | `#767470` | Batas input/kontrol (>=3:1 pada background & surface) |
| `--danger` | `#B42318` | Error, koreksi & uang keluar |
| `--warning-text` | `#6B4200` | Peringatan pada `#FEF3D6` |
| `--focus` | `#0D50A8` | Focus ring & tautan |

- Tipografi: body `15px/1.48` (input `16px` pada layar sentuh agar bebas auto-zoom), saldo utama `32–34px` `tabular-nums`, radius kartu `18px`, tombol/nav pil, focus ring `3px offset 2px`.
- Palet **Mode Gelap (Gelombang 3)** wajib didefinisikan dengan token semantik terpisah dan lulus seluruh pasangan kontras WCAG AA pada `tests/unit/contrast.test.ts`.

## 3. Navigasi & 4 Layar Utama Pengurus

Navigasi pil mengambang bawah selalu tetap **4 tab ramping** agar tidak penuh sesak:

1. **`Ringkasan`:**
   - Kartu saldo total + ringkasan ringkas Akun & Dana (2 kolom), banner kecil Target Dana aktif / Jadwal Jumat pekan ini (opsional bila ada).
   - Kolom pencarian cepat + filter dana/akun/kategori.
   - Daftar transaksi **dikelompokkan per hari** (*Hari ini*, *Kemarin*, tanggal) dengan **lingkaran ikon kategori berwarna** (terinspirasi `zero`).
   - Dock aksi bawah: **`+ Masuk` · `− Keluar` · `⇄ Pindah`** (tersembunyi untuk peran tanpa hak tulis kas).
2. **`Catat`:**
   - Segmen horizontal 3 pilihan (`Masuk | Keluar | Pindah`).
   - **Input Nominal Ramah Rupiah:** teks besar tabular, pemisah titik otomatis (`1.500.000`), tombol cepat **`000`**, dan tombol kalkulator inline (`+ − ×`) yang menampilkan hasil bulat secara langsung (terinspirasi `Morning` & `zero`).
   - Kolom keterangan dengan **saran otomatis dari riwayat lokal masjid** (1 ketuk mengisi Kategori + Dana + Akun; terinspirasi `Cashew`).
   - Peringatan eksplisit bila memindahkan dana dari *Dana Terikat*.
   - Dock aksi bawah: **`Simpan`** (primer) dan **`Simpan & catat lagi`** (sekunder, tetap di form untuk input beruntun).
3. **`Laporan`:**
   - Switcher 3 sudut pandang: **Pekan Jumat** (opsi batas `Sabtu–Jumat` atau `Jumat–Kamis`) · **Per Kategori** (subtotal per kategori + grafik SVG ringkas ala `Buku Masjid` & `zero`) · **Bulanan** (`Bulan Ini / Lalu`).
   - Selalu menampilkan baris terpisah: *Saldo sebelum periode*, *Saldo awal dicatat*, *Koreksi saldo awal*, *Uang masuk*, *Uang keluar*, *Transfer*, *Saldo akhir*.
   - Dock aksi bawah: **`Poster WA (PNG)`**, **`Salin Teks`** (termasuk opsi gabung Jadwal Khatib pekan ini), serta menu **`Cetak A4 / CSV / Kuitansi`**.
4. **`Masjid` (Hub Modul & Tim — bergaya Todoist Browse):**
   - Daftar kartu putih terkelompok:
     - **Operasional & Program:** *Target Dana Program*, *Jadwal Khatib, Kajian & Pengumuman*, *Inventaris Aset*, *Zakat & Kurban*.
     - **Publikasi:** *Halaman Publik (`/m/:slug`)* & *Pengaturan Layar TV (`/tv/:slug`)*, logo & QRIS masjid.
     - **Tata Kelola:** *Tim Pengurus & Link Undangan WA*, *Master Dana/Akun/Kategori*, *Impor CSV / Buku v0.1.0*, *Ekspor Cadangan JSON*, *Ganti Masjid & Keluar*.
   - Aksi yang di luar peran pengguna disembunyikan dengan bersih dan tetap ditolak server.

## 4. Tampilan Khusus Non-Admin

### 4.1 Halaman Publik Jamaah (`/m/:slug`)
- Responsif mobile-first (tanpa navigasi admin, nyaman dibuka dari tautan WA di HP hingga desktop `max-width: 760px`).
- Struktur atas-ke-bawah: Identitas Masjid (logo, kota/alamat) → Kartu Saldo & Ringkasan Kas Jumat + Grafik Kategori (bila diaktifkan) → Progress Bar Target Dana Aktif → Jadwal Khatib Jumat & Kajian Pekan Ini → Pengumuman → Kartu QRIS Donasi → Rekap Agregat Zakat/Kurban (bila aktif, nol data pribadi).

### 4.2 Mode Layar TV Masjid (`/tv/:slug`)
- Tata letak layar lebar **16:9** (`1280×720` / `1920×1080`), kontras tinggi terbaca dari jarak 5–10 meter.
- **Zona tetap:** Header (Nama Masjid + Jam digital besar + Tanggal Masehi) + Bilah 5 Waktu Sholat dengan sorotan & hitung mundur waktu berikutnya + Panel QRIS samping (opsional).
- **Zona slide otomatis (berganti tiap N detik):** Ringkasan Kas Jumat · Jadwal Khatib & Kajian · Progress Target Dana · Pengumuman Masjid.
- Indikator status halus *"Menunggu sinyal"* hanya saat refresh gagal, tanpa mengganggu tampilan slide lokal.

## 5. Aksesibilitas, Zoom & Cetak
- Touch target minimal `44×44px`; kontras WCAG AA terverifikasi otomatis; navigasi keyboard penuh (`Tab`/`Enter`/`Space`/`Esc`) + focus trap pada dialog.
- Layar minimum `360px` nol horizontal overflow; pada layar pendek / zoom 200% (`max-height: 460px`), dock bawah otomatis berubah menjadi `position: static` agar formulir & daftar tetap leluasa.
- Cetak A4 menyembunyikan navigasi/dock/catatan internal dan menampilkan metadata tanggal terbit + versi buku.
- Copy ketahanan jaringan jujur: *"Belum tersimpan ke server. Catatanmu masih di formulir — periksa sinyal lalu coba lagi."* dan *"Kas baru saja diubah pengurus lain. Muat ulang data terbaru sebelum menyimpan."*

## Tampilan Ramadan

Gunakan ?lang=en untuk bahasa Inggris. Pertahankan nama dan catatan pengguna. Tampilkan contoh nominal sebelum pembuatan buku dan konfirmasi mata uang asing. Cetakan A4 menyebut masjid, periode dan mata uang. Beri penanda contoh pada cetakan demo.
