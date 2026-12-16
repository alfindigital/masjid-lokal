# Technical Specification — Masjid Lokal

Proposal 0.3, 2026-10-24 (v0.3: penetapan mode saat build §1.2; binding CAS §3.1; dataset tepercaya beku §3.2; DB_VERSION 2 §2.3). Tidak ada implementasi yang telah diverifikasi. Scope dan angka batas canonical pada PRODUCT_SPEC.

## 1. Architecture & stack

### 1.1 Teknologi

React, TypeScript strict, Vite, CSS variables, IndexedDB dengan idb. Vitest/fake-indexeddb untuk domain/persistence dan Playwright untuk browser nyata. Parser CSV lokal harus dipilih dari paket berlisensi kompatibel saat T07; tidak mengimplementasikan parser dengan split delimiter. Versi dependency, Node LTS dan package manager dikunci pada T01 setelah memeriksa dokumentasi resmi dan audit lisensi; tidak memakai versi `latest` pada kontrak release.

Tidak ada backend, SSR, REST API, auth, queue, cloud database, secret runtime, CDN font, analytics atau service worker pihak ketiga. Tidak butuh server pack supervisor/cron. Static hosting kelak diusulkan terpisah setelah owner memilih provider.

### 1.2 Dua distribution mode

- **PWA:** HTTPS, shell dicache saat instalasi service worker, IndexedDB persistent kerja, prompt persist sebagai best effort. Status siap offline hanya setelah seluruh asset dan boot verification berhasil. Hash routing mencegah deep-link bergantung server rewrite.
- **Portable:** satu `masjid-lokal-offline.html`, JS/CSS inline, classic/IIFE bundle, tidak ada dynamic import/fetch/runtime asset eksternal. Pada file URL gunakan repository memori; pengguna membuka dan menyimpan backup eksplisit. Banner permanen tentang perubahan belum tersimpan. Aplikasi portable kosong tidak mengambil buku PWA secara otomatis.
- **Penetapan mode (v0.3, keputusan owner 2026-10-23):** mode ditetapkan saat build lewat konstanta `__DISTRIBUTION__` (`'pwa'` pada `vite build`, `'portable'` pada `build:portable`), bukan dideteksi dari `location.protocol`. Alasan: Android file manager membuka HTML lewat `content://`, HTML viewer/localhost atau unggahan ke situs memberi `http(s):`; deteksi protokol akan membuat file portable memakai IndexedDB/service worker pada origin asing. Protokol hanya dipakai `resolveMode(build, protocol)` untuk peringatan ketidakcocokan (portable dibuka dari `http(s):`, atau build PWA di luar `http(s):`); mode tidak pernah berpindah karena protokol. Bundle portable tidak memuat kode IndexedDB maupun registrasi service worker; `verify:artifacts` menolaknya.
- Kedua mode memakai domain, validator, codec backup dan UI feature yang sama. Portable tidak mendaftarkan service worker. Build portable adalah gate M0; apabila file URL, CSP, clipboard atau print tidak bekerja, sediakan fallback UI dan jangan mengklaim dukungan perangkat tersebut.
- Pemulihan independen domain butuh HTML portable DAN backup terbaru di lokasi terpisah. Cache PWA saja tidak cukup untuk pengguna/perangkat baru ketika domain mati.

### 1.3 Struktur file rencana

```text
src/app/{App.tsx,bootstrap.ts,mode.ts,application.ts}
src/ui/{tokens.css,global.css,StatusBanner.tsx,ConfirmDialog.tsx}
src/domain/{model.ts,limits.ts,errors.ts,money.ts,validate.ts,commands.ts,report.ts}
src/storage/{repository.ts,indexed-db.ts,memory.ts}
src/features/book/{BookSetup.tsx,Masters.tsx}
src/features/ledger/{LedgerPage.tsx,EntryForm.tsx,CorrectionDialog.tsx}
src/features/reports/{ReportsPage.tsx,print.ts,text.ts,csv.ts}
src/features/backup/{codec.ts,validate-backup.ts,RestorePage.tsx,BackupPage.tsx}
src/features/import/{csv-parser.ts,mapping.ts,preview.ts,ImportPage.tsx}
src/features/status/{backup-status.ts,StorageStatus.tsx}
src/offline/{sw.ts,register.ts,update.ts}
scripts/{build-portable.mjs,verify-artifacts.mjs}
tests/{fixtures,unit,integration,e2e}
docs/{release,research,validation}
```

