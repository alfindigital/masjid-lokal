# User Flow — Masjid Lokal v2.0

**Status:** APPROVED v2.0 (2026-12-17 — persetujuan eksplisit owner `'acc'` atas commit `9eb61f6`)  
**Aktor:** `admin` (Ketua), `treasurer` (Bendahara), `secretary` (Sekretaris), `auditor` (Pengawas), dan Jamaah Publik.

## FLOW-01 — Daftar, Buat Masjid & Undang Tim lewat WA (G1)
1. Pengurus membuka aplikasi → pilih **Daftar** (nama, email, sandi >=10 karakter) atau **Masuk**.
2. Pengguna baru tanpa masjid diarahkan ke **Buat Masjid** (nama masjid, kota, slug unik `/m/<slug>`, zona waktu, konvensi Jumat `Sabtu–Jumat` atau `Jumat–Kamis`, saldo awal kas opsional) → server membuat masjid, `membership` peran `admin`, serta master bawaan (Dana Operasional, Pembangunan [Terikat], Akun Kas & Bank, kategori umum berikon).
3. Untuk mengajak tim: **Masjid → Tim Pengurus → Buat Undangan** → pilih peran (`Bendahara`, `Sekretaris`, `Pengawas`, atau `Ketua`) → salin tautan `/gabung/<token>` → kirim ke WhatsApp pengurus → pengurus membuka tautan, masuk/daftar akun, dan otomatis bergabung sesuai peran.

## FLOW-02 — Catat Kas Cepat & Transfer Aman (G1)
1. Dari **Ringkasan** (dock bawah `+ Masuk / − Keluar / ⇄ Pindah`) atau tab **Catat**.
2. Ketik nominal dengan pemisah titik otomatis (`1.500.000`), gunakan tombol cepat `000` atau mode kalkulator (`50000*8+20000*12`).
3. Ketik keterangan → jika cocok riwayat masjid (mis. *"Kotak Jumat"*, *"Listrik PLN"*), pilih saran 1 ketuk untuk mengisi otomatis Kategori, Dana, dan Akun.
4. Pada **Pindah Dana** dari *Dana Terikat*, sistem menampilkan konfirmasi peringatan jelas dan mewajibkan alasan internal.
5. Ketuk **Simpan** (kembali/tampilkan konfirmasi) atau **Simpan & catat lagi** (form kosong siap transaksi berikutnya). Jika sinyal putus, isian tetap aman dan tombol *Coba lagi* memakai `commandId` sama agar tidak ganda.

## FLOW-03 — Koreksi Transaksi & Konflik Multi-Pengurus (G1)
1. Buka transaksi di **Ringkasan** → **Koreksi** → isi nilai/tanggal/kategori pengganti dan alasan wajib → pratinjau dampak → kirim dengan `expectedRevision`.
2. Jika pengurus lain lebih dulu menyimpan (`409 STALE_REVISION`), tampilkan pesan konflik + tombol muat ulang terbaru tanpa menimpa diam-diam.
3. Transaksi asli tetap terlihat berlabel *Dikoreksi*; koreksi saldo awal memakai jalur *Sesuaikan saldo awal* (`adjustment`).

## FLOW-04 — Laporan 3 Mode, Poster WA (PNG) & Kuitansi (G1)
1. Buka tab **Laporan** → pilih mode **Pekan Jumat**, **Per Kategori**, atau **Bulanan** + filter dana/akun opsional.
2. Ketuk **Poster WA (PNG)** → browser menggambar poster 1080×1350 lokal tanpa catatan internal → bagikan langsung via Web Share (HP Android) atau unduh PNG.
3. Ketuk **Salin Teks** (tersedia pilihan gabung Jadwal Khatib pekan ini di G2), **Cetak A4 / Simpan PDF**, atau **Unduh CSV**.
4. Dari detail pemasukan tertentu, ketuk **Buat Kuitansi** → isi nama donatur opsional → unduh/bagikan PNG kuitansi berterbilang.

