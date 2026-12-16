import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { encodeBackup } from '../../src/features/backup/codec';
import { makeBook, unwrap } from '../fixtures/book';
import {
  confirmRestore, downloadBackup, ledgerState, openData, previewRestore, recordIncome,
} from './support/backup';

// FR-11 / A03 / USER_FLOW FLOW-06 on the portable file (file://, memory
// session, no network): open a backup → edit → download → reopen → restore.
// The dirty banner stays after a download request and only clears after the
// same file is read back; a new edit makes it dirty again. This replaces the
// T01 throwaway file probe with the real codec. Real Android and a manual
// clean-profile drill are not covered here.

const portableUrl = pathToFileURL(resolve('dist-portable/masjid-lokal-offline.html')).href;
const HTTP_URL = /^https?:/i;
const DIRTY = 'Perubahan ada di sesi ini. Simpan cadangan sebelum menutup.';
const CLEAN = 'Sesi ini sama dengan file cadangan yang sudah diuji. Simpan cadangan lagi setelah ada perubahan.';

interface Log { http: string[]; errors: string[] }

async function openPortable(context: BrowserContext, log: Log): Promise<Page> {
  context.on('request', (request) => {
    if (HTTP_URL.test(request.url())) log.http.push(request.url());
  });
  await context.route(HTTP_URL, (route) => route.abort());
  await context.setOffline(true);
  const page = await context.newPage();
  page.on('pageerror', (error) => log.errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') log.errors.push(message.text());
  });
  await page.goto(portableUrl);
  await expect(page.getByText('Mode portable')).toBeVisible();
  return page;
}

test('portable: open backup, edit, download, verify by read-back, reopen and restore the saved file', async ({ browser }, testInfo) => {
  const initial = testInfo.outputPath('awal.json');
  await writeFile(initial, unwrap(encodeBackup({ ...makeBook(), revision: 3 }, '0.0.0', '2026-10-20T00:00:00.000Z')));

  const log: Log = { http: [], errors: [] };
  const firstContext = await browser.newContext({ acceptDownloads: true });
  const first = await openPortable(firstContext, log);
  const banner = first.getByTestId('portable-banner');
  await expect(banner).toHaveText(DIRTY);

  await previewRestore(first, initial);
  await expect(first.getByText('Di mode portable, buku dan snapshot hanya ada selama sesi ini')).toBeVisible();
  await confirmRestore(first, 'Masjid Contoh');
  await expect(first.getByRole('heading', { level: 1, name: 'Masjid Contoh' })).toBeVisible();
  await expect(banner).toHaveText(DIRTY);

  await recordIncome(first, '2026-10-17', '200.000', { publicNote: 'Kotak Jumat' });
  const saved = await downloadBackup(first, testInfo, 'sesi-1.json');
  // A download request alone never clears the banner (A03).
  await expect(banner).toHaveText(DIRTY);
  await expect(first.getByText('Mode portable: snapshot hanya ada selama sesi ini dan hilang saat file ditutup.')).toBeVisible();

  await first.getByLabel('Pilih file cadangan untuk diuji').setInputFiles(saved);
  await expect(first.getByRole('status').filter({ hasText: 'isinya sama persis dengan buku ini' })).toBeVisible();
  await expect(banner).toHaveText(CLEAN);

  await recordIncome(first, '2026-10-18', '50.000');
  await expect(banner).toHaveText(DIRTY);
  // An older valid file does not verify the newer session.
  await openData(first);
  await first.getByLabel('Pilih file cadangan untuk diuji').setInputFiles(saved);
  await expect(first.getByRole('status').filter({ hasText: 'bukan versi terbaru' })).toBeVisible();
  await expect(banner).toHaveText(DIRTY);

  const latest = await downloadBackup(first, testInfo, 'sesi-2.json');
  await first.getByLabel('Pilih file cadangan untuk diuji').setInputFiles(latest);
  await expect(banner).toHaveText(CLEAN);
  const before = await ledgerState(first);
  await firstContext.close();

  const secondContext = await browser.newContext();
  const second = await openPortable(secondContext, log);
  await expect(second.getByRole('heading', { name: 'Masjid Lokal' })).toBeVisible();
  await previewRestore(second, latest);
  await confirmRestore(second, 'Masjid Contoh');
  await expect(second.getByRole('heading', { level: 1, name: 'Masjid Contoh' })).toBeVisible();
  expect(await ledgerState(second)).toEqual(before);
  // The restored session is a new revision with a restore audit event: it needs its own file save.
  await expect(second.getByTestId('portable-banner')).toHaveText(DIRTY);
  await secondContext.close();

  expect(log.http).toEqual([]);
  expect(log.errors).toEqual([]);
});