UI memanggil application facade. Domain menerima data murni, tidak mengimpor React/browser/DB. Repository menyimpan dataset secara transaksional; jangan membuat enterprise service container. Modul feature boleh memiliki komponen tambahan bila >250 baris; fungsi target ≤40 baris.

### 1.4 Integrasi

Hanya fasilitas browser: IndexedDB, Cache/Service Worker, file input, Blob download, clipboard dengan fallback manual, print. File picker tambahan bukan syarat; API tersebut tidak didukung seragam. Waktu transaksi berasal tanggal yang dipilih operator, tidak bergantung API waktu.

## 2. Data dictionary canonical

### 2.1 Prinsip penyimpanan

Entity ID UUID v4 via browser secure random; ID bukan bukti kepemilikan. Command ID interaktif UUID v4; command ID impor string `csv:<sha256hex>:<rowNumber>` maksimal 96 karakter, bukan entity ID. ISO timestamp UTC untuk metadata, business date string YYYY-MM-DD tervalidasi kalender untuk laporan. Timezone buku satu dari tiga timezone Indonesia. Semua nominal integer IDR dengan safe-integer check dan limit PRODUCT_SPEC. Identitas aktor lokal opsional hanya label, bukan autentikasi.

### 2.2 Model TypeScript

```ts
export type Id = string;
export type LocalDate = string;
export type TimeZone = 'Asia/Jakarta' | 'Asia/Makassar' | 'Asia/Jayapura';
export type EntryKind = 'opening' | 'income' | 'expense' | 'transfer' | 'reversal' | 'adjustment';
export interface Book {
  id: Id; name: string; startDate: LocalDate; timeZone: TimeZone;
  currency: 'IDR'; createdAt: string;
}
export interface Master { id: Id; name: string; archived: boolean; }
export interface Category extends Master { kind: 'income' | 'expense'; }
export interface Posting { fundId: Id; accountId: Id; amount: number; }
export interface Entry {
  id: Id; commandId: Id; kind: EntryKind; date: LocalDate;
  categoryId: Id | null; publicNote: string; privateNote: string;
  postings: Posting[]; reversalOf: Id | null;
  replacesId: Id | null; adjustmentOf: Id | null; reason: string | null;
  createdAt: string;
}
export interface AuditEvent {
  id: Id; at: string; action: 'create_book' | 'post' | 'correct' | 'import' | 'restore' | 'add_master' | 'archive_master' | 'adjust_opening' | 'restore_snapshot'; // v0.3: add_master
  entryIds: Id[]; reason: string; commandId: string;
}
export interface Dataset {
  book: Book; revision: number;
  funds: Master[]; accounts: Master[]; categories: Category[];
  entries: Entry[]; auditEvents: AuditEvent[];
}
export interface BackupEnvelope {
  format: 'masjid-lokal'; schemaVersion: 1;
  appVersion: string; exportedAt: string; dataset: Dataset;
}
```

Master tidak hard delete ketika direferensikan; archive mencegah input baru, histori tetap dibaca. Dataset hanya berisi satu buku. Satu entry biasanya satu posting; transfer dua posting. AuditEvent disimpan atomik bersama command. Backup tidak membawa metadata khusus instalasi (download prompt, last restore test, snapshot lokal).

### 2.3 IndexedDB

(v0.3, gelombang fix akhir) `DB_VERSION = 2`. Store `datasets` memuat `active` dan `active-meta` = `{ revision, bookId }`. Setiap penulis menulis meta lalu buku (atau menghapus keduanya) dalam satu transaksi readwrite; CAS `commit` membaca meta saja, meta hilang/rusak → baca record `active` penuh dengan CAS yang sama. Upgrade 1→2 menulis meta untuk buku aktif yang terbaca. Naikkan `DB_VERSION` setiap kali bentuk data tersimpan berubah.

