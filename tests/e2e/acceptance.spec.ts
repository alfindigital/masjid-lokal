import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { BrowserContext, Page } from '@playwright/test';
import type { BackupEnvelope, Dataset } from '../../src/domain/model';
import { summarize } from '../../src/domain/report';
import { decodeBackup, encodeBackup } from '../../src/features/backup/codec';
import { goldenBook, unwrap } from '../fixtures/book';
import { expect, openEntryForm, startPreviewServer, test, totalBalance, type PreviewHandle } from './support/app';
import {
  confirmRestore, downloadBackup, ledgerState, openData, previewRestore, recordIncome, recordTransfer, reportState, restoredNotice, setupBook,
} from './support/backup';
import { READY, UPDATE_READY, nextRelease, openReady, publish, settleUpdate, shellCaches } from './support/offline';

// T10 acceptance (docs/ACCEPTANCE_MATRIX.md golden fixture, FR-01..FR-12, A04, NFR-04/05).
// One primary journey records the golden fixture through the UI, reports, backs up,
// restores in a fresh PWA context and in the disconnected portable file, and compares
// ledger, report and exported dataset. The failure journey proves that refused files,
// an aborted IndexedDB transaction and a shell update leave the active book unchanged.
// The archive journey walks TECH_SPEC §4 carry-forward with the user's confirmations.
// Not covered here: Android, Edge, real network loss, a physical printer, real quota.

const portableUrl = pathToFileURL(resolve('dist-portable/masjid-lokal-offline.html')).href;
const HTTP_URL = /^https?:/i;
/** Saturday 24 Oct 2026 10:00 WIB: the Friday proposal is 17..23 Oct. */
const NOW = new Date('2026-10-24T03:00:00.000Z');
/** Golden report 17–23 Oct, SUMMARY_FIELDS order: opening, opening movements, adjustments, income, expense, transfer in, transfer out, closing. */
const GOLDEN_WEEK = ['Rp1.000.000', 'Rp0', 'Rp0', 'Rp200.000', 'Rp80.000', 'Rp300.000', 'Rp300.000', 'Rp1.120.000'];
const GOLDEN_CASH = ['Rp1.000.000', 'Rp0', 'Rp0', 'Rp200.000', 'Rp80.000', 'Rp0', 'Rp300.000', 'Rp820.000'];
const GOLDEN_BANK = ['Rp0', 'Rp0', 'Rp0', 'Rp0', 'Rp0', 'Rp300.000', 'Rp0', 'Rp300.000'];

