import { readFileSync } from 'node:fs';
import { addDays, proposeFridayRange } from '../../src/domain/report-modes';
import { nextUpcomingFriday } from '../../src/client/features/schedules/combined-friday-wa';
import { todayIn } from '../../src/client/ui/format';
import {
  assertCleanRuntime,
  assertNoHorizontalOverflow,
  assertTouchTargetsAccessible,
  createIsolatedContext,
  expect,
  readCopiedTexts,
  registerUserAndCreateMasjid,
  test,
} from './support/cloud-server';

const FORBIDDEN_PUBLIC_STRINGS = [
  'RAHASIA-KAS-W2',
  'RAHASIA-JADWAL-W2',
  'RAHASIA-KAJIAN-W2',
  'RAHASIA-UMUM-W2',
  'INV-001',
  'Sound System',
  'ketua-w2@masjid.id',
  'sekretaris-w2@masjid.id',
  'bendahara-w2@masjid.id',
  'privateNote',
  'donorName',
  '"notes"',
  'inventoryItems',
  'inventoryLogs',
] as const;

test('Wave 2 Schedules, Studies, Announcements, Combined Friday WA, Inventory Logs & CSV, RBAC, Public /m/:slug & Multi-Viewport Audit (FR-11, FR-12)', async ({
  browser,
  cloudServer,
  page,
  runtimeGuards,
}) => {
  const todayYmd = todayIn('Asia/Jakarta');
  const fridayPeriodDate = proposeFridayRange(todayYmd, '2026-10-01', 'sat_fri').period.from;
  const upcomingFriday = nextUpcomingFriday(todayYmd);
  const nonFridayDate = addDays(upcomingFriday, 1);
  const announcementEnd = addDays(todayYmd, 7);

  // 1. Ketua registers, creates masjid, records income Rp1.500.000 with privateNote, creates WA invites
  await registerUserAndCreateMasjid(page, {
    userName: 'Ketua Gelombang Dua',
    email: 'ketua-w2@masjid.id',
    password: 'SandiKetuaW21234',
    masjidName: 'Masjid Al-Munawwarah',
    slug: 'masjid-al-munawwarah',
    city: 'Semarang',
    address: 'Jl. Pahlawan No. 5',
    startDate: '2026-10-01',
  });

  await page
    .getByLabel('Aksi cepat catat kas')
    .getByRole('button', { name: '+ Masuk' })
    .click();
  await page.getByLabel('Nominal (Rp)').fill('1500000');
  await page.getByLabel('Tanggal transaksi').fill(fridayPeriodDate);
  await page.getByLabel('Keterangan publik (opsional)').fill('Infak Jumat Gelombang Dua');
  await page
    .getByLabel('Catatan internal (tidak tampil di laporan publik)')
    .fill('RAHASIA-KAS-W2');
  await page.getByRole('button', { name: 'Simpan', exact: true }).click();
  await expect(page.getByTestId('total-balance')).toHaveText('Rp1.500.000');

  await page.getByRole('button', { name: 'Masjid', exact: true }).click();
  await page.getByRole('button', { name: 'Kelola' }).click();
  await expect(
    page.getByRole('heading', { level: 2, name: 'Tim Pengurus & Undangan WA' }),
  ).toBeVisible();

  await page.getByLabel('Peran undangan').selectOption('secretary');
  await page.getByRole('button', { name: 'Buat Link Undangan WA' }).click();
  await expect(
    page.getByText('Link undangan Sekretaris siap dibagikan ke WhatsApp.'),
  ).toBeVisible();
  const secretaryInviteUrl = (
    await page.getByRole('region', { name: 'Link undangan baru' }).locator('.hub-row-sub').textContent()
  )?.trim();
  expect(secretaryInviteUrl).toContain('/gabung/');

  await page.getByLabel('Peran undangan').selectOption('treasurer');
  await page.getByRole('button', { name: 'Buat Link Undangan WA' }).click();
  await expect(
    page.getByText('Link undangan Bendahara siap dibagikan ke WhatsApp.'),
  ).toBeVisible();
  const treasurerInviteUrl = (
    await page.getByRole('region', { name: 'Link undangan baru' }).locator('.hub-row-sub').textContent()
  )?.trim();
  expect(treasurerInviteUrl).toContain('/gabung/');
  expect(treasurerInviteUrl).not.toBe(secretaryInviteUrl);

  await page.getByRole('button', { name: 'Kembali' }).click();
  await expect(
    page.getByRole('heading', { level: 2, name: 'Operasional & Program' }),
  ).toBeVisible();

  // 2. Sekretaris joins via /gabung/:token in separate isolated context
  const secretaryCtx = await createIsolatedContext(browser, cloudServer.origin);
  try {
    const secPage = secretaryCtx.page;
    await secPage.goto(secretaryInviteUrl ?? '/');
    await expect(secPage.locator('.role-pill')).toHaveText('Sekretaris');

    await secPage.getByRole('tab', { name: 'Daftar' }).click();
    await secPage.getByLabel('Nama lengkap').fill('Siti Sekretaris');
    await secPage.getByLabel('Email').fill('sekretaris-w2@masjid.id');
    await secPage.getByLabel('Kata sandi').fill('SandiSekretaris1234');
    await secPage.getByRole('button', { name: 'Daftar & gabung' }).click();

    await expect(secPage.getByRole('heading', { level: 1, name: 'Masjid Al-Munawwarah' })).toBeVisible();
    await expect(secPage.locator('.role-pill')).toHaveText('Sekretaris');

    // Sekretaris does NOT see Catat tab or quick-entry cash dock
    await expect(secPage.locator('nav.nav-3')).toBeVisible();
    await expect(secPage.getByRole('button', { name: 'Catat', exact: true })).toHaveCount(0);
    await expect(secPage.getByRole('button', { name: '+ Masuk' })).toHaveCount(0);

    // Open Masjid -> Jadwal Khatib, Kajian & Pengumuman
    await secPage.getByRole('button', { name: 'Masjid', exact: true }).click();
    await secPage
      .locator('.hub-row')
      .filter({ hasText: 'Jadwal Khatib, Kajian & Pengumuman' })
      .getByRole('button', { name: 'Buka' })
      .click();
    await expect(secPage.getByRole('heading', { level: 2, name: 'Jadwal & Pengumuman' })).toBeVisible();

    // Non-Friday date rejected cleanly both client-side and server-side
    await secPage.getByRole('button', { name: '+ Jadwal Jumat' }).click();
    const fridayForm = secPage.getByRole('region', { name: 'Formulir jadwal Jumat' });
    await fridayForm.getByLabel('Tanggal Jumat').fill(nonFridayDate);
    await fridayForm.getByLabel('Khatib', { exact: true }).fill('Ust. Ahmad Fauzi');
    await fridayForm.getByRole('button', { name: 'Simpan Jadwal Jumat' }).click();
    await expect(
      fridayForm.locator('.field-error', {
        hasText: 'Tanggal jadwal Jumat harus jatuh pada hari Jumat.',
      }),
    ).toBeVisible();

    const serverRejection = await secPage.evaluate(async (badDate) => {
      const meRes = await fetch('/api/auth/me', { credentials: 'same-origin' });
      const meBody = (await meRes.json()) as {
        ok: boolean;
        data?: { memberships: { masjidId: string }[] };
      };
      const masjidId = meBody.data?.memberships[0]?.masjidId ?? '';
      const putRes = await fetch(`/api/masjids/${encodeURIComponent(masjidId)}/friday-schedules`, {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ fridayDate: badDate, khatib: 'Ust. Ahmad Fauzi' }),
      });
      const putBody = (await putRes.json()) as { ok: boolean; error?: { code?: string } };
      return { status: putRes.status, code: putBody.error?.code ?? '' };
    }, nonFridayDate);
    expect(serverRejection).toEqual({ status: 400, code: 'VALIDATION_ERROR' });

    // Add valid Friday schedule with internal notes
    await fridayForm.getByLabel('Tanggal Jumat').fill(upcomingFriday);
    await fridayForm.getByLabel('Khatib', { exact: true }).fill('Ust. Ahmad Fauzi');
    await fridayForm.getByLabel('Imam (opsional)').fill('Ust. Ridwan Kamil');
    await fridayForm.getByLabel('Muazin (opsional)').fill('Pak Hasan');
    await fridayForm.getByLabel('Bilal (opsional)').fill('Mas Ali');
    await fridayForm.getByLabel('Topik khutbah (opsional)').fill('Merawat Amanah Kas Masjid');
    await fridayForm.getByLabel('Catatan internal pengurus (opsional)').fill('RAHASIA-JADWAL-W2');
    await fridayForm.getByRole('button', { name: 'Simpan Jadwal Jumat' }).click();
    await expect(secPage.getByText(/Jadwal Jumat .* berhasil disimpan\./)).toBeVisible();
    await expect(secPage.getByText('Khatib: Ust. Ahmad Fauzi')).toBeVisible();

    // Add Regular Study with internal notes
    await secPage.getByRole('button', { name: 'Kajian', exact: true }).click();
    await secPage.getByRole('button', { name: '+ Kajian Rutin' }).click();
    const studyForm = secPage.getByRole('region', { name: 'Formulir kajian rutin' });
    await studyForm.getByLabel('Judul kajian').fill('Kajian Tafsir Jalalain');
    await studyForm.getByLabel('Hari').selectOption('0');
    await studyForm.getByLabel('Jam mulai (HH:MM)').fill('05:30');
    await studyForm.getByLabel('Pemateri').fill('Ust. Ali Mansur');
    await studyForm.getByLabel('Lokasi (opsional)').fill('Ruang Utama');
    await studyForm.getByLabel('Catatan internal pengurus (opsional)').fill('RAHASIA-KAJIAN-W2');
    await studyForm.getByRole('button', { name: 'Simpan Kajian' }).click();
    await expect(
      secPage.getByText('Kajian "Kajian Tafsir Jalalain" berhasil ditambahkan.'),
    ).toBeVisible();

    // Add Public Announcement AND Internal Announcement (showOnPublic = false)
    await secPage.getByRole('button', { name: 'Pengumuman', exact: true }).click();
    await secPage.getByRole('button', { name: '+ Pengumuman' }).click();
    const announcementForm = secPage.getByRole('region', { name: 'Formulir pengumuman masjid' });
    await announcementForm.getByLabel('Judul pengumuman').fill('Kerja Bakti Bersih Masjid');
    await announcementForm
      .getByLabel('Isi pengumuman')
      .fill('Hadir Ahad pukul 07.00 WIB membawa alat kebersihan.');
    await announcementForm.getByLabel('Tanggal mulai').fill(todayYmd);
    await announcementForm.getByLabel('Tanggal berakhir (opsional)').fill(announcementEnd);
    await expect(
      announcementForm.getByLabel('Tampilkan di halaman publik & pengumuman gabungan'),
    ).toBeChecked();
    await announcementForm.getByRole('button', { name: 'Simpan Pengumuman' }).click();
    await expect(
      secPage.getByText('Pengumuman "Kerja Bakti Bersih Masjid" berhasil dibuat.'),
    ).toBeVisible();

    await secPage.getByRole('button', { name: '+ Pengumuman' }).click();
    await announcementForm.getByLabel('Judul pengumuman').fill('RAHASIA-UMUM-W2');
    await announcementForm.getByLabel('Isi pengumuman').fill('Rapat evaluasi internal takmir tertutup.');
    await announcementForm.getByLabel('Tanggal mulai').fill(todayYmd);
    await announcementForm.getByLabel('Tampilkan di halaman publik & pengumuman gabungan').uncheck();
    await announcementForm.getByRole('button', { name: 'Simpan Pengumuman' }).click();
    await expect(secPage.getByText('Pengumuman "RAHASIA-UMUM-W2" berhasil dibuat.')).toBeVisible();

    // Copy Combined Friday WA Announcement
    await secPage.getByRole('button', { name: 'Salin Pengumuman Jumat Gabungan' }).click();
    await expect(
      secPage.getByText('Pengumuman Jumat gabungan disalin ke papan klip.'),
    ).toBeVisible();
    const secCombined = (await readCopiedTexts(secPage)).at(-1) ?? '';
    expect(secCombined).toContain('Rp1.500.000');
    expect(secCombined).toContain('Ust. Ahmad Fauzi');
    expect(secCombined).toContain('Ust. Ridwan Kamil');
    expect(secCombined).toContain('Pak Hasan');
    expect(secCombined).toContain('Kajian Tafsir Jalalain');
    expect(secCombined).toContain('Kerja Bakti Bersih Masjid');
    expect(secCombined).toContain('/m/masjid-al-munawwarah');
    for (const secret of [
      'RAHASIA-KAS-W2',
      'RAHASIA-JADWAL-W2',
      'RAHASIA-KAJIAN-W2',
      'RAHASIA-UMUM-W2',
      '—',
    ]) {
      expect(secCombined).not.toContain(secret);
    }

    // Multi-viewport layout audit on SchedulesPage (360x800, 1280x720, 683x384)
    for (const vp of [
      { width: 360, height: 800 },
      { width: 1280, height: 720 },
      { width: 683, height: 384 },
    ]) {
      await secPage.setViewportSize(vp);
      const label = `SchedulesPage ${String(vp.width)}x${String(vp.height)}`;
      await assertNoHorizontalOverflow(secPage, label);
      await assertTouchTargetsAccessible(secPage, label);
    }
    await secPage.setViewportSize({ width: 1280, height: 720 });

    // Open Masjid -> Inventaris Aset & Wakaf
    await secPage.getByRole('button', { name: 'Kembali' }).click();
    await secPage
      .locator('.hub-row')
      .filter({ hasText: 'Inventaris Aset & Wakaf' })
      .getByRole('button', { name: 'Buka' })
      .click();
    await expect(
      secPage.getByRole('heading', { level: 2, name: 'Inventaris Aset & Wakaf' }),
    ).toBeVisible();

    // Add asset (=SUM(A1:A2) Sound System, qty 2, good, wakaf)
    await secPage.getByRole('button', { name: '+ Tambah Aset' }).click();
    const invForm = secPage.getByRole('region', { name: 'Formulir aset inventaris' });
    await invForm.getByLabel('Kode aset').fill('INV-001');
    await invForm.getByLabel('Nama aset').fill('=SUM(A1:A2) Sound System');
    await invForm.getByLabel('Jumlah').fill('2');
    await invForm.getByLabel('Kondisi').selectOption('good');
    await invForm.getByLabel('Sumber perolehan').selectOption('wakaf');
    await invForm.getByRole('button', { name: 'Simpan Aset' }).click();
    await expect(
      secPage.getByText('Aset "=SUM(A1:A2) Sound System" berhasil ditambahkan.'),
    ).toBeVisible();

    // Edit asset (qty 3, needs_repair, logNote 'Tambah 1 unit mic')
    const itemCard = secPage.locator('section.panel').filter({ hasText: 'INV-001' });
    await itemCard.getByRole('button', { name: 'Ubah' }).click();
    await invForm.getByLabel('Jumlah').fill('3');
    await invForm.getByLabel('Kondisi').selectOption('needs_repair');
    await invForm
      .getByLabel('Catatan perubahan untuk riwayat (opsional)')
      .fill('Tambah 1 unit mic');
    await invForm.getByRole('button', { name: 'Simpan Perubahan' }).click();
    await expect(
      secPage.getByText('Aset "=SUM(A1:A2) Sound System" berhasil diperbarui.'),
    ).toBeVisible();

    // Open Riwayat modal and verify both Buat Baru and Ubah Kondisi (+1, Tambah 1 unit mic)
    await itemCard.getByRole('button', { name: 'Riwayat' }).click();
    const historyDialog = secPage.getByRole('dialog', {
      name: 'Riwayat Perubahan: =SUM(A1:A2) Sound System',
    });
    await expect(historyDialog).toBeVisible();
    await expect(historyDialog.getByText('Buat Baru')).toBeVisible();
    await expect(historyDialog.getByText('Ubah Kondisi')).toBeVisible();
    await expect(historyDialog.getByText('Delta stok: +1 unit')).toBeVisible();
    await expect(historyDialog.getByText('Tambah 1 unit mic')).toBeVisible();
    await historyDialog.getByRole('button', { name: 'Tutup' }).click();
    await expect(historyDialog).toHaveCount(0);

    // Download CSV and verify formula neutralization + Indonesian headers + 0 em-dashes
    const [invCsvDownload] = await Promise.all([
      secPage.waitForEvent('download'),
      secPage.getByRole('button', { name: 'Unduh CSV' }).click(),
    ]);
    const invCsvPath = await invCsvDownload.path();
    expect(invCsvPath.length).toBeGreaterThan(0);
    const invCsv = readFileSync(invCsvPath, 'utf8');
    expect(invCsv.startsWith('\uFEFF')).toBe(true);
    expect(invCsv).toContain(
      'Kode;Nama Aset;Kategori;Jumlah;Satuan;Lokasi;Kondisi;Sumber;Tahun Perolehan;Catatan',
    );
    expect(invCsv).toContain('"\'=SUM(A1:A2) Sound System"');
    expect(invCsv).toContain('"Perlu Perbaikan"');
    expect(invCsv).toContain('"Wakaf"');
    expect(invCsv).not.toContain('—');

    // Multi-viewport layout audit on InventoryPage (360x800, 1280x720, 683x384)
    for (const vp of [
      { width: 360, height: 800 },
      { width: 1280, height: 720 },
      { width: 683, height: 384 },
    ]) {
      await secPage.setViewportSize(vp);
      const label = `InventoryPage ${String(vp.width)}x${String(vp.height)}`;
      await assertNoHorizontalOverflow(secPage, label);
      await assertTouchTargetsAccessible(secPage, label);
    }

    await assertCleanRuntime(secretaryCtx.guards, { allowedHttpErrorStatuses: [400] });
  } finally {
    await secretaryCtx.context.close();
  }

  // 3. Bendahara joins via /gabung/:token in separate isolated context
  const treasurerCtx = await createIsolatedContext(browser, cloudServer.origin);
  try {
    const trPage = treasurerCtx.page;
    await trPage.goto(treasurerInviteUrl ?? '/');
    await expect(trPage.locator('.role-pill')).toHaveText('Bendahara');

    await trPage.getByRole('tab', { name: 'Daftar' }).click();
    await trPage.getByLabel('Nama lengkap').fill('Budi Bendahara');
    await trPage.getByLabel('Email').fill('bendahara-w2@masjid.id');
    await trPage.getByLabel('Kata sandi').fill('SandiBendaharaW21234');
    await trPage.getByRole('button', { name: 'Daftar & gabung' }).click();

    await expect(trPage.getByRole('heading', { level: 1, name: 'Masjid Al-Munawwarah' })).toBeVisible();
    await expect(trPage.locator('.role-pill')).toHaveText('Bendahara');
    await expect(trPage.getByTestId('total-balance')).toHaveText('Rp1.500.000');

    // Ringkasan shows compact Jadwal Jumat Mendatang banner without internal notes
    const fridayBanner = trPage.getByRole('region', { name: 'Jadwal Jumat mendatang' });
    await expect(fridayBanner).toBeVisible();
    await expect(fridayBanner).toContainText('Jadwal Jumat Mendatang');
    await expect(fridayBanner).toContainText('Khatib: Ust. Ahmad Fauzi');
    await expect(fridayBanner).toContainText('Imam: Ust. Ridwan Kamil');
    await expect(fridayBanner).toContainText('Topik: Merawat Amanah Kas Masjid');
    expect(await fridayBanner.innerText()).not.toContain('RAHASIA-JADWAL-W2');

    // Laporan -> Salin Pengumuman Jumat Gabungan succeeds
    await trPage.getByRole('button', { name: 'Laporan', exact: true }).click();
    await expect(trPage.getByRole('region', { name: 'Ringkasan periode laporan' })).toContainText(
      'Rp1.500.000',
    );
    await trPage.getByRole('button', { name: 'Salin Pengumuman Jumat Gabungan' }).click();
    await expect(
      trPage.getByText('Pengumuman Jumat gabungan disalin ke papan klip.'),
    ).toBeVisible();
    const trCombined = (await readCopiedTexts(trPage)).at(-1) ?? '';
    expect(trCombined).toContain('Rp1.500.000');
    expect(trCombined).toContain('Ust. Ahmad Fauzi');
    expect(trCombined).toContain('Kajian Tafsir Jalalain');
    expect(trCombined).toContain('Kerja Bakti Bersih Masjid');
    expect(trCombined).not.toContain('Dana:');
    expect(trCombined).not.toContain('Akun:');
    for (const secret of [
      'RAHASIA-KAS-W2',
      'RAHASIA-JADWAL-W2',
      'RAHASIA-KAJIAN-W2',
      'RAHASIA-UMUM-W2',
      '—',
    ]) {
      expect(trCombined).not.toContain(secret);
    }

    // Filtering ReportsPage by Dana includes Dana label in combined Friday WA copy
    await trPage.getByLabel('Filter Dana').selectOption({ label: 'Pembangunan' });
    await expect(trPage.getByRole('region', { name: 'Ringkasan periode laporan' })).toContainText(
      'Rp0',
    );
    await trPage.getByRole('button', { name: 'Salin Pengumuman Jumat Gabungan' }).click();
    await expect(
      trPage.getByText('Pengumuman Jumat gabungan disalin ke papan klip.'),
    ).toBeVisible();
    const trFilteredCombined = (await readCopiedTexts(trPage)).at(-1) ?? '';
    expect(trFilteredCombined).toContain('Dana: Pembangunan');
    expect(trFilteredCombined).toContain('Saldo akhir: Rp0');
    expect(trFilteredCombined).not.toContain('Akun:');
    expect(trFilteredCombined).not.toContain('—');

    // Jadwal & Pengumuman -> read-only notice & ZERO write buttons across all 3 sub-tabs
    await trPage.getByRole('button', { name: 'Masjid', exact: true }).click();
    await trPage
      .locator('.hub-row')
      .filter({ hasText: 'Jadwal Khatib, Kajian & Pengumuman' })
      .getByRole('button', { name: 'Buka' })
      .click();
    await expect(
      trPage.getByText('Hanya Ketua dan Sekretaris yang dapat mengubah jadwal dan pengumuman.'),
    ).toBeVisible();
    await expect(trPage.getByText('Khatib: Ust. Ahmad Fauzi')).toBeVisible();
    await expect(trPage.getByRole('button', { name: '+ Jadwal Jumat' })).toHaveCount(0);
    await expect(trPage.getByRole('button', { name: 'Ubah' })).toHaveCount(0);
    await expect(trPage.getByRole('button', { name: 'Hapus' })).toHaveCount(0);

    await trPage.getByRole('button', { name: 'Kajian', exact: true }).click();
    await expect(trPage.getByText(/Kajian Tafsir Jalalain/)).toBeVisible();
    await expect(trPage.getByRole('button', { name: '+ Kajian Rutin' })).toHaveCount(0);
    await expect(trPage.getByRole('button', { name: 'Ubah' })).toHaveCount(0);
    await expect(trPage.getByRole('button', { name: 'Hapus' })).toHaveCount(0);

    await trPage.getByRole('button', { name: 'Pengumuman', exact: true }).click();
    await expect(trPage.getByText('Kerja Bakti Bersih Masjid')).toBeVisible();
    await expect(trPage.getByRole('button', { name: '+ Pengumuman' })).toHaveCount(0);
    await expect(trPage.getByRole('button', { name: 'Ubah' })).toHaveCount(0);
    await expect(trPage.getByRole('button', { name: 'Hapus' })).toHaveCount(0);

    await trPage.getByRole('button', { name: 'Kembali' }).click();

    // Inventaris Aset & Wakaf -> read-only notice & ZERO write buttons, Riwayat still readable
    await trPage
      .locator('.hub-row')
      .filter({ hasText: 'Inventaris Aset & Wakaf' })
      .getByRole('button', { name: 'Buka' })
      .click();
    await expect(
      trPage.getByText('Hanya Ketua dan Sekretaris yang dapat mengubah data inventaris.'),
    ).toBeVisible();
    await expect(trPage.getByText('=SUM(A1:A2) Sound System')).toBeVisible();
    await expect(trPage.getByRole('button', { name: '+ Tambah Aset' })).toHaveCount(0);
    await expect(trPage.getByRole('button', { name: 'Ubah' })).toHaveCount(0);
    await expect(trPage.getByRole('button', { name: 'Hapus' })).toHaveCount(0);

    await trPage.getByRole('button', { name: 'Riwayat' }).click();
    const trDialog = trPage.getByRole('dialog', {
      name: 'Riwayat Perubahan: =SUM(A1:A2) Sound System',
    });
    await expect(trDialog).toBeVisible();
    await expect(trDialog.getByText('Buat Baru')).toBeVisible();
    await expect(trDialog.getByText('Ubah Kondisi')).toBeVisible();
    await trDialog.getByRole('button', { name: 'Tutup' }).click();

    await assertCleanRuntime(treasurerCtx.guards);
  } finally {
    await treasurerCtx.context.close();
  }

  // 4. Anonymous Jamaah Publik (/m/masjid-al-munawwarah)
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

    await pubPage.goto('/m/masjid-al-munawwarah');
    await expect(pubPage.getByRole('heading', { level: 1, name: 'Masjid Al-Munawwarah' })).toBeVisible();
    await expect(pubPage.getByTestId('public-closing-balance')).toHaveText('Rp1.500.000');

    const fridaySection = pubPage.getByRole('region', { name: 'Jadwal khutbah Jumat' });
    await expect(fridaySection).toBeVisible();
    await expect(fridaySection).toContainText('Khatib: Ust. Ahmad Fauzi');
    await expect(fridaySection).toContainText('Imam: Ust. Ridwan Kamil');
    await expect(fridaySection).toContainText('Muazin: Pak Hasan');
    await expect(fridaySection).toContainText('Bilal: Mas Ali');
    await expect(fridaySection).toContainText('Topik: Merawat Amanah Kas Masjid');

    const studySection = pubPage.getByRole('region', { name: 'Jadwal kajian rutin' });
    await expect(studySection).toBeVisible();
    await expect(studySection).toContainText('Kajian Tafsir Jalalain');
    await expect(studySection).toContainText('Ahad 05:30');
    await expect(studySection).toContainText('Pemateri: Ust. Ali Mansur');
    await expect(studySection).toContainText('Lokasi: Ruang Utama');

    const announcementSection = pubPage.getByRole('region', { name: 'Pengumuman masjid' });
    await expect(announcementSection).toBeVisible();
    await expect(announcementSection).toContainText('Kerja Bakti Bersih Masjid');
    await expect(announcementSection).toContainText(
      'Hadir Ahad pukul 07.00 WIB membawa alat kebersihan.',
    );
    await expect(announcementSection).toContainText(/Berlaku .* s\.d\. .*/);

    await expect(pubPage.locator('nav.nav')).toHaveCount(0);
    await expect(pubPage.getByText('Masuk pengurus')).toHaveCount(0);

    await expect.poll(() => publicApiPayloads.length).toBeGreaterThan(0);
    const pubDomHtml = await pubPage.content();
    const pubBodyText = await pubPage.locator('main').innerText();
    const combinedNetwork = publicApiPayloads.join('\n');
    expect(pubBodyText).not.toContain('—');
    for (const forbidden of FORBIDDEN_PUBLIC_STRINGS) {
      expect(pubDomHtml).not.toContain(forbidden);
      expect(pubBodyText).not.toContain(forbidden);
      expect(combinedNetwork).not.toContain(forbidden);
    }

    // Multi-viewport layout audit on public /m/:slug (360x800, 1280x720, 683x384)
    for (const vp of [
      { width: 360, height: 800 },
      { width: 1280, height: 720 },
      { width: 683, height: 384 },
    ]) {
      await pubPage.setViewportSize(vp);
      const label = `/m/masjid-al-munawwarah ${String(vp.width)}x${String(vp.height)}`;
      await assertNoHorizontalOverflow(pubPage, label);
      await assertTouchTargetsAccessible(pubPage, label);
    }
    await pubPage.setViewportSize({ width: 1280, height: 720 });

    // Admin hides cash & targets while keeping schedules ON -> schedules-only mode without hidden-cash banner
    await page.getByRole('button', { name: 'Atur', exact: true }).click();
    await page.getByLabel('Tampilkan ringkasan kas Jumat dan grafik kategori').uncheck();
    await page.getByLabel('Tampilkan progres target dana publik').uncheck();
    await page.getByRole('button', { name: 'Simpan Pengaturan' }).click();
    await expect(
      page.getByText('Pengaturan profil masjid dan halaman publik berhasil disimpan.'),
    ).toBeVisible();

    await pubPage.reload();
    await expect(pubPage.getByRole('region', { name: 'Jadwal khutbah Jumat' })).toBeVisible();
    await expect(pubPage.getByRole('region', { name: 'Jadwal kajian rutin' })).toBeVisible();
    await expect(pubPage.getByRole('region', { name: 'Pengumuman masjid' })).toBeVisible();
    await expect(pubPage.getByRole('heading', { level: 2, name: 'Ringkasan Kas Jumat' })).toHaveCount(0);
    await expect(
      pubPage.getByText('Masjid tidak menampilkan ringkasan kas pada halaman publik ini.'),
    ).toHaveCount(0);
    await pubPage.setViewportSize({ width: 360, height: 800 });
    await assertNoHorizontalOverflow(pubPage, '/m/masjid-al-munawwarah schedules-only 360x800');
    await pubPage.setViewportSize({ width: 1280, height: 720 });

    // Admin turns OFF publicShowSchedules -> schedules/studies/announcements disappear cleanly
    await page
      .getByLabel('Tampilkan jadwal khatib, kajian & pengumuman di halaman publik')
      .uncheck();
    await page.getByRole('button', { name: 'Simpan Pengaturan' }).click();
    await expect(
      page.getByText('Pengaturan profil masjid dan halaman publik berhasil disimpan.'),
    ).toBeVisible();

    const prevPayloadCount = publicApiPayloads.length;
    await pubPage.reload();
    await expect.poll(() => publicApiPayloads.length).toBeGreaterThan(prevPayloadCount);
    await expect(pubPage.getByRole('region', { name: 'Jadwal khutbah Jumat' })).toHaveCount(0);
    await expect(pubPage.getByRole('region', { name: 'Jadwal kajian rutin' })).toHaveCount(0);
    await expect(pubPage.getByRole('region', { name: 'Pengumuman masjid' })).toHaveCount(0);
    await expect(pubPage.getByText('Ust. Ahmad Fauzi')).toHaveCount(0);
    await expect(pubPage.getByText('Kajian Tafsir Jalalain')).toHaveCount(0);
    await expect(pubPage.getByText('Kerja Bakti Bersih Masjid')).toHaveCount(0);

    const latestPayload = publicApiPayloads.at(-1) ?? '';
    const parsedLatest = JSON.parse(latestPayload) as { ok: boolean; data: { schedules: unknown } };
    expect(parsedLatest.ok).toBe(true);
    expect(parsedLatest.data.schedules).toBeNull();
    expect(latestPayload).not.toContain('Ust. Ahmad Fauzi');
    expect(latestPayload).not.toContain('Kajian Tafsir Jalalain');
    expect(latestPayload).not.toContain('Kerja Bakti Bersih Masjid');

    await assertCleanRuntime(publicCtx.guards);
  } finally {
    await publicCtx.context.close();
  }

  await assertCleanRuntime(runtimeGuards);
});
