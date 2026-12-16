import type { Page } from '@playwright/test';
import { createBook, expect, openEntryForm, test } from './support/app';
import { downloadBackup, openData, previewRestore, setupBook } from './support/backup';

// Minor 3 (final fix wave): the busy label ("Menyimpan…", "Memulihkan…") must reach
// the screen before the heavy synchronous work (domain validation, decode) and the
// storage transaction start. Evidence: an animation frame runs while the label is
// in the DOM before the first IndexedDB transaction of that action is created.
// Without a yield, the click handler, the domain work and the transaction all run
// in one task (microtasks only), so no frame can happen in between.

async function instrument(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const state = { armed: false, label: '', transactionAt: -1, labelFrameBeforeTransaction: false };
    (window as unknown as { __busyPaint: typeof state }).__busyPaint = state;
    const shown = () => Array.from(document.querySelectorAll('button')).some((button) => button.textContent.trim() === state.label);
    const frame = () => {
      if (state.armed && state.transactionAt < 0 && shown()) state.labelFrameBeforeTransaction = true;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    const prototype = IDBDatabase.prototype;
    const original = Reflect.get(prototype, 'transaction') as (this: IDBDatabase, ...args: Parameters<IDBDatabase['transaction']>) => IDBTransaction;
    prototype.transaction = function patchedTransaction(this: IDBDatabase, ...args: Parameters<IDBDatabase['transaction']>) {
      const [stores, mode] = args;
      const names = typeof stores === 'string' ? [stores] : Array.from(stores);
      if (state.armed && state.transactionAt < 0 && mode === 'readwrite' && names.includes('datasets')) state.transactionAt = performance.now();
      return original.apply(this, args);
    };
  });
}

async function arm(page: Page, label: string): Promise<void> {
  await page.evaluate((text) => {
    const state = (window as unknown as { __busyPaint: { armed: boolean; label: string; transactionAt: number; labelFrameBeforeTransaction: boolean } }).__busyPaint;
    Object.assign(state, { armed: true, label: text, transactionAt: -1, labelFrameBeforeTransaction: false });
  }, label);
}

async function outcome(page: Page) {
  return page.evaluate(() => {
    const state = (window as unknown as { __busyPaint: { transactionAt: number; labelFrameBeforeTransaction: boolean } }).__busyPaint;
    return { transactionStarted: state.transactionAt >= 0, labelFrameBeforeTransaction: state.labelFrameBeforeTransaction };
  });
}

test('Minor 3: "Menyimpan…" is on screen for a frame before the save transaction starts', async ({ page }) => {
  await instrument(page);
  await createBook(page);
  await openEntryForm(page, 'Uang masuk');
  await page.getByLabel('Tanggal transaksi').fill('2026-10-17');
  await page.getByLabel('Nominal').fill('5.000');
  await page.getByLabel('Kategori').selectOption({ label: 'Donasi' });
  await arm(page, 'Menyimpan…');
  await page.getByRole('button', { name: 'Simpan catatan', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Catatan tersimpan' })).toBeVisible();
  expect(await outcome(page)).toEqual({ transactionStarted: true, labelFrameBeforeTransaction: true });
});

test('Minor 3: "Memulihkan…" is on screen for a frame before the restore transaction starts', async ({ page, browser, baseURL }, testInfo) => {
  const sourceContext = await browser.newContext({ baseURL: baseURL ?? '' });
  const source = await sourceContext.newPage();
  await source.goto('/');
  await setupBook(source, 'Masjid Sumber');
  const path = await downloadBackup(source, testInfo, 'sumber-paint.json');
  await sourceContext.close();

  await instrument(page);
  await page.goto('/');
  await setupBook(page, 'Masjid Lama');
  await openData(page);
  await previewRestore(page, path);
  await page.getByRole('group', { name: 'Pratinjau pemulihan' }).getByRole('button', { name: 'Ganti buku' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Ketik nama buku untuk konfirmasi').fill('Masjid Sumber');
  await arm(page, 'Memulihkan…');
  await dialog.getByRole('button', { name: 'Ya, pulihkan' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Masjid Sumber' })).toBeVisible();
  expect(await outcome(page)).toEqual({ transactionStarted: true, labelFrameBeforeTransaction: true });
});