async function recordExpense(page: Page, date: string, amount: string): Promise<void> {
  await openEntryForm(page, 'Uang keluar');
  await page.getByLabel('Tanggal transaksi').fill(date);
  await page.getByLabel('Nominal').fill(amount);
  await page.getByLabel('Kategori').selectOption({ label: 'Pemeliharaan' });
  await page.getByRole('button', { name: 'Simpan catatan', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Catatan tersimpan' })).toBeVisible();
}

/** FR-04: corrects the Pemeliharaan expense to `amount` (reversal + replacement). */
async function correctExpense(page: Page, amount: string): Promise<void> {
  await page.getByRole('link', { name: 'Ringkasan' }).click();
  const expense = page.getByRole('list', { name: 'Daftar catatan' }).getByRole('listitem').filter({ hasText: 'Pemeliharaan' }).first();
  await expense.getByRole('button', { name: 'Koreksi' }).click();
  const dialog = page.getByRole('dialog', { name: 'Koreksi catatan' });
  await dialog.getByLabel('Alasan koreksi').fill('salah ketik nominal');
  await dialog.getByLabel('Nominal').fill(amount);
  await dialog.getByRole('button', { name: 'Lihat pratinjau' }).click();
  await dialog.getByRole('button', { name: 'Simpan koreksi' }).click();
  await expect(dialog).toBeHidden();
}

/** The report summary values for the golden week 17–23 Oct, optionally filtered by account. */
async function weekSummary(page: Page, account: 'Kas' | 'Bank' | null = null): Promise<string[]> {
  await page.getByRole('link', { name: 'Laporan' }).click();
  const report = page.getByRole('region', { name: 'Laporan Jumat' });
  await expect(report).toBeVisible();
  await report.getByLabel('Dari tanggal').fill('2026-10-17');
  await report.getByLabel('Sampai tanggal').fill('2026-10-23');
  const select = report.getByLabel('Akun', { exact: true });
  if (account === null) await select.selectOption({ index: 0 });
  else await select.selectOption({ label: account });
  return report.getByRole('definition').allInnerTexts();
}

async function envelope(path: string): Promise<BackupEnvelope> {
  return unwrap(decodeBackup(await readFile(path, 'utf8')));
}

/** Everything a backup round trip must keep (revision and audit trail grow locally on restore). */
function content(data: Dataset) {
  return { book: data.book, funds: data.funds, accounts: data.accounts, categories: data.categories, entries: data.entries };
}

interface Log { http: string[]; errors: string[] }

async function openPortable(context: BrowserContext, log: Log): Promise<Page> {
  context.on('request', (request) => {
    if (HTTP_URL.test(request.url())) log.http.push(request.url());
  });
  await context.route(HTTP_URL, (route) => route.abort());
  await context.setOffline(true);
  const page = await context.newPage();
  page.on('pageerror', (error) => log.errors.push(error.message));
  await page.clock.setFixedTime(NOW);
  await page.goto(portableUrl);
  await expect(page.getByText('Mode portable')).toBeVisible();
  return page;
}

test('T10 primary journey: golden fixture via UI → Friday report → backup → fresh PWA and disconnected portable restore keep ledger, report and dataset', async ({ page, browser, baseURL }, testInfo) => {
  test.setTimeout(120_000);
  await page.clock.setFixedTime(NOW);

  await test.step('FR-01..FR-04: record the golden fixture through the UI', async () => {
    await page.goto('/');
    await setupBook(page, 'Masjid Acuan');
    await recordIncome(page, '2026-10-17', '200.000', { publicNote: 'Kotak Jumat', privateNote: 'RAHASIA-PENGURUS' });
    await recordExpense(page, '2026-10-18', '100.000');
    await recordTransfer(page, '2026-10-19', '300.000');
    await correctExpense(page, '80.000');
    await expect(totalBalance(page)).toHaveText('Rp1.120.000');
    const accounts = page.getByRole('list', { name: 'Saldo per akun' });
    await expect(accounts).toContainText('Rp820.000');
    await expect(accounts).toContainText('Rp300.000');
  });

  await test.step('FR-03/FR-05: Friday report 17–23 Oct reconciles; transfer is not income; correction counts 80.000', async () => {
    await page.getByRole('link', { name: 'Laporan' }).click();
    await expect(page.getByText('Usulan Laporan Jumat: Sabtu sampai Jumat.')).toBeVisible();
    await expect(page.getByLabel('Dari tanggal')).toHaveValue('2026-10-17');
    await expect(page.getByLabel('Sampai tanggal')).toHaveValue('2026-10-23');
    expect(await weekSummary(page)).toEqual(GOLDEN_WEEK);
    expect(await weekSummary(page, 'Kas')).toEqual(GOLDEN_CASH);
    expect(await weekSummary(page, 'Bank')).toEqual(GOLDEN_BANK);
    const report = page.getByRole('region', { name: 'Laporan Jumat' });
    await expect(report).not.toContainText('RAHASIA-PENGURUS');
    await expect(report).not.toContainText('setor kas ke bank');
    await expect(report).not.toContainText('salah ketik nominal');
  });

  const ledgerBefore = await ledgerState(page);
  const reportBefore = await reportState(page);
  const sourcePath = await downloadBackup(page, testInfo, 'acuan.json');
  const source = await envelope(sourcePath);

  await test.step('FR-08: the exported file is the golden book; the domain reproduces the UI report from it', () => {
    expect(source.dataset.book.name).toBe('Masjid Acuan');
    // Opening + income + expense + transfer + reversal + replacement.
    expect(source.dataset.entries).toHaveLength(6);
    expect(unwrap(summarize(source.dataset, { from: '2026-10-17', to: '2026-10-23' }))).toEqual({
      openingBalance: 1000000, openingMovements: 0, adjustments: 0, income: 200000, expense: 80000,
      transferIn: 300000, transferOut: 300000, closingBalance: 1120000,
    });
  });

  await test.step('A03: the same file read back verifies the backup', async () => {
    await page.getByLabel('Pilih file cadangan untuk diuji').setInputFiles(sourcePath);
    await expect(page.getByRole('status').filter({ hasText: 'isinya sama persis dengan buku ini' })).toBeVisible();
  });

  await test.step('FR-09: restore in a fresh PWA browser context; ledger, report and exported dataset are equal', async () => {
    const fresh = await browser.newContext({ baseURL: baseURL ?? '' });
    const other = await fresh.newPage();
    await other.clock.setFixedTime(NOW);
    await other.goto('/');
    await previewRestore(other, sourcePath);
    await confirmRestore(other, 'Masjid Acuan');
    await expect(restoredNotice(other)).toBeVisible();
    expect(await ledgerState(other)).toEqual(ledgerBefore);
    expect(await reportState(other)).toEqual(reportBefore);
    expect(await weekSummary(other)).toEqual(GOLDEN_WEEK);
    const again = await envelope(await downloadBackup(other, testInfo, 'acuan-pulih.json'));
    expect(content(again.dataset)).toEqual(content(source.dataset));
    await fresh.close();
  });

  await test.step('FR-11/NFR-04: the portable file with every http(s) request blocked restores the PWA backup identically', async () => {
    const log: Log = { http: [], errors: [] };
    const context = await browser.newContext({ acceptDownloads: true });
    const portable = await openPortable(context, log);
    await previewRestore(portable, sourcePath);
    await confirmRestore(portable, 'Masjid Acuan');
    await expect(portable.getByRole('heading', { level: 1, name: 'Masjid Acuan' })).toBeVisible();
    expect(await ledgerState(portable)).toEqual(ledgerBefore);
    expect(await reportState(portable)).toEqual(reportBefore);
    expect(await weekSummary(portable, 'Kas')).toEqual(GOLDEN_CASH);
    const portableCopy = await envelope(await downloadBackup(portable, testInfo, 'acuan-portable.json'));
    expect(content(portableCopy.dataset)).toEqual(content(source.dataset));
    await context.close();
    expect(log.http).toEqual([]);
    expect(log.errors).toEqual([]);
  });
});

test('T10 failure journey: refused files, an aborted write and a shell update leave the golden book unchanged', async ({ context }, testInfo) => {
  test.setTimeout(120_000);
  const golden = testInfo.outputPath('golden.json');
  await writeFile(golden, unwrap(encodeBackup({ ...goldenBook(), revision: 6 }, '0.0.0', '2026-10-20T00:00:00.000Z')));
  const server: PreviewHandle = await startPreviewServer();
  const serverState = { open: true };
  try {
    await context.addInitScript(() => {
      // Aborts the transaction right after a successful put request (test-only, no production flag).
      const flags = globalThis as unknown as { __abortPut?: boolean };
      const prototype = IDBObjectStore.prototype;
      const put = Reflect.get(prototype, 'put') as (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) => IDBRequest<IDBValidKey>;
      prototype.put = function patchedPut(this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
        const request = put.apply(this, args);
        if (flags.__abortPut === true) this.transaction.abort();
        return request;
      };
    });
    const page = await openReady(context, server);
    await page.clock.setFixedTime(NOW);
    await page.reload();
    await expect(page.getByText(READY, { exact: true })).toBeVisible();
    await previewRestore(page, golden);
    await confirmRestore(page, 'Masjid Contoh');
    await expect(totalBalance(page)).toHaveText('Rp1.120.000');
    const before = await ledgerState(page);
    const reportBefore = await reportState(page);
    expect(await weekSummary(page)).toEqual(GOLDEN_WEEK);

    await test.step('FR-09: newer schema, oversize and truncated files are refused without a preview', async () => {
      await openData(page);
      const input = page.getByLabel('Pilih file cadangan (JSON)');
      const alert = page.getByRole('alert');
      const newer = testInfo.outputPath('versi-baru.json');
      await writeFile(newer, JSON.stringify({ format: 'masjid-lokal', schemaVersion: 2, appVersion: '9.0.0', exportedAt: '2026-10-20T00:00:00.000Z', dataset: {} }));
      await input.setInputFiles(newer);
      await expect(alert).toContainText('format versi 2 yang belum dikenal aplikasi ini');
      const oversize = testInfo.outputPath('besar.json');
      await writeFile(oversize, ' '.repeat(20 * 1024 * 1024 + 1));
      await input.setInputFiles(oversize);
      await expect(alert).toContainText('lebih dari 20 MiB');
      const truncated = testInfo.outputPath('terpotong.json');
      const text = await readFile(golden, 'utf8');
      await writeFile(truncated, text.slice(0, Math.floor(text.length / 2)));
      await input.setInputFiles(truncated);
      await expect(alert).toContainText('bukan JSON yang utuh');
      await expect(page.getByRole('group', { name: 'Pratinjau pemulihan' })).toHaveCount(0);
      expect(await ledgerState(page)).toEqual(before);
    });

    await test.step('NFR-05: an IndexedDB transaction aborted after the put shows no success and keeps the stored book', async () => {
      await page.evaluate(() => { (globalThis as unknown as { __abortPut?: boolean }).__abortPut = true; });
      await openEntryForm(page, 'Uang masuk');
      await page.getByLabel('Tanggal transaksi').fill('2026-10-20');
      await page.getByLabel('Nominal').fill('55.000');
      await page.getByLabel('Kategori').selectOption({ label: 'Donasi' });
      await page.getByRole('button', { name: 'Simpan catatan', exact: true }).click();
      await expect(page.getByRole('alert')).toBeVisible();
      await expect(page.getByRole('status').filter({ hasText: 'Catatan tersimpan' })).toHaveCount(0);
      await expect(page.getByLabel('Nominal')).toHaveValue('55.000');
      await expect(totalBalance(page)).toHaveText('Rp1.120.000');
      await page.evaluate(() => { (globalThis as unknown as { __abortPut?: boolean }).__abortPut = false; });
      await page.getByLabel('Nominal').fill('');
      await page.reload();
      await expect(page.getByRole('heading', { level: 1, name: 'Masjid Contoh' })).toBeVisible();
      expect(await ledgerState(page)).toEqual(before);
    });

    await test.step('TECH_SPEC §3.3: updating the old shell to a new release keeps the book and the report', async () => {
      const release = await nextRelease('complete');
      publish(server, release);
      await settleUpdate(page);
      await expect(page.getByText(UPDATE_READY)).toBeVisible();
      const reloaded = page.waitForEvent('load');
      await page.getByRole('button', { name: 'Perbarui aplikasi' }).click();
      await reloaded;
      await expect(page.getByText(READY, { exact: true })).toBeVisible();
      expect(await shellCaches(page)).toEqual([release.cache]);
      expect(await ledgerState(page)).toEqual(before);
      expect(await reportState(page)).toEqual(reportBefore);
      expect(await weekSummary(page)).toEqual(GOLDEN_WEEK);
    });

    await test.step('FR-10: with the server gone the updated shell reopens the same book offline', async () => {
      await page.close();
      await server.close();
      serverState.open = false;
      await context.setOffline(true);
      const reopened = await context.newPage();
      await reopened.clock.setFixedTime(NOW);
      await reopened.goto(page.url().replace(/#.*$/, ''));
      await expect(reopened.getByRole('heading', { level: 1, name: 'Masjid Contoh' })).toBeVisible();
      expect(await ledgerState(reopened)).toEqual(before);
    });
  } finally {
    if (serverState.open) await server.close().catch(() => undefined);
  }
});

test('A04 archive journey: verified export, per-cell closing, explicit new book with carry-forward openings equal to the old closing; the old file stays restorable', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  /** Saturday 7 Nov 2026 10:00 WIB: the new book may start on 1 Nov. */
  await page.clock.setFixedTime(new Date('2026-11-07T03:00:00.000Z'));
  const golden = testInfo.outputPath('golden-arsip.json');
  await writeFile(golden, unwrap(encodeBackup({ ...goldenBook(), revision: 6 }, '0.0.0', '2026-10-20T00:00:00.000Z')));
  await page.goto('/');
  await previewRestore(page, golden);
  await confirmRestore(page, 'Masjid Contoh');

  // Closing per cell for October (the archive guide reads these from the report account filter).
  await page.getByRole('link', { name: 'Laporan' }).click();
  const report = page.getByRole('region', { name: 'Laporan Jumat' });
  await expect(report).toBeVisible();
  await report.getByLabel('Dari tanggal').fill('2026-10-01');
  await report.getByLabel('Sampai tanggal').fill('2026-10-31');
  const closing = page.getByRole('definition').last();
  await page.getByLabel('Akun', { exact: true }).selectOption({ label: 'Kas' });
  await expect(closing).toHaveText('Rp820.000');
  await page.getByLabel('Akun', { exact: true }).selectOption({ label: 'Bank' });
  await expect(closing).toHaveText('Rp300.000');
  await page.getByLabel('Akun', { exact: true }).selectOption({ index: 0 });
  await expect(closing).toHaveText('Rp1.120.000');

  // Export + read-back: "Kosongkan buku" stays closed until the archive file is verified.
  const archive = await downloadBackup(page, testInfo, 'arsip-oktober.json');
  const reset = page.getByRole('button', { name: 'Kosongkan buku ini' });
  await expect(reset).toBeDisabled();
  await page.getByLabel('Pilih file cadangan untuk diuji').setInputFiles(archive);
  await expect(reset).toBeEnabled();
  await reset.click();
  const dialog = page.getByRole('dialog', { name: 'Kosongkan buku' });
  await dialog.getByLabel('Ketik nama buku untuk konfirmasi').fill('Masjid Contoh');
  await dialog.getByRole('button', { name: 'Ya, kosongkan' }).click();

  // The user creates the new book explicitly with the carried-forward openings.
  await page.getByLabel('Nama masjid').fill('Masjid Contoh 2026-11');
  await page.getByLabel('Tanggal mulai').fill('2026-11-01');
  await page.getByLabel('Saldo awal').fill('820.000');
  await page.getByRole('button', { name: 'Buat buku' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Masjid Contoh 2026-11' })).toBeVisible();
  await openData(page);
  await page.getByLabel('Akun saldo awal').selectOption({ label: 'Bank' });
  await page.getByLabel('Jumlah saldo awal').fill('300.000');
  await page.getByRole('button', { name: 'Simpan saldo awal' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saldo awal tersimpan' })).toBeVisible();
  await expect(totalBalance(page)).toHaveText('Rp1.120.000');

  await page.getByRole('link', { name: 'Laporan' }).click();
  await expect(report).toBeVisible();
  await report.getByLabel('Dari tanggal').fill('2026-11-01');
  await report.getByLabel('Sampai tanggal').fill('2026-11-06');
  await expect(page.getByRole('definition')).toHaveText(['Rp0', 'Rp1.120.000', 'Rp0', 'Rp0', 'Rp0', 'Rp0', 'Rp0', 'Rp1.120.000']);

  // The old archive is untouched by the new book and still decodes to the October book.
  const old = await envelope(archive);
  expect(old.dataset.book.name).toBe('Masjid Contoh');
  expect(unwrap(summarize(old.dataset, { from: '2026-10-01', to: '2026-10-31' })).closingBalance).toBe(1120000);
});
