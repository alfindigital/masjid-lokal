import { readFile } from 'node:fs/promises';
import type { Page, TestInfo } from '@playwright/test';
import { expect, openEntryForm, totalBalance } from './app';

// Shared steps of the T06 backup/restore/snapshot specs. They drive the UI
// only (no storage access); failure injection stays in each spec's
// addInitScript.

/** Fills the setup form on the current page (PWA after goto, or the portable file). */
export async function setupBook(page: Page, name: string, opening = '1.000.000'): Promise<void> {
  await page.getByLabel('Nama masjid').fill(name);
  await page.getByLabel('Tanggal mulai').fill('2026-10-01');
  await page.getByLabel('Saldo awal').fill(opening);
  await page.getByRole('button', { name: 'Buat buku' }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

export async function recordIncome(page: Page, date: string, amount: string, notes: { publicNote?: string; privateNote?: string } = {}): Promise<void> {
  await openEntryForm(page, 'Uang masuk');
  await page.getByLabel('Tanggal transaksi').fill(date);
  await page.getByLabel('Nominal').fill(amount);
  await page.getByLabel('Kategori').selectOption({ label: 'Donasi' });
  if (notes.publicNote !== undefined) await page.getByLabel('Keterangan publik').fill(notes.publicNote);
  if (notes.privateNote !== undefined) await page.getByLabel('Catatan internal').fill(notes.privateNote);
  await page.getByRole('button', { name: 'Simpan catatan', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Catatan tersimpan' })).toBeVisible();
}

export async function recordTransfer(page: Page, date: string, amount: string): Promise<void> {
  await openEntryForm(page, 'Pindahkan dana');
  await page.getByLabel('Tanggal transaksi').fill(date);
  await page.getByLabel('Nominal').fill(amount);
  await page.getByLabel('Akun asal').selectOption({ label: 'Kas' });
  await page.getByLabel('Akun tujuan').selectOption({ label: 'Bank' });
  await page.getByLabel('Alasan pemindahan').fill('setor kas ke bank');
  await page.getByRole('button', { name: 'Simpan catatan', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Catatan tersimpan' })).toBeVisible();
}

/** Corrects the Donasi income to `amount` (reversal + replacement). */
export async function correctIncome(page: Page, amount: string): Promise<void> {
  await page.getByRole('link', { name: 'Ringkasan' }).click();
  const income = page.getByRole('list', { name: 'Daftar catatan' }).getByRole('listitem').filter({ hasText: 'Donasi' }).first();
  await income.getByRole('button', { name: 'Koreksi' }).click();
  const dialog = page.getByRole('dialog', { name: 'Koreksi catatan' });
  await dialog.getByLabel('Alasan koreksi').fill('salah hitung');
  await dialog.getByLabel('Nominal').fill(amount);
  await dialog.getByRole('button', { name: 'Lihat pratinjau' }).click();
  await dialog.getByRole('button', { name: 'Simpan koreksi' }).click();
  await expect(dialog).toBeHidden();
}

export async function openData(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Data' }).click();
}

/** Clicks "Simpan cadangan" and saves the download under the test output; returns its path. */
export async function downloadBackup(page: Page, testInfo: TestInfo, fileName: string): Promise<string> {
  await openData(page);
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Simpan cadangan', exact: true }).click();
  const download = await downloading;
  const path = testInfo.outputPath(fileName);
  await download.saveAs(path);
  await expect(page.getByRole('status').filter({ hasText: 'Unduhan cadangan dimulai. Periksa file di folder unduhan.' })).toBeVisible();
  return path;
}

export async function readJson(path: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
}

/** Chooses a backup file in "Pulihkan dari file cadangan" and waits for the preview. */
export async function previewRestore(page: Page, path: string): Promise<void> {
  await page.getByLabel('Pilih file cadangan (JSON)').setInputFiles(path);
  await expect(page.getByRole('group', { name: 'Pratinjau pemulihan' })).toBeVisible();
}

/** From an open preview: opens the typed confirmation, types `name` and confirms. */
export async function confirmRestore(page: Page, name: string): Promise<void> {
  await page.getByRole('group', { name: 'Pratinjau pemulihan' }).getByRole('button', { name: /^(Ganti buku|Buka buku dari file)$/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Ketik nama buku untuk konfirmasi').fill(name);
  await dialog.getByRole('button', { name: 'Ya, pulihkan' }).click();
  await expect(dialog).toBeHidden();
}

export function restoredNotice(page: Page) {
  return page.getByRole('status').filter({ hasText: 'dipulihkan dari cadangan' });
}

/** Everything the ledger page shows that must survive a backup round trip (revision excluded: it is local). */
export async function ledgerState(page: Page) {
  await page.getByRole('link', { name: 'Ringkasan' }).click();
  return {
    total: await totalBalance(page).innerText(),
    accounts: await page.getByRole('list', { name: 'Saldo per akun' }).innerText(),
    funds: await page.getByRole('list', { name: 'Saldo per dana' }).innerText(),
    entries: await page.getByRole('list', { name: 'Daftar catatan' }).innerText(),
  };
}

/** The public report for 1–31 Oct 2026 (summary and lines; issue revision/time excluded). */
export async function reportState(page: Page) {
  await page.getByRole('link', { name: 'Laporan' }).click();
  const report = page.getByRole('region', { name: 'Laporan Jumat' });
  await expect(report).toBeVisible();
  await report.getByLabel('Dari tanggal').fill('2026-10-01');
  await report.getByLabel('Sampai tanggal').fill('2026-10-31');
  return {
    period: await report.getByRole('heading', { name: /^Periode:/ }).innerText(),
    summary: await report.getByLabel('Ringkasan laporan').innerText(),
    lines: await report.getByRole('list', { name: 'Rincian laporan' }).innerText(),
  };
}
