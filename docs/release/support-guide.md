# Panduan dukungan — Masjid Lokal (kandidat rilis 0.1.0)

Status: draf untuk review owner. Bukan janji layanan dan belum ada kanal dukungan publik (SECURITY §9). Semua batas di bawah berlaku untuk build `0.1.0` di branch `main`.

## 1. Di mana data dan cadangan berada

- **Mode aplikasi web (PWA):** buku tersimpan di penyimpanan browser (IndexedDB) pada profil browser dan perangkat itu saja. Tidak ada salinan di server. Membersihkan data situs, memakai mode penyamaran, menghapus profil browser, atau browser yang mengosongkan penyimpanan karena ruang penuh dapat menghilangkan buku.
- **Mode portable (file HTML `masjid-lokal-offline.html`):** buku hanya ada di memori selama tab terbuka. Menutup tab/file menghapus sesi. Satu-satunya cara menyimpan adalah "Simpan cadangan", lalu membuka file itu lagi di sesi berikutnya.
- **File cadangan:** "Simpan cadangan" memulai unduhan file `cadangan-<nama-buku>-versi-<revisi>-<tanggal>.json` ke folder unduhan browser (biasanya `Downloads`; browser bisa menambah akhiran seperti ` (1)`). Aplikasi tidak tahu file benar-benar tersimpan: "Unduhan cadangan dimulai" bukan bukti. Cadangan dianggap teruji hanya setelah file yang sama dipilih lagi lewat "Pilih file cadangan untuk diuji" dan aplikasi menyatakan isinya sama persis dengan buku (A03).
- Snapshot lokal (maksimal tiga) membantu membatalkan pemulihan/impor di perangkat yang sama, **bukan** pengganti cadangan eksternal. Di mode portable snapshot hilang saat file ditutup.

Anjuran operator: simpan cadangan setelah setiap sesi pencatatan, uji dengan membaca ulang, lalu salin file ke tempat kedua (flashdisk atau penyimpanan lain milik pengurus).

## 2. Pesan kesalahan file cadangan

| Pesan (ringkas) | Arti | Tindakan |
|---|---|---|
| "…dibuat versi aplikasi yang lebih baru" (saat membuka aplikasi) | Data di browser ini disimpan oleh versi aplikasi yang lebih baru | Jangan hapus data browser. Pakai versi aplikasi yang sama atau lebih baru; unduh data mentah dari layar itu bila perlu. Aplikasi lama tidak menurunkan versi data. |
| "…format versi N yang belum dikenal aplikasi ini" | File dibuat aplikasi versi lebih baru (schemaVersion > 1) | Jangan ubah file. Buka dengan versi aplikasi yang sama atau lebih baru. Buku aktif tidak diubah. |
| "File cadangan lebih dari 20 MiB…" | Melebihi batas 20 MiB, tidak dibaca | Pastikan file yang dipilih memang cadangan Masjid Lokal. Buku aktif tidak diubah. |
| "File ini bukan JSON yang utuh…" | File terpotong/rusak atau bukan cadangan | Pakai salinan lain. Buku aktif tidak diubah. |
| Kesalahan validasi/referensi | Isi file tidak lolos validasi ketat (ID ganda, referensi hilang, nominal tidak aman, field tak dikenal) | Pakai salinan lain; jangan mengedit file dengan tangan. |
| "Buku aktif berubah sejak pratinjau dibuat" | Tab lain mengubah buku setelah pratinjau | Pilih "Muat ulang buku lalu buat pratinjau ulang". |
| "Pemulihan tidak tersimpan; buku lama tetap utuh…" | Penyimpanan perangkat menolak tulis | Kosongkan ruang perangkat, coba lagi. |
| "Buku ini terlalu besar untuk satu file cadangan…" | Dataset melewati 20 MiB | Ikuti `docs/release/archive-guide.md` (arsip + buku baru). |

Bukti otomatis: `tests/e2e/backup.spec.ts` (FR-09 file ditolak), `tests/e2e/acceptance.spec.ts` (failure journey), `tests/unit/backup-codec.test.ts`.

