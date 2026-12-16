# Security Specification — Masjid Lokal

Proposal threat model, bukan sertifikasi keamanan. Produk tidak menjalankan pembayaran dan tidak memiliki login.

## 1. Aset, ancaman, boundary

| Aset | Ancaman | Boundary dan perlindungan |
|---|---|---|
| Buku/saldo | Bug kalkulasi, edit file, stale tab | Validator domain, atomic DB transaction; tidak menjamin file tidak dimanipulasi |
| Catatan internal | Perangkat/file dibaca orang lain | Perangkat terkunci dan file backup dikelola operator; tidak ada auth aplikasi |
| Backup | File palsu/oversize/versi baru | Batas ukuran sebelum parse, strict validator, preview, replace-only |
| UI | XSS dari note/CSV | Render plain text; tanpa raw HTML/eval |
| CSV export | Formula injection | Escape teks berbahaya sebelum spreadsheet membuka file |
| Distribusi | Dependency/update berbahaya | Lockfile, audit lisensi/dependency, release checksum dan uji artefak |
| Offline continuity | Cache/storage hilang | Salinan HTML + backup eksternal, drill recovery |

## 2. Klasifikasi dan retensi

Nama/alamat masjid publik opsional; ledger dan privateNote internal; data donatur/kontak tidak diminta; NIK, PIN, token, rekening login dilarang dikumpulkan. Backup MVP plaintext JSON dan harus diberi label eksplisit; tidak klaim encrypted at rest. Penyimpanan browser bergantung keamanan perangkat. Enkripsi backup menjadi OD-05/fase terpisah, bukan password semu yang hanya menyembunyikan layar.

Ledger bertahan sampai operator menghapus seluruh buku secara eksplisit. Tidak ada auto-retention yang diam-diam menghapus histori. Snapshot maksimal tiga sesuai TECH_SPEC; audit lokal dibawa backup. Tidak ada payload di console/network/error reporting. Diagnostic export hanya build ID, mode, error code dan ukuran/jumlah; pengguna memilih membagikan, tanpa isi catatan.

## 3. Authentication/authorization

Tidak ada token/session/RLS. Actor bukan role keamanan. Penerima laporan tidak menerima backup penuh secara default; print/teks mengeluarkan privateNote. Tidak menjanjikan audit tahan insider. Browser extension, malware dan pengguna perangkat unlocked berada di luar proteksi aplikasi.

## 4. Input dan abuse controls

Semua ukuran, field limit, valid date, nominal dan invariant mengacu TECH_SPEC. File input plain JSON/CSV; tidak membuka archive, attachment atau executable. Impor tidak mengakses URL yang tercantum dalam file. Tolak reference dangling, duplicate IDs, unsafe integer, unknown schema, reversed target invalid. Wajib atomic validate-before-write; error tidak boleh menghasilkan dataset setengah pulih.

## 5. Runtime network dan supply chain

PWA hanya memuat asset aplikasi same-origin saat install/update. Tidak ada remote font/script, tracker, beacon, telemetry, error collector, AI/payment API atau background upload. Hosting mungkin mencatat request/IP asset, sehingga copy privasi harus membedakan "data buku tidak dikirim" dari "tidak ada log infrastruktur".

PWA CSP same-origin script/style sesuai build, object-src none, base-uri none, connect-src self hanya untuk update asset. Portable CSP melalui meta dengan hash script/style build dan connect-src none; tidak bergantung unsafe-eval atau remote asset. Verifikasi CSP tidak merusak print/import/download file URL. Jangan menganggap meta CSP setara seluruh header keamanan hosting. Mode ditetapkan saat build (TECH_SPEC §1.2): file portable yang dibuka dari `content://`, `http(s):` atau situs lain tetap memakai sesi memori, tidak membuka IndexedDB dan tidak mendaftarkan service worker pada origin tersebut; `verify:artifacts` menolak API IndexedDB/service worker di bundle portable.

Pin dependencies, simpan lisensi/notice, jangan menyertakan source map berisi konfigurasi sensitif. Tidak membutuhkan secret saat runtime; credential deployment hanya lewat vault bila kelak disetujui.

## 6. Audit integrity

AuditEvent append-only melalui aplikasi; file/DB masih dapat diubah pemilik perangkat. Hash/checksum artefak hanya mendeteksi korupsi ketika pembanding terpercaya, bukan bukti siapa mengedit. Label keuangan dibuat berdasarkan entry dan revision; tidak mengklaim tanda tangan digital akuntan.

## 7. Compliance boundary

Tidak membuat kesimpulan kepatuhan UU PDP, zakat/wakaf atau standar laporan keuangan dari review teknis. Bila scope bergeser ke database jamaah, payment, cloud storage atau dokumen identitas, lakukan review domain dan revisi threat model sebelum implementasi. Tidak ada kebutuhan endpoint auth/webhook/rate-limit server pada scope sekarang.

## 8. Acceptance keamanan

- T06/T07: JSON/CSV malicious text, oversized files dan referensi invalid ditolak/dirender aman; source data tidak termutasi.
- T03/T09: stale writer, DB blocked/quota, replace gagal tidak kehilangan dataset aktif.
- T08/T10: offline mode dan portable tidak mengirim request jaringan; tidak mengandung URL runtime pihak ketiga.
- T05: publikasi tidak menyertakan privateNote; CSV formula tetap teks.
- T10: audit dependency/license dan perangkat nyata, bukan audit statis saja.

## 9. Incident minimum

Bila bug saldo/restore ditemukan: hentikan distribusi build, simpan contoh sintetis reproduksi, instruksikan ekspor buku tanpa menghapus data, reproduksi offline, perbaiki dan jalankan regresi. Jangan meminta pengguna mengirim backup penuh untuk bantuan. Bila build distribusi dicurigai berbahaya: hentikan jalur update, publikasikan advisory lewat kanal rilis yang ditetapkan owner, tentukan versi terpercaya, jangan memaksa reset data. Pemilik produk menjadi penanggung jawab; kanal dukungan belum dipublikasikan.

## 10. Delta audit v0.2

reason pada transfer/adjustment adalah internal dan tidak dimasukkan laporan publik. Backup penuh tetap plaintext, mencakup reason dan catatan internal dengan disclosure. Snapshot API daftar/baca/pulihkan wajib validate-before-write dan CAS buku+revision, termasuk retensi atomik; portable snapshot bukan penyimpanan persisten.

Verifikasi file memerlukan identitas bookId/revision/datasetDigest, bukan revision saja. Download-requested tidak membuktikan persistence dan tidak menonaktifkan dirty guard. Digest untuk perbandingan integritas, bukan autentikasi. Tes independen wajib untuk cancel/fail download, ganti buku revision sama, snapshot rusak/hilang/quota, stale preview serta capacity correction. Threat boundary dan klaim recovery Android harus mengikuti bukti G-PLATFORM; tidak ada hasil runtime pada dokumen revisi.
