# Product Specification — Masjid Lokal

Versi proposal 0.2, 2026-10-23. Basis: BLUEPRINT_REVIEW dan CONTEXT. Semua angka kapasitas/KPI di bawah adalah target yang harus diuji, bukan hasil aktual.

## Part 1 — WHY

### 1.1 Tujuan dan target

Bantu bendahara masjid/musala mengubah pencatatan sederhana menjadi laporan Jumat yang dapat diperiksa dan dipindahkan. Target awal pengurus sukarela, bukan yayasan dengan akuntansi kompleks. Belum ada wawancara atau pilot. Gratis dan opex rendah adalah constraint owner; tidak ada target pendapatan.

UVP: administrasi dasar tanpa akun, tetap bekerja offline, aplikasi dan data dapat disimpan sendiri. Pembeda usulan: recovery lintas instalasi, laporan Jumat, impor data lama, dan serah-terima satu file. Keunikan pasar belum dibuktikan.

### 1.2 Aturan bisnis

- Mata uang IDR integer rupiah. Nominal input >0; saldo awal boleh nol atau negatif dengan konfirmasi. Maksimum absolut setiap posting/saldo agregat Rp1.000.000.000.000; hasil yang melampaui batas ditolak tanpa mutasi.
- Pisahkan dimensi dana (operasional/pembangunan) dan akun (kas/bank). Transfer bukan pendapatan/pengeluaran; koreksi posted melalui reversal + entry pengganti, tanpa hard delete. Koreksi saldo awal memakai adjustment terpisah, bukan pendapatan/pengeluaran.
- Saldo negatif boleh tersimpan setelah konfirmasi; tampilkan peringatan, jangan sembunyikan transaksi sebenarnya.
- Pemindahan antar-dana diperbolehkan untuk dana biasa dengan alasan wajib. Nama dana tidak membuktikan aturan penggunaan dana; produk bukan penentu boleh/tidaknya penggunaan zakat/wakaf.
- Tidak memindahkan uang sungguhan. Tidak mengklaim laporan sesuai ISAK/PSAK atau audit independen.
- Satu buku per instalasi/profil; tidak ada merge backup, multiwriter lintas perangkat atau pergantian buku tanpa ekspor dan konfirmasi.

### 1.3 Aktor dan izin

ACT-01 operator lokal: membuat buku, mencatat, mengekspor dan memulihkan. ACT-02 penerima laporan: hanya file/teks yang sengaja dibagikan. ACT-03 penerus: mengambil file secara manual dan memulihkannya. Ini peran sosial, bukan role authorization aplikasi. Siapa pun yang membuka perangkat unlocked dapat mengakses buku.

### 1.4 Privasi dan batas tanggung jawab

Tidak mewajibkan nama donatur, nomor HP, NIK, kredensial bank atau kontak jamaah. Nama masjid dan catatan operator tetap dapat mengandung informasi pribadi. Tidak mengirim isi buku ke hosting. Audit lokal dapat diedit oleh pemilik perangkat, bukan bukti forensik. Kebijakan publik harus cocok dengan jaringan yang benar-benar diuji; tidak memberi sertifikasi kepatuhan hukum.

### 1.5 KPI canonical

| Metrik | Target usulan | Pengumpulan |
|---|---|---|
| Pilot | 3–5 pengurus mencoba empat Jumat | Persetujuan dan wawancara manual |
| Penggunaan berulang | ≥3 dari 5, atau ≥2 dari 3, menyelesaikan empat laporan | Pengguna menunjukkan laporan; tanpa telemetry |
| Kemudahan | ≥80% peserta mencatat pemasukan tanpa bantuan setelah onboarding | Observasi dengan izin |
| Kecepatan kerja | Median laporan Jumat ≤2 menit setelah transaksi lengkap | Uji tugas, bukan klaim marketing awal |
| Recovery | Seluruh fixture yang valid kembali dengan saldo/record identik | Acceptance otomatis + perangkat nyata |

### 1.6 Risiko

| Risiko | Dampak | Probabilitas awal | Mitigasi |
|---|---|---|---|
| Pengguna lupa backup/HP rusak | Tinggi | Belum diukur | Pengingat, file eksternal, drill lintas perangkat |
| Salah saldo atau transfer dihitung ganda | Tinggi | Belum diukur | Posting deterministik, invariant, fixture angka |
| Dua pengurus mengedit salinan berbeda | Tinggi | Belum diukur | Satu master, revision marker, tidak merge |
| Portable tidak berjalan pada browser target | Tinggi | Belum diuji | Spike M0 dan gate distribusi; jangan klaim dukungan sebelum lulus |
| Produk tidak lebih mudah dari Excel | Tinggi | Belum diukur | Pilot tugas nyata sebelum ekspansi |
| Dukungan menyita waktu | Sedang | Belum diukur | Panduan mandiri, impor terbatas, ukur waktu bantuan |

