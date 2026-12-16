import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Page } from '@playwright/test';
import { createBook, expect, openEntryForm, test } from './support/app';

// T05: Laporan Jumat page, copy text (and the selectable fallback), CSV
// download and print (window.print stubbed) on the PWA build, plus the
// portable file on file:// under its hash-only CSP. Requirement ids in titles.
// The browser print dialog itself and real A4 paper output are not exercised here.

const PRIVATE = 'RAHASIA-PENGURUS';
const REASON = 'setor kas ke bank';
const FORMULA = '=HYPERLINK("https://example.invalid")';
const MARKUP = '<img src=x onerror="window.__xss=1">';
/** Saturday 24 Oct 2026 10:00 WIB: the Friday proposal is 17..23 Oct. */
const NOW = new Date('2026-10-24T03:00:00.000Z');

interface Probe { prints: { text: string; bodyClass: boolean; markupNodes: number }[]; violations: string[]; xss?: number }

/** Stubs window.print (records the mounted print report) and records CSP violations. */
async function installProbe(page: Page, options: { denyClipboard: boolean }): Promise<void> {
  await page.addInitScript((deny: boolean) => {
    const probe: Probe = { prints: [], violations: [] };
    (window as unknown as { __probe: Probe }).__probe = probe;
    document.addEventListener('securitypolicyviolation', (event) => {
      probe.violations.push(`${event.effectiveDirective} ${event.blockedURI}`);
    });
    window.print = () => {
      const root = document.getElementById('print-report');
      probe.prints.push({
        text: root?.textContent ?? '',
        bodyClass: document.body.classList.contains('has-print-report'),
        markupNodes: root?.querySelectorAll('img, script').length ?? -1,
      });
    };
    if (deny) {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: () => Promise.reject(new DOMException('denied', 'NotAllowedError')) },
      });
    }
  }, options.denyClipboard);
}

async function probe(page: Page): Promise<Probe> {
  return page.evaluate(() => {
    const value = (window as unknown as { __probe: Probe; __xss?: number });
    return { ...value.__probe, ...(value.__xss === undefined ? {} : { xss: value.__xss }) };
  });
}

