# Observasi pengguna T00 / G-USER — Masjid Lokal

| Field | Nilai |
|---|---|
| Gate | G-USER (task T00, temuan audit A08) |
| Status | **UNVALIDATED** |
| Sesi selesai | 0 dari target 3 |
| Tanggal dokumen | 2026-10-23 |
| Alasan status | Owner belum memberi izin kontak/rekrutmen pengurus dan belum ada peserta. Dokumen ini hanya materi persiapan. |
| Yang boleh ditulis di sini | Hanya hasil sesi yang benar-benar dijalankan owner/fasilitator. Agent tidak mengisi hasil, kutipan, peserta atau angka. |

Dokumen ini bukan bukti kebutuhan pengguna, bukan statistik pasar dan bukan pengganti review owner. Status hanya berubah melalui keputusan eksplisit owner (catatan: `docs/validation/decision-log.md` historis dari fase prarilis telah diarsipkan saat publikasi open source; keputusan baru dicatat di `CHANGELOG.md` atau dokumen keputusan proyek).

## 1. Tujuan sesi

Sebelum engineering penuh (M1–M3), cari tahu dari tiga pengurus masjid/musala:

1. Bagaimana mereka mencatat kas dan membuat laporan Jumat sekarang (alat, orang, perangkat, waktu, cadangan).
2. Apakah alur catat → lapor → simpan/buka file dapat dipahami tanpa banyak bantuan.
3. Apakah tiga asumsi berat produk dapat diterima: satu pemegang buku utama, backup disimpan sendiri, dan pemulihan tanpa situs mungkin membutuhkan komputer.

## 2. Contoh sintetis (fiktif)

Semua nama dan angka di bawah fiktif. **Jangan meminta, memotret atau menyalin buku kas asli peserta.** Jika peserta menunjukkan buku asli secara sukarela, jangan catat angka atau nama di dalamnya.

Buku contoh: "Musala Contoh Al-Fiktif", zona waktu Asia/Jakarta, tanggal mulai buku Kamis 2026-10-01. Dana: Operasional, Pembangunan. Akun: Kas tunai, Bank.

| No | Tanggal | Kejadian (dibacakan ke peserta) | Jenis | Dana / akun | Nominal |
|---|---|---|---|---|---|
| 1 | Kam 2026-10-01 | Saat buku dimulai, uang tunai di kotak bendahara Rp1.000.000 | Saldo awal | Operasional / Kas tunai | 1.000.000 |
| 2 | Sab 2026-10-17 | Kotak infak dibuka, terkumpul Rp200.000 | Uang masuk (kategori Infak) | Operasional / Kas tunai | 200.000 |
| 3 | Min 2026-10-18 | Beli lampu dan servis kipas Rp80.000, dibayar tunai | Uang keluar (kategori Pemeliharaan) | Operasional / Kas tunai | 80.000 |
| 4 | Sen 2026-10-19 | Setor tunai Rp300.000 ke rekening bank musala. Alasan internal: "setor kas ke bank" | Pindahkan dana (bukan masuk/keluar) | Operasional: Kas tunai → Bank | 300.000 |

### 2.1 Kunci jawaban laporan Jumat (untuk fasilitator)

Periode default: Sabtu 2026-10-17 s.d. Jumat 2026-10-23 (inklusif). Saldo awal no. 1 bertanggal sebelum periode, jadi masuk "Saldo sebelum periode", bukan "Saldo awal yang dicatat" dan bukan uang masuk.

| Baris laporan | Gabungan | Kas tunai | Bank |
|---|---:|---:|---:|
| Saldo sebelum periode | 1.000.000 | 1.000.000 | 0 |
| Saldo awal yang dicatat (dalam periode) | 0 | 0 | 0 |
| Koreksi saldo awal | 0 | 0 | 0 |
| Uang masuk | 200.000 | 200.000 | 0 |
| Uang keluar | 80.000 | 80.000 | 0 |
| Pindah dana masuk | 300.000 | 0 | 300.000 |
| Pindah dana keluar | 300.000 | 300.000 | 0 |
| **Saldo akhir** | **1.120.000** | **820.000** | **300.000** |

Pemeriksaan: 1.000.000 + 0 + 0 + 200.000 − 80.000 + 300.000 − 300.000 = 1.120.000; 820.000 + 300.000 = 1.120.000. Pindah dana gabungan bersih nol. Alasan internal transfer tidak tampil pada laporan publik.

### 2.2 Perbedaan dengan golden fixture

