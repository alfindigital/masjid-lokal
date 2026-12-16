# M0 — Bukti distribusi (T01)

Tanggal: 2026-10-23. Branch: `feat/m0-distribution`. Dokumen ini mencatat apa yang benar-benar dijalankan untuk T01 dan apa yang belum. Ini bukan bukti rilis dan bukan klaim dukungan perangkat di luar baris berstatus PASS.

## Ringkasan status

| Gate | Status | Bukti |
|---|---|---|
| Static (typecheck, lint, unit, build, build:portable, verify:artifacts) | PASS | Semua exit 0 pada 2026-10-23, lihat bagian Gate |
| Windows Chrome 156.0.8078.47 — portable file URL, jaringan diblokir + offline emulation | PASS (otomatis) | Playwright `windows-chrome`, 3/3 test portable `file://`, tanpa pesan mismatch (2 test lain di baris berikut) |
| Windows Chrome — PWA static build via `vite preview` | PASS (otomatis, terbatas) | Playwright `windows-chrome`, 1/1 test PWA, tanpa pesan mismatch. Hanya shell + request same-origin; belum ada service worker/manifest |
| Windows Chrome — portable disajikan lewat `http:` (server Node lokal) | PASS (otomatis, terbatas) | Playwright `windows-chrome`, 1/1 test: tetap "Mode portable" + pesan mismatch DESIGN_SPEC §6, tanpa request ke origin lain. Hanya label/copy; perilaku storage dibuktikan statis oleh `verify:artifacts` |
| Windows Edge 155.0.4283.62 | BLOCKED | Kebijakan mesin `URLBlocklist = *`, semua navigasi `ERR_BLOCKED_BY_ADMINISTRATOR` |
| Windows dengan koneksi benar-benar putus (Wi-Fi/kabel mati) | NOT RUN | Hanya emulasi offline Playwright; checklist owner di bawah |
| Windows file picker OS manual (klik, bukan `setInputFiles`) | NOT RUN | Checklist owner di bawah |
| Android nyata (G-PLATFORM) | NOT RUN | Checklist owner di bawah |

Keputusan dukungan portable (Chrome/Edge Windows, Android) belum boleh diambil sampai baris NOT RUN/BLOCKED diisi owner.

## Lingkungan dan versi

- OS: Windows 11 Pro 10.0.26300.
- Node `v24.15.0`, npm `11.19.0` (`engines.node` dikunci `>=24.0.0 <25`).
- Browser sistem (tidak ada unduhan browser Playwright): Chrome `156.0.8078.47` (`C:\Program Files\Google\Chrome\Application\chrome.exe`, versi dilaporkan `browser.version()`), Edge `155.0.4283.62` (versi file `msedge.exe`; Playwright tidak dapat memuat halaman karena kebijakan).

### Dependency (semua `--save-exact`, `package-lock.json` tercatat)

| Paket | Versi | Lisensi | Peran |
|---|---|---|---|
| react | 19.3.1 | MIT | runtime, dibundel |
| react-dom | 19.3.1 | MIT | runtime, dibundel (membawa scheduler 0.28.0, MIT) |
| vite | 8.3.5 | MIT | build PWA dan portable |
| @vitejs/plugin-react | 6.1.2 | MIT | build |
| typescript | 6.0.3 | Apache-2.0 | typecheck |
| vitest | 5.0.5 | MIT | unit test |
| @playwright/test | 1.64.1 | Apache-2.0 | E2E (channel `chrome`/`msedge`) |
| eslint | 10.13.0 | MIT | lint |
| @eslint/js | 10.0.1 | MIT | lint |
| typescript-eslint | 8.72.0 | MIT | lint (strictTypeChecked) |
| eslint-plugin-react-hooks | 7.1.1 | MIT | lint |
| globals | 17.13.0 | MIT | lint |
| parse5 | 8.0.1 | MIT | validasi HTML portable |
| @types/node | 24.19.2 | MIT | tipe Node 24 |
| @types/react, @types/react-dom | 19.3.0 | MIT | tipe |