## Part 2 — WHAT

### 2.1 Core loop

Buat buku → tentukan saldo awal → catat → periksa → buat laporan → simpan backup eksternal → uji buka kembali.

### 2.2 Scope

MVP meliputi FR-01–FR-12 di bawah. Ditunda: XLSX, PNG, lampiran/logo, enkripsi backup, jadwal, inventaris, template LPJ/proposal, kurban/zakat, layar TV. Dikecualikan dari arah produk dasar: akun wajib, cloud sync, payment gateway, OCR/AI, WA otomatis, iklan berbasis data, public database jamaah.

### 2.3–2.4 Requirement dan acceptance

| ID | Story / kebutuhan | Acceptance terukur |
|---|---|---|
| FR-01 | Operator membuka aplikasi tanpa akun | Tidak ada email/password/login; buat buku berisi nama, timezone, tanggal mulai; default dana operasional + akun kas |
| FR-02 | Operator mencatat kas | Tanggal lokal valid, dana/akun/kategori aktif, rupiah valid; double tap dengan commandId sama menghasilkan satu entry; gagal simpan tidak menampilkan sukses |
| FR-03 | Operator memisahkan dana dan transfer | Dua posting berlawanan tersimpan atomik; total gabungan tidak berubah; transfer tidak masuk angka pemasukan/pengeluaran laporan |
| FR-04 | Operator mengoreksi transaksi | Preview perubahan; reason wajib; reversal dan replacement atomik; entry asli tetap terlihat; double reversal ditolak |
| FR-05 | Pengurus membuat laporan | Saldo sebelum from + opening dalam periode + adjustment + pemasukan − pengeluaran + transfer masuk − transfer keluar = saldo akhir; rentang inklusif; Jumat default Sabtu–Jumat terakhir/berjalan ditunjukkan eksplisit dan bisa diubah; metadata tanggal terbit |
| FR-06 | Pengurus membagikan laporan | Cetak A4/save PDF melalui browser, salin teks dengan fallback pilih teks; ekspor CSV UTF-8; tidak menyertakan catatan internal pada laporan publik |
| FR-07 | Operator memindahkan catatan lama | Impor CSV UTF-8 BOM/non-BOM, koma/titik koma, quote/newline; preview mapping dan error per baris; seluruh batch valid atau tidak ada write |
| FR-08 | Operator menyimpan backup | JSON seluruh dataset, revision, versi format dan waktu; indikator 'unduhan dimulai' berbeda dari 'berhasil diuji pulih'; pembatalan tidak menghapus pengingat; dirty portable baru bersih setelah read-back file identik atau pilihan buang perubahan eksplisit |
| FR-09 | Penerus memulihkan backup | Validasi schema, batas, referensi dan posting; preview buku/saldo; replace-only setelah konfirmasi; snapshot lama; transaksi restore gagal mempertahankan dataset lama; daftar/pratinjau/ekspor/pulihkan snapshot tersedia, CAS dan retensi eksplisit |
| FR-10 | Pengguna bekerja saat down | PWA sudah siap offline membuka ulang dan mencatat tanpa jaringan; semua runtime asset lokal; tidak memerlukan API waktu/font |
| FR-11 | Pengguna memulihkan tanpa domain | Satu HTML desktop mandiri membuka file backup, edit sesi lokal, ekspor kembali dan print; tidak fetch jaringan; tidak mengandalkan persistence file URL |
| FR-12 | Pengguna mengetahui status data | Mode PWA/portable, revision, dirty state, umur backup, kegagalan storage dan format tidak didukung terlihat; tab stale tidak menimpa write baru |

### 2.5 Constraints dan asumsi

**Constraints:** Gratis untuk pengguna; tanpa login; tanpa backend; IDR; bahasa UI Indonesia; data tidak dikirim ke server; backup terbuka dan berversi; satu pemegang buku utama; tanpa merge; tanpa klaim nol risiko.

**Default usulan:** PWA pada Chrome Android serta Chrome/Edge Windows versi stabil saat validasi; portable hanya Chrome/Edge Windows yang diuji. Nomor versi browser/OS dicatat pada bukti rilis, bukan asumsi dukungan Safari/semua Android. Node build memakai LTS yang memenuhi Vite, versi persis dikunci dalam task pertama.

### 2.6 Gate tambahan hasil audit