DB `masjid-lokal`, version 1:

| Store | Key | Isi |
|---|---|---|
| datasets | `active` | Satu Dataset aktif; revision dibandingkan dalam transaksi readwrite |
| snapshots | UUID `id` | Maksimal tiga snapshot dataset sebelum restore/import; bukan backup eksternal |
| preferences | string | backupRequestedIdentity, backupVerifiedIdentity, lastDownloadRequestedAt, lastRestoreTestedAt, acceptedBuildId |

Snapshot dibatasi tiga dan total 60 MiB. UI menjelaskan retensi tiga snapshot terbaru; penambahan keempat membuang snapshot tertua dalam transaksi yang sama, tidak dataset aktif. Snapshot yang dipilih dibaca/divalidasi dahulu sebelum retensi diterapkan. Jika ruang fisik tidak cukup walau retensi diterapkan, batalkan operasi tanpa perubahan. Snapshot menyediakan daftar, pratinjau, ekspor dan restore melalui Repository. PWA snapshot bertahan lintas reopen; portable snapshot hanya sesi memori dan diberi label demikian. Full-dataset storage ditargetkan untuk 10k transaksi biasa ditambah koreksi; ukur NFR sebelum menaikkan kapasitas.

### 2.4 Ledger invariants

- opening: satu posting boleh signed termasuk nol; hanya untuk sel dana/akun yang belum punya opening, date=startDate; label saldo awal, bukan pemasukan.
- income: satu posting >0; category.kind=income. expense: satu posting <0; category.kind=expense.
- transfer: tepat dua posting nonzero dengan jumlah nol; sel sumber dan tujuan berbeda; reason wajib dan internal, categoryId=null.
- reversal: tepat inverse postings entry target, date sama dengan target, categoryId=null; target bukan reversal/opening/adjustment; satu target maksimal satu reversal; target tetap dalam histori. reason wajib. Replacement menyimpan replacesId=target.id, reversal menyimpan reversalOf=target.id; entry biasa memakai kedua field null.
- correction: satu command menyisipkan reversal + replacement dengan kind income/expense/transfer. Replacement boleh mempunyai tanggal berbeda tetapi tetap ≥startDate; alasannya dicatat audit. Reversal menggunakan tanggal target agar laporan historis menghitung koreksi; laporan mencantumkan revision dan waktu terbit.
- Koreksi opening selalu memakai adjustment append-only, bukan mengubah opening atau membuat income/expense. Adjustment memiliki satu signed posting nonzero, date=book.startDate, adjustmentOf=opening.id, reason wajib dan categoryId=null. Input menyatakan correctOpeningAmount: nominal signed yang benar untuk sel tersebut; delta=correctOpeningAmount−(opening asli+seluruh adjustment sebelumnya). Delta nol ditolak. Nilai batas dan konfirmasi saldo negatif tetap berlaku. Seluruh laporan historis berubah konsisten dan mencantumkan revision; tidak menyatakan koreksi opening sebagai uang masuk/keluar.
- `balance(cell, through) = sum(posting.amount for entry.date <= through)`; konsolidasi = jumlah seluruh sel. Limit dicek pada setiap posting dan setiap running balance berdasarkan tanggal + createdAt + id.
- Summary from..to inklusif: openingBalance=sum semua posting sebelum from; openingMovements=sum opening dalam periode; adjustments=sum adjustment dalam periode. income/expense mengeluarkan opening/adjustment/transfer dan pasangan original+reversal; replacement masuk sesuai kind/date. transferIn/Out mengecualikan pasangan transfer yang direversal. closingBalance=openingBalance+openingMovements+adjustments+income−expense+transferIn−transferOut, selalu sama dengan jumlah posting sampai to untuk filter dana/akun yang sama. Kedua field openingMovements/adjustments wajib terlihat, termasuk bila nilainya nol pada format data. Jangan menyebut openingMovements sebagai pemasukan.
- Operator tidak mengetik total saldo. Nilai turunan dihitung dari postings. Reversal referensi harus valid di keseluruhan dataset, termasuk saat import/restore.

