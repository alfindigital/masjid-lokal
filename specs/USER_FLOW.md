# User Flow — Masjid Lokal

Proposal 0.2; aktor canonical PRODUCT_SPEC §1.3. Semua flow tanpa akun.

## FLOW-01 — Mulai dan catat

Entry: PWA/HTML. Sistem membaca mode dari build (bukan protokol URL; peringatan bila protokol tidak cocok) → menampilkan keterbatasan mode → pengguna buat buku atau buka backup. Buku baru memasukkan nama/startDate/timezone dan saldo awal kas operasional. Saldo awal 0 valid. PWA commit berhasil baru menunjukkan beranda; storage ditolak menunjukkan recovery, bukan buku seolah tersimpan. Portable menandai sesi belum disimpan.

Pengguna pilih masuk/keluar/transfer → isi form → preview jika saldo negatif/future date → simpan → domain validate → repository compare revision dan commit → tampilkan hasil. Invalid mempertahankan input; double tap tidak menduplikasi; tab stale tidak menimpa tab terbaru.

## FLOW-02 — Koreksi dan laporan Jumat

Pengguna buka entry → pilih Koreksi → isi alasan dan replacement → preview dampak → commit reversal+replacement atomik. Sudah reversed ditolak. Histori tetap terlihat. Pengguna pilih Laporan Jumat → sistem mengusulkan Sabtu sampai Jumat menurut timezone buku (Jumat berjalan saat hari Jumat; jika hari lain sampai Jumat yang baru lewat) → tanggal selalu terlihat/dapat diedit → ringkasan dan daftar tampil → salin teks/cetak/CSV. Jika belum melewati Jumat pertama sejak startDate, usulkan startDate sampai hari ini dengan label periode khusus, bukan range invalid. Reversal historis dapat mengubah laporan lama; revision/waktu terbit membedakan versi.

## FLOW-03 — Backup

Pengguna buka Data/Cadangan → lihat umur cadangan dan perubahan → klik Simpan cadangan → validator dataset → JSON dibuat → Blob download → tampilkan "unduhan dimulai". Tidak menyatakan berhasil ditulis ke disk. Pilih "Uji cadangan" → file input membaca file tadi → validate + compare keseluruhan dataset dengan revision saat ekspor → hanya jika identik, lastRestoreTestedAt diperbarui. Jika ada catatan baru sejak ekspor, tampilkan cadangan valid tetapi bukan versi terbaru.

## FLOW-04 — Pulihkan dan serah-terima

Precondition: punya file, aplikasi PWA atau portable tersedia. Pilih file → periksa ukuran/format/version/schema/reference/ledger → preview identitas buku/rentang/saldo/jumlah/revision sumber → pengguna diminta menyimpan buku aktif bila ada → pilih Ganti buku → ketik nama buku sumber → snapshot+replace atomik pada PWA atau pergantian sesi memori atomik portable; daftar/pratinjau/pulihkan snapshot tersedia, dengan label snapshot portable hilang saat sesi ditutup → tampilkan hasil dan pengingat simpan file terbaru. Batal/malformed/versi baru/ruang penuh tidak mengubah buku lama. Tidak merge. Pengirim dan penerus sepakat siapa pemegang buku utama di luar aplikasi.

## FLOW-05 — Impor CSV

File→pilih delimiter→mapping kolom dan master→preview baris/total/peringatan duplikat→seluruh dataset hasil divalidasi→konfirmasi→snapshot+commit atomik. Satu baris invalid berarti tidak ada entry masuk. Batch identik yang sudah ada ditolak dengan penjelasan. File berbeda berisi transaksi mirip membutuhkan keputusan pengguna, tidak dihapus otomatis. XLSX diberi arahan ekspor CSV; tidak pura-pura membaca binary.

## FLOW-06 — Hosting mati / HP baru

- PWA sudah siap offline dan storage masih ada: buka ikon→load cache+DB→catat/lapor/backup tetap bisa.
- PWA tidak pernah tersimpan atau storage terhapus: tidak bisa memuat aplikasi dari domain mati; gunakan HTML portable yang disimpan terpisah.
- HP/browser rusak: buka aplikasi pada perangkat yang didukung→pulihkan backup eksternal. Catatan setelah backup terakhir tidak bisa direkonstruksi aplikasi.
- Portable offline Windows: buka HTML→buka JSON→edit→simpan JSON baru→tutup→buka HTML lagi→buka JSON baru. Banner dirty hanya hilang setelah read-back file membuktikan bookId/revision/digest sama dengan sesi terkini atau operator memilih buang perubahan; request download/batal/gagal tidak menghilangkannya; beforeunload adalah bantuan, bukan jaminan browser akan menghalangi penutupan.

## FLOW-07 — Update

Shell baru didownload di background ketika online→cache lengkap diverifikasi→notifikasi update tersedia→pengguna simpan cadangan bila dirty→pilih update→aktivasi/reload. Tidak ada hard reload otomatis ketika formulir belum disimpan. Versi schema yang tidak didukung menampilkan recovery/export, tidak me-reset DB.

## Cross-flow rules

Semua error memberi jalur batal/perbaiki/retry/salin input. Tidak ada auth gate. Data master archived tetap terbaca histori. Snapshot lokal bukan cadangan eksternal. Isi file/CSV tidak dirender sebagai HTML. Tidak ada transaksi uang sungguhan, public upload atau auto-share backup ke jamaah.

## FLOW-08 — Adjustment saldo awal dan kapasitas

Operator memilih saldo awal sel dana/akun→isi nilai awal yang benar dan alasan internal→preview delta terhadap opening+adjustment terdahulu→validasi→append adjustment atomik. Contoh opening 1 juta ternyata 1,2 juta: adjustment +200 ribu; income tidak berubah. Laporan mulai startDate menampilkan saldo sebelum periode, saldo awal yang dicatat dalam periode dan adjustment terpisah. Tidak mengubah entry lama atau mengklaim uang masuk baru.

Saat 80%/95% kuota/ukuran, tampilkan peringatan. Kuota 10k transaksi biasa penuh menolak intake baru, tetap menerima koreksi yang tidak menabrak batas byte. Pada 18 MiB hentikan intake untuk ruang koreksi hingga 20 MiB; hard byte limit tetap terbatas. Jalur pindah buku: export lengkap→read-back terverifikasi→cetak rekap→konfirmasi arsip→buku baru opening per sel dari closing→arsip lama tidak dihapus. Bukan merge atau purge otomatis.

## FLOW-09 — Pulihkan snapshot

Data→Riwayat cadangan lokal→daftar tiga snapshot terbaru dengan nama/waktu/pemicu/jumlah/saldo→pilih pratinjau→opsional ekspor snapshot→ketik nama buku target→restoreSnapshot memakai revision buku aktif saat preview. Sistem memvalidasi snapshot, CAS, membuat snapshot buku aktif, menerapkan retensi, mengganti dan mencatat audit atomik. Snapshot hilang/korup/stale/ruang penuh mempertahankan buku aktif. PWA snapshot persisten; portable snapshot hanya sesi memori. Ini bukan backup eksternal atau bukti file pernah tersimpan.

## Gate platform sebelum fitur penuh

G-PLATFORM merekam Android asli dan Windows: HTML lokal dibuka saat domain/jaringan tidak tersedia, backup dipulihkan, diedit, disimpan dan dibuka ulang. Belum lulus berarti belum supported. Jika Android gagal, onboarding menjelaskan recovery independen domain membutuhkan komputer; owner mereview batas sebelum M1. Tidak menyatakan semua Android/iPhone supported.