- G-USER: sebelum seluruh engineering MVP, kontak pengurus dengan izin dan observasi contoh tugas tanpa data sensitif. Sasaran awal tiga sesi: catat masuk/keluar, baca contoh laporan Jumat, dan buka/simpan file contoh. Catat waktu, bantuan dan langkah yang membingungkan; bukan statistik pasar. Jika peserta belum ada, hanya spike teknis internal dapat dilakukan setelah izin implementasi; tidak mengklaim produk tervalidasi. M1–M3 memerlukan review hasil gate atau keputusan risiko eksplisit owner.
- G-PLATFORM: uji Android asli untuk recovery tanpa domain serta Windows portable. Jika Android gagal, janji MVP secara eksplisit mensyaratkan komputer untuk disaster recovery; owner memutuskan batas ini berdasarkan bukti sebelum fitur penuh. Tidak ada hasil uji saat ini.
- Kapasitas: kuota 10k hanya intake baru; pada 9.999 transaksi koreksi dua entry tetap diterima. Penuh kuota tidak menonaktifkan laporan/export/restore/koreksi. Batas byte tetap nyata; jalur arsip→uji pulih→buku baru dengan carry-forward manual wajib dijelaskan sebelum pengguna mencapai batas.
- Semua perbaikan ini disetujui untuk dimasukkan ke dokumen; belum mengotorisasi implementasi atau mengasumsikan gate sudah lulus.

## Part 3 — Backlog dan DoD

### 3.1–3.3 Backlog, dependencies dan traceability

| BL | Sisi | Input → hasil | Prasyarat | FR | Task |
|---|---|---|---|---|---|
| BL-01 | System/user | Build ganda dan feature probes → shell lokal | G-USER/G-PLATFORM | 01,10,11 | T01 |
| BL-02 | System | Dataset + command → validasi/posting | BL-01 | 02,03,04 | T02 |
| BL-03 | System | Expected revision → commit atomik | BL-02 | 02,03,12 | T03 |
| BL-04 | User | Form buku/master/kas → entry tersimpan | BL-03 | 01,02,03,04,12 | T04 |
| BL-05 | User/system | Dataset + periode → ringkasan/laporan | BL-04 | 05,06 | T05 |
| BL-06 | User/system | Dataset/file → backup/restore tervalidasi | BL-03 | 08,09 | T06 |
| BL-07 | User/system | CSV + mapping → batch deterministik | BL-04,06 | 07 | T07 |
| BL-08 | System/user | Asset cache + portable build → offline bekerja | BL-05,06,07 | 10,11 | T08 |
| BL-09 | User/system | Storage/dirty/revision → status dan proteksi | BL-08 | 12 | T09 |
| BL-10 | System | Paket/fixture/device → bukti penerimaan | Semua | Semua | T10 |

### 3.4 Definition of Done

- Typecheck, lint, unit/integration dan E2E relevan lulus; build PWA dan portable lulus.
- Tidak ada uang floating-point, silent failure, merge diam-diam, request isi buku atau hard delete transaksi.
- Fixtures ledger, import dan restore lulus; restore perangkat baru dan offline cold reopen dibuktikan.
- UI diuji keyboard, mobile, print multi-halaman, 200% zoom; bug blocker nol.
- Dokumen dan bukti rilis menyebut browser/OS/perangkat aktual dan keterbatasannya.
- Review pemilik dilakukan sebelum implementasi; review hasil dilakukan sebelum distribusi publik.

### 3.5 Kontrak hasil operasi

Tidak ada endpoint HTTP. Semua application commands memakai Result canonical pada TECH_SPEC §3; jangan membangun REST API demi menyesuaikan template.

### 3.6 NFR canonical

| ID | Target proposal | Cara membuktikan |
|---|---|---|
| NFR-01 | 10.000 transaksi biasa sebagai kuota intake; koreksi/adjustment/opening di luar kuota; ≤20 MiB backup; tanpa lampiran | Fixture maksimum dan overflow ditolak |
| NFR-02 | Simpan p95 ≤500 ms; ringkasan ≤2 s; impor/restore fixture 10k transaksi biasa ditambah koreksi ≤10 s | 30 pengukuran desktop referensi; catat Android terpisah; proses lama memberi progress |
| NFR-03 | HTML portable ≤5 MiB; shell PWA total ≤5 MiB tanpa sourcemap | Ukur output build |
| NFR-04 | Nol request jaringan runtime setelah readiness pada core loop | Offline/block-network test + inspeksi request |
| NFR-05 | Restore dan commit atomik; revision stale ditolak | Forced failure integration browser |
| NFR-06 | WCAG AA target: text 4.5:1, UI 3:1, touch ≥44 px | Audit otomatis relevan dan keyboard/manual |

Target performa dapat direvisi dengan bukti sebelum release; tidak boleh sekadar ditandai lulus.
