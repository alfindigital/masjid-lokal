# Security Specification — Masjid Lokal v2.0

**Status:** Disetujui untuk v2.0 pada 17 Desember 2026, revisi `9eb61f6`  
**Catatan:** Dokumen ini adalah model ancaman dan pagar kontrol teknis, bukan sertifikasi keamanan atau audit kepatuhan hukum independen. Platform tidak memproses pembayaran maupun menyimpan kredensial perbankan.

## 1. Aset, Ancaman & Kontrol Boundary

| Aset | Ancaman utama | Kontrol teknis wajib |
|---|---|---|
| Isolasi antar-masjid (Multi-tenant) | IDOR / akses data masjid lain dengan menebak ID atau slug | Setiap tabel tenant memiliki `masjid_id`; seluruh handler API wajib memverifikasi `membership` aktif untuk `(user_id, masjid_id)` sebelum query; semua query D1 memakai `WHERE masjid_id = ?` via *prepared statements* |
| Akun & sesi pengurus | Brute-force login, pencurian token XSS, session hijacking | Kata sandi minimal 10 karakter di-hash `PBKDF2-SHA256` (>=100.000 iterasi + salt 16 byte acak); token sesi 256-bit disimpan ter-hash SHA-256 di D1; cookie `HttpOnly; Secure; SameSite=Lax`; Login dibatasi 10 kegagalan per IP dan email serta 30 per jaringan dalam 15 menit. Pendaftaran dibatasi 10 kegagalan per jaringan dalam 15 menit dan 15 akun baru per jaringan per jam. Jaringan memakai IPv4 utuh atau IPv6 /64. Batas ini memakai jendela tetap (429 RATE_LIMITED). Pembuatan masjid ditolak jika akun sudah membuat atau mengelola sebagai admin aktif sedikitnya 5 masjid berbeda (409 LIMIT_EXCEEDED). |
| Hak akses 4 peran | Eskalasi peran, Pengawas mengubah kas, Admin terakhir terhapus | Matriks RBAC ditegakkan di server pada setiap endpoint (bukan hanya menyembunyikan tombol UI); penghapusan/penurunan peran `admin` terakhir ditolak server |
| Link undangan WA | Link undangan bocor, dipakai ulang tanpa batas, atau kedaluwarsa | Token undangan acak 256-bit (disimpan ter-hash di D1), masa berlaku default 7 hari, sekali pakai (`used_at`), dapat dicabut Admin kapan saja (`revoked_at`) |
| Privasi Halaman Publik & TV | Kebocoran `privateNote`, `reason` internal, email pengurus, atau nama `muzaki`/`mustahik`/peserta kurban | Endpoint `/api/public/:slug/*` memakai query dan DTO *allowlist* eksplisit yang hanya mengembalikan data publik sesuai toggle masjid; dilarang melakukan `SELECT *` ke respons publik; modul Zakat/Kurban publik hanya mengembalikan angka agregat |
| Integritas buku kas | Double-post sinyal lemah, konflik 2 pengurus bersamaan, manipulasi saldo | Domain validator dijalankan di Worker sebelum commit; `commandId` unik per masjid mencegah duplikasi; `expectedRevision` CAS atomik menolak overwrite basi (`409 STALE_REVISION`); koreksi hanya lewat `reversal` + `replacement` tercatat `actor_user_id` |
| Input, XSS & CSV Formula | Script injection dari nama/catatan/CSV/logo, formula Excel berbahaya | Render plain text di React (nol `dangerouslySetInnerHTML`, nol `eval`); CSP ketat (`script-src 'self'`, `object-src 'none'`, `base-uri 'none'`); CSV export meng-escape karakter berbahaya (`= + - @ \t \r`) |
| Unggahan Logo/QRIS & Impor | Payload raksasa (DoS kuota D1/Worker), file palsu (SVG berisi script) | Hanya menerima raster `image/png`, `image/jpeg`, `image/webp` tervalidasi *magic bytes* (SVG ditolak untuk unggahan pengguna); batas keras <= 100 KB per gambar; batas impor CSV/JSON <= 5 MiB |

## 2. Klasifikasi Data & Privasi
- **Publik (hanya bila masjid mengaktifkan toggle):** Nama/kota/alamat masjid, logo, QRIS statis, ringkasan kas & laporan publik (tanpa `privateNote`/`reason`), progres Target Dana publik, jadwal khatib/imam/muazin, jadwal kajian, pengumuman publik, serta angka agregat Zakat/Kurban.
- **Internal Pengurus (wajib login + anggota masjid aktif):** Catatan internal (`privateNote`), alasan internal transfer/koreksi (`reason`), log audit (`audit_events`), daftar inventaris & log, daftar pengurus, serta tautan undangan aktif.
- **Privat Sensitif (internal pengurus berwenang, DILARANG keras ke publik):** Identitas `muzaki`, daftar & alamat/catatan `mustahik` (8 asnaf), daftar peserta kurban, dan email/hash sandi akun pengurus.
- **Dilarang dikumpulkan:** NIK/KTP, kredensial perbankan, nomor kartu, token pembayaran.

## 3. Keamanan Supply Chain & Infrastruktur
- Seluruh dependency dipin eksak (`--save-exact`) dan diaudit lisensinya; nol font/script/tracker/analytics pihak ketiga di runtime.
- Secret/konfigurasi Cloudflare (`wrangler` auth) hanya disimpan melalui jalur autentikasi/vault resmi; tidak pernah masuk git, log, atau bundle frontend.
- Semua header keamanan HTTP dikirim oleh Worker: `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY` (kecuali bila kelak ada kebutuhan embed terotorisasi).

## 4. Acceptance Keamanan Wajib (Otomatis)
- **Cross-tenant isolation:** Uji integrasi negatif membuktikan user Masjid A mendapat `403`/`404` saat mencoba baca/tulis ID entitas milik Masjid B pada seluruh modul (Kas, Target, Jadwal, Inventaris, Zakat, Kurban, TV).
- **RBAC enforcement:** Uji negatif untuk setiap peran (`auditor` gagal tulis semua modul; `secretary` gagal tulis kas/master/undangan; `treasurer` gagal ubah peran/pengaturan publik/inventaris).
- **Zero PII leak publik:** Uji integrasi memeriksa JSON mentah `/api/public/:slug/summary` dan `/api/public/:slug/tv` tidak pernah mengandung substring `privateNote`, `reason`, email pengurus, nama `muzaki`, atau nama `mustahik`.
- **Auth & upload hardening:** Uji rate limit login (`429`), token undangan kedaluwarsa/terpakai ditolak, SVG/file >100 KB ditolak, CSV formula injection di-escape, dan XSS payload dirender sebagai teks biasa.

## 5. Batas Kepatuhan & Respons Insiden
- Platform tidak mengklaim sertifikasi kepatuhan UU PDP, standar akuntansi syariah, atau audit independen; pengurus masjid tetap bertanggung jawab sebagai pengelola data jamaahnya.
- Jika ditemukan celah keamanan atau bug saldo: hentikan deployment baru, dokumentasikan reproduksi sintetis, pastikan cadangan JSON masjid utuh, perbaiki dengan tes regresi, lalu publikasikan catatan perbaikan pada `CHANGELOG.md` dan rilis GitHub.

## Batas data Ramadan

Jangan kirim transaksi demo ke server. Jangan sertakan identitas pemberi atau penerima zakat dan catatan privat dalam cetakan Ramadan. Tolak kode mata uang berbeda sebelum menulis. Gunakan identitas salinan dan mata uang untuk cache publik dan TV. Tampilkan nama masjid dan waktu pengambilan saat menampilkan salinan lama.
