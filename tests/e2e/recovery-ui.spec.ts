import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { BrowserContext, Page } from '@playwright/test';
import { encodeBackup } from '../../src/features/backup/codec';
import { makeBook, unwrap } from '../fixtures/book';
import { createBook, expect, openEntryForm, recordIncome, startPreviewServer, test, totalBalance, type PreviewHandle } from './support/app';
import {
  confirmRestore, downloadBackup, ledgerState, openData, previewRestore, setupBook,
} from './support/backup';
import { DIRTY_BLOCK, UPDATE_READY, nextRelease, openReady, publish, settleUpdate } from './support/offline';

// T09 — FR-12, NFR-06, A03, TECH_SPEC §3.3 and §5, DESIGN_SPEC §3/§5/§6/§7.
// Honest status: a download request never verifies; the portable banner is
// permanent; every unsaved form or preview blocks closing and the shell update;
// storage failures are visible with a recovery path and leave the ledger as it
// was; a corrupt store is exported raw before any typed, atomic recovery.
// Failures are injected only through page.addInitScript or test-side IndexedDB
// writes in the test's own fresh browser context.
// Not covered: real quota exhaustion, real Android, a real second tab holding an
// older DB version (the blocked event is synthesized), screen-reader output.

const portableUrl = pathToFileURL(resolve('dist-portable/masjid-lokal-offline.html')).href;
const DIRTY = 'Perubahan ada di sesi ini. Simpan cadangan sebelum menutup.';
const CLEAN = 'Sesi ini sama dengan file cadangan yang sudah diuji. Simpan cadangan lagi setelah ada perubahan.';
const DISCARDED = 'Kamu memilih tidak menyimpan perubahan sesi ini. Menutup file akan menghilangkan perubahan sejak cadangan terakhir yang diuji.';
const QUOTA_STATUS = 'Perubahan terakhir tidak disimpan karena ruang penyimpanan perangkat penuh.';
const STALE_COPY = 'Buku berubah di tab lain. Salin catatan ini, lalu muat ulang.';
const STEP_ONE_HINT = 'Unduh data tersimpan dulu (langkah 1).';
const ACK_HINT = 'Data rusak tidak dapat diunduh. Untuk tetap melanjutkan tanpa salinan, ketik TANPA SALINAN di kolom konfirmasi.';
const LOAD_NOTE = 'Status cadangan yang tersimpan tidak dapat dibaca di perangkat ini, jadi ditampilkan seolah belum ada cadangan selama halaman ini terbuka.';
const BACKUP_CSV = `${String.fromCharCode(0xfeff)}Tanggal;Jenis;Nominal;Dana;Akun;Kategori;Keterangan\r\n2026-10-17;pemasukan;200.000;Operasional;Kas;Donasi;Kotak\r\n`;

/** Whether the page's beforeunload handler asks to stay (the event the browser prompt is based on). */
function guarded(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
}

async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

async function backupFile(path: string, name = 'Masjid Contoh'): Promise<string> {
  const book = makeBook();
  await writeFile(path, unwrap(encodeBackup({ ...book, book: { ...book.book, name }, revision: 3 }, '0.0.0', '2026-10-20T00:00:00.000Z')));
  return path;
}

async function openPortable(context: BrowserContext): Promise<Page> {
  await context.route(/^https?:/i, (route) => route.abort());
  const page = await context.newPage();
  await page.goto(portableUrl);
  await expect(page.getByText('Mode portable')).toBeVisible();
  return page;
}

/** Writes an invalid active book into this test's own (fresh-context) database, then reloads. */
async function corruptActiveBook(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((done, failed) => {
    const open = indexedDB.open('masjid-lokal');
    open.onerror = () => { failed(new Error('open failed')); };
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('datasets', 'readwrite');
      tx.objectStore('datasets').put({ book: { name: 'Masjid Uji' }, revision: 'rusak', entries: 'rusak' }, 'active');
      tx.oncomplete = () => { db.close(); done(); };
      tx.onerror = () => { failed(new Error('write failed')); };
    };
  }));
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Buku tidak dapat dibuka' })).toBeVisible();
}

// ---- Portable banner and unload guard (A03, FLOW-06) ------------------------