Catatan versi: TypeScript 7.0.2 adalah `latest` di npm, tetapi typescript-eslint 8.72.0 mensyaratkan `typescript >=4.8.4 <6.1.0`; karena itu dikunci 6.0.3.

Audit lisensi lockfile (205 entri paket, termasuk binary opsional per platform): MIT 153, Apache-2.0 19, ISC 10, BSD-2/3 9, BlueOak-1.0.0 1, CC-BY-4.0 1 (data caniuse-lite), MPL-2.0 12 (`lightningcss` + binary per platform, dependency build Vite). MPL-2.0 hanya dipakai saat build untuk minify CSS dan tidak dibundel ke artefak; owner perlu menerima atau menolak catatan ini pada audit T10. Paket yang masuk artefak hanya react, react-dom, scheduler (MIT).

## Artefak (build 2026-10-23, sumber T01 + perbaikan review + mode dari build DL-003)

Dua build berurutan menghasilkan hash portable yang sama. Hash berubah bila source berubah.

| File | Byte | SHA-256 |
|---|---|---|
| `dist-portable/masjid-lokal-offline.html` | 224879 | `99fd49aa693f8f7bb4fb57858ca3de0ef1a419d8fe3f36638f64abbf27fefbbe` |
| `dist/index.html` | 745 | `727c6687499afa41c2bde0052cd36994f64f2034612f843528919fae258aac82` |
| `dist/assets/index-Bsb26xMw.css` | 2233 | `786d53a84d9e4eeaea5f64f9f6d89bf5261b7642f403038fe67d9ed2fa307e1a` |
| `dist/assets/index-CScwQb-K.js` | 222664 | `f90a6d0957a55d0e9a30be9747b189d08a400e57fd02092b72796ce571e51762` |

Mode distribusi ditanam saat build lewat konstanta `__DISTRIBUTION__` (`'portable'` di `scripts/build-portable.mjs`, `'pwa'` di `vite.config.ts`), bukan dibaca dari `location.protocol` (TECH_SPEC §1.2 v0.3, DL-003). `location.protocol` hanya dipakai `resolveMode` untuk peringatan mismatch DESIGN_SPEC §6.

Portable: satu file, JS IIFE dan CSS inline, `</script`/`</style` di-escape, bundle berisi `<!--` ditolak. Hasil HTML di-parse ulang dengan parse5; teks script/style hasil parse harus identik dengan bundle. CSP meta: `default-src 'none'`, hash sha256 untuk script/style, `connect-src 'none'`, `img-src 'none'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`. URL yang tersisa di bundle hanya string inert (namespace `http://www.w3.org/...` dan teks `https://react.dev/errors/`), di-allowlist eksplisit oleh `verify:artifacts`. Tidak ada `fetch(`, XHR, WebSocket, EventSource, sendBeacon, `import(`, serviceWorker, `indexedDB` atau `IDBFactory` di bundle.

PWA: `dist/` statis dengan CSP meta same-origin (disisipkan hanya saat build; konstanta `PWA_CSP` di `scripts/lib/csp.mjs`, dipakai bersama oleh `vite.config.ts` dan `verify:artifacts`). Service worker, manifest dan status siap offline ditambahkan di T08 (lihat "Pembaruan T08" di bawah; bukti lengkap di laporan T08).

### Yang dicek `verify:artifacts`

Hanya pemeriksaan teks statis atas hasil build; perilaku runtime dibuktikan oleh `test:e2e`, bukan oleh perintah ini. Logika ada di `scripts/lib/artifact-checks.mjs` (murni, tanpa akses file), `csp.mjs` dan `html.mjs`; `scripts/verify-artifacts.mjs` hanya membaca file.

