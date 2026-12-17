import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Page } from '@playwright/test';
import { createBook, expect, openEntryForm, recordIncome, test, totalBalance } from './support/app';

// T04: book setup, masters and ledger UI against the production PWA build
// (vite preview, fresh IndexedDB per test) and the portable file (memory).
// Each failure mode has its own test (A07). Requirement ids in test titles.

const STALE_COPY = 'Buku berubah di tab lain. Salin catatan ini, lalu muat ulang.';
const QUOTA_COPY = 'Perangkat tidak dapat menyimpan perubahan. Catatanmu masih di formulir. Coba simpan cadangan atau kosongkan ruang perangkat.';

function saved(page: Page) {
  return page.getByRole('status').filter({ hasText: 'Catatan tersimpan' });
}

function ledgerItems(page: Page) {
  return page.getByRole('list', { name: 'Daftar catatan' }).getByRole('listitem');
}

async function fillIncome(page: Page, date: string, amount: string): Promise<void> {
  await openEntryForm(page, 'Uang masuk');
  await page.getByLabel('Tanggal transaksi').fill(date);
  await page.getByLabel('Nominal').fill(amount);
  await page.getByLabel('Kategori').selectOption({ label: 'Donasi' });
}

test('operator creates a book and records an income without login', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Nama masjid').fill('Masjid Uji');
  await page.getByLabel('Tanggal mulai').fill('2026-10-01');
  await page.getByLabel('Saldo awal').fill('1.000.000');
  await page.getByRole('button', { name: 'Buat buku' }).click();
  await page.getByRole('button', { name: 'Uang masuk' }).click();
  await page.getByLabel('Tanggal transaksi').fill('2026-10-17');
  await page.getByLabel('Nominal').fill('200.000');
  await page.getByLabel('Kategori').selectOption({ label: 'Donasi' });
  await page.getByRole('button', { name: 'Simpan catatan', exact: true }).click();
  await expect(page.getByText('Rp1.200.000', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('Rp1.200.000', { exact: true })).toBeVisible();

  // FR-03 / A05: a transfer moves money between accounts without changing the total.
  await openEntryForm(page, 'Pindahkan dana');
  await page.getByLabel('Tanggal transaksi').fill('2026-10-19');
  await page.getByLabel('Nominal').fill('300.000');
  await page.getByLabel('Akun asal').selectOption({ label: 'Kas' });
  await page.getByLabel('Akun tujuan').selectOption({ label: 'Bank' });
  await page.getByLabel('Alasan pemindahan').fill('setor kas ke bank');
  await page.getByRole('button', { name: 'Simpan catatan', exact: true }).click();
  await expect(saved(page)).toBeVisible();
  await expect(totalBalance(page)).toHaveText('Rp1.200.000');
  await page.getByRole('link', { name: 'Ringkasan' }).click();
  await expect(page.getByText('Kas: Rp900.000', { exact: true })).toBeVisible();
  await expect(page.getByText('Bank: Rp300.000', { exact: true })).toBeVisible();

  // FR-04: correcting the income keeps the original visible and changes the balance once.
  const income = ledgerItems(page).filter({ hasText: 'Donasi' });
  await income.getByRole('button', { name: 'Koreksi' }).click();
  const dialog = page.getByRole('dialog', { name: 'Koreksi catatan' });
  await dialog.getByLabel('Alasan koreksi').fill('salah hitung');
  await dialog.getByLabel('Nominal').fill('150.000');
  await dialog.getByRole('button', { name: 'Lihat pratinjau' }).click();
  await dialog.getByRole('button', { name: 'Simpan koreksi' }).click();
  await expect(dialog).toBeHidden();
  await expect(totalBalance(page)).toHaveText('Rp1.150.000');
  await expect(ledgerItems(page).filter({ hasText: 'Dikoreksi' })).toHaveCount(1);
  await expect(ledgerItems(page).filter({ hasText: 'Pengganti' })).toContainText('Rp150.000');
  await page.reload();
  await expect(totalBalance(page)).toHaveText('Rp1.150.000');
});