## FLOW-05 — Target Dana Program (G1)
1. **Masjid → Target Dana → Tambah Target** (judul, nominal target, hubungkan ke dana/kategori terkait, toggle tampil di Halaman Publik).
2. Progres otomatis terhitung dari transaksi kas terkait dan langsung terlihat di Ringkasan serta `/m/:slug`.

## FLOW-06 — Impor CSV / Buku v0.1.0 & Ekspor Cadangan (G1)
1. **Impor CSV:** pilih file → pilih preset cepat (*BCA / BSI / Mandiri / Umum*) → petakan kolom & master → pratinjau error per baris → commit atomik seluruh batch valid.
2. **Migrasi dari `masjid-lokal v0.1.0`:** unggah file `.json` cadangan v0.1.0 → validasi skema & pratinjau saldo → impor atomik ke masjid baru/kosong.
3. **Ekspor Cadangan:** **Masjid → Ekspor Data** → unduh file JSON lengkap seluruh modul masjid kapan saja (tanpa sandera data).

## FLOW-07 — Halaman Publik Jamaah `/m/:slug` (G1)
1. Ketua mengatur modul apa saja yang boleh tampil publik + mengunggah logo & QRIS di **Masjid → Halaman Publik**.
2. Ketua menyalin tautan `/m/<slug>` ke grup WA jamaah → jamaah langsung melihat saldo, laporan Jumat, grafik kategori, target dana, jadwal khatib/kajian, dan QRIS tanpa login.

## FLOW-08 — Jadwal Khatib/Kajian & Pengumuman Gabungan (G2)
1. Sekretaris/Ketua membuka **Masjid → Jadwal & Pengumuman** → isi Jadwal Khatib/Imam/Muazin Jumat beberapa pekan ke depan, daftar Kajian Rutin, dan Pengumuman aktif.
2. Ketuk **Salin Pengumuman Jumat Gabungan** → menghasilkan 1 pesan WA siap tempel berisi ringkasan Kas Jumat terakhir + nama Khatib/Imam/Muazin pekan ini + agenda kajian.

## FLOW-09 — Inventaris Aset & Serah Terima (G2)
1. Sekretaris/Ketua membuka **Masjid → Inventaris** → tambah barang/wakaf (nama, jumlah, lokasi, kondisi, sumber).
2. Setiap perubahan jumlah atau kondisi mencatat log riwayat (`inventory_logs`).
3. Saat serah terima pengurus, ketuk **Cetak / CSV Daftar Serah Terima** untuk dokumen fisik/arsip.

## FLOW-10 — Zakat & Kurban Musiman (G3)
1. Buat periode musim (mis. *Ramadhan 1448H* / *Iduladha 1448H*).
2. **Zakat:** catat penerimaan per muzaki (jenis Fitrah/Mal/Fidyah, jumlah jiwa, uang Rp dan/atau beras kg), kelola daftar mustahik (8 asnaf), dan tandai distribusi tersalurkan. Hanya angka agregat yang boleh tampil di Halaman Publik.
3. **Kurban:** daftarkan hewan (sapi maks 7 peserta, kambing 1 peserta), catat status setoran peserta, dan catat distribusi kantong daging.

## FLOW-11 — Mode Layar TV Masjid `/tv/:slug` (G3)
1. Admin/Sekretaris mengisi koordinat masjid & koreksi menit waktu sholat serta memilih slide aktif di **Masjid → Layar TV**.
2. Pengurus membuka `/tv/<slug>` di browser Smart TV / Android TV / laptop masjid dan masuk layar penuh.
3. TV menghitung jadwal sholat secara lokal, memutar slide kas/jadwal/target/pengumuman + QRIS, menyegarkan data setiap 5 menit saat online, dan tetap berjalan dari snapshot lokal bila Wi-Fi masjid terputus sementara.

## Jalur Ramadan

- Tamu membuka /demo, mencoba pemasukan dan pengeluaran, mencetak contoh atau mengulang demo. Muat ulang menghapus percobaan.
- Admin memilih mata uang saat membuat masjid. Pergantian bahasa tidak mengubah satuan.
- Pengurus membuka Laporan Ramadan, menentukan rentang inklusif, memeriksa kas, jadwal dan zakat, lalu mencetak. Rentang terbalik menghalangi pembuatan laporan.
