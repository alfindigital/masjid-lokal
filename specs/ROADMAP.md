# Delivery Roadmap — Masjid Lokal

Proposal 0.2, 2026-10-23. Tidak ada tanggal rilis yang dijanjikan. Estimasi lama 12–20 hari kerja belum tervalidasi. Baseline engineering baru hanya dibuat setelah gate pengguna/platform dan cakupan koreksi disetujui; tidak menjadikannya komitmen kalender; pilot membutuhkan empat Jumat terpisah. Estimasi diperbarui setelah M0.

| Milestone | Scope | Prasyarat | Exit gate | Perkiraan usaha |
|---|---|---|---|---|
| M-1 — validasi awal | T00/G-USER: tiga observasi/walkthrough sintetis | Izin kontak dan peserta | Hasil atau penerimaan risiko eksplisit owner sebelum engineering penuh | Rekrutmen belum diketahui |
| M0 — kelayakan distribusi | T01; shell PWA/HTML, round-trip Windows dan gate Android G-PLATFORM | Review default/plan oleh owner | Bukti Windows dan Android open→restore→edit→save→reopen; jika Android gagal, owner menerima batas kebutuhan komputer sebelum M1 | 1–2 hari |
| M1 — buku dan kas | T02–T04; domain+storage+form | M0 | Pendapatan/pengeluaran/transfer/koreksi, stale tab dan failure atomik terbukti | 3–5 hari |
| M2 — laporan dan recovery | T05–T07 | M1 | Jumat/PDF-browser/CSV, backup lintas instalasi, import idempotent | 4–6 hari |
| M3 — rilis kandidat offline | T08–T10 | M2 | Cold offline, portable, quota/update, accessibility, device nyata dan bukti rilis | 4–7 hari |
| M4 — penggunaan berulang | Lanjut peserta awal/pilot, empat siklus Jumat | M3 dan peserta bersedia | KPI PRODUCT_SPEC 1.5 dievaluasi, keluhan dicatat, keputusan lanjut/perbaiki | Empat Jumat; rekrutmen belum diketahui |
| M5 — administrasi rutin | Jadwal petugas, inventaris, kuitansi, anggaran | Hasil pilot mendukung; spec/plan baru | Satu modul satu acceptance slice, format backup dimigrasikan aman | Belum diestimasi sebelum scope disetujui |
| M6 — musiman/distribusi tambahan | Kurban/zakat, LPJ/proposal, layar TV lokal | Review proses lapangan; scope baru | Domain rules divalidasi, tidak merusak buku kas | Belum diestimasi sebelum scope disetujui |

## Deferred eksplisit

XLSX agar parser/data mapping tidak membengkak; PNG agar tidak menambah pipeline render; lampiran/logo agar backup tidak membesar; enkripsi memerlukan UX/password/recovery terpisah. Safari/iOS portable belum didukung. Cloud sync, pembayaran, WA otomatis dan AI tidak termasuk roadmap yang diotorisasi.

## Opex model

| Komponen | Rancangan | Biaya/risiko tersisa |
|---|---|---|
| App/data processing | Perangkat pengguna | Waktu/baterai/storage pengguna |
| Database/auth/API/OTP | Tidak digunakan | Nol tagihan kategori tersebut |
| Hosting shell statis | Provider belum dipilih | Free tier punya batas; jangan janjikan gratis selamanya |
| Domain | Tidak dibeli | Opsional biaya tahunan jika owner memilih |
| Backup | File disimpan pengguna | Bukan cloud backup terkelola oleh pembuat |
| Operasional manusia | Update dependency, bugfix, dukungan | Tetap ada; catat durasi bantuan per pilot |

Tidak ada biaya baru otomatis. Jika free tier berubah, HTML portable masih jalur distribusi; pindah hosting tidak memindahkan DB origin otomatis, gunakan backup.

## Rollback dan kill criteria

- Gate M0 gagal: jangan lanjut domain UI lengkap; laporkan browser yang gagal dan usulkan distribusi desktop/self-host alternatif untuk persetujuan, jangan diam-diam memperkecil janji.
- Ketidaksesuaian saldo/recovery: tahan rilis; simpan dataset pengguna; jangan rollback kode yang tidak bisa membaca schema baru tanpa export/recovery path.
- M3 gagal network/storage/security gate: hanya kandidat internal, bukan rilis publik.
- M4 mayoritas tetap memilih cara lama atau butuh multiwriter sebagai kebutuhan inti: review positioning/arsitektur sebelum menambah fitur.
- Deploy, source publik, lisensi, domain dan kanal dukungan merupakan keputusan terpisah owner.

## Gate dan biaya manusia v0.2

Observasi/rekrutmen dimulai T00 setelah izin komunikasi, tidak menunggu M3. Engineering internal spike bisa diajukan bila belum ada peserta; M1–M3 memerlukan hasil observasi atau penerimaan risiko owner. Proyek tetap planning-only sekarang.

Catat durasi bantuan per tugas catat/lapor/backup/recovery dan berapa kali perlu komputer. Bukti tidak cukup bila hanya server murah tetapi prosedur pengguna menyita waktu. Jika peserta tidak dapat menyimpan/membuka ulang backup tanpa pendamping, sederhanakan alur sebelum menambah modul. Evaluasi ulang dua distribusi jika pemeliharaan/dukungan lebih mahal dari manfaatnya; jangan menambah distribusi ketiga tanpa review.