- Portable: tepat 1 file ≤5 MiB; struktur parse5 (1 `<script>` klasik, 1 `<style>`, tanpa `<link>`, elemen embed, atau atribut URL). CSP di-parse per direktif: tepat 1 meta CSP di `<head>` sebelum semua `<script>`/`<style>`/`<link>`; `default-src`, `connect-src`, `object-src`, `base-uri`, `form-action` (dan `img-src` bila ada) harus persis `'none'`; `script-src`/`style-src` hanya token `'sha256-…'` dan hash-nya harus sama dengan hash yang dihitung ulang dari teks `<script>`/`<style>` hasil parse; direktif di luar set itu dan direktif ganda ditolak. Ditolak juga: `<meta http-equiv="refresh">`, atribut `style`, `url(` dan `@import` di CSS inline, API jaringan, API IndexedDB/service worker (`indexedDB`, `IDBFactory`, `navigator.serviceWorker`, `serviceWorker.register`; TECH_SPEC §1.2 v0.3, SECURITY §5) dan URL absolut (`scheme://` atau `//host`) di luar allowlist inert pada script.
- PWA: `dist/` ≤5 MiB; meta CSP `dist/index.html` di-parse dan harus sama per direktif dengan `PWA_CSP`, serta berada di `<head>` sebelum resource; setiap atribut URL (termasuk setiap kandidat `srcset`, setelah whitespace dibuang) harus relatif same-origin; `<meta http-equiv="refresh">` dan atribut `style` ditolak; `<style>` inline tidak boleh memuat `@import` atau `url()` ke origin lain; setiap file teks lain di `dist/` (termasuk `dist/assets/*.js|*.css`) dipindai untuk `@import`, `url()` ke origin lain dan URL absolut di luar allowlist inert. File non-teks disebut "Not scanned" di output.
- Tidak dicek: URL yang dirakit saat runtime atau disamarkan dengan escape JS/CSS selain pola di atas, dan isi file biner.

## Gate yang dijalankan

| Perintah | Exit | Hasil |
|---|---|---|
| `npm run typecheck` | 0 | `tsc` app (DOM, tanpa tipe Node) + `tsc` node config (tests, scripts dengan checkJs, configs) |
| `npm run lint` | 0 | 21 file, 0 error/warning |
| `npm test` | 0 | 4 file, 70 test lulus |
| `npm run build` | 0 | 3 file di `dist/` |
| `npm run build:portable` | 0 | 224879 byte, validasi parse5 + CSP lulus |
| `npm run verify:artifacts` | 0 | Semua cek di bagian "Yang dicek `verify:artifacts`" lulus; 2 file teks `dist/assets` dipindai, 0 tidak dipindai |
| `npm run test:e2e` | 0 | 5 test lulus pada `windows-chrome` (3 portable `file://`, 1 PWA, 1 portable lewat `http:`) |
| `npm run test:e2e:edge` | 1 | 5 gagal `ERR_BLOCKED_BY_ADMINISTRATOR` (kebijakan mesin, bukan bug aplikasi) |

Negatif `verify:artifacts`: tiap vektor punya unit test bernama sendiri di `tests/unit/artifact-checks.test.ts` (CSP portable dengan sumber tambahan setelah `'none'`, `'unsafe-inline'`/CDN di `script-src`/`style-src`, hash tidak cocok, direktif asing/ganda, meta CSP setelah script; CSP PWA `default-src *`/`connect-src` remote/hilang; CSS `url(https://…)` dan `@import`, atribut `style`, meta refresh; `indexedDB`, `IDBFactory`, `navigator.serviceWorker` dan `serviceWorker.register` di script portable; URL absolut dan `//host` di `dist/assets/*.js`, `url()`/`@import` di `dist/assets/*.css`, kandidat `srcset` kedua, `<style>@import` dan meta refresh di `dist/index.html`), plus test positif untuk bentuk artefak saat ini. Pemeriksaan file tambahan di `dist-portable/` ada di `verify-artifacts.mjs` (bagian file system).

Bukti cek IndexedDB pada file nyata: salinan script portable hasil build ditambah `indexedDB.open('x')`, CSP hash dihitung ulang agar struktur tetap valid, lalu `npm run verify:artifacts` exit 1 dengan tepat satu masalah `portable script uses IndexedDB/service-worker API indexedDB`. Sesudahnya `npm run build:portable` dijalankan ulang dan hash kembali ke tabel artefak.

