import { writeFile } from 'node:fs/promises';
import { APP_VERSION } from '../../src/app/version';
import { postEntry } from '../../src/domain/commands';
import { encodeBackup } from '../../src/features/backup/codec';
import { cashInput, makeBook, opCash, unwrap } from '../fixtures/book';
import { expect, test } from './support/app';
import {
  confirmRestore, correctIncome, downloadBackup, ledgerState, openData, previewRestore, readJson, recordIncome, recordTransfer,
  reportState, restoredNotice, setupBook,
} from './support/backup';

// T06 on the PWA build (vite preview of dist): FR-08 backup, FR-09 restore and
// handover (USER_FLOW FLOW-03/FLOW-04), A03 download-requested vs verified.
// Every test starts in a fresh browser context (empty IndexedDB). Storage
// failures are injected only through page.addInitScript.

const PRIVATE = 'RAHASIA-PENGURUS';
/** Saturday 24 Oct 2026 10:00 WIB, so the Friday proposal is deterministic. */
const NOW = new Date('2026-10-24T03:00:00.000Z');

test('FR-08/FR-09: a PWA backup restored in a fresh browser context shows the same ledger and public report', async ({ page, browser, baseURL }, testInfo) => {
  await page.clock.setFixedTime(NOW);
  await page.goto('/');
  await setupBook(page, 'Masjid Sumber');
  await recordIncome(page, '2026-10-17', '200.000', { publicNote: 'Kotak Jumat', privateNote: PRIVATE });
  await recordTransfer(page, '2026-10-19', '300.000');
  await correctIncome(page, '150.000');
  const ledgerBefore = await ledgerState(page);
  const reportBefore = await reportState(page);
  const path = await downloadBackup(page, testInfo, 'cadangan-sumber.json');

  // SECURITY §2/§10: the file is plaintext, versioned and carries private notes; the page says so.
  const file = await readJson(path);
  expect(file).toMatchObject({ format: 'masjid-lokal', schemaVersion: 1, appVersion: APP_VERSION });
  expect(JSON.stringify(file)).toContain(PRIVATE);
  await expect(page.getByText('termasuk catatan internal dan alasan koreksi, sebagai teks biasa yang tidak dienkripsi')).toBeVisible();

  const fresh = await browser.newContext({ baseURL: baseURL ?? '' });
  const other = await fresh.newPage();
  await other.clock.setFixedTime(NOW);
  await other.goto('/');
  await expect(other.getByRole('heading', { name: 'Masjid Lokal' })).toBeVisible();
  await previewRestore(other, path);
  const preview = other.getByLabel('Isi file cadangan');
  await expect(preview).toContainText('Masjid Sumber');
  await expect(preview).toContainText('Rp1.150.000');
  await expect(preview).toContainText('1 Okt 2026 – 19 Okt 2026');
  await confirmRestore(other, 'Masjid Sumber');
  await expect(other.getByRole('heading', { level: 1, name: 'Masjid Sumber' })).toBeVisible();
  await expect(restoredNotice(other)).toBeVisible();

  expect(await ledgerState(other)).toEqual(ledgerBefore);
  expect(await reportState(other)).toEqual(reportBefore);
  await other.reload();
  await expect(other.getByRole('heading', { level: 1, name: 'Masjid Sumber' })).toBeVisible();
  expect(await ledgerState(other)).toEqual(ledgerBefore);
  await fresh.close();
});

