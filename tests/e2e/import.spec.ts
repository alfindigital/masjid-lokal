import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Page } from '@playwright/test';
import { expect, test, totalBalance } from './support/app';
import { ledgerState, openData, setupBook } from './support/backup';

// T07 on the PWA build (vite preview of dist) and the portable file: FR-07 /
// USER_FLOW FLOW-05. Upload CSV → mapping (keyboard operable) → preview →
// confirm → ledger updated; the same file again is refused; similar rows need
// an explicit confirmation; a bad row or a spreadsheet file writes nothing.
// Every test starts in a fresh browser context (empty IndexedDB).

const BOM = String.fromCharCode(0xfeff);
/** Excel-Indonesia style: BOM, `;`, CRLF, Indonesian headers, a quoted note with a newline and a `;`. */
const KAS_LAMA = `${BOM}Tanggal;Jenis;Nominal;Dana;Akun;Kategori;Keterangan\r\n`
  + '2026-10-17;pemasukan;200.000;Operasional;Kas;Donasi;"Kotak Jumat\r\npekan 3; masjid"\r\n'
  + '2026-10-18;pengeluaran;50000;Operasional;Bank;Pemeliharaan;=SUM(A1:A9)\r\n';

function csvFile(name: string, content: string) {
  return { name, mimeType: 'text/csv', buffer: Buffer.from(content, 'utf8') };
}

async function chooseCsv(page: Page, file: ReturnType<typeof csvFile>): Promise<void> {
  await page.getByLabel('Pilih file CSV').setInputFiles(file);
}

function importPreview(page: Page) {
  return page.getByRole('group', { name: 'Pratinjau impor' });
}

async function previewAndImport(page: Page, count: number): Promise<void> {
  await page.getByRole('button', { name: 'Lihat pratinjau impor' }).click();
  await expect(importPreview(page)).toBeVisible();
  await importPreview(page).getByRole('button', { name: `Impor ${String(count)} transaksi` }).click();
  await expect(page.getByRole('status').filter({ hasText: 'transaksi dari' })).toBeVisible();
}

test('FLOW-05: CSV upload → mapping → preview → confirm updates the ledger; the same file again is refused', async ({ page }) => {
  await page.goto('/');
  await setupBook(page, 'Masjid Impor');
  await openData(page);
  await chooseCsv(page, csvFile('kas-lama.csv', KAS_LAMA));
  await expect(page.getByLabel('Pemisah kolom')).toHaveValue(';');
  await expect(page.getByLabel('Kolom nominal')).toHaveValue('Nominal');
  await expect(page.getByLabel('Akun untuk "Bank"')).toHaveValue(/.+/);

  await page.getByRole('button', { name: 'Lihat pratinjau impor' }).click();
  const preview = importPreview(page);
  await expect(preview.getByLabel('Ringkasan impor')).toContainText('Transaksi yang akan ditambahkan2');
  await expect(preview.getByLabel('Ringkasan impor')).toContainText('Rp200.000');
  await expect(preview.getByLabel('Ringkasan impor')).toContainText('Rp50.000');
  const rows = preview.getByRole('list', { name: 'Baris yang akan diimpor' });
  await expect(rows).toContainText('Baris 2 · 17 Okt 2026 · Pemasukan');
  await expect(rows).toContainText('Kotak Jumat');
  // Formula-looking text is shown as plain text, exactly as in the file.
  await expect(rows).toContainText('=SUM(A1:A9)');
  await expect(totalBalance(page)).toHaveText('Rp1.000.000');

  await preview.getByRole('button', { name: 'Impor 2 transaksi' }).click();
  await expect(page.getByRole('status').filter({ hasText: '2 transaksi dari "kas-lama.csv" diimpor' })).toBeVisible();
  await expect(totalBalance(page)).toHaveText('Rp1.150.000');
  await expect(page.getByRole('heading', { name: 'Riwayat cadangan lokal' })).toBeVisible();
  await expect(page.getByText('Sebelum impor CSV')).toBeVisible();

  const ledger = await ledgerState(page);
  expect(ledger.entries).toContain('Kotak Jumat');
  expect(ledger.entries).toContain('=SUM(A1:A9)');
  await page.reload();
  expect(await ledgerState(page)).toEqual(ledger);

  await openData(page);
  await chooseCsv(page, csvFile('kas-lama-lagi.csv', KAS_LAMA));
  await page.getByRole('button', { name: 'Lihat pratinjau impor' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'sudah pernah diimpor' })).toBeVisible();
  await expect(importPreview(page)).toHaveCount(0);
  await expect(totalBalance(page)).toHaveText('Rp1.150.000');
});