test('A03/FLOW-06 portable: the banner is a permanent status; a download keeps it dirty and guarded; only an identical read-back clears it; a new edit brings it back', async ({ browser }, testInfo) => {
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await openPortable(context);
  const banner = page.getByTestId('portable-banner');
  await expect.poll(() => guarded(page)).toBe(false);
  await previewRestore(page, await backupFile(testInfo.outputPath('awal.json')));
  await confirmRestore(page, 'Masjid Contoh');
  await expect(banner).toHaveText(DIRTY);
  await expect(page.getByRole('status').filter({ has: banner })).toBeVisible();
  await expect.poll(() => guarded(page)).toBe(true);

  const saved = await downloadBackup(page, testInfo, 'sesi.json');
  await expect(banner).toHaveText(DIRTY);
  await expect.poll(() => guarded(page)).toBe(true);

  await page.getByLabel('Pilih file cadangan untuk diuji').setInputFiles(saved);
  await expect(banner).toHaveText(CLEAN);
  await expect.poll(() => guarded(page)).toBe(false);

  await recordIncome(page, '2026-10-18', '50.000');
  await expect(banner).toHaveText(DIRTY);
  await expect.poll(() => guarded(page)).toBe(true);
  await context.close();
});

test('DESIGN_SPEC §7 portable: "Buang perubahan" asks first; cancel keeps the warning; confirming silences it until the next edit', async ({ browser }, testInfo) => {
  const context = await browser.newContext();
  const page = await openPortable(context);
  await previewRestore(page, await backupFile(testInfo.outputPath('buang.json')));
  await confirmRestore(page, 'Masjid Contoh');
  const banner = page.getByTestId('portable-banner');
  const discard = page.getByRole('button', { name: 'Buang perubahan' });

  await discard.click();
  const dialog = page.getByRole('dialog', { name: 'Buang perubahan sesi ini?' });
  await expect(dialog.getByRole('button', { name: 'Batal' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Batal' }).click();
  await expect(banner).toHaveText(DIRTY);
  await expect.poll(() => guarded(page)).toBe(true);

  await discard.click();
  await page.getByRole('dialog', { name: 'Buang perubahan sesi ini?' }).getByRole('button', { name: 'Ya, buang perubahan' }).click();
  await expect(banner).toHaveText(DISCARDED);
  await expect(discard).toHaveCount(0);
  await expect.poll(() => guarded(page)).toBe(false);
  // The book itself is not deleted by the choice.
  await expect(totalBalance(page)).toHaveText('Rp1.000.000');

  await recordIncome(page, '2026-10-18', '50.000');
  await expect(banner).toHaveText(DIRTY);
  await expect.poll(() => guarded(page)).toBe(true);
  await context.close();
});

// ---- beforeunload and update gating per dirty source (TECH_SPEC §3.3, §5) ----

test('TECH_SPEC §5: closing a page with an unsaved entry form raises the real browser prompt; a clean page closes without one', async ({ context }) => {
  const page = await context.newPage();
  await createBook(page);
  await openEntryForm(page, 'Uang masuk');
  await page.getByLabel('Nominal').fill('75.000');
  await expect.poll(() => guarded(page)).toBe(true);
  const prompts: string[] = [];
  page.on('dialog', (dialog) => {
    prompts.push(dialog.type());
    void dialog.dismiss();
  });
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => prompts).toEqual(['beforeunload']);
  expect(page.isClosed()).toBe(false);
  await page.getByLabel('Nominal').fill('');
  await expect.poll(() => guarded(page)).toBe(false);
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => page.isClosed()).toBe(true);
  expect(prompts).toEqual(['beforeunload']);
});

test.describe('every dirty source (production build with a waiting update)', () => {
  let server: PreviewHandle | undefined;
  test.afterEach(async () => {
    await server?.close().catch(() => undefined);
    server = undefined;
  });

  test('TECH_SPEC §3.3/§5: each unsaved form or preview blocks closing and the update; clearing it releases both', async ({ context }, testInfo) => {
    test.setTimeout(120_000);
    server = await startPreviewServer();
    const page = await openReady(context, server);
    publish(server, await nextRelease('complete'));
    await settleUpdate(page);
    await expect(page.getByText(UPDATE_READY)).toBeVisible();
    const update = page.getByRole('button', { name: 'Perbarui aplikasi' });

    async function expectDirty(label: string, dirty: boolean): Promise<void> {
      await expect.poll(() => guarded(page), { message: `${label}: unload guard` }).toBe(dirty);
      if (dirty) {
        await expect(update, `${label}: update`).toBeDisabled();
        await expect(page.getByText(DIRTY_BLOCK)).toBeVisible();
      } else {
        await expect(update, `${label}: update`).toBeEnabled();
      }
    }

    // Setup shell (no book yet).
    await page.getByLabel('Nama masjid').fill('Masjid Uji');
    await expectDirty('setup shell', true);
    await page.getByLabel('Nama masjid').fill('');
    await expectDirty('setup shell cleared', false);
    await setupBook(page, 'Masjid Uji');
    await recordIncome(page, '2026-10-17', '200.000');
    await expectDirty('after saving', false);

    // Entry form.
    await openEntryForm(page, 'Uang masuk');
    await page.getByLabel('Nominal').fill('5');
    await expectDirty('entry form', true);
    await page.getByLabel('Nominal').fill('');
    await expectDirty('entry form cleared', false);

    // Correction dialog.
    await page.getByRole('link', { name: 'Ringkasan' }).click();
    const income = page.getByRole('list', { name: 'Daftar catatan' }).getByRole('listitem').filter({ hasText: 'Donasi' }).first();
    await income.getByRole('button', { name: 'Koreksi' }).click();
    await page.getByRole('dialog', { name: 'Koreksi catatan' }).getByLabel('Alasan koreksi').fill('salah hitung');
    await expectDirty('correction dialog', true);
    await page.keyboard.press('Escape');
    await expectDirty('correction dialog closed', false);

    // Opening adjustment dialog.
    await page.getByRole('list', { name: 'Daftar catatan' }).getByRole('listitem').filter({ hasText: 'Saldo awal' }).getByRole('button', { name: 'Koreksi saldo awal' }).click();
    await page.getByRole('dialog', { name: 'Koreksi saldo awal' }).getByLabel('Nilai saldo awal yang benar').fill('1.200.000');
    await expectDirty('adjustment dialog', true);
    await page.keyboard.press('Escape');
    await expectDirty('adjustment dialog closed', false);

    // Master form and opening form (Data).
    await openData(page);
    await page.getByLabel('Nama dana baru').fill('Pembangunan');
    await expectDirty('master form', true);
    await page.getByLabel('Nama dana baru').fill('');
    await expectDirty('master form cleared', false);
    await page.getByLabel('Jumlah saldo awal').fill('10.000');
    await expectDirty('opening form', true);
    await page.getByLabel('Jumlah saldo awal').fill('');
    await expectDirty('opening form cleared', false);

    // CSV import preview.
    await page.getByLabel('Pilih file CSV').setInputFiles({ name: 'kas.csv', mimeType: 'text/csv', buffer: Buffer.from(BACKUP_CSV, 'utf8') });
    await expect(page.getByRole('group', { name: 'Pemetaan impor' })).toBeVisible();
    await expectDirty('import preview', true);
    await page.getByRole('group', { name: 'Pemetaan impor' }).getByRole('button', { name: 'Batal' }).click();
    await expectDirty('import cancelled', false);

    // Restore preview.
    await previewRestore(page, await backupFile(testInfo.outputPath('pratinjau.json')));
    await expectDirty('restore preview', true);
    await page.getByRole('group', { name: 'Pratinjau pemulihan' }).getByRole('button', { name: 'Batal' }).click();
    await expectDirty('restore cancelled', false);

    // Clean everywhere: the user's choice activates the update and the book survives.
    const reloaded = page.waitForEvent('load');
    await update.click();
    await reloaded;
    await expect(page.getByRole('heading', { level: 1, name: 'Masjid Uji' })).toBeVisible();
    await expect(totalBalance(page)).toHaveText('Rp1.200.000');
  });
});

// ---- Persisted backup status (TECH_SPEC §2.3 preferences) ---------------------

test('FR-08/FR-12: a verified backup stays verified after reopening the same book; a new record makes it stale', async ({ page }, testInfo) => {
  await createBook(page);
  const saved = await downloadBackup(page, testInfo, 'tetap.json');
  await page.getByLabel('Pilih file cadangan untuk diuji').setInputFiles(saved);
  const status = page.getByTestId('backup-status');
  await expect(status).toContainText('sudah diuji pulih');
  await page.reload();
  await openData(page);
  await expect(status).toContainText('sudah diuji pulih');
  await expect(page.getByTestId('backup-reminder')).toHaveText('Cadangan file versi buku 1 sudah diuji pulih.');
  await recordIncome(page, '2026-10-17', '200.000');
  await openData(page);
  await expect(status).toHaveText('Ada perubahan sejak cadangan terakhir. Simpan cadangan lagi.');
});

test('TECH_SPEC §5: a failed preference write keeps the verified status for this page only, says so, and leaves the ledger unchanged', async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    const prototype = IDBObjectStore.prototype;
    const put = Reflect.get(prototype, 'put') as (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) => IDBRequest<IDBValidKey>;
    prototype.put = function patchedPut(this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      if (this.name === 'preferences') throw new DOMException('simulated', 'QuotaExceededError');
      return put.apply(this, args);
    };
  });
  await createBook(page);
  await recordIncome(page, '2026-10-17', '200.000');
  const before = await ledgerState(page);
  const saved = await downloadBackup(page, testInfo, 'pref-gagal.json');
  await page.getByLabel('Pilih file cadangan untuk diuji').setInputFiles(saved);
  await expect(page.getByTestId('backup-status')).toContainText('sudah diuji pulih');
  await expect(page.getByTestId('backup-persist-note')).toHaveText('Status cadangan tidak dapat disimpan di perangkat ini, jadi hanya berlaku selama halaman ini terbuka.');
  expect(await ledgerState(page)).toEqual(before);
  await page.reload();
  expect(await ledgerState(page)).toEqual(before);
  await openData(page);
  await expect(page.getByTestId('backup-status')).toHaveText('Cadangan belum pernah diuji pulih di perangkat ini.');
});

