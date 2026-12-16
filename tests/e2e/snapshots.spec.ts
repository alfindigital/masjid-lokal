import { expect, test } from './support/app';
import {
  confirmRestore, downloadBackup, ledgerState, openData, previewRestore, recordIncome, setupBook,
} from './support/backup';

// A09 / USER_FLOW FLOW-09 on the PWA build: the snapshot taken before a
// restore is listed with name/time/trigger/count/balance, previews and exports
// without mutating, and restores only after the typed book name, bound to the
// active book seen when the preview opened.

test('FLOW-09: the replaced book is listed, previewed, exported and restored from the local snapshot', async ({ page, browser, baseURL }, testInfo) => {
  const sourceContext = await browser.newContext({ baseURL: baseURL ?? '' });
  const source = await sourceContext.newPage();
  await source.goto('/');
  await setupBook(source, 'Masjid Sumber', '300.000');
  const path = await downloadBackup(source, testInfo, 'sumber.json');
  await sourceContext.close();

  await page.goto('/');
  await setupBook(page, 'Masjid Lama');
  await recordIncome(page, '2026-10-17', '200.000');
  const original = await ledgerState(page);
  await openData(page);
  await previewRestore(page, path);
  await confirmRestore(page, 'Masjid Sumber');
  await expect(page.getByRole('heading', { level: 1, name: 'Masjid Sumber' })).toBeVisible();

  const list = page.getByRole('list', { name: 'Daftar snapshot' });
  const item = list.getByRole('listitem');
  await expect(item).toHaveCount(1);
  await expect(item).toContainText('Masjid Lama');
  await expect(item).toContainText('Sebelum pulihkan cadangan');
  await expect(item).toContainText('2 catatan');
  await expect(item).toContainText('Saldo Rp1.200.000');
  await expect(item).toContainText('WIB');
  await expect(page.getByText('Snapshot bukan cadangan eksternal')).toBeVisible();

  await item.getByRole('button', { name: 'Pratinjau' }).click();
  const preview = page.getByRole('group', { name: 'Pratinjau snapshot' });
  await expect(preview.getByLabel('Isi snapshot')).toContainText('Masjid Lama');
  const downloading = page.waitForEvent('download');
  await preview.getByRole('button', { name: 'Unduh snapshot sebagai file' }).click();
  expect((await downloading).suggestedFilename()).toMatch(/^snapshot-cadangan-masjid-lama-versi-2-\d{4}-\d{2}-\d{2}\.json$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Masjid Sumber' })).toBeVisible();

  await preview.getByRole('button', { name: 'Pulihkan snapshot ini' }).click();
  const dialog = page.getByRole('dialog', { name: 'Pulihkan snapshot' });
  const confirm = dialog.getByRole('button', { name: 'Ya, pulihkan snapshot' });
  await dialog.getByLabel('Ketik nama buku untuk konfirmasi').fill('Masjid Sumber');
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel('Ketik nama buku untuk konfirmasi').fill('Masjid Lama');
  await confirm.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Masjid Lama' })).toBeVisible();
  expect(await ledgerState(page)).toEqual(original);

  // The active book before this restore became a new snapshot; three newest are kept.
  await openData(page);
  await expect(page.getByRole('list', { name: 'Daftar snapshot' }).getByRole('listitem')).toHaveCount(2);
  await expect(page.getByRole('list', { name: 'Daftar snapshot' }).getByRole('listitem').first()).toContainText('Sebelum pulihkan snapshot');
  await page.reload();
  await openData(page);
  await expect(page.getByRole('list', { name: 'Daftar snapshot' }).getByRole('listitem')).toHaveCount(2);
});

test('A09: a snapshot preview made stale by a new record is refused and the active book is kept', async ({ page, browser, baseURL }, testInfo) => {
  const sourceContext = await browser.newContext({ baseURL: baseURL ?? '' });
  const source = await sourceContext.newPage();
  await source.goto('/');
  await setupBook(source, 'Masjid Sumber');
  const path = await downloadBackup(source, testInfo, 'sumber-basi.json');
  await sourceContext.close();

  await page.goto('/');
  await setupBook(page, 'Masjid Lama');
  await openData(page);
  await previewRestore(page, path);
  await confirmRestore(page, 'Masjid Sumber');
  await page.getByRole('list', { name: 'Daftar snapshot' }).getByRole('listitem').getByRole('button', { name: 'Pratinjau' }).click();

  const otherTab = await page.context().newPage();
  await otherTab.goto('/');
  await recordIncome(otherTab, '2026-10-17', '1.000');
  await otherTab.close();

  // The operator switches back to the first tab (a hidden tab gets no animation frames in headless Chrome).
  await page.bringToFront();
  await page.getByRole('group', { name: 'Pratinjau snapshot' }).getByRole('button', { name: 'Pulihkan snapshot ini' }).click();
  const dialog = page.getByRole('dialog', { name: 'Pulihkan snapshot' });
  await dialog.getByLabel('Ketik nama buku untuk konfirmasi').fill('Masjid Lama');
  await dialog.getByRole('button', { name: 'Ya, pulihkan snapshot' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Snapshot tidak dipulihkan' })).toBeVisible();
  await page.getByRole('button', { name: 'Muat ulang buku' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Masjid Sumber' })).toBeVisible();
  await expect(page.getByTestId('total-balance')).toHaveText('Rp1.001.000');
});

test('FR-12: a failed reload after a stale snapshot restore is shown, not swallowed, and can be retried', async ({ page, context, browser, baseURL }, testInfo) => {
  await context.addInitScript(() => {
    const flags = globalThis as unknown as { __failGet?: boolean };
    const prototype = IDBObjectStore.prototype;
    const get = Reflect.get(prototype, 'get') as (this: IDBObjectStore, query: IDBValidKey | IDBKeyRange) => IDBRequest;
    prototype.get = function patchedGet(this: IDBObjectStore, query: IDBValidKey | IDBKeyRange) {
      if (flags.__failGet === true) throw new DOMException('simulated', 'UnknownError');
      return get.call(this, query);
    };
  });
  const sourceContext = await browser.newContext({ baseURL: baseURL ?? '' });
  const source = await sourceContext.newPage();
  await source.goto('/');
  await setupBook(source, 'Masjid Sumber');
  const path = await downloadBackup(source, testInfo, 'sumber-reload.json');
  await sourceContext.close();

  await page.goto('/');
  await setupBook(page, 'Masjid Lama');
  await openData(page);
  await previewRestore(page, path);
  await confirmRestore(page, 'Masjid Sumber');
  await page.getByRole('list', { name: 'Daftar snapshot' }).getByRole('listitem').getByRole('button', { name: 'Pratinjau' }).click();

  const otherTab = await context.newPage();
  await otherTab.goto('/');
  await recordIncome(otherTab, '2026-10-17', '1.000');
  await otherTab.close();

  await page.bringToFront();
  await page.getByRole('group', { name: 'Pratinjau snapshot' }).getByRole('button', { name: 'Pulihkan snapshot ini' }).click();
  const dialog = page.getByRole('dialog', { name: 'Pulihkan snapshot' });
  await dialog.getByLabel('Ketik nama buku untuk konfirmasi').fill('Masjid Lama');
  await dialog.getByRole('button', { name: 'Ya, pulihkan snapshot' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Snapshot tidak dipulihkan' })).toBeVisible();

  await page.evaluate(() => { (globalThis as unknown as { __failGet?: boolean }).__failGet = true; });
  const reload = page.getByRole('button', { name: 'Muat ulang buku' });
  await reload.click();
  await expect(page.getByRole('status').filter({ hasText: 'Pemulihan tidak tersimpan; buku lama tetap utuh.' })).toBeVisible();
  await expect(reload).toBeVisible();
  await expect(page.getByTestId('total-balance')).toHaveText('Rp1.000.000');

  await page.evaluate(() => { (globalThis as unknown as { __failGet?: boolean }).__failGet = false; });
  await reload.click();
  await expect(page.getByTestId('total-balance')).toHaveText('Rp1.001.000');
  await expect(reload).toHaveCount(0);
});

test('F6: the snapshot list is not re-read on an ordinary write, only after the book is replaced; Minor 6: snapshot copy', async ({ page, browser, baseURL }, testInfo) => {
  const sourceContext = await browser.newContext({ baseURL: baseURL ?? '' });
  const source = await sourceContext.newPage();
  await source.goto('/');
  await setupBook(source, 'Masjid Sumber', '300.000');
  const path = await downloadBackup(source, testInfo, 'sumber-f6.json');
  await sourceContext.close();

  // Counts every read of the snapshots store (list = getAll, preview data = get per snapshot).
  await page.addInitScript(() => {
    const counter = window as unknown as { __snapshotReads: number };
    counter.__snapshotReads = 0;
    const proto = IDBObjectStore.prototype as unknown as Record<'get' | 'getAll', (this: IDBObjectStore, ...args: unknown[]) => IDBRequest>;
    for (const method of ['get', 'getAll'] as const) {
      const original = proto[method];
      proto[method] = function (this: IDBObjectStore, ...args: unknown[]) {
        if (this.name === 'snapshots') counter.__snapshotReads += 1;
        return original.apply(this, args);
      };
    }
  });
  const reads = () => page.evaluate(() => (window as unknown as { __snapshotReads: number }).__snapshotReads);

  await page.goto('/');
  await setupBook(page, 'Masjid Lama');
  await openData(page);
  await previewRestore(page, path);
  await confirmRestore(page, 'Masjid Sumber');
  const snapshots = page.getByRole('list', { name: 'Daftar snapshot' }).getByRole('listitem');
  await expect(snapshots).toHaveCount(1);
  await expect(snapshots.first()).toContainText('Saldo Rp1.000.000');
  const afterRestore = await reads();

  // An ordinary write on the same page (new category → new revision) must not re-read the snapshots.
  await expect(page.locator('.book-header').getByText('Versi buku 2', { exact: true })).toBeVisible();
  await page.getByLabel('Nama kategori baru').fill('Infak');
  await page.getByLabel('Jenis kategori').selectOption({ label: 'Uang masuk' });
  await page.getByRole('button', { name: 'Tambah kategori' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Kategori Infak ditambahkan' })).toBeVisible();
  await expect(page.locator('.book-header').getByText('Versi buku 3', { exact: true })).toBeVisible();
  // Negative assertion: give a re-read (an effect, then an async IndexedDB call) time to happen.
  await page.evaluate(() => new Promise((done) => { setTimeout(done, 500); }));
  expect(await reads()).toBe(afterRestore);

  // Replacing the book (snapshot restore) creates a snapshot: the list is read again.
  await snapshots.first().getByRole('button', { name: 'Pratinjau' }).click();
  await page.getByRole('group', { name: 'Pratinjau snapshot' }).getByRole('button', { name: 'Pulihkan snapshot ini' }).click();
  const dialog = page.getByRole('dialog', { name: 'Pulihkan snapshot' });
  await dialog.getByLabel('Ketik nama buku untuk konfirmasi').fill('Masjid Lama');
  await dialog.getByRole('button', { name: 'Ya, pulihkan snapshot' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Masjid Lama' })).toBeVisible();
  const notice = page.getByRole('status').filter({ hasText: 'Buku "Masjid Lama" dipulihkan dari snapshot lokal' });
  await expect(notice).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'dipulihkan dari cadangan' })).toHaveCount(0);
  await openData(page);
  await expect(snapshots).toHaveCount(2);
  expect(await reads()).toBeGreaterThan(afterRestore);
});