## 3. Kontrak aplikasi

### 3.1 Result

```ts
export type ErrorCode = 'VALIDATION_ERROR' | 'STALE_REVISION' | 'DUPLICATE_COMMAND'
  | 'STORAGE_FAILED' | 'LIMIT_EXCEEDED' | 'INVALID_BACKUP' | 'UNSUPPORTED_VERSION'
  | 'INVALID_REFERENCE' | 'ALREADY_REVERSED' | 'CSV_INVALID' | 'RESTORE_CANCELLED' | 'SNAPSHOT_NOT_FOUND';
export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; error: { code: ErrorCode; message: string; fields?: Record<string, string> } };
export interface Repository {
  load(): Promise<Result<Dataset | null>>;
  commit(expectedRevision: number | null, next: Dataset): Promise<Result<Dataset>>;
  replace(expectedRevision: number | null, next: Dataset, options: { expectedBookId: Id | null; trigger: 'import' | 'restore' }): Promise<Result<Dataset>>;
  listSnapshots(): Promise<Result<SnapshotInfo[]>>;
  readSnapshot(id: Id): Promise<Result<Dataset>>;
  restoreSnapshot(id: Id, expectedRevision: number, options: { expectedBookId: Id }): Promise<Result<Dataset>>;
}
```

commit: compare revision, validate, atomik simpan next dengan revision lama+1. create hanya jika active kosong dan expectedRevision=null; new book revision=0 dalam input, persisted revision=1. replace membuat snapshot dalam transaksi yang sama; incoming bookId boleh berbeda setelah preview explicit; revision baru current+1 atau 1 jika kosong, tidak menelan revision sumber sebagai lock lokal. Metadata sumber revision tetap ditampilkan preview, bukan concurrency token instalasi baru. (v0.3) CAS selalu mengikat buku+revision: `expectedBookId` wajib pada replace/restoreSnapshot (null hanya untuk store kosong), commit mengikat `next.book.id`; tidak ada jalur revision-only. replace tidak menambah AuditEvent — pemanggil (restore/import) menambahkannya ke candidate sebelum replace; restoreSnapshot menambah `restore_snapshot` sendiri.

### 3.2 Domain interfaces

(v0.3, gelombang fix akhir) `validateDataset` dan setiap command yang sukses mengembalikan graf objek baru yang tidak berbagi objek dengan input, **dibekukan dalam** (dataset, master, entries, postings, auditEvents beserta entryIds) dan **diberi brand** di WeakSet privat modul (`isTrustedDataset`, `src/domain/trusted.ts`). Dataset tepercaya imutabel dan boleh dibagi per referensi antara domain, facade, repository dan UI; mutasi melempar TypeError. Brand tidak bisa dipalsukan: structuredClone, JSON.parse, spread, Proxy atau objek luar dianggap tidak tepercaya. `withRevision(trusted, n)` satu-satunya turunan tanpa validasi (isi sama, revision = n). Repository (§3.1) melewati validasi ulang hanya untuk dataset tepercaya — batas byte tetap dicek dari cache — dan memvalidasi penuh semua nilai lain sebelum menulis; adapter IndexedDB tetap memvalidasi semua yang dibaca dari storage. `serializedByteLength` di-cache per dataset tepercaya dan dibawa `withRevision` (UTF-8, surrogate tunggal 3 byte). Urutan tulis facade: cek retry idempoten → cek basis → command domain; basis stale tidak pernah menjalankan command.