async function recordIncome(page: Page, date: string, amount: string, publicNote: string): Promise<void> {
  await openEntryForm(page, 'Uang masuk');
  await page.getByLabel('Tanggal transaksi').fill(date);
  await page.getByLabel('Nominal').fill(amount);
  await page.getByLabel('Kategori').selectOption({ label: 'Donasi' });
  await page.getByLabel('Keterangan publik').fill(publicNote);
  await page.getByLabel('Catatan internal').fill(PRIVATE);
  await page.getByRole('button', { name: 'Simpan catatan', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Catatan tersimpan' })).toBeVisible();
}

async function recordTransfer(page: Page): Promise<void> {
  await openEntryForm(page, 'Pindahkan dana');
  await page.getByLabel('Tanggal transaksi').fill('2026-10-19');
  await page.getByLabel('Nominal').fill('300.000');
  await page.getByLabel('Akun asal').selectOption({ label: 'Kas' });
  await page.getByLabel('Akun tujuan').selectOption({ label: 'Bank' });
  await page.getByLabel('Alasan pemindahan').fill(REASON);
  await page.getByRole('button', { name: 'Simpan catatan', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Catatan tersimpan' })).toBeVisible();
}

/** Book with opening 1.000.000, income 200.000 (17 Oct) and a Kas→Bank transfer (19 Oct). */
async function prepareBook(page: Page, publicNote = 'Kotak Jumat'): Promise<void> {
  await page.clock.setFixedTime(NOW);
  await createBook(page);
  await recordIncome(page, '2026-10-17', '200.000', publicNote);
  await recordTransfer(page);
  await page.getByRole('link', { name: 'Laporan' }).click();
  await expect(page.getByRole('heading', { name: 'Laporan Jumat' })).toBeVisible();
}

function report(page: Page) {
  return page.getByRole('region', { name: 'Laporan Jumat' });
}

test('FR-05: the report page proposes Saturday..Friday in the book time zone with reconciled totals', async ({ page }) => {
  await prepareBook(page);
  await expect(page.getByText('Usulan Laporan Jumat: Sabtu sampai Jumat.')).toBeVisible();
  await expect(page.getByLabel('Dari tanggal')).toHaveValue('2026-10-17');
  await expect(page.getByLabel('Sampai tanggal')).toHaveValue('2026-10-23');
  const summary = page.getByRole('definition');
  await expect(summary).toHaveText(['Rp1.000.000', 'Rp0', 'Rp0', 'Rp200.000', 'Rp0', 'Rp300.000', 'Rp300.000', 'Rp1.200.000']);
  await expect(report(page)).toContainText('Kotak Jumat');
  await expect(report(page)).not.toContainText(PRIVATE);
  await expect(report(page)).not.toContainText(REASON);
});

test('FR-05: the range and filters are editable and an account filter changes the totals', async ({ page }) => {
  await prepareBook(page);
  await page.getByLabel('Akun', { exact: true }).selectOption({ label: 'Bank' });
  await expect(page.getByRole('definition').last()).toHaveText('Rp300.000');
  await page.getByLabel('Dari tanggal').fill('2026-10-01');
  await expect(page.getByText('Rentang pilihan sendiri.')).toBeVisible();
  await page.getByRole('button', { name: 'Pakai usulan Jumat' }).click();
  await expect(page.getByLabel('Dari tanggal')).toHaveValue('2026-10-17');
});

test('FR-05: an inverted range shows an error and disables every export', async ({ page }) => {
  await prepareBook(page);
  await page.getByLabel('Dari tanggal').fill('2026-10-30');
  await expect(page.getByRole('alert')).toContainText('Tanggal awal harus sebelum atau sama dengan tanggal akhir.');
  for (const name of ['Salin teks', 'Unduh CSV', 'Cetak / Simpan PDF']) await expect(page.getByRole('button', { name })).toBeDisabled();
});

test('FR-06: Salin teks writes the public report to the clipboard', async ({ page, context, baseURL }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL ?? '' });
  await prepareBook(page);
  await page.getByRole('button', { name: 'Salin teks' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Teks laporan disalin.' })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('Laporan Kas Masjid Uji');
  expect(copied).toContain('Periode: 17 Okt 2026 s.d. 23 Okt 2026');
  expect(copied).toContain('Saldo akhir: Rp1.200.000');
  expect(copied).toContain('Pindah dana masuk: Rp300.000');
  expect(copied).toContain('Diterbitkan 24 Okt 2026 10.00 WIB');
  expect(copied).not.toContain(PRIVATE);
  expect(copied).not.toContain(REASON);
});

test('FR-06: a denied clipboard opens a selectable-text fallback', async ({ page }) => {
  await installProbe(page, { denyClipboard: true });
  await prepareBook(page);
  await page.getByRole('button', { name: 'Salin teks' }).click();
  const dialog = page.getByRole('dialog', { name: 'Salin teks laporan' });
  await expect(dialog).toBeVisible();
  const text = dialog.getByLabel('Teks laporan');
  await expect(text).toBeFocused();
  await expect(text).toHaveJSProperty('readOnly', true);
  const value = await text.inputValue();
  expect(value).toContain('Saldo akhir: Rp1.200.000');
  expect(value).not.toContain(PRIVATE);
  expect(await text.evaluate((area: HTMLTextAreaElement) => area.value.slice(area.selectionStart, area.selectionEnd))).toBe(value);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'disalin' })).toHaveCount(0);
});

test('FR-06 / SECURITY T05: Unduh CSV starts a UTF-8 CSV without internal text and with formulas neutralized', async ({ page }) => {
  await prepareBook(page, FORMULA);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Unduh CSV' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^laporan-kas-2026-10-17-sd-2026-10-23-dana-semua-akun-semua-versi-\d+\.csv$/);
  const content = await readFile(await download.path(), 'utf8');
  expect(content.charCodeAt(0)).toBe(0xfeff);
  expect(content.slice(1)).toMatch(/^date;kind;status;category;fund;account;amount;public_note;revision;issued_at\r\n"2026-10-17";"balance_before_period";"";"";"Semua dana";"Semua akun";1000000;"";\d+;"2026-10-24T03:00:00\.000Z"\r\n/);
  expect(content).toContain('"\'=HYPERLINK(""https://example.invalid"")"');
  expect(content).not.toContain(PRIVATE);
  expect(content).not.toContain(REASON);
  await expect(page.getByRole('status').filter({ hasText: 'Unduhan CSV dimulai. Periksa file di folder unduhan.' })).toBeVisible();
});

test('FR-06 (fix 5): the CSV delimiter defaults to semicolon and can be switched to comma; a filter names the file', async ({ page }) => {
  await prepareBook(page);
  await expect(page.getByLabel('Pemisah kolom CSV')).toHaveValue(';');
  await page.getByLabel('Pemisah kolom CSV').selectOption({ label: 'Koma' });
  await page.getByLabel('Akun', { exact: true }).selectOption({ label: 'Bank' });
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Unduh CSV' }).click()]);
  expect(download.suggestedFilename()).toMatch(/-dana-semua-akun-bank-versi-\d+\.csv$/);
  const content = await readFile(await download.path(), 'utf8');
  expect(content.slice(1)).toMatch(/^date,kind,status,category,fund,account,amount,public_note,revision,issued_at\r\n"2026-10-17","balance_before_period","","","Semua dana","Bank",0,/);
});

test('FR-06: Cetak mounts the print report and then calls the browser print', async ({ page }) => {
  await installProbe(page, { denyClipboard: false });
  await prepareBook(page, MARKUP);
  await page.getByRole('button', { name: 'Cetak / Simpan PDF' }).click();
  const result = await probe(page);
  expect(result.prints).toHaveLength(1);
  const [printed] = result.prints;
  expect(printed?.bodyClass).toBe(true);
  expect(printed?.text).toContain('Laporan Kas Masjid Uji');
  expect(printed?.text).toContain('Saldo akhirRp1.200.000');
  expect(printed?.text).toContain(MARKUP);
  expect(printed?.text).not.toContain(PRIVATE);
  expect(printed?.text).not.toContain(REASON);
  expect(printed?.markupNodes).toBe(0);
  expect(result.xss).toBeUndefined();
  expect(result.violations).toEqual([]);

  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('#print-report')).toBeVisible();
  await expect(page.locator('#root')).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  await expect(page.locator('#print-report')).toBeHidden();
});