test('FR-01: no account fields and no request leaves the origin', async ({ page, context, baseURL }) => {
  const external: string[] = [];
  await context.route(/^https?:/i, (route) => {
    if (new URL(route.request().url()).origin === baseURL) return route.continue();
    external.push(route.request().url());
    return route.abort();
  });
  await createBook(page);
  await recordIncome(page, '2026-10-17', '200.000');
  await expect(page.locator('input[type="email"], input[type="password"]')).toHaveCount(0);
  await expect(page.getByText(/login|kata sandi|password/i)).toHaveCount(0);
  expect(external).toEqual([]);
});

test('FR-01: a zero opening balance is valid', async ({ page }) => {
  await createBook(page, '0');
  await expect(totalBalance(page)).toHaveText('Rp0');
});

test('FR-01: a negative opening balance needs confirmation', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Nama masjid').fill('Masjid Uji');
  await page.getByLabel('Tanggal mulai').fill('2026-10-01');
  await page.getByLabel('Saldo awal').fill('50.000');
  await page.getByLabel('Nilai minus (di bawah nol)').check();
  await page.getByRole('button', { name: 'Buat buku' }).click();
  const confirm = page.getByRole('dialog', { name: 'Saldo awal di bawah nol?' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Ya, buat buku' }).click();
  await expect(totalBalance(page)).toHaveText('-Rp50.000');
});

test('FR-01: an invalid book form stays on the form', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Tanggal mulai').fill('2026-10-01');
  await page.getByLabel('Saldo awal').fill('1.000.000');
  await page.getByRole('button', { name: 'Buat buku' }).click();
  await expect(page.getByLabel('Nama masjid')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('alert')).toContainText('Nama masjid: Wajib diisi');
  await expect(page.getByLabel('Saldo awal')).toHaveValue('1.000.000');
  await expect(totalBalance(page)).toHaveCount(0);
});

test('FR-02: a date before the book start stays on the form without success', async ({ page }) => {
  await createBook(page);
  await fillIncome(page, '2026-09-30', '200.000');
  await page.getByRole('button', { name: 'Simpan catatan', exact: true }).click();
  await expect(page.getByLabel('Tanggal transaksi')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('alert')).toContainText('Tanggal sebelum tanggal mulai buku');
  await expect(page.getByLabel('Nominal')).toHaveValue('200.000');
  await expect(saved(page)).toHaveCount(0);
  await expect(totalBalance(page)).toHaveText('Rp1.000.000');
});

test('FR-02: an empty date stays on the form without success', async ({ page }) => {
  await createBook(page);
  await fillIncome(page, '2026-10-17', '200.000');
  await page.getByLabel('Tanggal transaksi').fill('');
  await page.getByRole('button', { name: 'Simpan catatan', exact: true }).click();
  await expect(page.getByLabel('Tanggal transaksi')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('alert')).toContainText('Tanggal wajib diisi');
  await expect(saved(page)).toHaveCount(0);
});

test('FR-02: a malformed nominal stays on the form without success', async ({ page }) => {
  await createBook(page);
  await fillIncome(page, '2026-10-17', '12,5');
  await page.getByRole('button', { name: 'Simpan catatan', exact: true }).click();
  await expect(page.getByLabel('Nominal')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('alert')).toContainText('Nominal harus berupa angka rupiah');
  await expect(page.getByLabel('Nominal')).toHaveValue('12,5');
  await expect(saved(page)).toHaveCount(0);
  await expect(totalBalance(page)).toHaveText('Rp1.000.000');
});