test('FLOW-04: handover replaces another book after typed source name; the report page resets for the new book', async ({ page, browser, baseURL }, testInfo) => {
  const sourceContext = await browser.newContext({ baseURL: baseURL ?? '' });
  const source = await sourceContext.newPage();
  await source.goto('/');
  await setupBook(source, 'Masjid Sumber', '500.000');
  await recordIncome(source, '2026-10-17', '70.000');
  const path = await downloadBackup(source, testInfo, 'serah-terima.json');
  await sourceContext.close();

  await page.clock.setFixedTime(NOW);
  await page.goto('/');
  await setupBook(page, 'Masjid Lama');
  await page.getByRole('link', { name: 'Laporan' }).click();
  const report = page.getByRole('region', { name: 'Laporan Jumat' });
  await expect(report).toBeVisible();
  await report.getByLabel('Dari tanggal').fill('2026-10-05');
  await expect(report.getByRole('button', { name: 'Pakai usulan Jumat' })).toBeVisible();

  await openData(page);
  await previewRestore(page, path);
  await expect(page.getByLabel('Buku aktif', { exact: true })).toContainText('Masjid Lama');
  await expect(page.getByText('Buku di file berbeda dengan buku aktif. Buku aktif akan diganti seluruhnya, tidak digabung.')).toBeVisible();
  await expect(page.getByText('Simpan cadangan buku aktif dulu')).toBeVisible();

  await page.getByRole('group', { name: 'Pratinjau pemulihan' }).getByRole('button', { name: 'Ganti buku' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ganti buku aktif' });
  const confirm = dialog.getByRole('button', { name: 'Ya, pulihkan' });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel('Ketik nama buku untuk konfirmasi').fill('masjid sumber');
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel('Ketik nama buku untuk konfirmasi').fill('Masjid Sumber');
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Masjid Sumber' })).toBeVisible();
  await expect(page.getByTestId('total-balance')).toHaveText('Rp570.000');

  // T05 keyed the report page on the book id: the restored book gets a fresh proposal, not the old dates.
  await page.getByRole('link', { name: 'Laporan' }).click();
  await expect(report).toBeVisible();
  await expect(report.getByRole('button', { name: 'Pakai usulan Jumat' })).toHaveCount(0);
  await expect(page.getByText('Saldo akhir')).toBeVisible();
  await expect(page.getByLabel('Ringkasan laporan')).toContainText('Rp570.000');
});

test('FLOW-04: cancelling at the preview or in the dialog keeps the active book and takes no snapshot', async ({ page, browser, baseURL }, testInfo) => {
  const sourceContext = await browser.newContext({ baseURL: baseURL ?? '' });
  const source = await sourceContext.newPage();
  await source.goto('/');
  await setupBook(source, 'Masjid Sumber');
  const path = await downloadBackup(source, testInfo, 'batal.json');
  await sourceContext.close();

  await page.goto('/');
  await setupBook(page, 'Masjid Lama');
  await recordIncome(page, '2026-10-17', '10.000');
  const before = await ledgerState(page);
  await openData(page);

  await previewRestore(page, path);
  await page.getByRole('group', { name: 'Pratinjau pemulihan' }).getByRole('button', { name: 'Ganti buku' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Batal' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('group', { name: 'Pratinjau pemulihan' }).getByRole('button', { name: 'Batal' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Pemulihan dibatalkan. Buku tidak diubah.' })).toBeVisible();
  await expect(page.getByText('Belum ada snapshot.')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Masjid Lama' })).toBeVisible();
  await page.reload();
  expect(await ledgerState(page)).toEqual(before);
});

test('FR-09: a newer-version, oversize or broken file is refused with the active book unchanged', async ({ page }, testInfo) => {
  await page.goto('/');
  await setupBook(page, 'Masjid Lama');
  const before = await ledgerState(page);
  await openData(page);
  const input = page.getByLabel('Pilih file cadangan (JSON)');
  const alert = page.getByRole('alert');

  const newer = testInfo.outputPath('versi-baru.json');
  await writeFile(newer, JSON.stringify({ format: 'masjid-lokal', schemaVersion: 2, dataset: { anything: true } }));
  await input.setInputFiles(newer);
  await expect(alert).toContainText('format versi 2 yang belum dikenal aplikasi ini');

  const oversize = testInfo.outputPath('besar.json');
  await writeFile(oversize, ' '.repeat(20 * 1024 * 1024 + 1));
  await input.setInputFiles(oversize);
  await expect(alert).toContainText('lebih dari 20 MiB');

  const broken = testInfo.outputPath('rusak.json');
  await writeFile(broken, '{"format":"masjid-lokal","schemaVersion":1,"dataset":');
  await input.setInputFiles(broken);
  await expect(alert).toContainText('bukan JSON yang utuh');

  await expect(page.getByRole('group', { name: 'Pratinjau pemulihan' })).toHaveCount(0);
  expect(await ledgerState(page)).toEqual(before);
});

test('TECH_SPEC §5: a storage failure during restore shows an error and keeps the old book after reload', async ({ page, browser, baseURL }, testInfo) => {
  const sourceContext = await browser.newContext({ baseURL: baseURL ?? '' });
  const source = await sourceContext.newPage();
  await source.goto('/');
  await setupBook(source, 'Masjid Sumber');
  const path = await downloadBackup(source, testInfo, 'gagal-simpan.json');
  await sourceContext.close();

  await page.addInitScript(() => {
    const flags = globalThis as unknown as { __failPut?: boolean };
    const prototype = IDBObjectStore.prototype;
    const put = Reflect.get(prototype, 'put') as (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) => IDBRequest<IDBValidKey>;
    prototype.put = function patchedPut(this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      if (flags.__failPut === true) throw new DOMException('simulated', 'QuotaExceededError');
      return put.apply(this, args);
    };
  });
  await page.goto('/');
  await setupBook(page, 'Masjid Lama');
  const before = await ledgerState(page);
  await openData(page);
  await previewRestore(page, path);
  await page.evaluate(() => { (globalThis as unknown as { __failPut?: boolean }).__failPut = true; });
  await page.getByRole('group', { name: 'Pratinjau pemulihan' }).getByRole('button', { name: 'Ganti buku' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Ketik nama buku untuk konfirmasi').fill('Masjid Sumber');
  await dialog.getByRole('button', { name: 'Ya, pulihkan' }).click();
  await expect(page.getByRole('alert')).toContainText('Pemulihan tidak tersimpan; buku lama tetap utuh. Ruang penyimpanan perangkat penuh.');
  await expect(page.getByRole('heading', { level: 1, name: 'Masjid Lama' })).toBeVisible();
  await page.evaluate(() => { (globalThis as unknown as { __failPut?: boolean }).__failPut = false; });
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Masjid Lama' })).toBeVisible();
  expect(await ledgerState(page)).toEqual(before);
  await openData(page);
  await expect(page.getByText('Belum ada snapshot.')).toBeVisible();
});

test('TECH_SPEC §5.1: a preview made stale by another tab is refused; reload builds a new preview that can be confirmed', async ({ page, context, browser, baseURL }, testInfo) => {
  const sourceContext = await browser.newContext({ baseURL: baseURL ?? '' });
  const source = await sourceContext.newPage();
  await source.goto('/');
  await setupBook(source, 'Masjid Sumber');
  const path = await downloadBackup(source, testInfo, 'basi.json');
  await sourceContext.close();

  await page.goto('/');
  await setupBook(page, 'Masjid Lama');
  await openData(page);
  await previewRestore(page, path);
  await expect(page.getByLabel('Buku aktif', { exact: true })).toContainText('Versi buku1');

  const otherTab = await context.newPage();
  await otherTab.goto('/');
  await recordIncome(otherTab, '2026-10-17', '25.000');
  await otherTab.close();

  // The operator switches back to the first tab (a hidden tab gets no animation frames in headless Chrome).
  await page.bringToFront();
  await confirmRestore(page, 'Masjid Sumber');
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('Buku aktif berubah sejak pratinjau dibuat');
  await expect(page.getByRole('heading', { level: 1, name: 'Masjid Lama' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Pratinjau pemulihan' }).getByRole('button', { name: 'Ganti buku' })).toBeDisabled();

  await alert.getByRole('button', { name: 'Muat ulang buku lalu buat pratinjau ulang' }).click();
  await expect(page.getByLabel('Buku aktif', { exact: true })).toContainText('Versi buku2');
  await confirmRestore(page, 'Masjid Sumber');
  await expect(page.getByRole('heading', { level: 1, name: 'Masjid Sumber' })).toBeVisible();
});

test('A03/FLOW-03: download requested is not verified; only reading the same file back verifies it', async ({ page }, testInfo) => {
  await page.goto('/');
  await setupBook(page, 'Masjid Uji');
  await openData(page);
  const status = page.getByTestId('backup-status');
  await expect(status).toHaveText('Cadangan belum pernah diuji pulih di perangkat ini.');

  const first = await downloadBackup(page, testInfo, 'versi-1.json');
  await expect(status).toContainText('sudah dimulai, tetapi file belum diuji');

  const check = page.getByLabel('Pilih file cadangan untuk diuji');
  await check.setInputFiles(first);
  await expect(page.getByRole('status').filter({ hasText: 'isinya sama persis dengan buku ini' })).toBeVisible();
  await expect(status).toContainText('sudah diuji pulih');

  await recordIncome(page, '2026-10-17', '5.000');
  await openData(page);
  await expect(status).toHaveText('Ada perubahan sejak cadangan terakhir. Simpan cadangan lagi.');
  await check.setInputFiles(first);
  await expect(page.getByRole('status').filter({ hasText: 'bukan versi terbaru' })).toBeVisible();
  await expect(status).toHaveText('Ada perubahan sejak cadangan terakhir. Simpan cadangan lagi.');
});

test('SECURITY §4/§8: markup inside a restored backup is shown as text, never run', async ({ page }, testInfo) => {
  const MARKUP = '<img src=x onerror="window.__xss=1">';
  const base = makeBook();
  const data = unwrap(postEntry({ ...base, book: { ...base.book, name: `Masjid ${MARKUP}` } }, {
    ...cashInput('income', 2, '2026-10-17', opCash(200_000)), publicNote: MARKUP, privateNote: MARKUP,
  }));
  const path = testInfo.outputPath('markup.json');
  await writeFile(path, unwrap(encodeBackup({ ...data, revision: 2 }, '0.0.0', '2026-10-20T00:00:00.000Z')));

  await page.goto('/');
  await previewRestore(page, path);
  await expect(page.getByLabel('Isi file cadangan')).toContainText(`Masjid ${MARKUP}`);
  await confirmRestore(page, `Masjid ${MARKUP}`);
  await expect(page.getByRole('heading', { level: 1, name: `Masjid ${MARKUP}` })).toBeVisible();
  await page.getByRole('link', { name: 'Ringkasan' }).click();
  await expect(page.getByRole('list', { name: 'Daftar catatan' })).toContainText(MARKUP);
  expect(await page.locator('img').count()).toBe(0);
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
});

test('TECH_SPEC §5: a restore invalidates the earlier verification and download request in the app', async ({ page, browser, baseURL }, testInfo) => {
  const sourceContext = await browser.newContext({ baseURL: baseURL ?? '' });
  const source = await sourceContext.newPage();
  await source.goto('/');
  await setupBook(source, 'Masjid Sumber');
  const sourceFile = await downloadBackup(source, testInfo, 'invalidasi-sumber.json');
  await sourceContext.close();

  await page.goto('/');
  await setupBook(page, 'Masjid Lama');
  const own = await downloadBackup(page, testInfo, 'invalidasi-lama.json');
  await page.getByLabel('Pilih file cadangan untuk diuji').setInputFiles(own);
  const status = page.getByTestId('backup-status');
  await expect(status).toContainText('sudah diuji pulih');

  await previewRestore(page, sourceFile);
  await confirmRestore(page, 'Masjid Sumber');
  await expect(page.getByRole('heading', { level: 1, name: 'Masjid Sumber' })).toBeVisible();
  // Without invalidation the old request/verification would show "Ada perubahan sejak cadangan terakhir".
  await expect(status).toHaveText('Cadangan belum pernah diuji pulih di perangkat ini.');
});
