# MVP acceptance — bukti T10 (kandidat, bukan rilis)

Tanggal: 2026-10-24. Branch `feat/m0-distribution`, basis commit `a502f2f` + commit T10. Dokumen ini mencatat apa yang dijalankan dan hasilnya. **Tidak ada klaim rilis.** Review owner wajib sebelum deployment, publikasi source, atau distribusi file portable. NFR-02 (performa simpan dan Ringkasan di buku maksimum) **PASS** setelah final fix wave di Chrome desktop headless; Android/perangkat lemah belum diukur.

## 1. Lingkungan

| Item | Nilai |
|---|---|
| OS | Windows 11 Pro 10.0.26300 |
| CPU / RAM | AMD Ryzen 9 8945HS (16 logical cores) / 59,8 GiB |
| Node / npm | v24.15.0 / 11.19.0 |
| Browser uji | Chrome 156.0.8078.47 (channel sistem, headless, Playwright 1.64.1) |
| Edge | 155.0.4283.62 — BLOCKED oleh policy mesin `URLBlocklist=*` |
| Android | Tidak ada perangkat diuji (G-PLATFORM NOT RUN, DL-004) |
| App version | `0.0.0` (package.json = `APP_VERSION`) |
| Lockfile SHA-256 | `32fe76cd23b7635e3a8b2be0a8e8c8ded845ca92b4005eb1f74347f2085eed65` |

## 2. Artefak build (dua build berurutan menghasilkan hash yang sama)

| File | Byte | SHA-256 |
|---|---|---|
| `dist-portable/masjid-lokal-offline.html` | 451.665 | `2b5d54e1bd3f83f840cd047522ebbe02eb3bf6f9ced732a3ce48e35e9b5229d1` |
| `dist/assets/index-0xnSTPRG.js` | 450.436 | `2debddccc7b1618b1b75a2f7f0669cb2e210b139278c5eae3968386531a0744a` |
| `dist/assets/index-CsrJv7Be.css` | 10.631 | `7490c9849950cfb34dd320d1ec53586640ec53e7e34aedfcda21225c3155cd45` |
| `dist/index.html` | 969 | `379b0584be07f6266a109aaf5c6c77b5394b72e0d8b3b8eeadba4110f3cc0920` |
| `dist/sw.js` | 3.826 | `c65b94fd90e196a18fb0d358cbc6abd94c458820d5cf48df44b9f44deef1b910` |
| `dist/manifest.webmanifest` | 375 | `521524ea174ff7358aee5554c93ddedf27d4426488577e7c22d726c11453eccd` |
| `dist/icon.svg` | 508 | `76ebffd3287918220a6815c4b8b1c8289eab764cf237e00d5b7fd80982082ee9` |

NFR-03: shell PWA total 466.745 byte (0,45 MiB) dan portable 451.665 byte (0,43 MiB), keduanya ≤5 MiB tanpa sourcemap. **PASS** (diperiksa juga oleh `npm run verify:artifacts`).

## 3. Gate (semua dijalankan 2026-10-24 setelah perubahan terakhir)

| Perintah | Exit | Hasil |
|---|---|---|
| `npm run typecheck` | 0 | tsc app + tsc node config |
| `npm run lint` | 0 | 0 error/warning |
| `npm test` | 0 | 56 file, 1.553 tes lolos (setelah gelombang fix akhir, `ad420f4`) |
| `npm run build` | 0 | dist/ |
| `npm run build:portable` | 0 | 1 file HTML |
| `npm run verify:artifacts` | 0 | semua cek statis lolos, "Not scanned: none" |
| `npm run test:e2e` | 0 | 104 tes lolos (Windows Chrome, setelah gelombang fix akhir) |
| `npx playwright test tests/e2e/acceptance.spec.ts --repeat-each=3` | 0 | 9/9 lolos (cek flakiness) |
| `npm run measure:capacity` | 0 | menulis `capacity-measurements.json` |
| `npm run measure:browser` | 0 | menulis `browser-measurements.json` |
| `npm audit --omit=dev` | 0 | 0 kerentanan (7 paket prod) |
| `npm audit` | 0 | 0 kerentanan (209 paket) |

## 4. Journey penerimaan (`tests/e2e/acceptance.spec.ts`)