test('fix round 1: a failed read of the stored backup status has its own note, not the failed-write note', async ({ page }) => {
  await page.addInitScript(() => {
    const prototype = IDBObjectStore.prototype;
    const get = Reflect.get(prototype, 'get') as (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['get']>) => IDBRequest;
    prototype.get = function patchedGet(this: IDBObjectStore, ...args: Parameters<IDBObjectStore['get']>) {
      if (this.name === 'preferences') throw new DOMException('simulated', 'NotReadableError');
      return get.apply(this, args);
    };
  });
  await createBook(page);
  await expect(page.getByTestId('backup-load-note')).toHaveText(LOAD_NOTE);
  await expect(page.getByTestId('backup-persist-note')).toHaveCount(0);
});

test('T09 age reminder: seven days after the last export the reminder appears; six days is not yet due', async ({ page }, testInfo) => {
  await page.clock.setFixedTime(new Date('2026-10-20T08:00:00.000Z'));
  await createBook(page);
  await recordIncome(page, '2026-10-17', '200.000');
  await downloadBackup(page, testInfo, 'umur.json');
  const reminder = page.getByTestId('backup-reminder');
  await expect(reminder).toContainText('dibuat hari ini');

  await page.clock.setFixedTime(new Date('2026-10-26T08:00:00.000Z'));
  await page.reload();
  await expect(reminder).toHaveText('Cadangan file terakhir dibuat 6 hari lalu; 0 perubahan keuangan sejak itu. File belum diuji.');

  await page.clock.setFixedTime(new Date('2026-10-27T08:00:00.000Z'));
  await page.reload();
  await expect(reminder).toHaveText('Cadangan file terakhir dibuat 7 hari lalu. Simpan cadangan baru dan uji filenya.');
});