Golden fixture di `docs/ACCEPTANCE_MATRIX.md` memakai tanggal dan angka akhir yang sama, tetapi pengeluaran 2026-10-18 dicatat **Rp100.000 lalu dikoreksi menjadi Rp80.000** lewat reversal + entry pengganti. Contoh T00 langsung mencatat Rp80.000 agar walkthrough kertas pendek. Angka laporan tetap identik (pemasukan 200.000, pengeluaran 80.000, saldo akhir 1.120.000, kas 820.000, bank 300.000). Tugas opsional 1b di bawah memakai versi golden untuk menguji pemahaman koreksi. Contoh ini tidak menggantikan fixture otomatis T02.

## 3. Bahan yang disiapkan sebelum sesi

- Kartu kejadian no. 1–4 (satu kartu per kejadian, tanpa kolom "Jenis").
- Lembar "Formulir catat" kosong ×5: Jenis (Uang masuk / Uang keluar / Pindahkan dana), Tanggal, Dana, Akun (untuk pindah: dari → ke), Kategori, Nominal, Catatan publik, Alasan (wajib untuk pindah dana).
- Lembar "Laporan Jumat" kosong dengan baris seperti tabel 2.1 (tanpa angka).
- Satu file contoh fiktif di perangkat fasilitator, misalnya `contoh-cadangan-musala.json` berisi teks data fiktif. File ini hanya alat peraga; isinya tidak perlu format resmi.
- Stopwatch, formulir rekaman sesi (bagian 8), kunci jawaban 2.1 (tidak diperlihatkan ke peserta).

## 4. Naskah walkthrough kertas

Durasi sasaran 30–45 menit. Fasilitator membaca teks bertanda ▶. Jangan mengoreksi peserta selama tugas berjalan; catat saja. Bantuan diberikan hanya bila peserta meminta atau macet ≥60 detik.

**Pembuka (3 menit)**

▶ "Terima kasih. Kami sedang merancang buku kas masjid yang gratis dan tanpa akun. Yang diuji rancangannya, bukan Bapak/Ibu. Semua angka hari ini fiktif; kami tidak meminta data kas masjid. Boleh berhenti kapan saja."

Baca dan minta persetujuan sesuai bagian 7. Tanpa persetujuan, sesi tidak dilanjutkan.

**Wawancara cara lama (8 menit)** — pakai panduan bagian 5.

**Tugas 0 — cara lama (opsional, 5 menit).** ▶ "Dengan cara yang biasa Bapak/Ibu pakai, catat empat kejadian ini dan buat laporan Jumatnya." Berikan kartu 1–4. Ukur waktu. Untuk mengurangi efek urutan, S-01 dan S-03 mengerjakan Tugas 0 sebelum Tugas 1, S-02 sesudah Tugas 2.

**Tugas 1 — catat (8 menit).** ▶ "Ini formulir aplikasinya di atas kertas. Catat kejadian 2, 3, dan 4. Saldo awal sudah tercatat." Berikan kartu 2–4 dan formulir. Perhatikan khusus: apakah setoran ke bank dicatat sebagai uang keluar/masuk, bukan pindah dana; apakah alasan transfer diisi.

**Tugas 1b — koreksi (opsional, 4 menit).** ▶ "Ternyata kejadian 3 tadi sudah tertulis Rp100.000, padahal nota Rp80.000. Bagaimana Bapak/Ibu membetulkannya?" Amati apakah peserta mencoret/menghapus atau menulis koreksi dengan alasan. Jelaskan setelahnya bahwa aplikasi menyimpan catatan asli dan pembalikannya.

**Tugas 2 — lapor (7 menit).** ▶ "Hari ini Jumat 23 Oktober 2026. Isi laporan Jumat untuk dibacakan sesudah salat." Berikan lembar laporan. Catat apakah peserta tahu periode Sabtu–Jumat, apakah transfer ikut dihitung sebagai pemasukan/pengeluaran, dan apakah saldo akhir 1.120.000.

**Tugas 3 — simpan/buka file (7 menit).**
1. ▶ "Aplikasi baru saja membuat file cadangan ini. Simpan di tempat yang Bapak/Ibu akan pakai sungguhan." Berikan perangkat fasilitator dengan file contoh. Catat lokasi yang dipilih (folder unduhan, flashdisk, kirim ke diri sendiri di aplikasi chat, email, cloud).
2. ▶ "Seminggu kemudian HP Bapak/Ibu hilang. Di perangkat lain, bagaimana menemukan dan membuka file itu?" Minta peserta menunjukkan/menjelaskan langkahnya. Jika memungkinkan di perangkat fasilitator, minta ia menemukan file tadi.
3. ▶ "Kalau pengurus diganti, bagaimana buku ini diserahkan?"

**Penutup (5 menit)** — probe keberatan bagian 6, lalu ▶ "Apa yang paling membingungkan? Apa yang kurang untuk dipakai di masjid Bapak/Ibu?"