RED sebelum implementasi: `npm run test:e2e -- tests/e2e/distribution.spec.ts` gagal dengan `net::ERR_FILE_NOT_FOUND` untuk `dist-portable/masjid-lokal-offline.html` dan `ERR_HTTP_RESPONSE_CODE_FAILURE` (404) untuk preview tanpa `dist/`; `npm test` gagal `Cannot find module '../../src/app/mode'`.

RED perubahan DL-003 (mode dari build): `tests/unit/mode.test.ts` gagal `TypeError: resolveMode is not a function` (20/20); test E2E portable lewat `http:` gagal karena `getByText('Mode portable')` tidak ditemukan (deteksi protokol lama menampilkan "Mode aplikasi web"); 4 test `I3` di `artifact-checks.test.ts` gagal karena pesan `IndexedDB/service-worker API …` belum ada (`indexedDB`/`IDBFactory` lolos tanpa masalah sama sekali).

## Yang dibuktikan otomatis di Windows Chrome

1. HTML portable dibuka dari `file://` dengan `context.route(/^https?:/)` + `page.route(/^https?:/)` abort dan `context.setOffline(true)`; heading "Masjid Lokal" dan "Mode portable" terlihat, tidak ada pesan mismatch; nol request http(s), nol WebSocket, nol console error/pageerror.
2. CSP portable menolak `fetch('https://example.invalid/probe')` dengan pelanggaran `connect-src` sebelum request mencapai jaringan.
3. (Historis T01; probe dihapus di T08, siklus file portable kini diuji dengan codec cadangan di `tests/e2e/portable-save.spec.ts` dan `tests/e2e/offline.spec.ts`.) Probe file (sementara): pilih `tests/fixtures/probe-note.json` → textarea "uji offline" → ubah menjadi "uji tersimpan" → Blob download → isi file unduhan `{"note":"uji tersimpan"}` → tutup page dan context → context baru (tanpa state) membuka HTML lagi, textarea kosong → pilih file unduhan → textarea "uji tersimpan". Kedua context offline dan nol request http(s).
4. Build PWA di `vite preview` (server dibuat dan ditutup di dalam test): heading + "Mode aplikasi web", tidak ada "Mode portable", tidak ada pesan mismatch, tidak ada request ke origin lain.
5. HTML portable disajikan server `node:http` lokal (`127.0.0.1`, port 0, dibuat dan ditutup di dalam test): tetap "Mode portable" (bukan "Mode aplikasi web") dan `role="status"` berisi "File offline ini dibuka dari situs. Data tetap hanya di sesi ini dan tidak disimpan di browser."; nol request ke origin lain, nol WebSocket, nol console error/pageerror. Ini membuktikan label/copy, bukan tidak adanya IndexedDB saat runtime (itu dicek statis oleh `verify:artifacts`).

## Yang belum dibuktikan

- Mesin yang benar-benar terputus dari jaringan. Emulasi offline Playwright bukan pengganti.
- File picker OS dan dialog unduhan nyata. Playwright `setInputFiles` dan `download.saveAs` melewati dialog; pemilihan file oleh pengguna, lokasi folder unduhan dan penamaan ulang `(1)` belum diuji.
- Edge (diblokir kebijakan mesin ini).
- Android apa pun.
- Print, clipboard, IndexedDB, service worker, update shell, ukuran maksimum dataset (T05/T08/T09/T10).
- Download dimulai tidak sama dengan file tersimpan. Probe hanya membuktikan read-back di otomasi.

## Keterbatasan dan temuan

