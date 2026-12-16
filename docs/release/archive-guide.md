# Panduan arsip dan pindah buku (A04, TECH_SPEC §4)

Status: draf untuk review owner. Aplikasi tidak melakukan rollover otomatis, tidak menghapus histori diam-diam, tidak menggabungkan buku dan tidak menyimpan arsip di cloud. Pindah buku selalu keputusan eksplisit pengurus.

## Kapan dipakai

- Kuota 10.000 transaksi biasa penuh: catat baru dan impor ditolak; koreksi, laporan, cadangan dan pemulihan tetap tersedia.
- Ukuran buku mencapai 18 MiB (catat baru berhenti) atau 20 MiB (semua tulis yang menambah ukuran ditolak).
- Pengurus ingin memulai buku baru di awal periode (misalnya tahun buku baru).

## Langkah

1. **Simpan cadangan lengkap.** Menu Data → "Simpan cadangan". File berisi seluruh buku (teks biasa, termasuk catatan internal).
2. **Uji baca ulang.** Menu Data → "Pilih file cadangan untuk diuji" → pilih file yang sama. Lanjut hanya bila muncul "isinya sama persis dengan buku ini". Salin file ke tempat kedua. File ini adalah **arsip**; simpan selamanya.
3. **Catat saldo akhir per sel.** Menu Laporan → isi rentang sampai tanggal terakhir buku lama → pilih tiap Akun (dan Dana bila ada lebih dari satu) → catat "Saldo akhir". Cetak atau simpan PDF rekap laporan untuk arsip kertas.
4. **Kosongkan buku lama dari perangkat ini.** Menu Data → "Kosongkan buku ini" (hanya aktif setelah cadangan versi terakhir teruji) → ketik nama buku. Hanya buku di browser ini yang dihapus; file arsip tidak tersentuh.
5. **Buat buku baru secara eksplisit.** Isi nama (misalnya "Masjid … 2027"), tanggal mulai = hari setelah tanggal terakhir buku lama, dan "Saldo awal" = saldo akhir sel Operasional / Kas.
6. **Saldo awal sel lain.** Menu Data → "Akun saldo awal" (dan dana) → isi saldo akhir sel tersebut → "Simpan saldo awal". Saldo negatif meminta konfirmasi tambahan.
7. **Periksa.** Laporan periode pertama buku baru: "Saldo awal yang dicatat" harus sama dengan "Saldo akhir" buku lama, total dan per akun.
8. **Buka arsip bila perlu.** Arsip dibuka dengan memulihkan file arsip (di profil browser lain atau file portable). Pemulihan **mengganti** buku aktif, tidak menggabung; simpan cadangan buku aktif dulu.

## Batas

- Tidak ada carry-forward otomatis dan tidak ada tautan antar-buku; konsistensi saldo bergantung pada langkah 3, 5, 6 dan 7.
- Koreksi transaksi lama setelah pindah buku dilakukan di arsip (pulihkan arsip, koreksi, simpan arsip baru) dan saldo awal buku baru disesuaikan lewat "Koreksi saldo awal" dengan alasan.
- Satu buku per profil browser: membuka arsip dan buku baru bersamaan butuh dua profil atau file portable.

## Bukti

| Bukti | Apa yang dikunci |
|---|---|
| `tests/unit/carry-forward.test.ts` | Saldo akhir per sel buku lama (Kas 820.000, Bank 300.000) = opening buku baru; ringkasan buku baru openingMovements = closing lama, total dan per akun; buku lama tidak berubah |
| `tests/e2e/acceptance.spec.ts` "A04 archive journey" | Lewat UI: cadangan + baca ulang membuka "Kosongkan buku ini", konfirmasi nama, buku baru dengan saldo awal Kas, saldo awal Bank lewat Data, laporan 1–6 Nov menunjukkan Saldo awal yang dicatat Rp1.120.000 = saldo akhir Oktober; file arsip masih ter-decode ke buku lama |
| `tests/unit/capacity.test.ts` | Kuota 10.000, batas 18/20 MiB, koreksi tetap diterima saat penuh |
| `tests/unit/maximum-book.test.ts` | Fixture maksimum 10.000 transaksi: intake ditolak, koreksi diterima |