```ts
export interface EntryInputBase {
  id: Id; commandId: Id; date: LocalDate;
  publicNote: string; privateNote: string; createdAt: string;
}
export type CashInput = EntryInputBase & {
  kind: 'income' | 'expense'; categoryId: Id; postings: [Posting];
};
export type TransferInput = EntryInputBase & {
  kind: 'transfer'; categoryId: null; postings: [Posting, Posting]; reason: string;
};
export type PostInput = CashInput | TransferInput;
export interface BackupIdentity {
  bookId: Id; revision: number; datasetDigest: string;
}
export interface AdjustOpeningInput {
  id: Id; commandId: Id; openingId: Id; correctOpeningAmount: number;
  reason: string; at: string;
}
export interface SnapshotInfo {
  id: Id; bookId: Id; bookName: string; sourceRevision: number;
  createdAt: string; trigger: 'import' | 'restore' | 'restore_snapshot';
  entryCount: number; byteLength: number;
}
export interface CorrectInput {
  commandId: Id; targetId: Id; reason: string;
  reversalId: Id; replacement: PostInput; at: string;
}
export interface Summary {
  openingBalance: number; openingMovements: number; adjustments: number;
  income: number; expense: number;
  transferIn: number; transferOut: number; closingBalance: number;
}
export interface Period { from: LocalDate; to: LocalDate; fundId?: Id; accountId?: Id; }
export function parseRupiah(text: string): Result<number>;
export function validateDataset(value: unknown): Result<Dataset>;
export function postEntry(data: Dataset, input: PostInput): Result<Dataset>;
export function correctEntry(data: Dataset, input: CorrectInput): Result<Dataset>;
export function adjustOpening(data: Dataset, input: AdjustOpeningInput): Result<Dataset>;
export function summarize(data: Dataset, period: Period): Result<Summary>;
export function encodeBackup(data: Dataset, appVersion: string, at: string): Result<string>;
export function decodeBackup(text: string): Result<BackupEnvelope>;
```

Domain tidak menaikkan revision; repository melakukannya. `commandId` sama + payload sama mengembalikan dataset tidak berubah; beda payload dengan ID sama ditolak DUPLICATE_COMMAND. UI tidak commit ulang bila domain mengembalikan objek yang sama. Koreksi memakai commandId yang disimpan pada AuditEvent tambahan commandId:string; retry command koreksi/adjustment identik tidak menambah entry/audit/revision, conflicting payload ditolak. PublicNote tidak pernah dipakai sebagai alasan internal transfer; simpan reason pada Entry dan AuditEvent, jangan ekspor pada laporan publik. at/id dibuat di boundary dan disuntikkan agar test deterministik.

### 3.3 State machine

Boot → persistent-ready / portable-ready / storage-blocked. Editor clean → dirty → saving → persisted (PWA) atau needs-file-save (portable). Save gagal → dirty dengan error dan data form dipertahankan. Restore idle → parsed → validated → preview → confirmed → snapshot+replace → complete; kegagalan sebelum complete mempertahankan dataset lama. Service-worker update waiting → user chooses after backup reminder → activate → reload; tidak auto reload ketika dirty.

## 4. Validation & exchange