test('FR-02: a zero nominal stays on the form without success', async ({ page }) => {
  await createBook(page);
  await fillIncome(page, '2026-10-17', '0');
  await page.getByRole('button', { name: 'Simpan catatan', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Nominal harus lebih dari 0');
  await expect(saved(page)).toHaveCount(0);
});

test('FR-02: a double tap records one entry', async ({ page }) => {
  await createBook(page);
  await fillIncome(page, '2026-10-17', '200.000');
  await page.getByRole('button', { name: 'Simpan catatan', exact: true }).evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect(saved(page)).toBeVisible();
  await expect(totalBalance(page)).toHaveText('Rp1.200.000');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('link', { name: 'Ringkasan' }).click();
  await expect(ledgerItems(page).filter({ hasText: 'Donasi' })).toHaveCount(1);
});

test('FR-02 / FR-12: a failed save keeps the form and shows no success', async ({ page }) => {
  await page.addInitScript(() => {
    const flags = globalThis as unknown as { __failPut?: boolean };
    const prototype = IDBObjectStore.prototype;
    const put = Reflect.get(prototype, 'put') as (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) => IDBRequest<IDBValidKey>;
    prototype.put = function patchedPut(this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      if (flags.__failPut === true) throw new DOMException('simulated', 'QuotaExceededError');
      return put.apply(this, args);
    };
  });
  await createBook(page);
  await fillIncome(page, '2026-10-17', '200.000');
  await page.getByLabel('Keterangan publik').fill('Kotak Jumat');
  await page.evaluate(() => {
    (globalThis as unknown as { __failPut?: boolean }).__failPut = true;
  });
  await page.getByRole('button', { name: 'Simpan catatan', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText(QUOTA_COPY);
  await expect(saved(page)).toHaveCount(0);
  await expect(page.getByLabel('Nominal')).toHaveValue('200.000');
  await expect(page.getByLabel('Keterangan publik')).toHaveValue('Kotak Jumat');
  await expect(totalBalance(page)).toHaveText('Rp1.000.000');

  await page.evaluate(() => {
    (globalThis as unknown as { __failPut?: boolean }).__failPut = false;
  });
  await page.getByRole('button', { name: 'Simpan catatan', exact: true }).click();
  await expect(saved(page)).toBeVisible();
  await expect(totalBalance(page)).toHaveText('Rp1.200.000');
});

test('FR-12: a stale tab does not overwrite the newer book', async ({ page, context }) => {
  await createBook(page);
  const other = await context.newPage();
  await other.goto('/');
  await expect(totalBalance(other)).toHaveText('Rp1.000.000');

  // Each switch brings the tab to the front like an operator does; a hidden tab gets no animation frames in headless Chrome.
  await page.bringToFront();
  await recordIncome(page, '2026-10-17', '200.000');
  await expect(totalBalance(page)).toHaveText('Rp1.200.000');

  await other.bringToFront();
  await fillIncome(other, '2026-10-18', '50.000');
  await other.getByRole('button', { name: 'Simpan catatan', exact: true }).click();
  await expect(other.getByRole('alert')).toContainText(STALE_COPY);
  await expect(saved(other)).toHaveCount(0);
  await expect(other.getByLabel('Nominal')).toHaveValue('50.000');

  await page.bringToFront();
  await page.reload();
  await expect(totalBalance(page)).toHaveText('Rp1.200.000');

  await other.bringToFront();
  await other.getByRole('button', { name: 'Muat ulang buku' }).click();
  await expect(totalBalance(other)).toHaveText('Rp1.200.000');
  await expect(other.getByLabel('Nominal')).toHaveValue('50.000');
  await other.getByRole('button', { name: 'Simpan catatan', exact: true }).click();
  await expect(saved(other)).toBeVisible();
  await expect(totalBalance(other)).toHaveText('Rp1.250.000');
});

test('A05: a transfer without a reason is rejected at runtime', async ({ page }) => {
  await createBook(page);
  await openEntryForm(page, 'Pindahkan dana');
  await page.getByLabel('Tanggal transaksi').fill('2026-10-19');
  await page.getByLabel('Nominal').fill('300.000');
  await page.getByLabel('Akun tujuan').selectOption({ label: 'Bank' });
  await page.getByLabel('Alasan pemindahan').fill('   ');
  await page.getByRole('button', { name: 'Simpan catatan', exact: true }).click();
  await expect(page.getByLabel('Alasan pemindahan')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('alert')).toContainText('Alasan pemindahan: Alasan wajib diisi');
  await expect(saved(page)).toHaveCount(0);
});

test('A05: the transfer reason is internal, separate from the public note', async ({ page }) => {
  await createBook(page);
  await openEntryForm(page, 'Pindahkan dana');
  await expect(page.getByLabel('Alasan pemindahan')).toBeVisible();
  await expect(page.getByLabel('Keterangan publik')).toBeVisible();
  await expect(page.getByText('Alasan tidak masuk laporan publik.')).toBeVisible();
});

test('masters: an archived category is not offered for new entries but stays in history', async ({ page }) => {
  await createBook(page);
  await recordIncome(page, '2026-10-17', '200.000');
  await page.getByRole('link', { name: 'Data' }).click();
  await page.getByLabel('Nama kategori baru').fill('Infak');
  await page.getByLabel('Jenis kategori').selectOption({ label: 'Uang masuk' });
  await page.getByRole('button', { name: 'Tambah kategori' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Kategori Infak ditambahkan' })).toBeVisible();
  await page.getByRole('button', { name: 'Arsipkan kategori Donasi' }).click();
  const confirm = page.getByRole('dialog', { name: 'Arsipkan kategori Donasi?' });
  await expect(confirm.getByRole('button', { name: 'Batal' })).toBeFocused();
  await confirm.getByRole('button', { name: 'Arsipkan' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Donasi' })).toContainText('Diarsipkan');

  await openEntryForm(page, 'Uang masuk');
  const options = page.getByLabel('Kategori').locator('option');
  await expect(options).toHaveText(['Infak']);
  await page.getByRole('link', { name: 'Ringkasan' }).click();
  await expect(ledgerItems(page).filter({ hasText: 'Donasi' })).toHaveCount(1);
});

test('masters: OpeningForm switches away from a newly archived account without failing', async ({ page }) => {
  await createBook(page);
  await page.getByRole('link', { name: 'Data' }).click();
  // Default selection in OpeningForm starts on Kas; archiving Kas must fall back to Bank.
  await page.getByRole('button', { name: 'Arsipkan akun Kas' }).click();
  await page.getByRole('dialog', { name: 'Arsipkan akun Kas?' }).getByRole('button', { name: 'Arsipkan' }).click();
  await expect(page.getByRole('list', { name: 'Daftar akun' }).getByRole('listitem').filter({ hasText: 'Kas' })).toContainText('Diarsipkan');
  await page.getByLabel('Jumlah saldo awal').fill('250.000');
  await page.getByRole('button', { name: 'Simpan saldo awal' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saldo awal tersimpan' })).toBeVisible();
  await expect(totalBalance(page)).toHaveText('Rp1.250.000');
});

test('FR-04: the correction dialog previews original, reversal, replacement and reason', async ({ page }) => {
  await createBook(page);
  await recordIncome(page, '2026-10-17', '200.000');
  await page.getByRole('link', { name: 'Ringkasan' }).click();
  await ledgerItems(page).filter({ hasText: 'Donasi' }).getByRole('button', { name: 'Koreksi' }).click();
  const dialog = page.getByRole('dialog', { name: 'Koreksi catatan' });
  await dialog.getByLabel('Alasan koreksi').fill('salah hitung');
  await dialog.getByLabel('Nominal').fill('150.000');
  await dialog.getByRole('button', { name: 'Lihat pratinjau' }).click();
  const preview = dialog.getByRole('region', { name: 'Pratinjau koreksi' });
  await expect(preview.getByRole('listitem').filter({ hasText: 'Catatan asal' })).toContainText('Rp200.000');
  await expect(preview.getByRole('listitem').filter({ hasText: 'Pembalik' })).toContainText('-Rp200.000');
  await expect(preview.getByRole('listitem').filter({ hasText: 'Pengganti' })).toContainText('Rp150.000');
  await expect(preview).toContainText('salah hitung');
  await expect(totalBalance(page)).toHaveText('Rp1.200.000');
  await dialog.getByRole('button', { name: 'Batal' }).click();
  await expect(dialog).toBeHidden();
  await expect(totalBalance(page)).toHaveText('Rp1.200.000');
  await expect(ledgerItems(page).filter({ hasText: 'Dikoreksi' })).toHaveCount(0);
});

test('FR-04: a correction without a reason is not previewed', async ({ page }) => {
  await createBook(page);
  await recordIncome(page, '2026-10-17', '200.000');
  await page.getByRole('link', { name: 'Ringkasan' }).click();
  await ledgerItems(page).filter({ hasText: 'Donasi' }).getByRole('button', { name: 'Koreksi' }).click();
  const dialog = page.getByRole('dialog', { name: 'Koreksi catatan' });
  await dialog.getByLabel('Nominal').fill('150.000');
  await dialog.getByRole('button', { name: 'Lihat pratinjau' }).click();
  await expect(dialog.getByLabel('Alasan koreksi')).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByRole('region', { name: 'Pratinjau koreksi' })).toHaveCount(0);
});

test('A02: the opening adjustment dialog asks for the correct value and previews the delta', async ({ page }) => {
  await createBook(page);
  await page.getByRole('link', { name: 'Ringkasan' }).click();
  await ledgerItems(page).filter({ hasText: 'Saldo awal' }).getByRole('button', { name: 'Koreksi saldo awal' }).click();
  const dialog = page.getByRole('dialog', { name: 'Koreksi saldo awal' });
  await expect(dialog.getByRole('button', { name: 'Uang masuk' })).toHaveCount(0);
  await dialog.getByLabel('Nilai saldo awal yang benar').fill('1.200.000');
  await dialog.getByLabel('Alasan koreksi').fill('Koreksi pencatatan awal');
  await dialog.getByRole('button', { name: 'Lihat pratinjau' }).click();
  const preview = dialog.getByRole('region', { name: 'Pratinjau koreksi saldo awal' });
  await expect(preview).toContainText('Saldo awal tercatat: Rp1.000.000');
  await expect(preview).toContainText('Nilai yang benar: Rp1.200.000');
  await expect(preview).toContainText('Selisih koreksi: +Rp200.000');
  await dialog.getByRole('button', { name: 'Simpan koreksi saldo awal' }).click();
  await expect(dialog).toBeHidden();
  await expect(totalBalance(page)).toHaveText('Rp1.200.000');
  await expect(ledgerItems(page).filter({ hasText: 'Koreksi saldo awal' }).filter({ hasText: '+Rp200.000' })).toHaveCount(1);
  await expect(ledgerItems(page).filter({ hasText: 'Uang masuk' })).toHaveCount(0);
});

test('NFR-06: keyboard only — Enter submits, Esc closes a dialog and returns focus', async ({ page }) => {
  await createBook(page);
  await openEntryForm(page, 'Uang masuk');
  await page.getByLabel('Tanggal transaksi').fill('2026-10-17');
  await page.getByLabel('Nominal').focus();
  await page.keyboard.type('200.000');
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Dana', { exact: true })).toBeFocused();
  await page.getByLabel('Nominal').focus();
  await page.keyboard.press('Enter');
  await expect(saved(page)).toBeVisible();

  await page.getByRole('link', { name: 'Ringkasan' }).focus();
  await page.keyboard.press('Enter');
  const correct = ledgerItems(page).filter({ hasText: 'Donasi' }).getByRole('button', { name: 'Koreksi' });
  await correct.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Koreksi catatan' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Alasan koreksi')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(correct).toBeFocused();
});

async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test('NFR-06: 360px wide — no horizontal scroll and 44px touch targets', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await createBook(page);
  await expectNoHorizontalScroll(page);
  await recordIncome(page, '2026-10-17', '200.000');
  await expectNoHorizontalScroll(page);
  for (const name of ['Simpan catatan']) {
    const box = await page.getByRole('button', { name, exact: true }).boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  for (const name of ['Ringkasan', 'Catat', 'Data']) {
    const box = await page.getByRole('link', { name }).boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await page.getByRole('link', { name: 'Ringkasan' }).click();
  await expectNoHorizontalScroll(page);
  await page.getByRole('link', { name: 'Data' }).click();
  await expectNoHorizontalScroll(page);
});

test('NFR-06: 200% zoom equivalent (683×384 CSS px) still records an entry', async ({ page }) => {
  await page.setViewportSize({ width: 683, height: 384 });
  await createBook(page);
  await recordIncome(page, '2026-10-17', '200.000');
  await expect(totalBalance(page)).toHaveText('Rp1.200.000');
  await expectNoHorizontalScroll(page);
});

test('portable: a book lives in the session memory only', async ({ page }) => {
  const portableUrl = pathToFileURL(resolve('dist-portable/masjid-lokal-offline.html')).href;
  await page.goto(portableUrl);
  await expect(page.getByText('Perubahan ada di sesi ini. Simpan cadangan sebelum menutup.')).toBeVisible();
  await page.getByLabel('Nama masjid').fill('Masjid Uji');
  await page.getByLabel('Tanggal mulai').fill('2026-10-01');
  await page.getByLabel('Saldo awal').fill('1.000.000');
  await page.getByRole('button', { name: 'Buat buku' }).click();
  await recordIncome(page, '2026-10-17', '200.000');
  await expect(totalBalance(page)).toHaveText('Rp1.200.000');
  await page.reload();
  await expect(page.getByLabel('Nama masjid')).toBeVisible();
  await expect(totalBalance(page)).toHaveCount(0);
});

// ---- Fix round 1 -----------------------------------------------------------

async function fillBankOpening(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Data' }).click();
  await page.getByLabel('Akun saldo awal').selectOption({ label: 'Bank' });
  await page.getByLabel('Jumlah saldo awal').fill('50.000');
  await page.getByLabel('Jumlah minus (di bawah nol)').check();
  await page.getByRole('button', { name: 'Simpan saldo awal' }).click();
}

test('PRODUCT_SPEC §1.2: a negative opening for another cell asks first; cancel saves nothing', async ({ page }) => {
  await createBook(page);
  await fillBankOpening(page);
  const confirm = page.getByRole('dialog', { name: 'Saldo awal di bawah nol?' });
  await expect(confirm).toContainText('Saldo awal Operasional / Bank akan tercatat -Rp50.000.');
  await confirm.getByRole('button', { name: 'Batal' }).click();
  await expect(confirm).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'Saldo awal tersimpan' })).toHaveCount(0);
  await expect(totalBalance(page)).toHaveText('Rp1.000.000');
  await expect(page.getByText('Versi buku 1')).toBeVisible();
});

test('PRODUCT_SPEC §1.2: a confirmed negative opening for another cell is saved', async ({ page }) => {
  await createBook(page);
  await fillBankOpening(page);
  await page.getByRole('dialog', { name: 'Saldo awal di bawah nol?' }).getByRole('button', { name: 'Ya, simpan' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saldo awal tersimpan' })).toBeVisible();
  await expect(totalBalance(page)).toHaveText('Rp950.000');
});

async function previewNegativeAdjustment(page: Page) {
  await createBook(page);
  await page.getByRole('link', { name: 'Ringkasan' }).click();
  await ledgerItems(page).filter({ hasText: 'Saldo awal' }).getByRole('button', { name: 'Koreksi saldo awal' }).click();
  const dialog = page.getByRole('dialog', { name: 'Koreksi saldo awal' });
  await dialog.getByLabel('Nilai saldo awal yang benar').fill('50.000');
  await dialog.getByLabel('Nilai minus (di bawah nol)').check();
  await dialog.getByLabel('Alasan koreksi').fill('Kas ternyata minus');
  await dialog.getByRole('button', { name: 'Lihat pratinjau' }).click();
  await dialog.getByRole('button', { name: 'Simpan koreksi saldo awal' }).click();
  return dialog;
}

test('TECH_SPEC §2.4: a negative corrected opening asks first; cancel saves nothing', async ({ page }) => {
  const dialog = await previewNegativeAdjustment(page);
  const confirm = page.getByRole('dialog', { name: 'Saldo di bawah nol?' });
  await expect(confirm).toContainText('Nilai saldo awal yang benar di bawah nol (-Rp50.000).');
  await expect(confirm).toContainText('Saldo Operasional / Kas menjadi -Rp50.000.');
  await confirm.getByRole('button', { name: 'Batal' }).click();
  await expect(confirm).toBeHidden();
  await expect(dialog.getByRole('region', { name: 'Pratinjau koreksi saldo awal' })).toBeVisible();
  await expect(totalBalance(page)).toHaveText('Rp1.000.000');
});

test('TECH_SPEC §2.4: a confirmed negative corrected opening is saved', async ({ page }) => {
  const dialog = await previewNegativeAdjustment(page);
  await page.getByRole('dialog', { name: 'Saldo di bawah nol?' }).getByRole('button', { name: 'Ya, simpan' }).click();
  await expect(dialog).toBeHidden();
  await expect(totalBalance(page)).toHaveText('-Rp50.000');
});

async function staleCorrection(page: Page, other: Page) {
  // Each switch brings the tab to the front like an operator does; a hidden tab gets no animation frames in headless Chrome.
  await page.bringToFront();
  await createBook(page);
  await recordIncome(page, '2026-10-17', '200.000');
  await other.bringToFront();
  await other.goto('/#/ringkasan');
  await ledgerItems(other).filter({ hasText: 'Donasi' }).getByRole('button', { name: 'Koreksi' }).click();
  const dialog = other.getByRole('dialog', { name: 'Koreksi catatan' });
  await dialog.getByLabel('Alasan koreksi').fill('salah hitung');
  await dialog.getByLabel('Nominal').fill('150.000');
  await dialog.getByRole('button', { name: 'Lihat pratinjau' }).click();
  await page.bringToFront();
  await recordIncome(page, '2026-10-18', '50.000');
  await other.bringToFront();
  await dialog.getByRole('button', { name: 'Simpan koreksi' }).click();
  await expect(dialog.getByRole('alert')).toContainText(STALE_COPY);
  return dialog;
}

test('FR-04 / §5.1: a stale correction preview is rebuilt after reload, then saved once', async ({ page, context }) => {
  const other = await context.newPage();
  const dialog = await staleCorrection(page, other);
  await expect(totalBalance(other)).toHaveText('Rp1.200.000');
  await dialog.getByRole('button', { name: 'Muat ulang buku' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Buku dimuat ulang. Periksa isian, lalu buat pratinjau lagi.');
  await expect(dialog.getByRole('region', { name: 'Pratinjau koreksi' })).toHaveCount(0);
  await expect(totalBalance(other)).toHaveText('Rp1.250.000');
  await expect(dialog.getByLabel('Alasan koreksi')).toHaveValue('salah hitung');
  await dialog.getByRole('button', { name: 'Lihat pratinjau' }).click();
  await dialog.getByRole('button', { name: 'Simpan koreksi' }).click();
  await expect(dialog).toBeHidden();
  await expect(totalBalance(other)).toHaveText('Rp1.200.000');
  await page.bringToFront();
  await page.reload();
  await expect(totalBalance(page)).toHaveText('Rp1.200.000');
});

test('FR-12: a failed reload inside the correction dialog is shown, not swallowed', async ({ page, context }) => {
  await context.addInitScript(() => {
    const flags = globalThis as unknown as { __failGet?: boolean };
    const prototype = IDBObjectStore.prototype;
    const get = Reflect.get(prototype, 'get') as (this: IDBObjectStore, query: IDBValidKey | IDBKeyRange) => IDBRequest;
    prototype.get = function patchedGet(this: IDBObjectStore, query: IDBValidKey | IDBKeyRange) {
      if (flags.__failGet === true) throw new DOMException('simulated', 'UnknownError');
      return get.call(this, query);
    };
  });
  const other = await context.newPage();
  const dialog = await staleCorrection(page, other);
  await other.evaluate(() => {
    (globalThis as unknown as { __failGet?: boolean }).__failGet = true;
  });
  await dialog.getByRole('button', { name: 'Muat ulang buku' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Perubahan belum tersimpan di perangkat.');
  await expect(dialog.getByRole('alert')).not.toContainText(STALE_COPY);
  await expect(dialog.getByRole('region', { name: 'Pratinjau koreksi' })).toBeVisible();
});