- **Edge diblokir:** `HKLM\SOFTWARE\Policies\Microsoft\Edge\URLBlocklist` berisi `*`. AI tidak mengubah kebijakan sistem. Pilihan owner: (a) sementara dukungan portable Windows hanya Chrome yang diuji; (b) uji Edge di PC Windows lain tanpa kebijakan itu memakai `npm run test:e2e:edge` dan checklist manual; (c) owner sendiri mengubah kebijakan lalu menjalankan ulang. Karena itu `npm run test:e2e` default hanya menjalankan project `windows-chrome`; project `windows-edge` tetap ada di `playwright.config.ts`.
- **Android `content://` (diselesaikan di kontrak, belum diverifikasi di perangkat):** banyak file manager Android membuka HTML lewat URI `content://`, bukan `file://`. Deteksi protokol lama (`detectMode`) akan menampilkan "Mode aplikasi web" di sana. Keputusan owner DL-003 (TECH_SPEC §1.2 v0.3) mengganti itu: mode ditetapkan saat build (`__DISTRIBUTION__ = 'portable'`), dan `resolveMode('portable', 'content:')` tidak menghasilkan mismatch (unit test). Belum ada perangkat Android yang menjalankannya; checklist Android langkah 3 di bawah yang membuktikan atau menolak.
- Pesan mismatch build PWA ("Versi aplikasi web ini perlu dibuka dari situsnya…") hanya diuji di tingkat unit (`resolveMode('pwa', 'file:')`). Tidak ada E2E: `dist/index.html` memakai path `/assets/...` sehingga dari `file://` script tidak termuat dan pesan itu tidak akan tampil sama sekali.
- Label mode PWA "Mode aplikasi web" dipakai karena DESIGN_SPEC hanya mendefinisikan copy "PWA siap" (butuh bukti service worker T08). Copy portable memakai banner DESIGN_SPEC §6.
- CSP meta tidak setara header keamanan hosting; dev server (`npm run dev`) tidak memakai CSP karena Vite dev memakai inline script.
- Probe file (`src/app/FileCycleProbe.tsx`, `src/app/probe-file.ts`, fixture `tests/fixtures/probe-note.json`) adalah THROWAWAY; diganti codec cadangan resmi di T06 dan sudah dihapus di T08.

## Pembaruan T08 (2026-10-24)

- PWA kini punya `dist/sw.js` (precache dihasilkan dari isi `dist/`), `manifest.webmanifest`, `icon.svg` dan pesan "Bisa dipakai tanpa internet di perangkat ini." yang hanya tampil setelah halaman dikontrol service worker dan cache terverifikasi. Bukti otomatis (Windows Chrome, emulasi offline + server dimatikan) ada di `tests/e2e/offline.spec.ts`; jaringan yang benar-benar putus tetap NOT RUN.
- Ikon hanya SVG; prompt install PWA (yang biasanya butuh ikon PNG) belum diuji dan tidak diklaim.
- **Android portable: tidak didukung/belum diuji.** Tidak ada file handler atau dukungan `content://` yang diasumsikan. Sampai checklist Android di bawah PASS, pemulihan tanpa situs membutuhkan komputer Windows dengan Chrome yang diuji (TECH_SPEC §5.2).

## Checklist owner — Windows manual (NOT RUN)

Isi satu baris per browser (Chrome; Edge bila kebijakan mengizinkan).

1. Jalankan `npm run build:portable`, salin `dist-portable/masjid-lokal-offline.html` ke folder biasa (mis. `Documents`). Catat SHA-256 salinan (`Get-FileHash`), harus sama dengan tabel artefak bila source belum berubah.
2. Putuskan jaringan nyata: matikan Wi-Fi dan cabut kabel. Catat cara.
3. Klik dua kali HTML di Explorer (atau "Open with" browser yang diuji). Catat browser, versi (`chrome://version` / `edge://version`), URL di address bar.
4. Pastikan "Masjid Lokal", "Mode portable" dan banner sesi terlihat.
5. Isi "Buat buku" dengan data sintetis (mis. "Masjid Uji", saldo awal 1.000.000) → Catat satu Uang masuk → menu Data → "Simpan cadangan".
6. Catat apakah dialog muncul, nama file, folder, dan apakah file benar-benar ada (buka folder unduhan). Lalu "Pilih file cadangan untuk diuji" → pilih file itu lewat dialog OS → banner menjadi "Sesi ini sama dengan file cadangan yang sudah diuji…".
7. Tutup seluruh jendela browser.
8. Jaringan tetap putus. Buka HTML lagi. Sesi kosong (formulir "Buat buku").
9. "Pilih file cadangan (JSON)" → pilih file unduhan → pratinjau → ketik nama buku → buku, saldo dan catatan kembali.