- Nama buku/master 1–100 karakter setelah trim; publicNote ≤250; privateNote/reason ≤500; reason koreksi/transfer wajib minimal satu karakter bermakna.
- parseRupiah menerima digit ASCII tanpa separator (`12500`) atau pengelompokan ribuan Indonesia (`12.500`); trim outer whitespace. Tolak koma, desimal, exponent, minus, `Rp`, grouping tidak valid, Infinity/NaN dan hasil melewati limit. UI menampilkan format Rp terpisah.
- Semua tanggal benar secara kalender; bukan hanya regex. from≤to; entry.date≥book.startDate. Future date meminta konfirmasi UI, tidak dibuang parser.
- Backup UTF-8 JSON maksimal 20 MiB sebelum parse, object strict schema, format/version tepat, semua ID unik per collection, referensi valid, number finite safe integer, limit jumlah dan saldo lulus. Unknown fields ditolak pada versi 1; versi lain UNSUPPORTED_VERSION tanpa mengubah file/data.
- Import CSV input maksimal 5 MiB; transaksi biasa (income/expense/transfer dengan replacesId=null) maksimal 10.000. Opening, reversal, replacement dan adjustment tidak memakai kuota transaksi biasa. Saat kuota intake penuh, catat baru/impor baru ditolak tetapi koreksi/adjustment, baca/laporan/backup/restore tetap tersedia. Peringatan kapasitas pada 80%/95%. Batas serialisasi backup tetap 20 MiB untuk keseluruhan dataset: pada 18 MiB hentikan intake dan minta arsip; koreksi memakai sisa ruang hingga 20 MiB. Jika batas byte tercapai, tampilkan jalur ekspor dan pindah buku; jangan mengklaim koreksi tak terbatas. Pindah buku (carry-forward): simpan dan uji pulih arsip lengkap, cetak rekap, buat buku baru secara eksplisit dengan opening per sel dari saldo akhir, pertahankan arsip lama terpisah; bukan auto-purge/merge. Wajib kolom date, kind (income/expense), amount, fund, account, category; publicNote opsional. Canonical date YYYY-MM-DD, amount memakai aturan rupiah; mapping user harus eksplisit untuk format lain. Transfer/opening/reversal dari CSV ditolak pada MVP, gunakan form/backup.
- Name mapping memilih master yang sudah ada; tidak membuat akun/dana baru secara diam-diam. Baris invalid membatalkan seluruh batch. Canonical source menghapus BOM dan menormalkan CRLF menjadi LF, lalu menambahkan mapping JSON dengan key terurut. SHA-256 pure-JS yang dibundel lokal menghitung fingerprint sinkron agar portable tidak bergantung Web Crypto file URL. AuditEvent action=import memakai reason `csv-sha256:<hex>` dan entryIds seluruh hasil; commandId per baris `csv:<hex>:<rowNumber>`. Reimport fingerprint sama ditolak sebagai batch duplikat. (v0.3) Reason audit import juga memuat hash sumber tanpa mapping: `csv-sha256:<hex>;source-sha256:<hex>`. File yang hash sumbernya sudah pernah diimpor ditolak sebagai duplikat walau mapping atau pilihan master berbeda; impor ulang yang dikoreksi dilakukan dengan memulihkan snapshot "Sebelum impor CSV" dulu. Pilihan nama master tidak masuk fingerprint. Fingerprint bukan autentikasi. Isi transaksi mirip tetapi file berbeda diberi warning, tidak otomatis dihapus.
- Ekspor CSV adalah interoperabilitas, bukan backup penuh. Escape quote/newline dan cegah formula spreadsheet pada teks yang diawali whitespace lalu `= + - @` atau tab/CR. Nilai amount angka aplikasi, bukan teks pengguna. Backup JSON mempertahankan teks asli, UI selalu render sebagai text. (v0.3) Format CSV laporan publik: UTF-8 BOM, CRLF, pemisah pilihan pengguna `;` (default, Excel Indonesia) atau `,`; semua sel teks dikutip; baris pertama `balance_before_period` membawa label filter dana/akun, `revision` dan `issued_at` (jam dari boundary); amount bertanda sehingga saldo sebelum periode + Σ amount = saldo akhir; nama file memuat slug filter. Baris laporan dan Summary berasal dari satu helper domain `countedPostings`. Teks bersama mengubah setiap pemutus baris pada teks pengguna menjadi ` / `.
- Portable baca backup memakai `<input type=file>`, simpan memakai Blob download. Jangan menjadikan showSaveFilePicker atau Web Crypto pada file URL dependency inti. Tidak ada checksum yang diklaim sebagai autentikasi; semantic validation tetap wajib.

## 5. Security & failure handling

(v0.3, gelombang fix akhir) `VersionError` (DB dibuat versi aplikasi lebih baru) → `STORAGE_FAILED` kind `newer` dengan copy "dibuat versi aplikasi yang lebih baru", tanpa saran muat ulang, dengan ekspor mentah read-only lewat `exportActiveRaw`; tidak ada migrasi turun. UI: Ringkasan merender jendela `LEDGER_PAGE_SIZE` = 100 baris terbaru (+100 per "Tampilkan lebih banyak"), total tetap dari domain; daftar snapshot dimuat ulang hanya saat `snapshotListKey` berubah; label sibuk dilukis sebelum kerja berat (`yieldToPaint`).