1. **Primary journey (PASS):** buat buku lewat UI → catat golden fixture (opening 1.000.000, income 200.000 17 Okt, expense 100.000 18 Okt, transfer Kas→Bank 300.000 19 Okt, koreksi expense ke 80.000) → total Rp1.120.000, Kas Rp820.000, Bank Rp300.000 → usulan Laporan Jumat 17–23 Okt: saldo sebelum 1.000.000, uang masuk 200.000, uang keluar 80.000, pindah dana masuk/keluar 300.000/300.000, saldo akhir 1.120.000; filter Kas dan Bank tepat; laporan tanpa catatan internal/alasan → simpan cadangan → `summarize` domain atas file = angka UI → baca ulang file = teruji → pulihkan di konteks browser baru (PWA): ringkasan, laporan, dan isi dataset (book, master, entries) sama → pulihkan file yang sama di file portable dengan semua request http(s) diblokir + offline: sama, 0 request, 0 error halaman.
2. **Failure journey (PASS):** buku golden pada PWA siap offline → file versi 2, >20 MiB, dan terpotong ditolak tanpa pratinjau → transaksi IndexedDB di-abort setelah `put` berhasil: tidak ada "Catatan tersimpan", isian tetap, reload = buku sama → update shell ke rilis kedua: cache baru aktif, buku dan laporan identik → server dimatikan + offline: buka ulang buku yang sama.
3. **Archive journey A04 (PASS):** saldo akhir per sel Oktober (Kas 820.000, Bank 300.000) → cadangan + baca ulang membuka "Kosongkan buku ini" → konfirmasi nama → buku baru 1 Nov dengan saldo awal Kas 820.000 lalu Bank 300.000 → laporan 1–6 Nov "Saldo awal yang dicatat" Rp1.120.000 = saldo akhir lama → file arsip tetap ter-decode ke buku lama. Panduan: `docs/release/archive-guide.md`; angka domain juga dikunci `tests/unit/carry-forward.test.ts`.

Catatan RED: run pertama spec gagal karena helper tes (rentang laporan dari langkah sebelumnya terbawa ke langkah berikutnya), bukan gate produk yang hilang. Helper diperbaiki untuk mengisi rentang secara eksplisit; ekspektasi angka tidak diubah.

## 5. Kapasitas dan performa (NFR-01/NFR-02)

Fixture: `makeMaximumBook()` — 10.000 transaksi biasa + 100 koreksi (10.201 entry, 10.102 audit event), deterministik. Checksum canonical SHA-256: maksimum `953602b8d77424af684e7ec8ab4085de9e71c8a765dbbf433307ce6268fbf00b`, golden `4997cc0dd5d3af650359c31500655466e4a57beeb3b1b9c3c01ae02996d533d0`.

| Ukuran | Nilai | Batas | Hasil |
|---|---|---|---|
| File cadangan buku maksimum | 7.403.869 byte (35,3% dari 20 MiB) | 20 MiB | PASS |
| Estimasi serialisasi (`serializedByteLength`) | 7.404.778 byte | intake 18 MiB | PASS |
| Kuota | intake ke-10.001 ditolak, koreksi diterima | — | PASS (`maximum-book.test.ts`) |

Catatan: catatan publik/internal fixture realistis, bukan kasus byte terburuk; batas 18/20 MiB tepat byte dikunci `tests/unit/capacity.test.ts`.

### Browser nyata (Chrome 156 headless, `docs/release/browser-measurements.json`, run 13:13 WIB setelah final fix wave)

| Ukuran (buku 9.970→10.000 transaksi biasa) | sebelum (T10) median / p95 | sesudah median / p95 | Target | Hasil |
|---|---|---|---|---|
| Simpan → total header ter-render (30 run, in-page) | 862 / 1.025 ms | 169 / **195 ms** | p95 ≤500 ms | **PASS** |
| Buka halaman Ringkasan (3 run; sejak F5 merender 100 baris terbaru + "Tampilkan lebih banyak") | 3.453 / 3.876 ms | 42 / **63 ms** | ringkasan ≤2 s | **PASS** |
| Buka formulir dari halaman lain (30 run, in-page) | 2.368 / 3.599 ms | 28 / 31 ms | — | catatan |
| Laporan minggu usulan / rentang setahun | 407 / 1.102 ms | 56 / 1.114 ms | ≤2 s | PASS |
| Pulihkan buku maksimum penuh: pratinjau + simpan | 709 + 2.756 ms | 432 + 660 ms | ≤10 s | PASS |
| Pulihkan buku 9.970: pratinjau + simpan | 724 + 4.294 ms | 495 + 652 ms | ≤10 s | PASS |

Run antara (setelah F1–F4, sebelum paging): simpan p95 257 ms, Ringkasan p95 1.977 ms.

### Sisi Node (domain + facade, `docs/release/capacity-measurements.json`, run 13:13 WIB)