## 3. Perangkat hilang, rusak atau diganti

- Tanpa file cadangan, buku **tidak dapat dipulihkan**. Tidak ada akun, server, atau pemulihan lewat email.
- Dengan file cadangan: buka aplikasi (PWA) atau file portable di komputer Windows dengan Chrome, pilih file cadangan, periksa pratinjau, ketik nama buku untuk konfirmasi. Data yang dicatat setelah cadangan terakhir hilang.
- Pemulihan Android tanpa situs belum diuji (G-PLATFORM NOT RUN). Sampai owner menguji perangkat Android nyata, anggap pemulihan mandiri membutuhkan **komputer Windows dengan Chrome** plus file HTML portable dan file cadangan (TECH_SPEC §5.2).

## 4. Cadangan adalah teks biasa (tidak dienkripsi)

File cadangan memuat seluruh buku, **termasuk catatan internal, alasan koreksi dan alasan pemindahan**, sebagai JSON teks biasa. Siapa pun yang memegang file dapat membacanya. Aplikasi menyatakan ini di halaman Data sebelum unduhan. Jangan mengirim file cadangan ke grup chat atau penerima laporan; untuk publikasi gunakan Laporan Jumat (salin teks, CSV atau cetak), yang tidak memuat catatan internal maupun alasan (bukti: `tests/unit/report-output.test.ts`, `tests/unit/report-print.test.ts`, `tests/e2e/reports.spec.ts`). Jangan meminta pengguna mengirim cadangan penuh untuk bantuan (SECURITY §9).

## 5. Perangkat bersama, tanpa login

- Tidak ada login, PIN, atau peran. Siapa pun yang membuka browser/perangkat yang sama dapat membaca, menambah, mengoreksi, memulihkan, atau mengosongkan buku.
- Jejak audit dicatat oleh aplikasi tetapi pemilik perangkat tetap bisa mengubah data browser atau file; jejak itu bukan bukti tahan manipulasi.
- Pada perangkat bersama: pakai profil browser khusus pengurus, kunci layar perangkat, dan jangan tinggalkan file cadangan di folder unduhan bersama.
- Satu buku per instalasi/profil, satu pemegang buku utama. Dua tab/perangkat tidak digabung; tab dengan versi lama ditolak dan diminta memuat ulang.

## 6. Platform yang didukung dan belum diuji

| Platform | Status | Catatan |
|---|---|---|
| Windows Chrome 156 (PWA dan file portable) | Diuji otomatis (Playwright, headless) | Termasuk emulasi offline dan pemblokiran semua request http(s). Jaringan fisik putus belum diuji. |
| Windows Edge 155 | Belum diuji | Policy mesin uji `URLBlocklist=*` memblokir navigasi. |
| Android Chrome (PWA) | Belum diuji | G-PLATFORM NOT RUN. |
| Android file portable (`file://`/`content://`) | Belum diuji, tidak didukung | Jangan dijanjikan sampai owner menguji perangkat nyata. |
| Browser lain (Firefox, Safari, iOS) | Tidak didukung | — |
| Cetak/PDF ke printer fisik | Belum diuji | Hanya `window.print` yang diuji (distub di tes). |
| Membuka CSV di Excel/LibreOffice | Belum diuji | Format CSV diuji di unit test (BOM, `;`, formula dinetralkan). |
| Pembaca layar | Belum diuji | Hanya keyboard, kontras dan ukuran sentuh diuji otomatis. |

## 7. Batas kapasitas

10.000 transaksi biasa per buku (koreksi, saldo awal dan koreksi saldo awal di luar kuota); file cadangan ≤20 MiB; pencatatan baru berhenti pada 18 MiB agar koreksi masih muat. Di Chrome desktop headless pada buku maksimum 10.000 transaksi, simpan p95 tercatat 195 ms dan buka Ringkasan p95 63 ms (memenuhi target NFR-02; laporan setahun 1,1 s); perangkat Android atau PC lemah belum diukur (lihat `docs/release/mvp-acceptance.md`). Saat kuota penuh, ikuti `docs/release/archive-guide.md`.