Rujuk SECURITY. Revision check wajib di transaksi DB readwrite, bukan read terpisah di UI. Dua tab dengan expected revision lama: hanya satu commit, lainnya diminta reload; form tetap bisa disalin. Quota/blocked DB/storage denied: buka recovery UI, jangan fallback diam-diam ke memori sambil berkata tersimpan. Akses mode portable dipilih eksplisit dengan membuka file HTML portable; aplikasi tidak berpindah mode sendiri (§1.2). Pembersihan semua data harus meminta nama buku dan backup reminder; tidak tersedia sebelum fungsi export terbukti.

Service worker mempertahankan shell aktif yang konsisten, install cache baru seluruhnya sebelum aktivasi, cleanup cache lama setelah client berpindah. Tidak menghapus IndexedDB saat update shell. Identitas backup memakai BackupIdentity {bookId, revision, datasetDigest}, datasetDigest adalah SHA-256 canonical dataset (key terurut, array order dipertahankan); digest bukan autentikasi. Formulir pending selalu mempertahankan editorDirty secara terpisah; prompt penutupan memakai editorDirty OR needsFileSave. Read-back dataset tidak boleh membersihkan draft formulir. downloadRequested tidak menandai data aman: dirty portable hanya hilang setelah file yang dipilih pengguna dibaca ulang dan dataset identik dengan revision terkini, atau pengguna secara eksplisit memilih buang perubahan. Batal/gagal download tidak mengubah verified identity atau mematikan beforeunload. Sesudah restore/switch/reset, invalidasi status verifikasi lama dan bandingkan bookId/revision/digest, bukan revision saja. Schema version aplikasi dan backup terpisah; versi tak dikenal dibuka sebagai preview error dengan jalur export file asli. Tidak melakukan downgrade migration otomatis.

### 5.1 Preview dan snapshot concurrency

Setiap preview menyimpan baseBookId, baseRevision dan candidateDigest. commit/replace wajib menolak jika identitas buku/revision aktif tidak sama dengan sumber preview; jangan mengambil revision terbaru sesaat sebelum menulis candidate lama. listSnapshots mengurutkan waktu terbaru; readSnapshot tidak memutasi; restoreSnapshot melakukan validate→CAS→snapshot buku aktif→replace→audit dalam satu transaksi. Snapshot hilang/korup/ruang penuh/stale mengembalikan SNAPSHOT_NOT_FOUND/INVALID_BACKUP/STORAGE_FAILED/STALE_REVISION tanpa perubahan. SNAPSHOT_NOT_FOUND sudah termasuk ErrorCode canonical. Data source snapshot tetap tersedia sesuai retensi; restore snapshot tidak dihitung sebagai backup eksternal.

### 5.2 Kontrak pemulihan platform

PWA Android hanya memberi kontinuitas jika aplikasi dan data masih tersedia pada perangkat. Bila storage hilang dan domain mati, recovery mandiri MVP membutuhkan HTML portable dan backup serta komputer Windows yang didukung. Jangan menjanjikan recovery Android independen domain sebelum gate G-PLATFORM menguji file open→restore→edit→save→reopen pada Android nyata. Jika gagal, dokumentasikan kebutuhan komputer pada onboarding/download dan roadmap; jangan memperluas packaging diam-diam. Owner menilai bukti gate sebelum implementasi fitur penuh. Belum ada hasil gate saat revisi dokumen ini.

## 6. Verification

Unit domain: fixture saldo, transfer, reversal, boundary nominal/tanggal. Integration browser DB: atomic write, stale revision, fail restore, quota simulation. E2E: create→post→report→backup→new profile restore; offline cold reopen; portable file URL disconnected. Actual Android storage eviction/low storage tidak bisa dibuktikan hanya fake-indexeddb. Ukur output build, network, print, browser versions dan perangkat pada release evidence. Tidak mengklaim product pass dari review dokumen.

## Referensi teknis diperiksa 2026-10-23

- [Vite](https://vite.dev/guide/), [React](https://react.dev/learn/creating-a-react-app), [idb](https://github.com/jakearchibald/idb).
- [IndexedDB](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API), [offline PWA](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Offline_and_background_operation).
- [Storage eviction](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria), [file picker support](https://developer.mozilla.org/en-US/docs/Web/API/Window/showSaveFilePicker).
