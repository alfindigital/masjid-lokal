# Masjid Lokal

Aplikasi web buku kas lokal untuk bendahara masjid dan musala — **gratis, offline-first, tanpa akun, dan tanpa server data**.

Seluruh data kas disimpan di perangkat pengguna sendiri. Tersedia dalam dua bentuk distribusi:
1. **PWA (Progressive Web App):** untuk pemakaian harian di browser dengan penyimpanan lokal IndexedDB dan dukungan offline penuh via Service Worker.
2. **Portable Single-File HTML (`dist-portable/masjid-lokal-offline.html`):** satu file HTML mandiri untuk pemulihan, audit, atau penggunaan darurat tanpa perlu server atau domain.

## Fitur Utama (MVP)

- **Buku kas multi-dana & multi-akun:** pisahkan dana (mis. Operasional, Pembangunan, Sosial) dari akun penyimpanan (Kas Tunai, Bank), sehingga transfer antar-akun tidak terhitung sebagai pemasukan/pengeluaran.
- **Pencatatan & koreksi aman:** saldo awal, pemasukan, pengeluaran, pindah dana, serta koreksi transaksi secara atomik (*reversal + replacement*) tanpa menghapus jejak perubahan.
- **Laporan Jumat siap bagikan:** usulan periode Jumat otomatis, ringkasan teks siap salin ke WhatsApp/pengumuman, ekspor CSV publik (aman dari *formula injection*), dan tampilan cetak A4 — tanpa membocorkan catatan internal.
- **Cadangan (backup) & pemulihan teruji:** ekspor/impor JSON terbuka berversi dengan verifikasi integritas SHA-256 lokal, uji baca-ulang file cadangan, dan snapshot pemulihan lokal.
- **Impor CSV:** migrasi catatan kas lama melalui pemetaan kolom dan pratinjau sebelum disimpan.
- **Tanpa pelacakan & tanpa egress:** tidak membutuhkan API key, tidak mengirim isi buku kas ke server mana pun, dan tidak memakai layanan analitik pihak ketiga.

## Batasan yang Perlu Diketahui

- **Offline bukan jaminan data tidak hilang:** pembersihan data browser atau kerusakan perangkat tetap bisa menghapus IndexedDB. Simpan file cadangan JSON secara berkala di luar browser (mis. flashdisk, Google Drive, atau perangkat kedua).
- **Tanpa login:** tidak ada pemisahan hak akses pada perangkat bersama; file cadangan berupa JSON plaintext agar mudah diaudit dan dipulihkan jangka panjang.
- **Satu pemegang buku utama:** tidak ada sinkronisasi otomatis multi-perangkat (tidak ada merge otomatis).
- **Status pengujian:** seluruh gate otomatis (1.553 tes unit/integrasi, 104 tes E2E, verifikasi artefak, dan pengukuran performa 10.000 transaksi) lolos di **Windows Chrome desktop**. Pengujian pada perangkat **Android nyata, Edge, printer fisik, pembaca layar, dan sesi uji pengguna (G-USER)** belum dijalankan — lihat [docs/release/mvp-acceptance.md](docs/release/mvp-acceptance.md).

## Menjalankan Secara Lokal

Prasyarat: **Node.js 24.x** dan npm.

```bash
# Install dependency
npm install

# Jalankan server pengembangan (mode PWA)
npm run dev
```

## Build & Verifikasi

```bash
# Cek tipe & lint
npm run typecheck
npm run lint

# Jalankan unit & integration tests
npm test

# Build PWA (dist/) dan Portable 1 file HTML (dist-portable/masjid-lokal-offline.html)
npm run build
npm run build:portable

# Verifikasi keamanan & integritas artefak (CSP, tanpa egress, tanpa IndexedDB di portable)
npm run verify:artifacts

# Jalankan E2E tests (membutuhkan Google Chrome terpasang)
npm run test:e2e
```

## Dokumentasi

- Spesifikasi: [specs/PRODUCT_SPEC.md](specs/PRODUCT_SPEC.md), [specs/TECH_SPEC.md](specs/TECH_SPEC.md), [specs/DESIGN_SPEC.md](specs/DESIGN_SPEC.md), [specs/USER_FLOW.md](specs/USER_FLOW.md), [specs/SECURITY.md](specs/SECURITY.md), [specs/ROADMAP.md](specs/ROADMAP.md)
- Panduan operasional: [docs/release/support-guide.md](docs/release/support-guide.md), [docs/release/archive-guide.md](docs/release/archive-guide.md), [docs/release/m0-distribution.md](docs/release/m0-distribution.md)
- Bukti pengujian & batasan: [docs/release/mvp-acceptance.md](docs/release/mvp-acceptance.md), [docs/ACCEPTANCE_MATRIX.md](docs/ACCEPTANCE_MATRIX.md)
- Konvensi engineering: [AGENTS.md](AGENTS.md)

## Lisensi

Proyek ini dirilis di bawah lisensi [MIT](LICENSE).
