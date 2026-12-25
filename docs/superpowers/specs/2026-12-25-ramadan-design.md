# Masjid Lokal internasional dan Ramadan

Pemilik menyetujui enam fitur dan batas buku lama lewat pesan “gas” pada 25 Desember 2026. Rincian pembukuan berikut diajukan untuk ditinjau.

## Alur pengunjung dan pengurus
Halaman awal menawarkan Indonesia dan English, masuk, atau coba tanpa akun. Bahasa berlaku pada formulir, kesalahan, ringkasan publik, TV dan laporan. Nama dan catatan buatan pengguna tetap asli.

Demo memakai data fiktif terpisah dalam memori. Pengunjung bisa mencatat pemasukan dan pengeluaran, melihat saldo berubah, membuka Ramadan, mencetak dan mengulang demo. Muat ulang menghapus perubahan demo. Setiap cetakan demo bertanda contoh. Demo tidak memakai sesi atau mengirim transaksi ke layanan produksi.

## Satu mata uang per masjid
Admin memilih mata uang saat membuat masjid. Tampilkan contoh nominal dan minta konfirmasi sebelum menyimpan. Pilihan terkunci setelah dibuat. Bahasa tidak menentukan mata uang. Zona waktu tetap dipilih terpisah dari pilihan yang tersedia. Jelaskan batas WIB, WITA dan WIT.

Pertahankan buku cloud bersama. Mengganti simbol saja berisiko mengubah arti angka. Aplikasi terpisah akan menghilangkan kerja bersama antarperan.

Tambahkan kolom mata uang dengan nilai bawaan IDR dan batas empat kode. Jangan menulis ulang nominal lama. IDR tetap rupiah utuh. USD, MYR dan SAR memakai satuan terkecil bulat. Contoh USD 12.50 tersimpan sebagai 1250 dan dicetak USD 12.50. Tolak pecahan berlebih, format ambigu dan nilai di luar batas. Tidak ada kurs atau penjumlahan lintas mata uang.

Server membaca mata uang dari masjid yang berwenang. Klien wajib menyatakan unit dan versi yang sesuai untuk mutasi non-IDR. Tolak klien lama pada buku non-IDR. Batasi respons lama agar tidak salah dibaca sebagai rupiah. Pisahkan cache per masjid dan versi. Terapkan aturan sama ke saldo awal, transfer, koreksi, target, zakat, kurban, ekspor, layar TV dan laporan. Impor lama tanpa kode hanya untuk IDR. Tolak berkas berbeda mata uang secara atomik.

## Ramadan dan cetak
Pengurus memilih rentang tanggal Ramadan setempat. Tampilkan kas masuk, keluar dan selisih periode, kegiatan serta rekap zakat terpisah. Jangan hitung transfer internal sebagai pemasukan. Tampilkan keadaan kosong dan tolak rentang terbalik. Cetak A4 berisi nama masjid, periode, kode mata uang, ringkasan dan rincian publik tanpa identitas atau catatan privat.

## Bukti dan urutan rilis
Perbarui spesifikasi produk, teknis, desain, alur, keamanan, roadmap, matriks penerimaan dan changelog bersama perubahan kontrak. Uji migrasi lokal dengan buku lama dan cocokkan setiap nominal serta saldo. Uji empat mata uang, dua bahasa, isolasi masjid, koreksi, impor salah, klien lama, demo tanpa jaringan transaksi dan hasil cetak PDF.

Jalankan pemeriksaan tipe, lint, unit/integrasi, build dan Chrome menyeluruh. Minta tinjauan independen sebelum rilis. Verifikasi cadangan yang dapat dipulihkan sebelum migrasi. Terbitkan pembaca kompatibel sebelum mengaktifkan pembuatan buku asing. Bila gagal, tutup pembuatan baru dan pertahankan pembaca yang memahami satuan. Jangan kembalikan versi khusus rupiah setelah ada buku asing. Periksa halaman publik dan demo setelah rilis tanpa membuat transaksi produksi.