test('FR-06: leaving the report page removes the mounted print report', async ({ page }) => {
  await installProbe(page, { denyClipboard: false });
  await prepareBook(page);
  await page.getByRole('button', { name: 'Cetak / Simpan PDF' }).click();
  await expect(page.locator('#print-report')).toHaveCount(1);
  await page.getByRole('link', { name: 'Ringkasan' }).click();
  await expect(page.locator('#print-report')).toHaveCount(0);
});

test('NFR-06: 360px wide report page has no horizontal scroll and 44px buttons', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await prepareBook(page);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  for (const name of ['Salin teks', 'Unduh CSV', 'Cetak / Simpan PDF']) {
    const box = await page.getByRole('button', { name }).boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  const link = await page.getByRole('link', { name: 'Laporan' }).boundingBox();
  expect(link?.height ?? 0).toBeGreaterThanOrEqual(44);
});

test('portable: the report renders on file:// and print/copy run without CSP violations', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  await installProbe(page, { denyClipboard: true });
  await page.clock.setFixedTime(NOW);
  await page.goto(pathToFileURL(resolve('dist-portable/masjid-lokal-offline.html')).href);
  await page.getByLabel('Nama masjid').fill('Masjid Uji');
  await page.getByLabel('Tanggal mulai').fill('2026-10-01');
  await page.getByLabel('Saldo awal').fill('1.000.000');
  await page.getByRole('button', { name: 'Buat buku' }).click();
  await recordIncome(page, '2026-10-17', '200.000', 'Kotak Jumat');
  await page.getByRole('link', { name: 'Laporan' }).click();
  await expect(page.getByRole('definition').last()).toHaveText('Rp1.200.000');

  await page.getByRole('button', { name: 'Cetak / Simpan PDF' }).click();
  await page.getByRole('button', { name: 'Salin teks' }).click();
  await expect(page.getByRole('dialog', { name: 'Salin teks laporan' })).toBeVisible();
  const result = await probe(page);
  expect(result.prints).toHaveLength(1);
  expect(result.prints[0]?.text).toContain('Saldo akhirRp1.200.000');
  expect(result.prints[0]?.text).not.toContain(PRIVATE);

  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('#print-report')).toBeVisible();
  await expect(page.locator('#root')).toBeHidden();
  expect((await probe(page)).violations).toEqual([]);
  expect(errors).toEqual([]);
});
