import { writeFile } from 'node:fs/promises';
import type { Page, TestInfo } from '@playwright/test';
import { correctEntry } from '../../src/domain/commands';
import type { Dataset } from '../../src/domain/model';
import { encodeBackup } from '../../src/features/backup/codec';
import { cashInput, opCash, testUuid, unwrap } from '../fixtures/book';
import { bulkBook, bulkId } from '../fixtures/bulk';
import { expect, test } from './support/app';
import { confirmRestore, previewRestore } from './support/backup';

// F5 (final fix wave, NFR-02): Ringkasan renders the newest 100 rows and adds 100
// per "Tampilkan lebih banyak"; a correction-pair link to a row outside the window
// expands the window first, then focuses that row.

const ORIGINAL = bulkId(0);

/** 150 Rp1 incomes on 2 Oct, the oldest corrected with a replacement dated 20 Oct: 153 rows. */
function pagingBook(): Dataset {
  const corrected = unwrap(correctEntry(bulkBook(150), {
    commandId: testUuid(0x7a0), targetId: ORIGINAL, reason: 'nominal salah', reversalId: testUuid(0x7a1), at: '2026-10-21T00:00:00.000Z',
    replacement: { ...cashInput('income', 0x7a, '2026-10-20', opCash(2)), id: testUuid(0x7a2), commandId: testUuid(0x7a3), createdAt: '2026-10-21T00:00:00.000Z' },
  }));
  return { ...corrected, revision: 3 };
}

async function openPagingBook(page: Page, testInfo: TestInfo): Promise<void> {
  const path = testInfo.outputPath('paging.json');
  await writeFile(path, unwrap(encodeBackup(pagingBook(), '0.0.0', '2026-10-22T00:00:00.000Z')));
  await page.goto('/');
  await previewRestore(page, path);
  await confirmRestore(page, 'Masjid Contoh');
  await page.getByRole('link', { name: 'Ringkasan' }).click();
}

const items = (page: Page) => page.getByRole('list', { name: 'Daftar catatan' }).getByRole('listitem');

test('F5: Ringkasan shows the newest 100 rows and "Tampilkan lebih banyak" adds the rest', async ({ page }, testInfo) => {
  await openPagingBook(page, testInfo);
  await expect(items(page)).toHaveCount(100);
  await expect(items(page).first()).toContainText('Pengganti');
  await expect(page.getByText('Menampilkan 100 dari 153 catatan, terbaru dulu.')).toBeVisible();
  await page.getByRole('button', { name: 'Tampilkan lebih banyak' }).click();
  await expect(items(page)).toHaveCount(153);
  await expect(items(page).last()).toContainText('Saldo awal');
  await expect(page.getByRole('button', { name: 'Tampilkan lebih banyak' })).toHaveCount(0);
  await expect(page.getByText('Menampilkan semua 153 catatan.')).toBeVisible();
});

test('F5: a pair link to a row outside the window expands it, then focuses the row', async ({ page }, testInfo) => {
  await openPagingBook(page, testInfo);
  await expect(items(page)).toHaveCount(100);
  await expect(page.locator(`#entry-${ORIGINAL}`)).toHaveCount(0);
  await items(page).filter({ hasText: 'Pengganti' }).getByRole('button', { name: 'Lihat catatan asal' }).click();
  const original = page.locator(`#entry-${ORIGINAL}`);
  await expect(original).toBeFocused();
  await expect(original).toContainText('Dikoreksi');
  await expect(items(page)).toHaveCount(153);
  // And back: the original's link focuses its reversal, already inside the window.
  await original.getByRole('button', { name: 'Lihat pembalik' }).click();
  await expect(page.locator(`#entry-${testUuid(0x7a1)}`)).toBeFocused();
});

test('F5: changing a filter starts again from the first 100 rows', async ({ page }, testInfo) => {
  await openPagingBook(page, testInfo);
  await page.getByRole('button', { name: 'Tampilkan lebih banyak' }).click();
  await expect(items(page)).toHaveCount(153);
  await page.getByLabel('Tampilkan akun').selectOption({ label: 'Kas' });
  await expect(items(page)).toHaveCount(100);
  await expect(page.getByText('Menampilkan 100 dari 153 catatan, terbaru dulu.')).toBeVisible();
});