test('FLOW-05: the mapping and confirmation are keyboard operable', async ({ page }) => {
  await page.goto('/');
  await setupBook(page, 'Masjid Keyboard');
  await openData(page);
  await chooseCsv(page, csvFile('uang.csv', 'tanggal,jenis,uang,dana,akun,kategori\n2026-10-20,income,75.000,Operasional,Kas,Donasi\n'));
  await expect(page.getByLabel('Pemisah kolom')).toHaveValue(',');
  const amount = page.getByLabel('Kolom nominal');
  await expect(amount).toHaveValue('');

  await amount.focus();
  await page.keyboard.type('uang');
  await expect(amount).toHaveValue('uang');
  await page.keyboard.press('Tab');
  // Tab moves through the remaining mapping selects to the preview button.
  const previewButton = page.getByRole('button', { name: 'Lihat pratinjau impor' });
  for (let step = 0; step < 12 && !(await previewButton.evaluate((element) => element === document.activeElement)); step += 1) {
    await page.keyboard.press('Tab');
  }
  await expect(previewButton).toBeFocused();
  await page.keyboard.press('Enter');
  const importButton = importPreview(page).getByRole('button', { name: 'Impor 1 transaksi' });
  await importButton.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: '1 transaksi dari "uang.csv" diimpor' })).toBeVisible();
  await expect(totalBalance(page)).toHaveText('Rp1.075.000');
});

test('FLOW-05: similar rows from a different file need an explicit confirmation', async ({ page }) => {
  await page.goto('/');
  await setupBook(page, 'Masjid Mirip');
  await openData(page);
  await chooseCsv(page, csvFile('pekan-1.csv', 'date;kind;amount;fund;account;category\n2026-10-17;income;100.000;Operasional;Kas;Donasi\n'));
  await previewAndImport(page, 1);

  await chooseCsv(page, csvFile('pekan-1-revisi.csv', 'date;kind;amount;fund;account;category\n2026-10-17;income;100.000;Operasional;Kas;Donasi\n2026-10-18;income;5.000;Operasional;Kas;Donasi\n'));
  await page.getByRole('button', { name: 'Lihat pratinjau impor' }).click();
  const preview = importPreview(page);
  await expect(preview.getByRole('list', { name: 'Peringatan impor' })).toContainText('Baris 2 mirip catatan yang sudah ada');
  const importButton = preview.getByRole('button', { name: 'Impor 2 transaksi' });
  await expect(importButton).toBeDisabled();
  await preview.getByLabel('Saya sudah memeriksa peringatan di atas dan tetap ingin mengimpor').check();
  await importButton.click();
  await expect(page.getByRole('status').filter({ hasText: '2 transaksi dari "pekan-1-revisi.csv" diimpor' })).toBeVisible();
  await expect(totalBalance(page)).toHaveText('Rp1.205.000');
});

test('FLOW-05: one invalid row refuses the whole file with its row number; XLSX gets CSV advice; nothing is written', async ({ page }) => {
  await page.goto('/');
  await setupBook(page, 'Masjid Tolak');
  await openData(page);
  await chooseCsv(page, csvFile('salah.csv', 'date;kind;amount;fund;account;category\n2026-10-17;income;100.000;Operasional;Kas;Donasi\n2026-10-18;transfer;1e9;Operasional;Kas;Donasi\n'));
  await page.getByRole('button', { name: 'Lihat pratinjau impor' }).click();
  const problems = page.getByRole('list', { name: 'Masalah per baris' });
  await expect(problems).toContainText('Baris 3');
  await expect(problems).not.toContainText('Baris 2:');
  await expect(importPreview(page)).toHaveCount(0);

  await page.getByLabel('Pilih file CSV').setInputFiles({
    name: 'kas.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]),
  });
  await expect(page.getByRole('alert').filter({ hasText: 'CSV UTF-8' })).toBeVisible();
  await expect(totalBalance(page)).toHaveText('Rp1.000.000');
});

test('portable file:// import works offline in the memory session', async ({ browser }) => {
  const http: string[] = [];
  const errors: string[] = [];
  const context = await browser.newContext();
  context.on('request', (request) => {
    if (/^https?:/i.test(request.url())) http.push(request.url());
  });
  await context.setOffline(true);
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(pathToFileURL(resolve('dist-portable/masjid-lokal-offline.html')).href);
  await expect(page.getByText('Mode portable')).toBeVisible();
  await setupBook(page, 'Masjid Portable');
  await openData(page);
  await chooseCsv(page, csvFile('kas-lama.csv', KAS_LAMA));
  await page.getByRole('button', { name: 'Lihat pratinjau impor' }).click();
  await expect(importPreview(page).getByText('Di mode portable, buku dan snapshot hanya ada selama sesi ini.')).toBeVisible();
  await importPreview(page).getByRole('button', { name: 'Impor 2 transaksi' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'simpan cadangan file sebelum menutup' })).toBeVisible();
  await expect(totalBalance(page)).toHaveText('Rp1.150.000');
  await context.close();
  expect(http).toEqual([]);
  expect(errors).toEqual([]);
});

test('NFR-06: at 360px the mapping, preview and warnings fit without horizontal scroll', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/');
  await setupBook(page, 'Masjid Sempit');
  await openData(page);
  const longNote = `Keterangan${'x'.repeat(80)}`;
  const longColumn = `KolomKeteranganYangSangatPanjang${'y'.repeat(40)}`;
  await chooseCsv(page, csvFile('sempit.csv', `date;kind;amount;fund;account;category;${longColumn}\n2026-10-17;income;100.000;Operasional;Kas;Donasi;${longNote}\n2026-10-17;income;100.000;Operasional;Kas;Donasi;${longNote}\n`));
  await page.getByLabel('Kolom keterangan publik').selectOption(longColumn);
  await page.getByRole('button', { name: 'Lihat pratinjau impor' }).click();
  await expect(importPreview(page).getByRole('list', { name: 'Peringatan impor' })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
