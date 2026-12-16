# Blueprint Review — Masjid Lokal

**STATUS: PROPOSED v0.2 — revisi audit dokumen diotorisasi; implementasi tidak diotorisasi.**

Tanggal 2026-10-23. Owner meminta paket spec dan plan sekarang setelah eksplorasi. Instruksi langsung tersebut menjadi dasar menyiapkan proposal lengkap dalam satu sesi; gate review skill tidak dijadikan alasan meninggalkan dokumen yang diminta. Tidak ada klaim bahwa user telah menyetujui detail yang belum dilihatnya.

## Aktor dan entitas

- Operator: bendahara/pengurus pada satu perangkat utama; akses penuh buku lokal tanpa identitas terverifikasi.
- Penerima laporan: ketua/jamaah membaca hasil publikasi terpilih, tidak menerima backup penuh secara default.
- Pengurus pengganti: memulihkan file setelah serah-terima; bukan pengedit bersamaan.
- Entitas: Book, Fund, Account, Category, Entry, Posting, AuditEvent, Dataset, BackupEnvelope.

## Scope usulan rilis pertama

- Buku baru, satu buku per instalasi/profil, IDR, timezone pilihan Asia/Jakarta/Asia/Makassar/Asia/Jayapura.
- Multi-dana dan akun kas/bank, pemasukan, pengeluaran, transfer, reversal, saldo awal.
- Laporan Jumat dan periode khusus, print/save PDF browser, salin teks, ekspor CSV.
- Impor CSV dengan mapping dan validasi; XLSX ditunda.
- Backup penuh JSON, validasi/pratinjau, pulihkan dengan replace-only dan rollback lokal.
- PWA cached offline dan HTML portable mandiri pada browser desktop yang diuji.
- Tidak ada akun, server data, telemetry, iklan, API payment, merge backup atau upload media pada MVP.

## Stack usulan

| Layer | Rekomendasi | Alasan |
|---|---|---|
| UI | React + TypeScript strict + CSS tokens | State form jelas; rendering client saja |
| Build | Vite | Output statis; build online dan portable dari domain core sama |
| Storage | IndexedDB melalui idb; session memory pada portable | Atomic write pada PWA; portable tidak bergantung file-origin storage |
| Validation | TypeScript + validator runtime eksplisit | Struktur kecil; jangan tambah schema framework sebelum perlu |
| CSV | Parser lokal berlisensi kompatibel, dipin saat implementasi | Jangan split koma manual; handle quote/newline/BOM |
| Test | Vitest + fake-indexeddb + Playwright | Pure domain, persistence dan offline browser |
| Deploy | Hosting statis pilihan owner sesudah uji | Tidak memerlukan backend atau API key runtime |
| Secrets | Tidak ada pada runtime | Credential deploy kelak lewat vault, bukan file proyek |

## Paket dokumen

Core: PRODUCT_SPEC, TECH_SPEC, DESIGN_SPEC. Satellite: USER_FLOW (restore/failure), ROADMAP (beberapa fase), SECURITY (data keuangan dan file). Plan detail hanya MVP; fase selanjutnya dilarang dianggap otomatis siap dieksekusi.

## Review/sign-off

Belum disetujui: OD-01 sampai OD-08 di CONTEXT. Perlu konfirmasi scope/default sebelum implementasi. Tidak ada pengeluaran, akun baru, Git init, commit, push atau deploy yang dilakukan dalam sesi dokumen ini.

## Revisi audit disetujui untuk dimasukkan ke plan

Owner meminta seluruh A01–A09 dimasukkan, tanpa implementasi. Tambahkan adjustment/opening reconciliation, status backup berbasis read-back, kuota intake yang tidak memblokir koreksi, TransferInput reason, snapshot list/read/restore, tes independen, T00/G-USER dan G-PLATFORM Android. Belum ada hasil gate, participant, pilihan distribusi baru atau izin menghubungi pihak lain. Backup format tetap schemaVersion 1 karena belum pernah diimplementasikan/didistribusikan; versi dokumen naik 0.2, bukan klaim migrasi data pengguna.