| Ukuran (30 run) | memory p95 sebelum → sesudah | fake-indexeddb p95 sebelum → sesudah |
|---|---|---|
| Simpan koreksi di buku penuh | 365 → 170 ms | 396 → 244 ms |
| Simpan intake 9.970→10.000 | 312 → 175 ms | 426 → 235 ms |
| Ringkasan setelah simpan (komposisi baru, lihat bawah) | 192 → 24 ms | 192 → 35 ms |
| Simpan + ringkasan | 511–540 → 192–198 ms | 587–606 → 260–270 ms |
| Peringatan sebelum simpan (`entryWarnings`, 10 run) | — → 9 ms | — |
| Ringkasan setahun (`summarize`, 10 run) | 55 → 88 ms | — |
| Encode / decode cadangan (10 run) | 122 / 139 → 157 / 172 ms | — |
| Digest dataset (`backupIdentity`, 10 run, hanya jalur cadangan) | — → 156 ms | — |
| Pulihkan via facade (5 run) | 826 → 782 ms | 838 → 908 ms |

Skala simpan+ringkasan p95 (memory): 1.000 → 25 ms, 2.500 → 44 ms, 5.000 → 95 ms, 7.500 → 152 ms, 10.000 → ~198 ms.

Komposisi metrik Node (dikoreksi): "ringkasan setelah simpan" = `balances` + `capacityNotice` + `ledgerRows` (semua baris; UI merender 100) + `buildReport` minggu (batas atas; UI hanya menghitungnya saat Laporan terbuka). Run T10 juga memasukkan digest SHA-256 (`identityOf`), padahal UI tidak pernah meng-hash setelah simpan: `backupStateOf`/`portableDirty` membandingkan book+revision lebih dulu, dan revision selalu berbeda setelah simpan. Digest kini diukur terpisah (`backup.datasetDigest`) dan hanya terjadi saat unduh, uji baca-ulang dan pratinjau pulih. Encode/decode/ringkasan setahun sedikit lebih lambat dari run T10 (variansi run; validasi kini juga membekukan objek, ~ms); bukan jalur simpan.

Diagnosis T10 yang dikoreksi: satu simpan formulir menjalankan validasi penuh dataset **tiga** kali, bukan dua: `entryWarnings` (`postEntry` penuh untuk membaca saldo), perintah domain (`finalize`), lalu `prepareCommit` di repository; ditambah hitung byte dua kali (loop `for…of` per code point), `structuredClone` di adapter memory, pembacaan seluruh record 7,4 MB di `commit` hanya untuk revision/book id, dan hitung ulang byte untuk catatan kapasitas. Tidak ada digest UI di jalur simpan. Biaya Ringkasan adalah DOM (~10.000 `EntryItem`) plus `ledgerRows` kedua untuk peta sel.

Perbaikan (final fix wave, commit `d0a607a`..`1df950b`):

- F1 `entryWarnings` tanpa kandidat: saldo sel sekarang + posting (`src/features/ledger/ledger-view.ts`).
- F2 dataset hasil validator domain dibekukan-dalam dan diberi merek di WeakSet privat (`src/domain/trusted.ts`); repository melewati validasi ulang hanya untuk objek bermerek. File, impor, salinan `structuredClone`/spread dan objek palsu tetap divalidasi penuh. Validasi penuh kini sekali per simpan (di `finalize`).
- F3 byte dihitung sekali per dataset trusted (cache, dibawa `withRevision` dengan koreksi jumlah digit revision); loop `charCodeAt` yang benar untuk surrogate.
- F4 record `active-meta` {revision, bookId} ditulis dalam transaksi yang sama oleh semua penulis; `commit` hanya membaca meta (`DB_VERSION` 2).
- F5 paging Ringkasan (100 baris + "Tampilkan lebih banyak"; tautan pasangan memperlebar jendela dulu).
- F6 daftar snapshot hanya dimuat ulang setelah replace/import/restore atau buku lain.
- F7 (validasi inkremental) **tidak dikerjakan**: p95 simpan Chrome 195 ms sudah di bawah 500 ms.

**Kesimpulan NFR-02: PASS** di Chrome desktop headless untuk simpan (p95 195 ms) dan Ringkasan (p95 63 ms) pada buku maksimum; restore dan laporan memenuhi target. Batas bukti: satu mesin desktop cepat (Ryzen 9 8945HS), Chrome headless, fixture realistis (bukan kasus byte terburuk); perangkat Android/PC lemah NOT RUN. Fixture tidak dikurangi.