## 5. Panduan observasi cara lama

Tanyakan dan catat jawaban apa adanya (self-report, tandai sebagai perkiraan peserta).

| Topik | Pertanyaan pemandu | Catat |
|---|---|---|
| Alat lama | Sekarang kas dicatat di mana? (buku tulis, Excel/Sheets, aplikasi, grup chat, papan pengumuman) | Alat utama + pendukung |
| Jumlah penginput | Siapa saja yang menulis catatan kas? Pernah dua orang mencatat di tempat berbeda? | Jumlah orang, pola bergantian/bersamaan |
| Perangkat | Pakai HP apa? Ada akses komputer/laptop Windows di rumah/masjid? Browser apa? | Android/iPhone/komputer, akses rutin atau tidak |
| Waktu laporan | Berapa lama menyiapkan laporan Jumat? Kapan dikerjakan? | Menit (perkiraan), hari/jam |
| Bentuk laporan | Laporan dibacakan, ditempel, dikirim ke grup? Periode Sabtu–Jumat atau lain? | Format dan periode |
| Cadangan | Kalau buku/HP hilang hari ini, apa yang tersisa? Pernah kehilangan catatan? | Cara cadangan, pengalaman kehilangan |
| Serah-terima | Bagaimana buku pindah tangan saat pengurus berganti? | Proses, masalah |
| Dana khusus | Dana pembangunan/zakat/wakaf dipisah? Bagaimana? | Pemisahan dana; jangan memberi nasihat fikih |

## 6. Probe keberatan

Ajukan setelah tugas. Jangan membela rancangan; tanyakan "kenapa" sekali, lalu catat.

1. **Satu pemegang buku.** ▶ "Rancangannya hanya satu orang yang mengisi buku; yang lain menerima laporan. Tidak ada penggabungan dua salinan. Apakah itu cocok di sini?" Catat apakah ada kebutuhan dua penginput bersamaan (misalnya bendahara + takmir kotak infak).
2. **Backup mandiri.** ▶ "Tidak ada server. Kalau HP rusak, data hanya selamat jika Bapak/Ibu menyimpan file cadangan sendiri. Siapa yang akan melakukannya, seberapa sering?" Catat apakah peserta bersedia, dan di mana akan menyimpan.
3. **Komputer untuk pemulihan.** ▶ "Kalau situs aplikasinya mati, pemulihan dari file mungkin harus lewat komputer Windows dengan Chrome/Edge, belum tentu bisa di HP." (Status ini bergantung hasil G-PLATFORM di T01; sebutkan sebagai kemungkinan, bukan kepastian.) Catat apakah peserta punya akses komputer dan apakah batas ini membuat mereka tidak mau memakai.
4. **Dibanding cara lama.** ▶ "Dibanding cara sekarang, ini lebih mudah, sama, atau lebih repot? Bagian mana?"

## 7. Persetujuan dan privasi

- Sesi hanya dijalankan setelah owner mengizinkan kanal kontak dan peserta setuju secara lisan. Catat "setuju: ya/tidak" di formulir; tidak perlu tanda tangan.
- Data fiktif saja. Tidak meminta buku kas asli, nomor rekening, nama donatur, NIK, nomor HP jamaah atau kredensial apa pun.
- Tidak merekam audio/video/foto layar tanpa persetujuan eksplisit terpisah. Default: catatan tangan fasilitator.
- Minimalkan data: peserta ditulis sebagai kode S-01/S-02/S-03 plus peran umum (mis. "bendahara musala"). Nama, nomor kontak dan nama masjid tidak ditulis di file ini.
- Kutipan peserta ditulis tanpa identitas. Peserta boleh meminta catatannya dihapus; hapus dan catat di decision-log tanpa menyebut identitas.
- Hasil hanya untuk keputusan scope proyek ini, tidak dipublikasikan sebagai testimoni.

## 8. Rekaman per sesi

### 8.1 Ringkasan sesi

| Sesi | Tanggal | Peran umum | Persetujuan lisan | Status |
|---|---|---|---|---|
| S-01 | | | | BELUM DIJALANKAN |
| S-02 | | | | BELUM DIJALANKAN |
| S-03 | | | | BELUM DIJALANKAN |

### 8.2 Templat formulir (salin satu blok per sesi di bawah bagian ini)

