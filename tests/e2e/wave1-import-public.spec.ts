import { readFileSync } from 'node:fs';
import type { BackupEnvelope, LocalDate } from '../../src/domain/model';
import { proposeFridayRange } from '../../src/domain/report-modes';
import { goldenBook } from '../fixtures/book';
import {
  assertCleanRuntime,
  assertNoHorizontalOverflow,
  assertTouchTargetsAccessible,
  createIsolatedContext,
  expect,
  makeTestPngBuffer,
  registerUserAndCreateMasjid,
  test,
} from './support/cloud-server';

function todayYmdInJakarta(): LocalDate {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function ymdToDmy(ymd: LocalDate): string {
  const [year, month, day] = ymd.split('-');
  return `${day ?? '01'}/${month ?? '01'}/${year ?? '2026'}`;
}

test('Wave 1 Targets, CSV Import, v0.1.0 Migration, JSON Export, Logo/QRIS, Public /m/:slug & Multi-Viewport Audit (FR-08..FR-10, NFR-01..NFR-06)', async ({
  browser,
  cloudServer,
  page,
  runtimeGuards,
}) => {
  // 1. Register Ketua & create Masjid 1
  await registerUserAndCreateMasjid(page, {
    userName: 'Ketua Publik',
    email: 'ketua-publik@masjid.id',
    password: 'SandiPublik1234',
    masjidName: 'Masjid Al-Falah',
    slug: 'masjid-al-falah',
    city: 'Yogyakarta',
    address: 'Jl. Kauman No. 12',
    startDate: '2026-10-01',
  });

  const publicPeriodDate = proposeFridayRange(
    todayYmdInJakarta(),
    '2026-10-01',
    'sat_fri',
  ).period.from;

  // Record 1 income and 1 transfer inside the proposed Friday period with private fields (must NEVER leak on /m/:slug)
  await page
    .getByLabel('Aksi cepat catat kas')
    .getByRole('button', { name: '+ Masuk' })
    .click();
  await page.getByLabel('Nominal (Rp)').fill('250000');
  await page.getByLabel('Tanggal transaksi').fill(publicPeriodDate);
  await page.getByLabel('Keterangan publik (opsional)').fill('Infak Jamaah Jumat');
  await page.getByLabel('Nama donatur (opsional)').fill('NAMA_DONATUR_PRIVAT');
  await page
    .getByLabel('Catatan internal (tidak tampil di laporan publik)')
    .fill('RAHASIA_INTERNAL_PUBLIK');
  await page.getByRole('button', { name: 'Simpan', exact: true }).click();
  await expect(page.getByTestId('total-balance')).toHaveText('Rp250.000');

  await page
    .getByLabel('Aksi cepat catat kas')
    .getByRole('button', { name: /Pindah/ })
    .click();
  await page.getByLabel('Akun asal').selectOption({ label: 'Kas' });
  await page.getByLabel('Akun tujuan').selectOption({ label: 'Bank' });
  await page.getByLabel('Nominal (Rp)').fill('50000');
  await page.getByLabel('Tanggal transaksi').fill(publicPeriodDate);
  await page.getByLabel('Alasan pemindahan dana').fill('ALASAN_RAHASIA_INTERNAL');
  await page.getByRole('button', { name: 'Simpan', exact: true }).click();
  await expect(page.getByTestId('total-balance')).toHaveText('Rp250.000');

  // 2. Create active public Target Dana -> visible in Ringkasan
  await page.getByRole('button', { name: 'Masjid', exact: true }).click();
  await page
    .locator('.hub-row')
    .filter({ hasText: 'Target Dana Program' })
    .getByRole('button', { name: 'Buka' })
    .click();
  await page.getByRole('button', { name: '+ Tambah Target' }).click();
  await page.getByLabel('Judul program target').fill('Renovasi Tempat Wudhu');
  await page.getByLabel('Target nominal (Rp)').fill('10000000');
  await page.getByLabel('Tanggal mulai').fill('2026-10-01');
  await page.getByLabel('Hitung dari Dana').selectOption({ label: 'Operasional' });
  await page.getByRole('button', { name: 'Simpan Target' }).click();
  await expect(page.getByText('Target "Renovasi Tempat Wudhu" berhasil dibuat.')).toBeVisible();

  await page.getByRole('button', { name: 'Ringkasan', exact: true }).click();
  const targetMini = page.getByRole('region', { name: 'Target dana aktif' });
  await expect(targetMini).toBeVisible();
  await expect(targetMini).toContainText('Renovasi Tempat Wudhu');
  await expect(targetMini.locator('progress.target-progress')).toBeVisible();

  // 3. Import BCA CSV & reject duplicate re-import (409 DUPLICATE_IMPORT)
  await page.getByRole('button', { name: 'Masjid', exact: true }).click();
  await page
    .locator('.hub-row')
    .filter({ hasText: 'Impor & Ekspor Data' })
    .getByRole('button', { name: 'Buka' })
    .click();

  const dmyPublicPeriod = ymdToDmy(publicPeriodDate);
  const bcaCsv = [
    '\uFEFFTanggal;Keterangan;Jumlah;Saldo',
    `${dmyPublicPeriod};Transfer Infak BCA;300.000,00 CR;550.000`,
    `${dmyPublicPeriod};Bayar Air PDAM;50.000 DB;500.000`,
  ].join('\r\n');

  await page.getByLabel('Pilih file CSV').setInputFiles({
    name: 'mutasi-bca.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(bcaCsv, 'utf8'),
  });
  await page.getByRole('button', { name: 'Pratinjau Impor CSV' }).click();
  const csvPreview = page.getByRole('region', { name: 'Hasil pratinjau impor CSV' });
  await expect(csvPreview).toContainText('Siap mengimpor 2 transaksi');
  await expect(csvPreview).toContainText('Preset Bank BCA');
  await csvPreview.getByRole('button', { name: 'Simpan 2 Transaksi' }).click();
  await expect(page.getByText('Berhasil mengimpor 2 transaksi dari CSV.')).toBeVisible();
  await expect(page.getByTestId('total-balance')).toHaveText('Rp500.000');

  // Re-import duplicate -> rejected directly on preview (409 DUPLICATE_IMPORT)
  await page.getByLabel('Pilih file CSV').setInputFiles({
    name: 'mutasi-bca.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(bcaCsv, 'utf8'),
  });
  await page.getByRole('button', { name: 'Pratinjau Impor CSV' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByTestId('total-balance')).toHaveText('Rp500.000');

  // 4. Upload compressed Logo & QRIS raster PNGs in PublicSettingsPage
  await page.getByRole('button', { name: 'Kembali' }).click();
  await page.getByRole('button', { name: 'Atur', exact: true }).click();
  const logoPng = makeTestPngBuffer(96, 96, [20, 90, 69, 255]);
  const qrisPng = makeTestPngBuffer(128, 128, [28, 28, 26, 255]);

  await page.getByLabel('Unggah logo (PNG, JPEG, WebP)').setInputFiles({
    name: 'logo.png',
    mimeType: 'image/png',
    buffer: logoPng,
  });
  await expect(page.getByAltText('Pratinjau logo Masjid Al-Falah')).toBeVisible();

  await page.getByLabel('Unggah gambar QRIS (PNG, JPEG, WebP)').setInputFiles({
    name: 'qris.png',
    mimeType: 'image/png',
    buffer: qrisPng,
  });
  await expect(page.getByAltText('Pratinjau QRIS donasi masjid')).toBeVisible();
  await page.getByLabel('Keterangan / NMID QRIS (opsional)').fill('QRIS Resmi Masjid Al-Falah');
  await page.getByRole('button', { name: 'Simpan Pengaturan' }).click();
  await expect(
    page.getByText('Pengaturan profil masjid dan halaman publik berhasil disimpan.'),
  ).toBeVisible();

  // 5. Create empty Masjid 2, migrate v0.1.0 Golden Fixture JSON -> Rp1.120.000 (Kas Rp820.000, Bank Rp300.000), and export full JSON
  await page.getByRole('button', { name: '+ Buat masjid baru' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Buat Masjid Baru' })).toBeVisible();
  await page.getByLabel('Nama masjid').fill('Musala Al-Fiktif');
  await page.getByLabel('Tautan publik (slug)').fill('musala-al-fiktif');
  await page.getByLabel('Mulai pembukuan').fill('2026-10-01');
  await page.getByRole('button', { name: 'Buat masjid & mulai' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Musala Al-Fiktif' })).toBeVisible();
  await expect(page.getByTestId('total-balance')).toHaveText('Rp0');

  await page.getByRole('button', { name: 'Masjid', exact: true }).click();
  await page
    .locator('.hub-row')
    .filter({ hasText: 'Impor & Ekspor Data' })
    .getByRole('button', { name: 'Buka' })
    .click();

  const v1Envelope: BackupEnvelope = {
    format: 'masjid-lokal',
    schemaVersion: 1,
    appVersion: '0.1.0',
    exportedAt: '2026-10-23T10:00:00.000Z',
    dataset: goldenBook(),
  };

  await page.getByLabel('Pilih file cadangan JSON v0.1.0').setInputFiles({
    name: 'golden-v1.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(v1Envelope), 'utf8'),
  });
  await page.getByRole('button', { name: 'Impor Cadangan v0.1.0' }).click();
  await expect(
    page.getByText('Migrasi cadangan v0.1.0 selesai: 6 catatan berhasil dipindahkan.'),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Ringkasan', exact: true }).click();
  await expect(page.getByTestId('total-balance')).toHaveText('Rp1.120.000');
  const balanceCard = page.getByRole('region', { name: 'Saldo per akun dan dana' });
  await expect(balanceCard).toContainText('Rp820.000');
  await expect(balanceCard).toContainText('Rp300.000');

  // Full JSON export from Masjid 2
  await page.getByRole('button', { name: 'Masjid', exact: true }).click();
  await page
    .locator('.hub-row')
    .filter({ hasText: 'Impor & Ekspor Data' })
    .getByRole('button', { name: 'Buka' })
    .click();
  const [exportDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Unduh Cadangan JSON' }).click(),
  ]);
  const exportPath = await exportDownload.path();
  expect(exportPath.length).toBeGreaterThan(0);
  const exportedJson = JSON.parse(readFileSync(exportPath, 'utf8')) as {
    format: string;
    schemaVersion: number;
    masjid: { slug: string };
    entries: unknown[];
    auditEvents: unknown[];
  };
  expect(exportedJson.format).toBe('masjid-lokal-cloud');
  expect(exportedJson.schemaVersion).toBe(2);
  expect(exportedJson.masjid.slug).toBe('musala-al-fiktif');
  expect(exportedJson.entries).toHaveLength(6);
  expect(exportedJson.auditEvents.length).toBeGreaterThanOrEqual(1);

  // 6. Verify PublicMasjidPage network error -> "Coba lagi" retry recovery, then zero PII leaks on /m/masjid-al-falah
  const publicCtx = await createIsolatedContext(browser, cloudServer.origin);
  try {
    const pubPage = publicCtx.page;
    const publicApiPayloads: string[] = [];
    pubPage.on('response', (res) => {
      if (res.url().includes('/api/public/')) {
        void res
          .text()
          .then((body) => {
            publicApiPayloads.push(body);
          })
          .catch(() => undefined);
      }
    });

    await pubPage.route('**/api/public/masjid-al-falah/summary', (route) => route.abort());
    await pubPage.goto('/m/masjid-al-falah');
    const publicErrorPanel = pubPage.getByRole('region', { name: 'Gagal memuat halaman publik' });
    await expect(publicErrorPanel).toBeVisible();
    const retryButton = publicErrorPanel.getByRole('button', { name: 'Coba lagi' });
    await expect(retryButton).toBeVisible();

    await pubPage.unroute('**/api/public/masjid-al-falah/summary');
    await retryButton.click();

    await expect(pubPage.getByRole('heading', { level: 1, name: 'Masjid Al-Falah' })).toBeVisible();
    await expect(pubPage.getByText('Yogyakarta')).toBeVisible();
    await expect(pubPage.getByText('Jl. Kauman No. 12')).toBeVisible();
    await expect(pubPage.getByTestId('public-closing-balance')).toHaveText('Rp500.000');
    await expect(pubPage.getByRole('heading', { level: 2, name: 'Saldo per Dana' })).toBeVisible();
    await expect(pubPage.locator('svg.category-chart-svg')).toBeVisible();
    await expect(pubPage.getByText('Infak Jamaah Jumat')).toBeVisible();
    await expect(pubPage.getByText('Transfer Infak BCA')).toBeVisible();
    await expect(pubPage.getByText('Renovasi Tempat Wudhu')).toBeVisible();
    await expect(pubPage.locator('progress.target-progress')).toBeVisible();
    await expect(pubPage.getByText('QRIS Resmi Masjid Al-Falah')).toBeVisible();

    // Logo & QRIS images rendered cleanly
    const logoLoaded = await pubPage
      .getByAltText('Logo Masjid Al-Falah')
      .evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0);
    const qrisLoaded = await pubPage
      .getByAltText('QRIS Masjid Al-Falah')
      .evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0);
    expect(logoLoaded).toBe(true);
    expect(qrisLoaded).toBe(true);

    // No admin nav or login button on public page
    await expect(pubPage.locator('nav.nav')).toHaveCount(0);
    await expect(pubPage.getByText('Masuk pengurus')).toHaveCount(0);

    // Zero private field leaks in DOM and public network responses
    expect(publicApiPayloads.length).toBeGreaterThan(0);
    const pubDomHtml = await pubPage.content();
    const combinedNetwork = publicApiPayloads.join('\n');
    for (const forbidden of [
      'RAHASIA_INTERNAL_PUBLIK',
      'NAMA_DONATUR_PRIVAT',
      'ALASAN_RAHASIA_INTERNAL',
      'ketua-publik@masjid.id',
      'privateNote',
      'donorName',
    ]) {
      expect(pubDomHtml).not.toContain(forbidden);
      expect(combinedNetwork).not.toContain(forbidden);
    }

    // 7. Viewport & accessibility audit on public /m/:slug (360x800, 390x844, 1280x720, 683x384)
    for (const vp of [
      { width: 360, height: 800 },
      { width: 390, height: 844 },
      { width: 1280, height: 720 },
      { width: 683, height: 384 },
    ]) {
      await pubPage.setViewportSize(vp);
      const label = `/m/masjid-al-falah ${String(vp.width)}x${String(vp.height)}`;
      await assertNoHorizontalOverflow(pubPage, label);
      await assertTouchTargetsAccessible(pubPage, label);
    }

    // 8. Switch admin back to Masjid 1 and audit authenticated shell viewports + 200% zoom
    await page.getByLabel('Pilih masjid aktif').selectOption({ label: 'Masjid Al-Falah (Yogyakarta)' });
    await expect(page.getByRole('heading', { level: 1, name: 'Masjid Al-Falah' })).toBeVisible();

    for (const vp of [
      { width: 360, height: 800 },
      { width: 390, height: 844 },
      { width: 1280, height: 720 },
    ]) {
      await page.setViewportSize(vp);
      for (const tabName of ['Ringkasan', 'Catat', 'Laporan', 'Masjid'] as const) {
        await page.getByRole('button', { name: tabName, exact: true }).click();
        const label = `Admin ${tabName} ${String(vp.width)}x${String(vp.height)}`;
        await assertNoHorizontalOverflow(page, label);
        await assertTouchTargetsAccessible(page, label);
      }
    }

    // Zoom 200% guard (683x384 -> max-height: 460px): .bottom-dock becomes static
    await page.setViewportSize({ width: 683, height: 384 });
    await page.getByRole('button', { name: 'Ringkasan', exact: true }).click();
    await assertNoHorizontalOverflow(page, 'Admin Ringkasan zoom 200%');
    const ringkasanDockPosition = await page
      .locator('.bottom-dock')
      .evaluate((el) => window.getComputedStyle(el).position);
    expect(ringkasanDockPosition).toBe('static');

    await page.getByRole('button', { name: 'Catat' }).click();
    await assertNoHorizontalOverflow(page, 'Admin Catat zoom 200%');
    const catatDockPosition = await page
      .locator('.bottom-dock')
      .evaluate((el) => window.getComputedStyle(el).position);
    expect(catatDockPosition).toBe('static');

    // 9. Disable publicShowCash, verify public page hides cash & chart cleanly
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByRole('button', { name: 'Masjid', exact: true }).click();
    await page.getByRole('button', { name: 'Atur', exact: true }).click();
    await page.getByLabel('Tampilkan ringkasan kas Jumat dan grafik kategori').uncheck();
    await page.getByRole('button', { name: 'Simpan Pengaturan' }).click();
    await expect(
      page.getByText('Pengaturan profil masjid dan halaman publik berhasil disimpan.'),
    ).toBeVisible();

    await pubPage.reload();
    await expect(
      pubPage.getByText('Masjid tidak menampilkan ringkasan kas pada halaman publik ini.'),
    ).toBeVisible();
    await expect(pubPage.getByRole('heading', { level: 2, name: 'Ringkasan Kas Jumat' })).toHaveCount(
      0,
    );
    await expect(pubPage.locator('svg.category-chart-svg')).toHaveCount(0);
    await expect(pubPage.getByText('Renovasi Tempat Wudhu')).toBeVisible();
    await expect(pubPage.getByAltText('QRIS Masjid Al-Falah')).toBeVisible();

    // 10. Disable publicEnabled -> public page shows clean 404 status
    await page.getByLabel('Aktifkan halaman publik jamaah').uncheck();
    await page.getByRole('button', { name: 'Simpan Pengaturan' }).click();
    await expect(
      page.getByText('Pengaturan profil masjid dan halaman publik berhasil disimpan.'),
    ).toBeVisible();

    await pubPage.reload();
    await expect(
      pubPage.getByText('Halaman publik masjid tidak tersedia atau belum diaktifkan.'),
    ).toBeVisible();
    await expect(pubPage.getByText('Renovasi Tempat Wudhu')).toHaveCount(0);
    await expect(pubPage.getByAltText('QRIS Masjid Al-Falah')).toHaveCount(0);

    await assertCleanRuntime(publicCtx.guards, {
      allowedHttpErrorStatuses: [404],
      expectedAbortedConsoleErrors: 1,
    });
  } finally {
    await publicCtx.context.close();
  }

  await assertCleanRuntime(runtimeGuards, { allowedHttpErrorStatuses: [409] });
});