// ---- Write failures: visible, persistent, ledger unchanged (TECH_SPEC §5) -------

test('quota: the form keeps its text, a persistent status offers the backup path, the ledger is unchanged; a later save clears it', async ({ page }) => {
  await page.addInitScript(() => {
    const flags = globalThis as unknown as { __failPut?: boolean };
    const prototype = IDBObjectStore.prototype;
    const put = Reflect.get(prototype, 'put') as (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) => IDBRequest<IDBValidKey>;
    prototype.put = function patchedPut(this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      if (flags.__failPut === true && this.name === 'datasets') throw new DOMException('simulated', 'QuotaExceededError');
      return put.apply(this, args);
    };
  });
  await createBook(page);
  const before = await ledgerState(page);
  await openEntryForm(page, 'Uang masuk');
  await page.getByLabel('Tanggal transaksi').fill('2026-10-17');
  await page.getByLabel('Nominal').fill('200.000');
  await page.getByLabel('Kategori').selectOption({ label: 'Donasi' });
  await page.evaluate(() => { (globalThis as unknown as { __failPut?: boolean }).__failPut = true; });
  await page.getByRole('button', { name: 'Simpan catatan', exact: true }).click();
  const issue = page.getByTestId('storage-issue');
  await expect(issue).toContainText(QUOTA_STATUS);
  await expect(issue.getByRole('link', { name: 'Buka Simpan cadangan' })).toBeVisible();
  await expect(page.getByLabel('Nominal')).toHaveValue('200.000');
  // Still visible on another page of the app, not a toast.
  await page.getByRole('link', { name: 'Laporan' }).click();
  await expect(issue).toContainText(QUOTA_STATUS);
  expect(await ledgerState(page)).toEqual(before);
  await page.getByRole('link', { name: 'Catat' }).click();
  await expect(page.getByLabel('Nominal')).toHaveValue('200.000');

  // The failure clears only after a later successful write.
  await page.evaluate(() => { (globalThis as unknown as { __failPut?: boolean }).__failPut = false; });
  await page.getByRole('button', { name: 'Simpan catatan', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Catatan tersimpan' })).toBeVisible();
  await expect(issue).toHaveCount(0);
  await expect(totalBalance(page)).toHaveText('Rp1.200.000');
});

test('quota (fix round 1): after a refused save the stored ledger is unchanged, proven by reloading from storage', async ({ page }) => {
  await page.addInitScript(() => {
    const flags = globalThis as unknown as { __failPut?: boolean };
    const prototype = IDBObjectStore.prototype;
    const put = Reflect.get(prototype, 'put') as (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) => IDBRequest<IDBValidKey>;
    prototype.put = function patchedPut(this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      if (flags.__failPut === true && this.name === 'datasets') throw new DOMException('simulated', 'QuotaExceededError');
      return put.apply(this, args);
    };
  });
  await createBook(page);
  await recordIncome(page, '2026-10-16', '100.000');
  const before = await ledgerState(page);
  await openEntryForm(page, 'Uang masuk');
  await page.getByLabel('Tanggal transaksi').fill('2026-10-17');
  await page.getByLabel('Nominal').fill('200.000');
  await page.getByLabel('Kategori').selectOption({ label: 'Donasi' });
  await page.evaluate(() => { (globalThis as unknown as { __failPut?: boolean }).__failPut = true; });
  await page.getByRole('button', { name: 'Simpan catatan', exact: true }).click();
  await expect(page.getByTestId('storage-issue')).toContainText(QUOTA_STATUS);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Masjid Uji' })).toBeVisible();
  expect(await ledgerState(page)).toEqual(before);
});

test('stale writer: the form keeps its text, the persistent status names the other tab, the newer book is unchanged', async ({ page, context }) => {
  await createBook(page);
  const other = await context.newPage();
  await other.goto('/');
  await expect(totalBalance(other)).toHaveText('Rp1.000.000');
  await page.bringToFront();
  await recordIncome(page, '2026-10-17', '200.000');

  await other.bringToFront();
  await openEntryForm(other, 'Uang masuk');
  await other.getByLabel('Tanggal transaksi').fill('2026-10-18');
  await other.getByLabel('Nominal').fill('50.000');
  await other.getByLabel('Kategori').selectOption({ label: 'Donasi' });
  await other.getByRole('button', { name: 'Simpan catatan', exact: true }).click();
  await expect(other.getByTestId('storage-issue')).toContainText(STALE_COPY);
  await expect(other.getByLabel('Nominal')).toHaveValue('50.000');

  await page.bringToFront();
  await page.reload();
  await expect(totalBalance(page)).toHaveText('Rp1.200.000');

  await other.bringToFront();
  await other.getByTestId('storage-issue').getByRole('button', { name: 'Ambil versi buku terbaru' }).click();
  await expect(other.getByTestId('storage-issue')).toHaveCount(0);
  await expect(totalBalance(other)).toHaveText('Rp1.200.000');
  await expect(other.getByLabel('Nominal')).toHaveValue('50.000');
});

test('blocked storage at boot: close the other tab and retry; no book is shown as saved meanwhile', async ({ page }) => {
  await page.addInitScript(() => {
    const flags = globalThis as unknown as { __blockOnce?: boolean };
    flags.__blockOnce = true;
    const prototype = IDBFactory.prototype;
    const open = Reflect.get(prototype, 'open');
    prototype.open = function patchedOpen(this: IDBFactory, ...args: Parameters<IDBFactory['open']>) {
      const request = open.apply(this, args);
      if (flags.__blockOnce === true) {
        flags.__blockOnce = false;
        queueMicrotask(() => request.dispatchEvent(new Event('blocked')));
      }
      return request;
    };
  });
  await page.goto('/');
  const alert = page.getByRole('alert');
  await expect(alert.getByRole('heading', { name: 'Buku tidak dapat dibuka' })).toBeVisible();
  await expect(alert).toContainText('Penyimpanan ditahan tab Masjid Lokal lain. Tutup tab lain, lalu coba lagi.');
  await expect(alert).toContainText('tidak beralih ke penyimpanan sementara');
  await expect(page.getByRole('button', { name: 'Buat buku' })).toHaveCount(0);
  await alert.getByRole('button', { name: 'Coba lagi' }).click();
  await expect(page.getByRole('button', { name: 'Buat buku' })).toBeVisible();
});

test('denied storage at boot: recovery copy, no setup form and no memory fallback', async ({ page }) => {
  await page.addInitScript(() => {
    IDBFactory.prototype.open = function deniedOpen(): IDBOpenDBRequest {
      throw new DOMException('simulated', 'SecurityError');
    };
  });
  await page.goto('/');
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('Browser menolak penyimpanan untuk situs ini');
  await expect(alert).toContainText('tidak beralih ke penyimpanan sementara');
  await expect(page.getByRole('button', { name: 'Buat buku' })).toHaveCount(0);
  await alert.getByRole('button', { name: 'Coba lagi' }).click();
  await expect(alert).toContainText('Browser menolak penyimpanan untuk situs ini');
  await expect(page.getByRole('button', { name: 'Buat buku' })).toHaveCount(0);
});

// ---- Corrupt store recovery (TECH_SPEC §5) ------------------------------------

test('corrupt store: the raw data is exported first, then the newest snapshot is restored after the typed name', async ({ page }, testInfo) => {
  await page.goto('/');
  await setupBook(page, 'Masjid Uji');
  await recordIncome(page, '2026-10-17', '200.000');
  await openData(page);
  await previewRestore(page, await backupFile(testInfo.outputPath('sumber.json'), 'Masjid Sumber'));
  await confirmRestore(page, 'Masjid Sumber');
  await corruptActiveBook(page);

  const resetButton = page.getByRole('button', { name: 'Kosongkan buku rusak' });
  const snapshotButton = page.getByRole('button', { name: 'Pulihkan snapshot ini' });
  const fileInput = page.getByLabel('Pilih file cadangan (JSON)');
  // Fix round 1: nothing may overwrite the corrupt value before the raw export step.
  for (const control of [resetButton, snapshotButton, fileInput]) {
    await expect(control).toBeDisabled();
    await expect(control).toHaveAccessibleDescription(STEP_ONE_HINT);
  }
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Unduh data tersimpan' }).click();
  const download = await downloading;
  const rawPath = testInfo.outputPath('mentah.json');
  await download.saveAs(rawPath);
  const raw = JSON.parse(await readFile(rawPath, 'utf8')) as { revision?: unknown };
  expect(raw.revision).toBe('rusak');
  await expect(page.getByRole('status').filter({ hasText: 'Unduhan data tersimpan dimulai' })).toBeVisible();
  for (const control of [resetButton, snapshotButton, fileInput]) await expect(control).toBeEnabled();

  await snapshotButton.click();
  const dialog = page.getByRole('dialog', { name: 'Pulihkan snapshot lokal' });
  await dialog.getByLabel('Ketik nama buku untuk konfirmasi').fill('Masjid Uji');
  await dialog.getByRole('button', { name: 'Ya, pulihkan' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Masjid Uji' })).toBeVisible();
  await expect(totalBalance(page)).toHaveText('Rp1.200.000');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Masjid Uji' })).toBeVisible();
});

test('corrupt store: reset needs the export step and the exact name; it removes only the broken book', async ({ page }) => {
  await createBook(page);
  await corruptActiveBook(page);
  await page.getByRole('button', { name: 'Unduh data tersimpan' }).click();
  await page.getByRole('button', { name: 'Kosongkan buku rusak' }).click();
  const dialog = page.getByRole('dialog', { name: 'Kosongkan buku yang rusak' });
  const confirm = dialog.getByRole('button', { name: 'Ya, kosongkan' });
  await dialog.getByLabel('Ketik nama buku untuk konfirmasi').fill('Masjid Lain');
  await expect(confirm).toBeDisabled();
  await dialog.getByRole('button', { name: 'Batal' }).click();
  await expect(page.getByRole('heading', { name: 'Buku tidak dapat dibuka' })).toBeVisible();

  await page.getByRole('button', { name: 'Kosongkan buku rusak' }).click();
  await dialog.getByLabel('Ketik nama buku untuk konfirmasi').fill('Masjid Uji');
  await confirm.click();
  await expect(page.getByRole('button', { name: 'Buat buku' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Buat buku' })).toBeVisible();
});

test('corrupt store: a backup file replaces the broken book only after the raw export, its preview and typed name', async ({ page }, testInfo) => {
  await createBook(page);
  await corruptActiveBook(page);
  const fileInput = page.getByLabel('Pilih file cadangan (JSON)');
  await expect(fileInput).toBeDisabled();
  await expect(fileInput).toHaveAccessibleDescription(STEP_ONE_HINT);
  await page.getByRole('button', { name: 'Unduh data tersimpan' }).click();
  await expect(fileInput).toBeEnabled();
  await previewRestore(page, await backupFile(testInfo.outputPath('ganti.json')));
  await confirmRestore(page, 'Masjid Contoh');
  await expect(page.getByRole('heading', { level: 1, name: 'Masjid Contoh' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Masjid Contoh' })).toBeVisible();
});

test('corrupt store (fix round 1): when the raw export fails, replacing stays closed until the typed acknowledgement', async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    const flags = globalThis as unknown as { __failGet?: boolean };
    const prototype = IDBObjectStore.prototype;
    const get = Reflect.get(prototype, 'get') as (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['get']>) => IDBRequest;
    prototype.get = function patchedGet(this: IDBObjectStore, ...args: Parameters<IDBObjectStore['get']>) {
      if (flags.__failGet === true && this.name === 'datasets') throw new DOMException('simulated', 'NotReadableError');
      return get.apply(this, args);
    };
  });
  await page.goto('/');
  await setupBook(page, 'Masjid Uji');
  await openData(page);
  await previewRestore(page, await backupFile(testInfo.outputPath('sumber-gagal.json'), 'Masjid Sumber'));
  await confirmRestore(page, 'Masjid Sumber');
  await corruptActiveBook(page);
  await page.evaluate(() => { (globalThis as unknown as { __failGet?: boolean }).__failGet = true; });
  await page.getByRole('button', { name: 'Unduh data tersimpan' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Data tersimpan tidak dapat diunduh' })).toBeVisible();
  await page.evaluate(() => { (globalThis as unknown as { __failGet?: boolean }).__failGet = false; });

  const controls = [
    page.getByRole('button', { name: 'Kosongkan buku rusak' }),
    page.getByRole('button', { name: 'Pulihkan snapshot ini' }),
    page.getByLabel('Pilih file cadangan (JSON)'),
  ];
  for (const control of controls) {
    await expect(control).toBeDisabled();
    await expect(control).toHaveAccessibleDescription(ACK_HINT);
  }
  const ack = page.getByLabel('Lanjutkan tanpa salinan data rusak');
  await ack.fill('tanpa salinan');
  for (const control of controls) await expect(control).toBeDisabled();
  await ack.fill('TANPA SALINAN');
  for (const control of controls) await expect(control).toBeEnabled();
  await page.getByRole('button', { name: 'Kosongkan buku rusak' }).click();
  const dialog = page.getByRole('dialog', { name: 'Kosongkan buku yang rusak' });
  await dialog.getByLabel('Ketik nama buku untuk konfirmasi').fill('HAPUS');
  await dialog.getByRole('button', { name: 'Ya, kosongkan' }).click();
  await expect(page.getByRole('button', { name: 'Buat buku' })).toBeVisible();
});

// ---- Reset of a valid book (TECH_SPEC §5) ----------------------------------------

test('TECH_SPEC §5: "Kosongkan buku" is offered only after a verified backup, needs the typed name and keeps nothing in this browser', async ({ page }, testInfo) => {
  await createBook(page);
  await openData(page);
  const reset = page.getByRole('button', { name: 'Kosongkan buku ini' });
  await expect(reset).toBeDisabled();
  await expect(page.getByText('Kosongkan buku baru tersedia setelah file cadangan versi buku ini diuji pulih')).toBeVisible();
  const saved = await downloadBackup(page, testInfo, 'sebelum-kosong.json');
  await expect(reset).toBeDisabled();
  await page.getByLabel('Pilih file cadangan untuk diuji').setInputFiles(saved);
  await expect(reset).toBeEnabled();
  await reset.click();
  const dialog = page.getByRole('dialog', { name: 'Kosongkan buku' });
  await expect(dialog).toContainText('akan dihapus dari browser perangkat ini');
  await expect(dialog.getByRole('button', { name: 'Batal' })).toBeFocused();
  await dialog.getByLabel('Ketik nama buku untuk konfirmasi').fill('Masjid Uji');
  await dialog.getByRole('button', { name: 'Ya, kosongkan' }).click();
  await expect(page.getByRole('button', { name: 'Buat buku' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Buat buku' })).toBeVisible();
});

// ---- Accessibility (NFR-06, DESIGN_SPEC §4/§5) ------------------------------------

test('NFR-06: status actions are keyboard operable; the discard dialog traps focus on Batal and Esc returns focus', async ({ browser }, testInfo) => {
  const context = await browser.newContext();
  const page = await openPortable(context);
  await previewRestore(page, await backupFile(testInfo.outputPath('keyboard.json')));
  await confirmRestore(page, 'Masjid Contoh');
  const discard = page.getByRole('button', { name: 'Buang perubahan' });
  await discard.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Buang perubahan sesi ini?' });
  await expect(dialog.getByRole('button', { name: 'Batal' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(discard).toBeFocused();
  await context.close();
});

test('NFR-06: at 360px the status, issue and recovery screens fit without horizontal scroll and their controls are at least 44px', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/');
  await setupBook(page, 'Masjid Uji');
  await expectNoHorizontalScroll(page);
  const link = await page.getByRole('link', { name: 'Simpan cadangan', exact: true }).boundingBox();
  expect(link?.height ?? 0, 'Simpan cadangan link height').toBeGreaterThanOrEqual(44);
  expect(link?.width ?? 0, 'Simpan cadangan link width').toBeGreaterThanOrEqual(44);
  // A restore leaves a snapshot, so the recovery screen's snapshot button exists and is measured.
  await openData(page);
  await previewRestore(page, await backupFile(test.info().outputPath('sentuh.json'), 'Masjid Sumber'));
  await confirmRestore(page, 'Masjid Sumber');
  await corruptActiveBook(page);
  await expectNoHorizontalScroll(page);
  for (const name of ['Coba lagi', 'Unduh data tersimpan', 'Kosongkan buku rusak', 'Pulihkan snapshot ini']) {
    const button = page.getByRole('button', { name });
    await expect(button, name).toHaveCount(1);
    const box = await button.boundingBox();
    expect(box?.height ?? 0, `${name} height`).toBeGreaterThanOrEqual(44);
    expect(box?.width ?? 0, `${name} width`).toBeGreaterThanOrEqual(44);
  }
});

test('NFR-06: at 200% zoom (683×384 CSS px) the corrupt-store recovery can export and reset', async ({ page }) => {
  await page.setViewportSize({ width: 683, height: 384 });
  await createBook(page);
  await corruptActiveBook(page);
  await expectNoHorizontalScroll(page);
  await page.getByRole('button', { name: 'Unduh data tersimpan' }).click();
  await page.getByRole('button', { name: 'Kosongkan buku rusak' }).click();
  const dialog = page.getByRole('dialog', { name: 'Kosongkan buku yang rusak' });
  await dialog.getByLabel('Ketik nama buku untuk konfirmasi').fill('Masjid Uji');
  await dialog.getByRole('button', { name: 'Ya, kosongkan' }).click();
  await expect(page.getByRole('button', { name: 'Buat buku' })).toBeVisible();
});

test('Minor 4: data from a newer app version gets its own copy (no reload loop) and a raw export; nothing is changed', async ({ page }, testInfo) => {
  await page.goto('/');
  await setupBook(page, 'Masjid Uji');
  // Another (newer) app version upgrades this test's own database; the open tab closes its connection on versionchange.
  await page.evaluate(() => new Promise<void>((done, failed) => {
    const open = indexedDB.open('masjid-lokal', 99);
    open.onupgradeneeded = () => { open.result.createObjectStore('future'); };
    open.onerror = () => { failed(new Error('upgrade failed')); };
    open.onsuccess = () => { open.result.close(); done(); };
  }));
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Buku tidak dapat dibuka' })).toBeVisible();
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('dibuat versi aplikasi yang lebih baru');
  await expect(alert).not.toContainText('Muat ulang');
  await expect(page.getByLabel('Nama masjid')).toHaveCount(0);
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Unduh data tersimpan' }).click();
  const path = testInfo.outputPath('versi-baru.json');
  await (await downloading).saveAs(path);
  const raw = JSON.parse(await readFile(path, 'utf8')) as { book?: { name?: unknown }; revision?: unknown };
  expect(raw.book?.name).toBe('Masjid Uji');
  expect(raw.revision).toBe(1);
  await expect(page.getByRole('status').filter({ hasText: 'Unduhan data tersimpan dimulai' })).toBeVisible();
  // "Coba lagi" stays honest: still the newer-version screen, never a book or the setup form.
  await page.getByRole('button', { name: 'Coba lagi' }).click();
  await expect(alert).toContainText('dibuat versi aplikasi yang lebih baru');
});