```text
Sesi: S-0_            Tanggal:            Fasilitator:
Peran umum peserta:                       Persetujuan lisan: ya / tidak
Perekaman audio/video: tidak / ya (persetujuan terpisah: ya)
Urutan: Tugas 0 sebelum / sesudah tugas baru / tidak dijalankan

[Cara lama — self-report]
Alat lama:
Jumlah penginput:            Bersamaan? ya / tidak
Perangkat (HP / komputer / browser):
Akses komputer Windows: rutin / kadang / tidak
Perkiraan waktu laporan Jumat (menit):
Cara menyimpan cadangan:
Pernah kehilangan catatan: ya / tidak — ringkas:
Serah-terima:

[Metrik tugas]  waktu = mm:ss; bantuan = jumlah intervensi fasilitator
                (R = petunjuk ringan, T = menunjukkan langkah, A = mengambil alih)
Tugas | Waktu | Bantuan R/T/A | Kesalahan (jenis + jumlah)           | Hasil
0     |       |    /  /       |                                      | selesai / dibantu / gagal / skip
1     |       |    /  /       |                                      | selesai / dibantu / gagal
1b    |       |    /  /       |                                      | selesai / dibantu / gagal / skip
2     |       |    /  /       | Saldo akhir ditulis: ________        | selesai / dibantu / gagal
3     |       |    /  /       | Lokasi simpan: ________              | selesai / dibantu / gagal

Kode kesalahan: J = salah jenis (mis. transfer dicatat masuk/keluar), A = salah akun/dana,
N = salah nominal, D = salah tanggal/periode, R = alasan transfer kosong,
L = laporan tidak seimbang, F = file tidak ditemukan/tidak bisa dibuka.

[Perbandingan dengan cara lama]
Tugas 0 vs Tugas 1+2 (waktu, bantuan, kesalahan):
Pendapat peserta: lebih mudah / sama / lebih repot — bagian:

[Probe keberatan]
Satu pemegang buku:
Backup mandiri:
Komputer untuk pemulihan:

[Langkah membingungkan / kebutuhan di luar scope] (tulis apa adanya)

[Catatan fasilitator — dipisah dari ucapan peserta]
```

<!-- Tempel blok S-01, S-02, S-03 di bawah ini setelah sesi berjalan. -->

## 9. Aturan keputusan sebelum M1–M3

Tiga sesi adalah sinyal kualitatif, bukan statistik. Tulis jumlah mentah ("2 dari 3"), bukan persentase. Owner yang memutuskan; agent hanya menyiapkan ringkasan.

**Wajib revisi scope (PRODUCT_SPEC, TECH_SPEC, DESIGN_SPEC, USER_FLOW, SECURITY, plan, matrix) sebelum M1–M3 bila salah satu terjadi pada ≥2 dari 3 sesi:**

| Sinyal | Asumsi yang goyah | Arah revisi yang perlu dibahas owner |
|---|---|---|
| Dua orang atau lebih harus mencatat bersamaan di perangkat berbeda, dan satu pemegang buku ditolak | OD-02, "tanpa merge" | Alur serah-terima/titip catatan, atau keputusan sinkronisasi (berdampak besar pada arsitektur) |
| Tidak ada yang bersedia/mampu menyimpan file cadangan sendiri, atau Tugas 3 gagal | FR-08/FR-09, UVP recovery | Penyederhanaan cadangan, panduan, atau peninjauan ulang janji recovery |
| Tidak punya akses komputer dan G-PLATFORM Android gagal | OD-04, FR-11 | Janji recovery dipersempit dan diumumkan, atau distribusi alternatif (perlu izin owner) |
| Laporan yang dibutuhkan bukan Sabtu–Jumat atau formatnya berbeda mendasar | FR-05/FR-06 | Ubah default periode/format laporan |
| Transfer kas→bank tetap dicatat sebagai pemasukan/pengeluaran setelah melihat formulir | FR-03, desain form | Ubah bahasa/alur "Pindahkan dana" sebelum UI dibangun |
| Peserta menilai rancangan lebih repot daripada cara lama tanpa manfaat yang diakui | Risiko "tidak lebih mudah dari Excel" | Tinjau ulang nilai produk sebelum investasi M1–M3 |

**Catat, tidak otomatis merevisi:** kebutuhan modul yang sudah ditunda (zakat/kurban, jadwal, inventaris, lampiran) masuk catatan ROADMAP; satu sesi yang berbeda dari dua lainnya dicatat sebagai pertanyaan terbuka.

**KPI PRODUCT_SPEC 1.5:** target "≥80% mencatat pemasukan tanpa bantuan" pada tiga peserta berarti 3 dari 3; median "laporan ≤2 menit" diukur pada aplikasi nyata (M4), bukan walkthrough kertas. Waktu kertas hanya baseline.

**Tidak boleh disimpulkan:** G-USER lulus, produk tervalidasi, atau adopsi pasar. Hasil sesi + keputusan owner dicatat secara eksplisit (mis. di `CHANGELOG.md` atau dokumen keputusan proyek; `decision-log.md` historis diarsipkan saat publikasi open source).