## 6. Keamanan dan dukungan

- **Dependency runtime** (masuk bundle): react 19.3.1 (MIT), react-dom 19.3.1 (MIT), scheduler 0.28.0 (MIT), @noble/hashes 2.4.0 (MIT), csv-parse 7.0.3 (MIT), idb 8.0.4 (ISC; dihilangkan dari bundle portable). Lockfile 209 paket: MIT 155, Apache-2.0 20, ISC 11, BSD-2 7, BSD-3 2, MPL-2.0 12 (lightningcss, build-time saja, tidak dibundel — perlu diterima/ditolak owner), CC-BY-4.0 1 (data caniuse-lite, build-time), BlueOak-1.0.0 1.
- **npm audit:** 0 kerentanan, prod dan full (lihat §3).
- **Secret:** grep pola kunci/token (`sk-…`, `ghp_…`, `AKIA…`, `xox…`, JWT) di repo (tanpa node_modules/.git): 0 temuan. Kata kunci `token/secret/password` hanya muncul di nama token desain CSS, parser CSP, dan teks dokumen/spec. Runtime tidak membutuhkan secret.
- **privateNote/reason tidak ada di keluaran publik:** `tests/unit/report-output.test.ts` (alasan transfer/koreksi/adjustment dan catatan internal tidak ada di teks/CSV; model laporan tanpa field itu), `tests/unit/report-print.test.ts`, `tests/e2e/reports.spec.ts` (FR-05, FR-06 CSV), `tests/e2e/acceptance.spec.ts` (laporan golden).
- **CSV aman:** `tests/unit/report-output.test.ts` (formula dinetralkan, kutip digandakan), `tests/e2e/reports.spec.ts`.
- **Tanpa raw HTML:** grep `src/` untuk `dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML|document.write|eval(|new Function`: 0 temuan. Markup di cadangan dirender sebagai teks: `tests/e2e/backup.spec.ts` (SECURITY §4/§8).
- **Tanpa egress:** portable 0 request http(s) (`distribution.spec.ts`, `portable-save.spec.ts`, `acceptance.spec.ts`), PWA hanya same-origin dan 0 request setelah siap offline (`offline.spec.ts`).
- Panduan: `docs/release/support-guide.md` (lokasi cadangan, error versi file, perangkat hilang, cadangan plaintext, perangkat bersama tanpa login, platform belum diuji) dan `docs/release/archive-guide.md`.

## 7. Known issues

1. NFR-02 di perangkat lemah/Android belum diukur. Di Chrome desktop headless: simpan p95 195 ms, Ringkasan p95 63 ms (sebelumnya FAIL: 1.025 ms dan 3,5–3,9 s); laporan setahun 1,1 s masih merender semua baris periode.
2. Ringkasan kini merender jendela 100 baris terbaru (F5); pengukuran memakai timing in-page sampai baris terakhir yang dirender. Upgrade DB v1→v2 yang gagal (mis. quota) membuat aplikasi tidak bisa dibuka sampai `put` meta berhasil; data tidak hilang karena versi tetap 1 (komentar `indexed-db.ts:64-66` menyebutnya "harmless", belum dikoreksi).
3. Variansi pengukuran antar-run sampai ~3× pada mesin yang sama.
4. MPL-2.0 (lightningcss, build-time) belum diputuskan owner.
5. Edge tidak bisa diuji di mesin ini (policy).

## 8. NOT RUN (eksplisit)

- Android Chrome PWA dan file portable Android (G-PLATFORM; DL-004 risiko diterima owner).
- Windows Edge (BLOCKED policy `URLBlocklist=*`).
- Printer fisik / A4 multi-halaman (hanya `window.print` distub).
- Jaringan fisik putus (hanya emulasi offline Playwright + server dimatikan).
- Pembaca layar.
- Quota/eviction penyimpanan browser nyata (hanya simulasi `QuotaExceededError`/abort).
- Membuka CSV di Excel/LibreOffice.
- Drill pemulihan manual di profil bersih/perangkat nyata dan network trace perangkat nyata.
- Pengukuran performa di Android atau PC kelas bawah.
- G-USER: UNVALIDATED, 0 sesi pengguna.

Status pilot: belum ada pilot dan belum ada peserta. Rekrutmen/observasi tetap di T00 setelah izin kontak; M4 hanya setelah kandidat stabil dan persetujuan peserta.

## 9. Pembaruan 2026-12-17 (kandidat v0.1.0, branch `main`)

