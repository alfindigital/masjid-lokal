import { readFileSync } from 'node:fs';
import {
  assertCleanRuntime,
  expect,
  isPngMagicHeader,
  readCopiedTexts,
  registerUserAndCreateMasjid,
  test,
} from './support/cloud-server';

function todayPartsInJakarta(): { year: string; month: string; day: string } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((item) => item.type === type)?.value ?? '';
  return { year: part('year'), month: part('month'), day: part('day') };
}

test('Wave 1 Ledger, Calculator, Suggestions, Reversal, Restricted Transfer, 409 Conflict, Reports, Poster PNG, Receipt PNG & CSV Safety (FR-03..FR-07)', async ({
  context,
  page,
  runtimeGuards,
}) => {
  await registerUserAndCreateMasjid(page, {
    userName: 'Bendahara Utama',
    email: 'kas@masjid.test',
    password: 'SandiKasMasjid1234',
    masjidName: 'Masjid An-Nur',
    slug: 'masjid-an-nur',
    city: 'Bandung',
    startDate: '2026-10-01',
  });

  // 1. Opening balance with +000 button
  await page.getByRole('button', { name: 'Catat Saldo Awal' }).click();
  await page.getByLabel('Nominal saldo awal (Rp)').fill('1000');
  await page.getByRole('button', { name: '+000' }).click();
  await expect(page.getByLabel('Nominal saldo awal (Rp)')).toHaveValue('1.000.000');
  await page.getByRole('button', { name: 'Simpan', exact: true }).click();
  await expect(page.getByTestId('total-balance')).toHaveText('Rp1.000.000');

  // 2. Quick entry using +000 & "Simpan & catat lagi"
  await page
    .getByLabel('Aksi cepat catat kas')
    .getByRole('button', { name: '+ Masuk' })
    .click();
  await page.getByLabel('Nominal (Rp)').fill('200');
  await page.getByRole('button', { name: '+000' }).click();
  await expect(page.getByLabel('Nominal (Rp)')).toHaveValue('200.000');
  await page.getByLabel('Keterangan publik (opsional)').fill('Kotak Jumat Pekan 1');
  await page.getByLabel('Nama donatur (opsional)').fill('Bapak Rahmat');
  await page
    .getByLabel('Catatan internal (tidak tampil di laporan publik)')
    .fill('RAHASIA_BENDAHARA_1');
  await page.getByRole('button', { name: 'Simpan & catat lagi' }).click();
  await expect(page.getByText('Tersimpan. Lanjut catat berikutnya.')).toBeVisible();
  await expect(page.getByTestId('total-balance')).toHaveText('Rp1.200.000');

  // 3. Inline calculator (50000*8+20000*15 = Rp700.000) & local history suggestion ("kotak")
  await page.getByRole('button', { name: 'Kalkulator' }).click();
  await page.getByLabel('Nominal (Rp)').fill('50000*8+20000*15');
  await expect(page.locator('.calc-preview-valid')).toHaveText('= Rp700.000');
  await page.getByRole('button', { name: 'Terapkan hasil perhitungan' }).click();
  await expect(page.getByLabel('Nominal (Rp)')).toHaveValue('700.000');

  await page.getByLabel('Keterangan publik (opsional)').fill('kotak');
  const suggestionBtn = page
    .getByRole('region', { name: 'Saran dari riwayat kas' })
    .getByRole('button', { name: /Kotak Jumat Pekan 1/ });
  await expect(suggestionBtn).toBeVisible();
  await suggestionBtn.click();
  await expect(page.getByLabel('Keterangan publik (opsional)')).toHaveValue('Kotak Jumat Pekan 1');
  await page.getByRole('button', { name: 'Simpan', exact: true }).click();
  await expect(page.getByTestId('total-balance')).toHaveText('Rp1.900.000');

  // 4. Add entries covering CSV formula injection prefixes (=, +, -, @) + reversal correction
  for (const [amount, note] of [
    ['10000', '=SUM(A1)'],
    ['10000', '+CMD()'],
    ['10000', '@mention'],
  ] as const) {
    await page
      .getByLabel('Aksi cepat catat kas')
      .getByRole('button', { name: '+ Masuk' })
      .click();
    await page.getByLabel('Nominal (Rp)').fill(amount);
    await page.getByLabel('Keterangan publik (opsional)').fill(note);
    await page.getByRole('button', { name: 'Simpan', exact: true }).click();
    await expect(page.getByText('Catatan kas tersimpan.')).toBeVisible();
  }

  await page
    .getByLabel('Aksi cepat catat kas')
    .getByRole('button', { name: /Keluar/ })
    .click();
  await page.getByLabel('Nominal (Rp)').fill('100000');
  await page.getByLabel('Keterangan publik (opsional)').fill('-100+200');
  await page
    .getByLabel('Catatan internal (tidak tampil di laporan publik)')
    .fill('RAHASIA_KELUAR');
  await page.getByRole('button', { name: 'Simpan', exact: true }).click();
  await expect(page.getByTestId('total-balance')).toHaveText('Rp1.830.000');

  // Reversal correction on the -100+200 expense (100.000 -> 80.000)
  const expenseRow = page.locator('li.entry-row').filter({ hasText: '-100+200' }).first();
  await expenseRow.getByRole('button', { name: 'Koreksi' }).click();
  const modal = page.getByRole('dialog', { name: 'Koreksi catatan kas' });
  await expect(modal).toBeVisible();
  await modal.getByLabel('Alasan koreksi').fill('RAHASIA_ALASAN_KOREKSI_1');
  await modal.getByLabel('Nominal pengganti (Rp)').fill('80000');
  await modal.getByRole('button', { name: 'Simpan koreksi' }).click();
  await expect(page.getByText(/Koreksi tersimpan/)).toBeVisible();
  await expect(page.getByTestId('total-balance')).toHaveText('Rp1.850.000');
  await expect(page.locator('.entry-badge', { hasText: 'Dikoreksi' })).toBeVisible();
  await expect(page.locator('.entry-badge', { hasText: 'Pengganti' })).toBeVisible();

  // 5. Fund restricted transfer with explicit confirmation dialog
  await page
    .getByLabel('Aksi cepat catat kas')
    .getByRole('button', { name: '+ Masuk' })
    .click();
  await page.getByLabel('Nominal (Rp)').fill('500000');
  await page.getByLabel('Dana').selectOption({ label: 'Pembangunan (Dana Terikat)' });
  await page.getByLabel('Keterangan publik (opsional)').fill('Infak Pembangunan');
  await page.getByRole('button', { name: 'Simpan', exact: true }).click();
  await expect(page.getByTestId('total-balance')).toHaveText('Rp2.350.000');

  await page
    .getByLabel('Aksi cepat catat kas')
    .getByRole('button', { name: /Pindah/ })
    .click();
  await page.getByLabel('Dana asal').selectOption({ label: 'Pembangunan (Dana Terikat)' });
  await page.getByLabel('Akun asal').selectOption({ label: 'Kas' });
  await page.getByLabel('Dana tujuan').selectOption({ label: 'Operasional' });
  await page.getByLabel('Akun tujuan').selectOption({ label: 'Bank' });
  await expect(page.getByText('Peringatan Dana Terikat')).toBeVisible();
  await page.getByLabel('Nominal (Rp)').fill('200000');
  await page.getByLabel('Alasan pemindahan dana').fill('RAHASIA_ALASAN_TRANSFER_TERIKAT');
  await page.getByRole('button', { name: 'Simpan', exact: true }).click();

  const restrictedDialog = page.getByRole('dialog', { name: 'Konfirmasi Transfer Dana Terikat' });
  await expect(restrictedDialog).toBeVisible();
  await restrictedDialog.getByRole('button', { name: 'Ya, lanjutkan transfer' }).click();
  await expect(page.getByTestId('total-balance')).toHaveText('Rp2.350.000');

  // 6. Multi-tab 409 STALE_REVISION conflict preserves Tab 2 form and recovers cleanly
  const page2 = await context.newPage();
  await page2.goto('/');
  await expect(page2.getByTestId('total-balance')).toHaveText('Rp2.350.000');

  await page2.bringToFront();
  await page2.getByRole('button', { name: 'Catat', exact: true }).click();
  await page2.getByLabel('Nominal (Rp)').fill('50000');
  await page2.getByLabel('Keterangan publik (opsional)').fill('Catatan Konflik Tab Dua');

  await page.bringToFront();
  await page
    .getByLabel('Aksi cepat catat kas')
    .getByRole('button', { name: '+ Masuk' })
    .click();
  await page.getByLabel('Nominal (Rp)').fill('25000');
  await page.getByLabel('Keterangan publik (opsional)').fill('Catatan Tab Satu');
  await page.getByRole('button', { name: 'Simpan', exact: true }).click();
  await expect(page.getByTestId('total-balance')).toHaveText('Rp2.375.000');

  await page2.bringToFront();
  await page2.getByRole('button', { name: 'Simpan', exact: true }).click();
  await expect(page2.getByRole('button', { name: 'Muat ulang data terbaru' })).toBeVisible();
  await expect(page2.getByLabel('Nominal (Rp)')).toHaveValue('50.000');
  await expect(page2.getByLabel('Keterangan publik (opsional)')).toHaveValue(
    'Catatan Konflik Tab Dua',
  );

  await page2.getByRole('button', { name: 'Muat ulang data terbaru' }).click();
  await expect(page2.getByTestId('total-balance')).toHaveText('Rp2.375.000');
  await expect(page2.getByLabel('Nominal (Rp)')).toHaveValue('50.000');
  await expect(page2.getByLabel('Keterangan publik (opsional)')).toHaveValue(
    'Catatan Konflik Tab Dua',
  );
  await page2.getByRole('button', { name: 'Simpan', exact: true }).click();
  await expect(page2.getByTestId('total-balance')).toHaveText('Rp2.425.000');
  await page2.close();

  // 7. Ringkasan search (Cari catatan) & filters (Dana, Akun, Kategori) + Dikoreksi badge preservation (FR-05)
  await page.bringToFront();
  await page.reload();
  await expect(page.getByTestId('total-balance')).toHaveText('Rp2.425.000');

  const filterPanel = page.getByRole('region', { name: 'Pencarian dan filter transaksi' });
  const ledgerList = page.getByRole('region', { name: 'Daftar transaksi kas' });

  // Search by text ("Cari catatan")
  await filterPanel.getByLabel('Cari catatan').fill('Infak Pembangunan');
  await expect(ledgerList.locator('li.entry-row').filter({ hasText: 'Infak Pembangunan' })).toBeVisible();
  await expect(ledgerList.locator('li.entry-row').filter({ hasText: 'Kotak Jumat Pekan 1' })).toHaveCount(0);
  await expect(ledgerList.locator('li.entry-row').filter({ hasText: 'Catatan Tab Satu' })).toHaveCount(0);
  await filterPanel.getByRole('button', { name: 'Reset' }).click();
  await expect(ledgerList.locator('li.entry-row').filter({ hasText: 'Kotak Jumat Pekan 1' }).first()).toBeVisible();

  // Filter by Dana ("Pembangunan")
  await filterPanel.getByLabel('Dana').selectOption({ label: 'Pembangunan' });
  await expect(ledgerList.locator('li.entry-row').filter({ hasText: 'Infak Pembangunan' })).toBeVisible();
  await expect(ledgerList.locator('li.entry-row').filter({ hasText: 'Catatan Tab Satu' })).toHaveCount(0);
  await filterPanel.getByRole('button', { name: 'Reset' }).click();

  // Filter by Akun ("Bank")
  await filterPanel.getByLabel('Akun').selectOption({ label: 'Bank' });
  await expect(ledgerList.locator('li.entry-row').filter({ hasText: 'Rp200.000' })).toBeVisible();
  await expect(ledgerList.locator('li.entry-row').filter({ hasText: 'Infak Pembangunan' })).toHaveCount(0);
  await expect(ledgerList.locator('li.entry-row').filter({ hasText: 'Kotak Jumat Pekan 1' })).toHaveCount(0);
  await filterPanel.getByRole('button', { name: 'Reset' }).click();

  // Filter by Kategori ("Listrik & Air") -> reversed & replacement entries stay visible and retain Dikoreksi badge
  await filterPanel.getByLabel('Kategori').selectOption({ label: 'Listrik & Air' });
  await expect(ledgerList.locator('li.entry-row').filter({ hasText: '-100+200' }).first()).toBeVisible();
  await expect(ledgerList.locator('.entry-badge', { hasText: 'Dikoreksi' })).toBeVisible();
  await expect(ledgerList.locator('li.entry-row').filter({ hasText: 'Infak Pembangunan' })).toHaveCount(0);
  await expect(ledgerList.locator('li.entry-row').filter({ hasText: 'Kotak Jumat Pekan 1' })).toHaveCount(0);
  await filterPanel.getByRole('button', { name: 'Reset' }).click();

  // 8. Reports 3 modes, WA Poster PNG, Donation Receipt PNG + Terbilang, Copy Text, CSV
  await page.getByRole('button', { name: 'Laporan', exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Laporan Kas' })).toBeVisible();

  const { year, month, day } = todayPartsInJakarta();
  const todayYmd = `${year}-${month}-${day}`;
  const firstOfMonthYmd = `${year}-${month}-01`;
  await page.getByLabel('Sampai tanggal').fill(todayYmd);
  await page.getByLabel('Dari tanggal').fill(firstOfMonthYmd);

  const reportSummary = page.getByRole('region', { name: 'Ringkasan periode laporan' });
  await expect(reportSummary).toBeVisible();
  await expect(reportSummary).toContainText('Rp2.425.000');

  // Verify zero private fields rendered on Laporan
  const reportTextDom = await page.locator('main.content').innerText();
  for (const secret of [
    'RAHASIA_BENDAHARA_1',
    'RAHASIA_KELUAR',
    'RAHASIA_ALASAN_KOREKSI_1',
    'RAHASIA_ALASAN_TRANSFER_TERIKAT',
    'Bapak Rahmat',
  ]) {
    expect(reportTextDom).not.toContain(secret);
  }

  // Mode: Per Kategori + SVG chart
  await page.getByRole('button', { name: 'Per Kategori' }).click();
  await expect(page.locator('svg.category-chart-svg')).toBeVisible();
  await expect(page.getByRole('heading', { level: 3, name: 'Kategori Uang Masuk' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 3, name: 'Kategori Uang Keluar' })).toBeVisible();

  // Mode: Bulanan
  await page.getByRole('button', { name: 'Bulanan' }).click();
  await expect(page.getByRole('button', { name: 'Bulan Ini' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Bulan Lalu' })).toBeVisible();
  await expect(reportSummary).toContainText('Rp2.425.000');

  // Back to Pekan Jumat for Poster, Copy, Receipt, CSV
  await page.getByRole('button', { name: 'Pekan Jumat' }).click();
  await expect(reportSummary).toBeVisible();

  // Salin Teks
  await page.getByRole('button', { name: 'Salin Teks' }).click();
  await expect(page.getByText('Teks laporan disalin ke papan klip.')).toBeVisible();
  const copiedList = await readCopiedTexts(page);
  const copiedReport = copiedList.at(-1) ?? '';
  expect(copiedReport).toContain('Laporan Kas Masjid An-Nur');
  expect(copiedReport).toContain('Saldo akhir: Rp2.425.000');
  expect(copiedReport).not.toContain('RAHASIA_');
  expect(copiedReport).not.toContain('Bapak Rahmat');

  // Poster WA (PNG)
  const [posterDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Poster WA (PNG)' }).click(),
  ]);
  expect(posterDownload.suggestedFilename()).toMatch(/^poster-kas-.*\.png$/);
  const posterPath = await posterDownload.path();
  expect(posterPath.length).toBeGreaterThan(0);
  const posterBytes = readFileSync(posterPath);
  expect(posterBytes.byteLength).toBeGreaterThan(1000);
  expect(isPngMagicHeader(posterBytes)).toBe(true);

  // Kuitansi Donasi (terbilang + PNG download)
  const kotakRow = page.locator('li.report-line-item').filter({ hasText: 'Rp700.000' }).first();
  await kotakRow.getByRole('button', { name: 'Kuitansi' }).click();
  const receiptModal = page.getByRole('dialog', { name: 'Kuitansi Donasi' });
  await expect(receiptModal).toBeVisible();
  await expect(receiptModal).toContainText('Rp700.000');
  await expect(receiptModal).toContainText('Tujuh ratus ribu rupiah');
  const [receiptDownload] = await Promise.all([
    page.waitForEvent('download'),
    receiptModal.getByRole('button', { name: 'Unduh PNG' }).click(),
  ]);
  expect(receiptDownload.suggestedFilename()).toMatch(/^kuitansi-.*\.png$/);
  const receiptPath = await receiptDownload.path();
  expect(receiptPath.length).toBeGreaterThan(0);
  const receiptBytes = readFileSync(receiptPath);
  expect(receiptBytes.byteLength).toBeGreaterThan(1000);
  expect(isPngMagicHeader(receiptBytes)).toBe(true);
  await receiptModal.getByRole('button', { name: 'Tutup' }).click();

  // CSV export neutralized against formula injection (=, +, -, @)
  const [csvDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'CSV (;)' }).click(),
  ]);
  const csvPath = await csvDownload.path();
  expect(csvPath.length).toBeGreaterThan(0);
  const csvContent = readFileSync(csvPath, 'utf8');
  expect(csvContent.startsWith('\uFEFFdate;kind;category;fund;account;amount;public_note;revision;issued_at\r\n')).toBe(
    true,
  );
  expect(csvContent).toContain('balance_before_period');
  expect(csvContent).toContain('"\'=SUM(A1)"');
  expect(csvContent).toContain('"\'+CMD()"');
  expect(csvContent).toContain('"\'-100+200"');
  expect(csvContent).toContain('"\'@mention"');
  expect(csvContent).not.toContain('RAHASIA_');
  expect(csvContent).not.toContain('Bapak Rahmat');

  // 9. QuickEntryPage.switchKind clears NETWORK_ERROR banner and resets commandId across kinds
  await page.getByRole('button', { name: 'Catat', exact: true }).click();
  const capturedCommandIds: string[] = [];
  let failNextEntry = true;
  const entryRoutePattern = '**/api/masjids/*/entries';
  await page.route(entryRoutePattern, async (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      const parsed = JSON.parse(req.postData() ?? '{}') as { commandId?: string };
      if (typeof parsed.commandId === 'string') {
        capturedCommandIds.push(parsed.commandId);
      }
      if (failNextEntry) {
        failNextEntry = false;
        await route.abort();
        return;
      }
    }
    await route.continue();
  });

  await page.getByLabel('Nominal (Rp)').fill('15000');
  await page.getByLabel('Keterangan publik (opsional)').fill('Gagal sinyal sementara');
  await page.getByRole('button', { name: 'Simpan', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Coba lagi' })).toBeVisible();
  await expect(page.getByText(/Belum tersimpan ke server/)).toBeVisible();

  await page.getByRole('radio', { name: 'Keluar' }).check();
  await expect(page.getByRole('button', { name: 'Coba lagi' })).toHaveCount(0);
  await expect(page.getByText(/Belum tersimpan ke server/)).toHaveCount(0);

  await page.getByLabel('Nominal (Rp)').fill('15000');
  await page.getByLabel('Keterangan publik (opsional)').fill('Pengeluaran setelah ganti jenis');
  await page.getByRole('button', { name: 'Simpan', exact: true }).click();
  await expect(page.getByTestId('total-balance')).toHaveText('Rp2.410.000');
  await page.unroute(entryRoutePattern);

  expect(capturedCommandIds).toHaveLength(2);
  expect(capturedCommandIds[1]).not.toBe(capturedCommandIds[0]);

  await assertCleanRuntime(runtimeGuards, {
    allowedHttpErrorStatuses: [409],
    expectedAbortedConsoleErrors: 1,
  });
});