| Langkah | Browser/versi | Hasil (PASS/FAIL/BLOCKED) | Catatan |
|---|---|---|---|
| 1–9 | Chrome | NOT RUN | |
| 1–9 | Edge | NOT RUN | |

## Checklist owner — Android nyata, G-PLATFORM (NOT RUN)

Tujuan: membuktikan atau menolak recovery portable di Android. Bila gagal, MVP wajib menyatakan pemulihan tanpa situs membutuhkan komputer Windows yang didukung (TECH_SPEC §5.2); jangan menambah APK/wrapper diam-diam.

Persiapan: salin `masjid-lokal-offline.html` dan satu file cadangan sintetis (dibuat di Windows lewat "Simpan cadangan", tanpa data buku asli) ke perangkat lewat kabel USB atau cara lokal lain. Simpan di folder `Download`.

| No | Langkah | Diharapkan | Catat | Hasil |
|---|---|---|---|---|
| 0 | Identitas perangkat | — | Model, versi Android, versi Chrome (`chrome://version`), aplikasi file manager + versinya | NOT RUN |
| 1 | Aktifkan mode pesawat, pastikan Wi-Fi dan data mati | Tidak ada koneksi | Cara mematikan koneksi | NOT RUN |
| 2 | Buka HTML dari file manager (tap file) atau ketik `file:///sdcard/Download/masjid-lokal-offline.html` di Chrome | Halaman "Masjid Lokal" tampil | Aplikasi yang menangani (Chrome, HTML viewer, lainnya), URL/protocol di address bar (`file://` atau `content://`), apakah ada izin file diminta | NOT RUN |
| 3 | Baca label mode | "Mode portable" + banner sesi, tanpa pesan mismatch, baik dari `content://` maupun `file://` | Teks mode yang tampil dan URL lengkapnya. Bila muncul pesan mismatch (mis. "File offline ini dibuka dari situs…"), salin teksnya utuh beserta URL: ini temuan. Bila "Mode aplikasi web" tampil, itu FAIL (mode seharusnya tetap dari build) | NOT RUN |
| 4 | Tap "Pilih file cadangan (JSON)", pilih file cadangan sintetis, ketik nama buku, pulihkan | Buku dan catatan tampil | Jenis picker (system picker, file manager, Chrome), apakah file .json bisa dipilih; bila muncul "Gagal membaca file: …", catat teks lengkapnya | NOT RUN |
| 5 | Catat satu Uang masuk | Catatan tersimpan, saldo berubah | Keyboard/input bermasalah atau tidak | NOT RUN |
| 6 | Menu Data → "Simpan cadangan", lalu "Pilih file cadangan untuk diuji" dengan file itu | "Unduhan cadangan dimulai…", lalu banner sesi teruji | Prompt unduhan, nama file akhir (mis. dengan akhiran `(1)`), folder, ukuran; cek di file manager bahwa file ada | NOT RUN |
| 7 | Tutup tab lalu tutup Chrome dari recent apps | Aplikasi tertutup | — | NOT RUN |
| 8 | Koneksi tetap mati. Buka HTML lagi dengan cara yang sama seperti langkah 2 | Halaman tampil, sesi kosong | Handler dan URL bila berbeda dari langkah 2 | NOT RUN |
| 9 | Pulihkan file hasil langkah 6 | Buku dengan catatan langkah 5 kembali | File mana yang dipilih, picker | NOT RUN |
| 10 | Kesimpulan | PASS hanya bila 2–9 PASS | Keputusan owner: dukung Android portable / wajib komputer Windows | NOT RUN |

## Cara mengulang

```text
npm ci
npm run typecheck
npm run lint
npm test
npm run build
npm run build:portable
npm run verify:artifacts
npm run test:e2e          # windows-chrome
npm run test:e2e:edge     # windows-edge, butuh Edge tanpa URLBlocklist
```

`test:e2e` membutuhkan `dist/` dan `dist-portable/` yang sudah dibangun dari source saat ini: sejak T08 global setup Playwright dan `verify:artifacts` menolak output yang basi atau diubah setelah build (stamp `.build-stamps/`). Tidak ada `npx playwright install`; browser memakai instalasi sistem.
