# Design Specification — Masjid Lokal

Proposal 0.2, 2026-10-23; belum mockup atau hasil audit aksesibilitas.

## 1. Prinsip

Pengurus fokus pada mencatat dan menghasilkan laporan. Tidak ada landing marketing di antara membuka aplikasi dan buku. Bahasa Indonesia sederhana: Dana, Akun kas/bank, Uang masuk, Uang keluar, Pindahkan dana, Laporan Jumat, Simpan cadangan, Pulihkan. Kata teknis IndexedDB/revision hanya di diagnostik; layar utama memakai "versi buku" bila perlu.

UI React + CSS variables, semantic native form/dialog; system font tanpa download font. Hindari ornamen kubah, grafik berlebihan, dark mode dan animasi halaman pada MVP. Nama masjid, saldo, aksi catat dan status cadangan menjadi hierarki utama.

## 2. Token proposal

| Token | Nilai | Fungsi |
|---|---|---|
| --background | #F7F8FA | Latar |
| --surface | #FFFFFF | Panel |
| --text | #17202A | Teks utama |
| --muted-text | #52606D | Teks pendukung |
| --primary | #145A45 | Aksi utama |
| --on-primary | #FFFFFF | Teks tombol |
| --border | #CBD2D9 | Batas panel dekoratif (1,53:1 — tidak dipakai untuk kontrol) |
| --control-border | #7B8794 | Batas input/kontrol (v0.3, diukur T09: 3,66:1 pada surface, 3,45:1 pada background; memenuhi 3:1) |
| --danger | #A61B1B | Error/koreksi |
| --warning-text | #784B00 | Peringatan pada #FFF4CE |
| --focus | #005FCC | Focus ring |

Body 18px/1.5; label 16px/1.4; caption minimum 14px/1.5; heading 28px/1.25. Saldo 32px tabular numerals. Spacing 4/8/12/16/24/32px; radius input 6px/panel 10px; focus ring 3px offset 2px. Bayangan hanya dialog. Kontras wajib diukur sebelum menerima token final.

## 3. Navigasi dan komponen

Mobile bottom navigation: Ringkasan, Catat, Laporan, Data. Desktop sidebar sama. Data berisi master, impor, cadangan, pulihkan, bantuan. Ledger dari Ringkasan punya filter tanggal/dana/akun; tampilkan reversal dengan label "Dikoreksi" dan tautan pasangan.

Form catat: jenis→tanggal→nominal→dana/akun→kategori→keterangan publik; catatan internal dalam section terpisah. Transfer menampilkan sumber/tujuan dan alasan. Setelah simpan, konfirmasi singkat dan entry tersimpan terlihat; jangan reset form sebelum commit berhasil.

| Komponen | State yang harus terlihat |
|---|---|
| Tombol | Default, hover, focus-visible, active, disabled dengan alasan, busy dengan label |
| Input | Kosong, terisi, invalid per field, readonly, disabled; label tidak hilang |
| List | Empty dengan CTA, loading pendek, error+retry, hasil filter kosong |
| Status storage | Menyiapkan, lokal tersimpan, tidak dapat menyimpan, portable belum simpan file |
| Preview import | Mapping belum lengkap, invalid dengan nomor baris, valid+jumlah/total, cancelled |
| Preview restore | Nama buku asal/aktif, waktu backup, jumlah entry, saldo, beda buku, format ditolak |
| Dialog destructive | Dampak konkret, nama buku untuk konfirmasi, batal default focus |

## 4. Device/responsive

360px minimum, mobile <768px, tablet 768–1023px, desktop ≥1024px, konten maksimum 1200px. Target uji 360×800, 390×844, 768×1024 dan 1366×768. Jangan paksa tabel horizontal untuk form/summary; ledger boleh expandable rows. Nominal tidak terpotong pada angka maksimum. Zoom 200% tetap bisa mencatat dan memulihkan.

## 5. Accessibility dan print

Touch target ≥44×44px; label permanen; navigasi Tab/Enter/Space/Esc; focus trap dan return focus dialog. Error summary ditautkan ke field, aria-live hanya untuk hasil simpan/status. Jangan gunakan merah/hijau sebagai satu-satunya petunjuk. Native input date punya fallback teks berformat jelas jika browser memerlukannya.

Print A4: judul/nama masjid, rentang, saldo awal/pemasukan/pengeluaran/transfer/saldo akhir, tanggal terbit dan versi buku; tabel berulang header dan nomor halaman bila browser mendukung. Sembunyikan navigasi, tombol, catatan internal dan backup status. Jelaskan tombol "Cetak / Simpan PDF" membuka dialog browser, bukan mengklaim unduh PDF langsung. Laporan banyak halaman harus terbaca.

## 6. Motion dan copy ketahanan

Hover 120ms, dialog open 180ms/close 120ms; reduced motion menonaktifkan gerak non-esensial. Tidak menjalankan transitions-agent fix tanpa pilihan owner.

- PWA siap: "Bisa dipakai tanpa internet di perangkat ini."
- Portable: "Perubahan ada di sesi ini. Simpan cadangan sebelum menutup."
- Portable dibuka dari situs (`http(s):`): "File offline ini dibuka dari situs. Data tetap hanya di sesi ini dan tidak disimpan di browser."
- Build PWA dibuka di luar situs: "Versi aplikasi web ini perlu dibuka dari situsnya. Untuk tanpa internet, pakai file offline."
- Download: "Unduhan cadangan dimulai. Periksa file di folder unduhan."
- Backup belum diuji: "Cadangan belum pernah diuji pulih di perangkat ini."
- Quota: "Perangkat tidak dapat menyimpan perubahan. Catatanmu masih di formulir. Coba simpan cadangan atau kosongkan ruang perangkat."
- Revision stale: "Buku berubah di tab lain. Salin catatan ini, lalu muat ulang."

Tidak ada badge "100% aman", "backup pasti tersimpan", atau klaim sertifikasi akuntansi.

## 7. Revisi audit v0.2 — state dan output wajib

Laporan menampilkan `openingBalance`, `openingMovements`, `adjustments`, income, expense, transferIn/Out, closingBalance. Label manusia: Saldo sebelum periode; Saldo awal yang dicatat; Koreksi saldo awal; Uang masuk/keluar. Baris terpisah mencegah opening/adjustment dianggap donasi.

Form transfer menyimpan alasan internal terpisah dari keterangan publik. Form Koreksi saldo awal meminta nilai yang benar, alasan, dan preview delta; tidak memakai tombol Uang masuk/keluar. Navigasi Data menambah Riwayat cadangan lokal dengan daftar/pratinjau/ekspor/pulihkan. Label portable menjelaskan snapshot hilang saat aplikasi ditutup.

Request unduhan tidak mematikan peringatan belum aman tersimpan. Tombol Uji file cadangan memerlukan pilih file dan read-back identik; ada pilihan Buang perubahan yang terpisah, destruktif dan dikonfirmasi. Status verifikasi menempel pada identitas buku, revision dan digest; pergantian buku tidak mewarisi badge lama.

Kapasitas penuh tidak menyembunyikan laporan/export/koreksi; tampilkan alasan intake dinonaktifkan dan panduan arsip/carry-forward. Jika G-PLATFORM Android gagal, sebelum mulai dan saat unduh portable tampilkan: Pemulihan tanpa situs membutuhkan komputer Windows yang didukung. Jangan menampilkan janji pemulihan semua perangkat.