Pembaruan ini mempertahankan kontrak domain/storage/spec yang sama (tanpa mengubah benchmark NFR-02 historis di §5), menaikkan versi aplikasi dari `0.0.0` ke `0.1.0`, menambal seluruh kerentanan devDependencies, menambahkan ikon PWA PNG (`192×192` & `512×512`), memperbaiki beberapa kasus tepi UI/copy minor, dan mengoreksi komentar upgrade v1→v2 pada `src/storage/indexed-db.ts` (yang disebut di §7 butir 2).

### Lingkungan & lockfile

| Item | Nilai |
|---|---|
| Node / npm | v24.22.1 / 11.19.0 |
| Browser uji | Chrome 159.0.8154.59 (channel sistem, headless, Playwright 1.64.1) |
| App version | `0.1.0` (`package.json` = `APP_VERSION`) |
| Lockfile SHA-256 | `e41ba8a3041610d627e1a6ce6dedd99bae02f0b3c9f66f979145b222e4e5c5b1` |

### Artefak build v0.1.0

| File | Byte | SHA-256 |
|---|---|---|
| `dist-portable/masjid-lokal-offline.html` | 453.757 | `cf805ca1a9ea902b40f995110f3ca4bcd0a5bf668e32be80507b1e18e3b98439` |
| `dist/assets/index-Kx9epxcE.js` | 452.162 | `b4d8e3db6e696d5d419e901372a27891822c7155079b0d8fc187d7e4a3e1dc67` |
| `dist/assets/index-DvV3Tjnd.css` | 10.738 | `df2f6dd51924572fa7c973f5b8f7374166621c19a1f26f17bce5de96f5a7d4b4` |
| `dist/icon-512.png` | 7.627 | `61f7d121d4f66dff56543d9571e3dc758fcfb2559d56d881d776d833c54d3105` |
| `dist/sw.js` | 4.051 | `55eb04d043f0971ac447d0e9a6bd5bd3929ac97ec7ce0746518b15877bcc4679` |
| `dist/icon-192.png` | 2.621 | `343f1cb6121dd0897eb5a75b03cbef630177b4160cdbafa74a818acf78680a53` |
| `dist/index.html` | 1.043 | `8e00a700010c139ef6bfb3c90283992cb6fe38f63aed96353d81e9775527a003` |
| `dist/manifest.webmanifest` | 579 | `82b99156b6ea6da4a95114c327e1e5b0c9c3893430fab3fcdfb980d235fde0c0` |
| `dist/icon.svg` | 516 | `c779584ff8a006cc2368e7f8b42930ced939fd782fc0bec2fb6fc47ee83ff81c` |

Total shell PWA `dist/`: 479.337 byte (0,46 MiB ≤ 5 MiB); file portable: 453.757 byte (0,43 MiB ≤ 5 MiB). Semua file termasuk `icon-192.png` dan `icon-512.png` masuk precache manifest `dist/sw.js` dengan ukuran dan SHA-256 terverifikasi.

### Gate v0.1.0 (dijalankan 2026-12-17)

| Perintah | Exit | Hasil |
|---|---|---|
| `npm run typecheck` | 0 | tsc app + tsc node config |
| `npm run lint` | 0 | 0 error/warning (`eslint` 10.17.0, `typescript-eslint` 8.76.0) |
| `npm test` | 0 | 56 file, 1.560 tes lolos |
| `npm run build` | 0 | 8 file di `dist/` (`vite` 8.4.4) |
| `npm run build:portable` | 0 | 1 file HTML, validasi parse5 + CSP lolos |
| `npm run verify:artifacts` | 0 | semua cek statis lolos; `Not scanned (non-text): dist/icon-192.png, dist/icon-512.png` |
| `npm run test:e2e` | 0 | 105 tes lolos (Windows Chrome 159.0.8154.59) |
| `npm audit` | 0 | 0 kerentanan |
| `npm audit --omit=dev` | 0 | 0 kerentanan |

Catatan uji E2E di Chrome 159: tiga helper navigasi tab `Laporan` (`tests/e2e/support/backup.ts`, `tests/e2e/backup.spec.ts`, `tests/e2e/acceptance.spec.ts`) dan satu guard penutupan tab (`tests/e2e/recovery-ui.spec.ts`) diperkeras agar menunggu region `Laporan Jumat` / status `guarded()` sebelum interaksi, tanpa mengubah ekspektasi penerimaan maupun kontrak. Daftar `NOT RUN` di §8 tetap berlaku penuh hingga owner menjalankan uji perangkat nyata Android (G-PLATFORM) dan 3 sesi pengguna (G-USER).
