import { proposeFridayRange } from '../../src/domain/report-modes';
import { todayIn } from '../../src/client/ui/format';
import {
  assertCleanRuntime,
  assertNoHorizontalOverflow,
  assertTouchTargetsAccessible,
  createIsolatedContext,
  expect,
  registerUserAndCreateMasjid,
  test,
} from './support/cloud-server';

const SECRET_PII_STRINGS = [
  'RAHASIA-MUZAKI-801',
  'RAHASIA-MUSTAHIK-802',
  'RAHASIA-ALAMAT-803',
  'RAHASIA-KURBAN-804',
  'RAHASIA-ATASNAMA-805',
  'RAHASIA-PENERIMA-806',
] as const;

const FORBIDDEN_PUBLIC_STRINGS = [
  ...SECRET_PII_STRINGS,
  'RAHASIA-KAS-W3',
  'ketua-w3@masjid.id',
  'pengawas-w3@masjid.id',
  'bendahara-w3@masjid.id',
  'sekretaris-w3@masjid.id',
  'muzakiName',
  'mustahiks',
  'participants',
  'recipientGroup',
  'onBehalfOf',
  'priorityNote',
  'privateNote',
  'donorName',
] as const;

const OBLIGATORY_PRAYERS = [
  { key: 'subuh', label: 'Subuh' },
  { key: 'dzuhur', label: 'Dzuhur' },
  { key: 'ashar', label: 'Ashar' },
  { key: 'maghrib', label: 'Maghrib' },
  { key: 'isya', label: 'Isya' },
] as const;

test('Wave 3 Zakat, Kurban, RBAC, Zero-PII Public /m/:slug, 16:9 Offline-Resilient TV /tv/:slug & WCAG AA Dark Mode (FR-13, FR-14, FR-15, NFR-05)', async ({
  browser,
  cloudServer,
  page,
  runtimeGuards,
}) => {
  // 1. Ketua registers, creates masjid, records initial operational cash Rp2.000.000, and generates WA invites for 3 roles
  await registerUserAndCreateMasjid(page, {
    userName: 'Ketua Gelombang Tiga',
    email: 'ketua-w3@masjid.id',
    password: 'SandiKetuaW31234',
    masjidName: 'Masjid Al-Hikmah',
    slug: 'masjid-al-hikmah',
    city: 'Jakarta Selatan',
    address: 'Jl. Kemang Raya No. 10',
    startDate: '2026-10-01',
  });

  const fridayPeriodDate = proposeFridayRange(
    todayIn('Asia/Jakarta'),
    '2026-10-01',
    'sat_fri',
  ).period.from;

  await page
    .getByLabel('Aksi cepat catat kas')
    .getByRole('button', { name: '+ Masuk' })
    .click();
  await page.getByLabel('Nominal (Rp)').fill('2000000');
  await page.getByLabel('Tanggal transaksi').fill(fridayPeriodDate);
  await page.getByLabel('Keterangan publik (opsional)').fill('Infak Operasional Gelombang Tiga');
  await page
    .getByLabel('Catatan internal (tidak tampil di laporan publik)')
    .fill('RAHASIA-KAS-W3');
  await page.getByRole('button', { name: 'Simpan', exact: true }).click();
  await expect(page.getByTestId('total-balance')).toHaveText('Rp2.000.000');

  await page.getByRole('button', { name: 'Masjid', exact: true }).click();
  await page.getByRole('button', { name: 'Kelola' }).click();
  await expect(
    page.getByRole('heading', { level: 2, name: 'Tim Pengurus & Undangan WA' }),
  ).toBeVisible();

  await page.getByLabel('Peran undangan').selectOption('auditor');
  await page.getByRole('button', { name: 'Buat Link Undangan WA' }).click();
  await expect(page.getByText('Link undangan Pengawas siap dibagikan ke WhatsApp.')).toBeVisible();
  const auditorInviteUrl = (
    await page.getByRole('region', { name: 'Link undangan baru' }).locator('.hub-row-sub').textContent()
  )?.trim();
  expect(auditorInviteUrl).toContain('/gabung/');

  await page.getByLabel('Peran undangan').selectOption('treasurer');
  await page.getByRole('button', { name: 'Buat Link Undangan WA' }).click();
  await expect(page.getByText('Link undangan Bendahara siap dibagikan ke WhatsApp.')).toBeVisible();
  const treasurerInviteUrl = (
    await page.getByRole('region', { name: 'Link undangan baru' }).locator('.hub-row-sub').textContent()
  )?.trim();
  expect(treasurerInviteUrl).toContain('/gabung/');
  expect(treasurerInviteUrl).not.toBe(auditorInviteUrl);

  await page.getByLabel('Peran undangan').selectOption('secretary');
  await page.getByRole('button', { name: 'Buat Link Undangan WA' }).click();
  await expect(page.getByText('Link undangan Sekretaris siap dibagikan ke WhatsApp.')).toBeVisible();
  const secretaryInviteUrl = (
    await page.getByRole('region', { name: 'Link undangan baru' }).locator('.hub-row-sub').textContent()
  )?.trim();
  expect(secretaryInviteUrl).toContain('/gabung/');
  expect(secretaryInviteUrl).not.toBe(treasurerInviteUrl);

  await page.getByRole('button', { name: 'Kembali' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Operasional & Program' })).toBeVisible();

  // 2. Zakat & Kurban + Over-distribution Confirmation + 7/1 Share Cap + Operational Cash Isolation
  await page
    .locator('.hub-row')
    .filter({ hasText: 'Zakat & Kurban' })
    .getByRole('button', { name: 'Buka' })
    .click();
  await expect(page.getByRole('heading', { level: 2, name: 'Zakat & Kurban' })).toBeVisible();

  // 2a. Zakat: period -> receipt (2.8 kg + Rp100.000) -> mustahik -> over-distribution dialog -> mark Disalurkan
  await page.getByRole('button', { name: '+ Buat Periode Zakat' }).click();
  const zakatPeriodForm = page.getByRole('region', { name: 'Formulir periode zakat baru' });
  await zakatPeriodForm.getByLabel('Judul periode zakat').fill('Ramadhan 1448H');
  await zakatPeriodForm.getByLabel('Tahun Masehi').fill('2027');
  await zakatPeriodForm.getByRole('button', { name: 'Simpan Periode' }).click();
  await expect(page.getByText('Periode zakat "Ramadhan 1448H" berhasil dibuat.')).toBeVisible();

  await page.getByRole('button', { name: '+ Catat Penerimaan' }).click();
  const receiptForm = page.getByRole('region', { name: 'Formulir penerimaan zakat' });
  await receiptForm.getByLabel('Nama muzaki').fill('RAHASIA-MUZAKI-801');
  await receiptForm.getByLabel('Bentuk pembayaran').selectOption('both');
  await receiptForm.getByLabel('Nominal uang (Rp)').fill('100000');
  await receiptForm.getByLabel('Berat beras (kg)').fill('2.8');
  await receiptForm.getByRole('button', { name: 'Simpan Penerimaan' }).click();
  await expect(
    page.getByText('Penerimaan zakat dari "RAHASIA-MUZAKI-801" berhasil dicatat.'),
  ).toBeVisible();

  const zakatSummaryRegion = page.getByRole('region', { name: 'Ringkasan periode zakat' });
  await expect(zakatSummaryRegion).toContainText('Rp100.000');
  await expect(zakatSummaryRegion).toContainText('2,8 kg');

  await page.getByRole('button', { name: '+ Tambah Mustahik' }).click();
  const mustahikForm = page.getByRole('region', { name: 'Formulir mustahik zakat' });
  await mustahikForm.getByLabel('Nama mustahik').fill('RAHASIA-MUSTAHIK-802');
  await mustahikForm.getByLabel('Golongan asnaf').selectOption('fakir');
  await mustahikForm.getByLabel('Wilayah / RT (opsional)').fill('RAHASIA-ALAMAT-803');
  await mustahikForm.getByRole('button', { name: 'Simpan Mustahik' }).click();
  await expect(
    page.getByText('Mustahik "RAHASIA-MUSTAHIK-802" berhasil ditambahkan.'),
  ).toBeVisible();

  // Attempt distribution exceeding collected amount -> confirm OVER_DISTRIBUTION_CONFIRM_REQUIRED -> saved & mark Disalurkan
  await page.getByRole('button', { name: '+ Catat Distribusi' }).click();
  const zakatDistForm = page.getByRole('region', { name: 'Formulir distribusi zakat' });
  await zakatDistForm.getByLabel('Status penyaluran').selectOption('planned');
  await zakatDistForm.getByLabel('Bentuk penyaluran').selectOption('both');
  await zakatDistForm.getByLabel('Nominal uang (Rp)').fill('150000');
  await zakatDistForm.getByLabel('Berat beras (kg)').fill('3.5');
  await zakatDistForm.getByRole('button', { name: 'Simpan Distribusi' }).click();

  const overDistDialog = page.getByRole('dialog', { name: 'Distribusi Melebihi Penerimaan?' });
  await expect(overDistDialog).toBeVisible();
  await expect(overDistDialog).toContainText('melebihi penerimaan');
  await overDistDialog.getByRole('button', { name: 'Ya, Tetap Simpan' }).click();
  await expect(
    page.getByText('Distribusi zakat (melebihi penerimaan saat ini) berhasil dicatat.'),
  ).toBeVisible();

  const zakatDistSection = page.getByRole('region', { name: 'Distribusi zakat kepada mustahik' });
  await zakatDistSection.getByRole('button', { name: 'Tandai Disalurkan' }).click();
  await expect(overDistDialog).toBeVisible();
  await overDistDialog.getByRole('button', { name: 'Ya, Tetap Simpan' }).click();
  await expect(
    page.getByText('Distribusi zakat (melebihi penerimaan saat ini) berhasil diperbarui.'),
  ).toBeVisible();
  await expect(zakatDistSection).toContainText('Disalurkan');
  await expect(zakatSummaryRegion).toContainText('1 disalurkan · 0 rencana');
  await expect(zakatSummaryRegion).toContainText('Rp150.000');
  await expect(zakatSummaryRegion).toContainText('3,5 kg');

  // 2b. Kurban: period -> 7/1 share cap -> goat participant -> mark Lunas -> + Tambah Peserta disabled -> meat distribution
  await page
    .getByRole('group', { name: 'Pilih modul Zakat atau Kurban' })
    .getByRole('button', { name: 'Kurban', exact: true })
    .click();
  await page.getByRole('button', { name: '+ Buat Periode Kurban' }).click();
  const qurbanPeriodForm = page.getByRole('region', { name: 'Formulir periode kurban baru' });
  await qurbanPeriodForm.getByLabel('Judul periode kurban').fill('Iduladha 1448H');
  await qurbanPeriodForm.getByLabel('Tahun Masehi').fill('2027');
  await qurbanPeriodForm.getByRole('button', { name: 'Simpan Periode' }).click();
  await expect(page.getByText('Periode kurban "Iduladha 1448H" berhasil dibuat.')).toBeVisible();

  await page.getByRole('button', { name: '+ Tambah Hewan' }).click();
  const animalForm = page.getByRole('region', { name: 'Formulir hewan kurban' });
  // Verify cow defaults to 7 maxShares and rejects >7 before switching to goat (1 maxShare)
  await expect(animalForm.getByLabel('Jenis hewan')).toHaveValue('cow');
  await expect(animalForm.getByLabel('Kuota peserta (bagian)')).toHaveValue('7');
  await animalForm.getByLabel('Kode hewan').fill('SAPI-LEBIH');
  await animalForm.getByLabel('Kuota peserta (bagian)').fill('8');
  await animalForm.getByRole('button', { name: 'Simpan Hewan' }).click();
  await expect(animalForm.locator('.field-error')).toBeVisible();

  await animalForm.getByLabel('Kode hewan').fill('KAMBING-01');
  await animalForm.getByLabel('Jenis hewan').selectOption('goat');
  await expect(animalForm.getByLabel('Kuota peserta (bagian)')).toHaveValue('1');
  await expect(animalForm.getByLabel('Kuota peserta (bagian)')).toBeDisabled();
  await animalForm.getByLabel('Iuran per bagian (Rp, opsional)').fill('3500000');
  await animalForm.getByRole('button', { name: 'Simpan Hewan' }).click();
  await expect(page.getByText('Hewan kurban "KAMBING-01" berhasil ditambahkan.')).toBeVisible();

  const goatCard = page.getByRole('article', { name: 'Hewan KAMBING-01' });
  await goatCard.getByRole('button', { name: '+ Tambah Peserta' }).click();
  const participantForm = page.getByRole('region', { name: 'Formulir peserta kurban' });
  await participantForm.getByLabel('Nama peserta (mudhohi)').fill('RAHASIA-KURBAN-804');
  await participantForm.getByLabel('Atas nama (opsional)').fill('RAHASIA-ATASNAMA-805');
  await participantForm.getByLabel('Nominal setoran (Rp)').fill('3500000');
  await participantForm.getByLabel('Status pembayaran').selectOption('partial');
  await participantForm.getByRole('button', { name: 'Simpan Peserta' }).click();
  await expect(
    page.getByText('Peserta "RAHASIA-KURBAN-804" berhasil didaftarkan.'),
  ).toBeVisible();

  // Mark Lunas and assert + Tambah Peserta is disabled once 1/1 is full
  await goatCard
    .getByRole('group', { name: 'Ubah status pembayaran RAHASIA-KURBAN-804' })
    .getByRole('button', { name: 'Lunas', exact: true })
    .click();
  await expect(
    page.getByText('Status pembayaran RAHASIA-KURBAN-804 diubah menjadi Lunas.'),
  ).toBeVisible();
  await expect(goatCard).toContainText('1 / 1');
  await expect(goatCard).toContainText('Kuota penuh');
  await expect(goatCard.getByRole('button', { name: '+ Tambah Peserta' })).toBeDisabled();

  // Verify server-side atomic share-cap rejects a 2nd participant on the full goat (409 ANIMAL_FULL)
  const shareCapRejection = await page.evaluate(async () => {
    const meRes = await fetch('/api/auth/me', { credentials: 'same-origin' });
    const meBody = (await meRes.json()) as {
      ok: boolean;
      data?: { memberships: { masjidId: string }[] };
    };
    const masjidId = meBody.data?.memberships[0]?.masjidId ?? '';
    const periodsRes = await fetch(
      `/api/masjids/${encodeURIComponent(masjidId)}/qurban/periods`,
      { credentials: 'same-origin' },
    );
    const periodsBody = (await periodsRes.json()) as {
      ok: boolean;
      data?: { id: string }[];
    };
    const periodId = periodsBody.data?.[0]?.id ?? '';
    const animalsRes = await fetch(
      `/api/masjids/${encodeURIComponent(masjidId)}/qurban/animals?periodId=${encodeURIComponent(periodId)}`,
      { credentials: 'same-origin' },
    );
    const animalsBody = (await animalsRes.json()) as {
      ok: boolean;
      data?: { id: string }[];
    };
    const animalId = animalsBody.data?.[0]?.id ?? '';
    const postRes = await fetch(
      `/api/masjids/${encodeURIComponent(masjidId)}/qurban/participants`,
      {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          animalId,
          participantName: 'Peserta Ke-2 Ditolak',
        }),
      },
    );
    const postBody = (await postRes.json()) as { ok: boolean; error?: { code?: string } };
    return { status: postRes.status, code: postBody.error?.code ?? '' };
  });
  expect(shareCapRejection).toEqual({ status: 409, code: 'ANIMAL_FULL' });

  // Record meat distribution (RAHASIA-PENERIMA-806, 15 kantong)
  await page.getByRole('button', { name: '+ Catat Distribusi Daging' }).click();
  const qurbanDistForm = page.getByRole('region', { name: 'Formulir distribusi kantong daging' });
  await qurbanDistForm.getByLabel('Kelompok penerima').fill('RAHASIA-PENERIMA-806');
  await qurbanDistForm.getByLabel('Jumlah kantong').fill('15');
  await qurbanDistForm.getByRole('button', { name: 'Simpan Distribusi' }).click();
  await expect(
    page.getByText('Distribusi 15 kantong daging untuk "RAHASIA-PENERIMA-806" tercatat.'),
  ).toBeVisible();
  await expect(page.getByRole('region', { name: 'Ringkasan periode kurban' })).toContainText(
    '15 kantong',
  );

  // Operational cash balance on Ringkasan MUST remain 100% unchanged (Rp2.000.000)
  await page.getByRole('button', { name: 'Ringkasan', exact: true }).click();
  await expect(page.getByTestId('total-balance')).toHaveText('Rp2.000.000');

  // 3. RBAC across auditor, treasurer, and secretary
  // 3a. Pengawas (auditor): Zakat/Kurban read-only & TV Settings read-only
  const auditorCtx = await createIsolatedContext(browser, cloudServer.origin);
  try {
    const audPage = auditorCtx.page;
    await audPage.goto(auditorInviteUrl ?? '/');
    await expect(audPage.locator('.role-pill')).toHaveText('Pengawas');
    await audPage.getByRole('tab', { name: 'Daftar' }).click();
    await audPage.getByLabel('Nama lengkap').fill('Pak Pengawas');
    await audPage.getByLabel('Email').fill('pengawas-w3@masjid.id');
    await audPage.getByLabel('Kata sandi').fill('SandiPengawasW31234');
    await audPage.getByRole('button', { name: 'Daftar & gabung' }).click();
    await expect(audPage.getByRole('heading', { level: 1, name: 'Masjid Al-Hikmah' })).toBeVisible();
    await expect(audPage.locator('.role-pill')).toHaveText('Pengawas');

    await audPage.getByRole('button', { name: 'Masjid', exact: true }).click();
    await audPage
      .locator('.hub-row')
      .filter({ hasText: 'Zakat & Kurban' })
      .getByRole('button', { name: 'Buka' })
      .click();
    await expect(
      audPage.getByText(
        'Mode hanya-baca (Pengawas): hanya Ketua, Bendahara, atau Sekretaris yang dapat mengubah data Zakat dan Kurban.',
      ),
    ).toBeVisible();
    await expect(audPage.getByText('RAHASIA-MUZAKI-801')).toBeVisible();
    for (const label of [
      '+ Buat Periode Zakat',
      '+ Catat Penerimaan',
      '+ Tambah Mustahik',
      '+ Catat Distribusi',
      'Tutup Periode Zakat',
      'Tandai Disalurkan',
      'Ubah',
    ]) {
      await expect(audPage.getByRole('button', { name: label })).toHaveCount(0);
    }

    await audPage
      .getByRole('group', { name: 'Pilih modul Zakat atau Kurban' })
      .getByRole('button', { name: 'Kurban', exact: true })
      .click();
    await expect(audPage.getByText('RAHASIA-KURBAN-804')).toBeVisible();
    for (const label of [
      '+ Buat Periode Kurban',
      '+ Tambah Hewan',
      '+ Tambah Peserta',
      '+ Catat Distribusi Daging',
      'Tutup Periode Kurban',
      'Ubah Hewan',
      'Ubah',
    ]) {
      await expect(audPage.getByRole('button', { name: label })).toHaveCount(0);
    }

    await audPage.getByRole('button', { name: 'Kembali' }).click();
    await audPage.getByRole('button', { name: 'Pengaturan TV' }).click();
    await expect(
      audPage.getByText(
        'Mode hanya-baca: hanya Ketua / Admin atau Sekretaris yang dapat mengubah pengaturan Layar TV.',
      ),
    ).toBeVisible();
    await expect(audPage.getByRole('button', { name: 'Simpan Pengaturan TV' })).toHaveCount(0);
    await expect(audPage.getByLabel('Durasi slide (detik)')).toBeDisabled();

    await assertCleanRuntime(auditorCtx.guards);
  } finally {
    await auditorCtx.context.close();
  }

  // 3b. Bendahara (treasurer): can access Zakat/Kurban write forms, sees TV Settings read-only
  const treasurerCtx = await createIsolatedContext(browser, cloudServer.origin);
  try {
    const trPage = treasurerCtx.page;
    await trPage.goto(treasurerInviteUrl ?? '/');
    await expect(trPage.locator('.role-pill')).toHaveText('Bendahara');
    await trPage.getByRole('tab', { name: 'Daftar' }).click();
    await trPage.getByLabel('Nama lengkap').fill('Bu Bendahara');
    await trPage.getByLabel('Email').fill('bendahara-w3@masjid.id');
    await trPage.getByLabel('Kata sandi').fill('SandiBendaharaW31234');
    await trPage.getByRole('button', { name: 'Daftar & gabung' }).click();
    await expect(trPage.getByRole('heading', { level: 1, name: 'Masjid Al-Hikmah' })).toBeVisible();
    await expect(trPage.locator('.role-pill')).toHaveText('Bendahara');

    await trPage.getByRole('button', { name: 'Masjid', exact: true }).click();
    await trPage
      .locator('.hub-row')
      .filter({ hasText: 'Zakat & Kurban' })
      .getByRole('button', { name: 'Buka' })
      .click();
    await expect(trPage.getByText(/Mode hanya-baca/)).toHaveCount(0);
    await expect(trPage.getByRole('button', { name: '+ Buat Periode Zakat' })).toBeVisible();
    await trPage.getByRole('button', { name: '+ Catat Penerimaan' }).click();
    const trReceiptForm = trPage.getByRole('region', { name: 'Formulir penerimaan zakat' });
    await expect(trReceiptForm.getByRole('button', { name: 'Simpan Penerimaan' })).toBeEnabled();
    await trReceiptForm.getByRole('button', { name: 'Batal' }).click();

    await trPage
      .getByRole('group', { name: 'Pilih modul Zakat atau Kurban' })
      .getByRole('button', { name: 'Kurban', exact: true })
      .click();
    await expect(trPage.getByRole('button', { name: '+ Tambah Hewan' })).toBeEnabled();
    await expect(trPage.getByRole('button', { name: '+ Catat Distribusi Daging' })).toBeEnabled();

    await trPage.getByRole('button', { name: 'Kembali' }).click();
    await trPage.getByRole('button', { name: 'Pengaturan TV' }).click();
    await expect(
      trPage.getByText(
        'Mode hanya-baca: hanya Ketua / Admin atau Sekretaris yang dapat mengubah pengaturan Layar TV.',
      ),
    ).toBeVisible();
    await expect(trPage.getByRole('button', { name: 'Simpan Pengaturan TV' })).toHaveCount(0);
    await expect(trPage.getByLabel('Durasi slide (detik)')).toBeDisabled();

    await assertCleanRuntime(treasurerCtx.guards);
  } finally {
    await treasurerCtx.context.close();
  }

  // 3c. Sekretaris (secretary): can edit & save TV Settings (Jakarta preset, slideSeconds: 6, dark_emerald)
  const secretaryCtx = await createIsolatedContext(browser, cloudServer.origin);
  try {
    const secPage = secretaryCtx.page;
    await secPage.goto(secretaryInviteUrl ?? '/');
    await expect(secPage.locator('.role-pill')).toHaveText('Sekretaris');
    await secPage.getByRole('tab', { name: 'Daftar' }).click();
    await secPage.getByLabel('Nama lengkap').fill('Mas Sekretaris');
    await secPage.getByLabel('Email').fill('sekretaris-w3@masjid.id');
    await secPage.getByLabel('Kata sandi').fill('SandiSekretarisW31234');
    await secPage.getByRole('button', { name: 'Daftar & gabung' }).click();
    await expect(secPage.getByRole('heading', { level: 1, name: 'Masjid Al-Hikmah' })).toBeVisible();
    await expect(secPage.locator('.role-pill')).toHaveText('Sekretaris');

    await secPage.getByRole('button', { name: 'Masjid', exact: true }).click();
    await secPage.getByRole('button', { name: 'Pengaturan TV' }).click();
    await expect(secPage.getByText(/Mode hanya-baca/)).toHaveCount(0);

    await secPage
      .getByRole('group', { name: 'Preset kota Indonesia' })
      .getByRole('button', { name: 'Jakarta' })
      .click();
    await expect(secPage.getByLabel('Lintang (latitude)')).toHaveValue('-6.2088');
    await expect(secPage.getByLabel('Bujur (longitude)')).toHaveValue('106.8456');
    await secPage.getByLabel('Durasi slide (detik)').fill('6');
    await secPage.getByLabel('Tema layar TV').selectOption('dark_emerald');

    const prayerPreview = secPage.getByLabel('Pratinjau jadwal sholat hari ini');
    for (const prayer of OBLIGATORY_PRAYERS) {
      await expect(prayerPreview).toContainText(prayer.label);
    }

    await secPage.getByRole('button', { name: 'Simpan Pengaturan TV' }).click();
    await expect(secPage.getByText('Pengaturan Layar TV berhasil disimpan.')).toBeVisible();

    await assertCleanRuntime(secretaryCtx.guards);
  } finally {
    await secretaryCtx.context.close();
  }

  // 4. Ketua enables publicShowSeasonal -> Logged-out /m/:slug verifies aggregates & ZERO PII leak
  await page.getByRole('button', { name: 'Masjid', exact: true }).click();
  await page.getByRole('button', { name: 'Atur', exact: true }).click();
  await page.getByLabel('Tampilkan total rekap Zakat & Kurban di halaman publik').check();
  await page.getByRole('button', { name: 'Simpan Pengaturan' }).click();
  await expect(
    page.getByText('Pengaturan profil masjid dan halaman publik berhasil disimpan.'),
  ).toBeVisible();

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

    await pubPage.goto('/m/masjid-al-hikmah');
    await expect(pubPage.getByRole('heading', { level: 1, name: 'Masjid Al-Hikmah' })).toBeVisible();
    await expect(pubPage.getByTestId('public-closing-balance')).toHaveText('Rp2.000.000');

    const seasonalRegion = pubPage.getByRole('region', { name: 'Rekap agregat Zakat dan Kurban' });
    await expect(seasonalRegion).toBeVisible();

    const zakatCard = seasonalRegion.getByRole('article', { name: 'Rekap agregat Zakat' });
    await expect(zakatCard).toContainText('Ramadhan 1448H');
    await expect(zakatCard).toContainText('Rp100.000');
    await expect(zakatCard).toContainText('2,8 kg');
    await expect(zakatCard).toContainText('Rp150.000');
    await expect(zakatCard).toContainText('3,5 kg');

    const qurbanCard = seasonalRegion.getByRole('article', { name: 'Rekap agregat Kurban' });
    await expect(qurbanCard).toContainText('Iduladha 1448H');
    await expect(qurbanCard).toContainText('1 ekor');
    await expect(qurbanCard).toContainText('15 kantong');

    await expect.poll(() => publicApiPayloads.length).toBeGreaterThan(0);
    const pubDomHtml = await pubPage.content();
    const pubBodyText = await pubPage.locator('main').innerText();
    const combinedPublicApi = publicApiPayloads.join('\n');
    expect(pubBodyText).not.toContain('—');
    for (const secret of FORBIDDEN_PUBLIC_STRINGS) {
      expect(pubDomHtml).not.toContain(secret);
      expect(pubBodyText).not.toContain(secret);
      expect(combinedPublicApi).not.toContain(secret);
    }

    // Audit /m/:slug in Dark Mode (system dark emulation) across 360x800, 1280x720, and 683x384 (200% zoom)
    await pubPage.emulateMedia({ colorScheme: 'dark' });
    await expect
      .poll(() => pubPage.evaluate(() => document.documentElement.dataset.theme))
      .toBe('dark');
    for (const vp of [
      { width: 360, height: 800 },
      { width: 1280, height: 720 },
      { width: 683, height: 384 },
    ]) {
      await pubPage.setViewportSize(vp);
      const label = `/m/masjid-al-hikmah dark ${String(vp.width)}x${String(vp.height)}`;
      await assertNoHorizontalOverflow(pubPage, label);
      await assertTouchTargetsAccessible(pubPage, label);
    }

    await assertCleanRuntime(publicCtx.guards);
  } finally {
    await publicCtx.context.close();
  }

  // 5. Logged-out TV Display /tv/:slug at 16:9 (1280x720): security headers, local prayers, zero PII, offline resilience
  const tvCtx = await createIsolatedContext(browser, cloudServer.origin);
  try {
    const tvPage = tvCtx.page;
    await tvPage.setViewportSize({ width: 1280, height: 720 });

    const tvApiPayloads: string[] = [];
    tvPage.on('response', (res) => {
      if (res.url().includes('/api/public/')) {
        void res
          .text()
          .then((body) => {
            tvApiPayloads.push(body);
          })
          .catch(() => undefined);
      }
    });

    const tvDocResponse = await tvPage.goto('/tv/masjid-al-hikmah');
    expect(tvDocResponse).not.toBeNull();
    const tvHeaders = tvDocResponse?.headers() ?? {};
    expect(tvHeaders['content-security-policy']).toContain("default-src 'self'");
    expect(tvHeaders['content-security-policy']).toContain("script-src 'self'");
    expect(tvHeaders['content-security-policy']).toContain("object-src 'none'");
    expect(tvHeaders['x-content-type-options']).toBe('nosniff');
    expect(tvHeaders['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(tvHeaders['x-frame-options']).toBe('DENY');

    const tvScreen = tvPage.locator('main.tv-screen');
    await expect(tvScreen).toBeVisible();
    await expect(tvScreen).toHaveAttribute('data-tv-theme', 'dark_emerald');
    await expect(tvPage.getByRole('heading', { level: 1, name: 'Masjid Al-Hikmah' })).toBeVisible();
    await expect(tvPage.getByTestId('tv-clock')).toHaveText(/^\d{2}:\d{2}:\d{2}$/);
    await expect(tvPage.getByTestId('tv-next-prayer')).toContainText('Menuju ');
    await expect(tvPage.getByTestId('tv-countdown')).toHaveText(/^\d{2}:\d{2}:\d{2}$/);

    for (const prayer of OBLIGATORY_PRAYERS) {
      const card = tvPage.locator(`li[data-prayer-key="${prayer.key}"]`);
      await expect(card).toContainText(prayer.label);
      await expect(card.locator('.tv-prayer-time')).toHaveText(/^\d{2}:\d{2}$/);
    }

    const slidePanel = tvPage.locator('section.tv-slide-panel');
    await expect(slidePanel).toBeVisible();
    await expect(slidePanel).toHaveAttribute('data-slide-kind', 'cash');
    await expect(tvPage.getByTestId('tv-cash-balance')).toHaveText('Rp2.000.000');

    await expect.poll(() => tvApiPayloads.length).toBeGreaterThan(0);
    const tvDomHtml = await tvPage.content();
    const tvBodyText = await tvScreen.innerText();
    const combinedTvApi = tvApiPayloads.join('\n');
    expect(tvBodyText).not.toContain('—');
    for (const secret of FORBIDDEN_PUBLIC_STRINGS) {
      expect(tvDomHtml).not.toContain(secret);
      expect(tvBodyText).not.toContain(secret);
      expect(combinedTvApi).not.toContain(secret);
    }

    await assertNoHorizontalOverflow(tvPage, '/tv/masjid-al-hikmah 1280x720');
    await assertTouchTargetsAccessible(tvPage, '/tv/masjid-al-hikmah 1280x720');

    // Confirm TV snapshot was persisted in localStorage via read-cache.ts
    const hasTvCache = await tvPage.evaluate(
      () => window.localStorage.getItem('masjid-lokal:v2:cache:money2:last:tv:masjid-al-hikmah') !== null,
    );
    expect(hasTvCache).toBe(true);

    // 5a. Live offline event: setOffline(true) -> "Menunggu sinyal" appears, clock still ticks, prayers & slide remain alive
    await tvCtx.context.setOffline(true);
    await expect(tvPage.getByTestId('tv-signal-status')).toContainText('Menunggu sinyal');
    const clockBeforeTick = (await tvPage.getByTestId('tv-clock').textContent()) ?? '';
    await expect
      .poll(async () => (await tvPage.getByTestId('tv-clock').textContent()) ?? '', {
        timeout: 4_000,
      })
      .not.toBe(clockBeforeTick);
    await expect(tvPage.getByTestId('tv-cash-balance')).toHaveText('Rp2.000.000');
    for (const prayer of OBLIGATORY_PRAYERS) {
      await expect(tvPage.locator(`li[data-prayer-key="${prayer.key}"]`)).toContainText(
        prayer.label,
      );
    }

    // Reconnect clears "Menunggu sinyal"
    await tvCtx.context.setOffline(false);
    await expect(tvPage.getByTestId('tv-signal-status')).toHaveCount(0);

    // 5b. Reload while /api/public/*/tv is blocked -> cold-start fallback loads cached snapshot cleanly
    await tvPage.route('**/api/public/*/tv', (route) => route.abort());
    await tvPage.reload();
    await expect(tvPage.getByTestId('tv-signal-status')).toContainText('Menunggu sinyal');
    await expect(tvPage.getByRole('heading', { level: 1, name: 'Masjid Al-Hikmah' })).toBeVisible();
    await expect(tvPage.getByTestId('tv-clock')).toHaveText(/^\d{2}:\d{2}:\d{2}$/);
    await expect(tvPage.getByTestId('tv-countdown')).toHaveText(/^\d{2}:\d{2}:\d{2}$/);
    await expect(tvPage.getByTestId('tv-cash-balance')).toHaveText('Rp2.000.000');
    for (const prayer of OBLIGATORY_PRAYERS) {
      await expect(tvPage.locator(`li[data-prayer-key="${prayer.key}"]`)).toContainText(
        prayer.label,
      );
    }
    await assertNoHorizontalOverflow(tvPage, '/tv/masjid-al-hikmah offline-cached 1280x720');
    await tvPage.unroute('**/api/public/*/tv');

    await assertCleanRuntime(tvCtx.guards, { expectedAbortedConsoleErrors: 1 });
  } finally {
    await tvCtx.context.close();
  }

  // 6. Dark Mode ([data-theme="dark"]) persistence across reload + multi-viewport overflow & >=44px touch targets
  await page.getByRole('button', { name: 'Kembali' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Tema Tampilan' })).toBeVisible();

  await page
    .getByRole('group', { name: 'Pilihan tema tampilan' })
    .getByRole('button', { name: 'Gelap', exact: true })
    .click();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.dataset.theme))
    .toBe('dark');
  const storedTheme = await page.evaluate(() =>
    window.localStorage.getItem('masjid-lokal:v2:theme-preference'),
  );
  expect(storedTheme).toBe('dark');

  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Masjid Al-Hikmah' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');

  // Audit SeasonalPage (Zakat & Kurban tabs) in Dark Mode at 360x800, 1280x720, and 683x384 (200% zoom)
  await page.getByRole('button', { name: 'Masjid', exact: true }).click();
  await page
    .locator('.hub-row')
    .filter({ hasText: 'Zakat & Kurban' })
    .getByRole('button', { name: 'Buka' })
    .click();
  await expect(page.getByRole('heading', { level: 2, name: 'Zakat & Kurban' })).toBeVisible();

  for (const vp of [
    { width: 360, height: 800 },
    { width: 1280, height: 720 },
    { width: 683, height: 384 },
  ]) {
    await page.setViewportSize(vp);
    const label = `SeasonalPage Zakat dark ${String(vp.width)}x${String(vp.height)}`;
    await assertNoHorizontalOverflow(page, label);
    await assertTouchTargetsAccessible(page, label);
  }

  await page
    .getByRole('group', { name: 'Pilih modul Zakat atau Kurban' })
    .getByRole('button', { name: 'Kurban', exact: true })
    .click();
  await expect(page.getByRole('article', { name: 'Hewan KAMBING-01' })).toBeVisible();
  for (const vp of [
    { width: 360, height: 800 },
    { width: 1280, height: 720 },
    { width: 683, height: 384 },
  ]) {
    await page.setViewportSize(vp);
    const label = `SeasonalPage Kurban dark ${String(vp.width)}x${String(vp.height)}`;
    await assertNoHorizontalOverflow(page, label);
    await assertTouchTargetsAccessible(page, label);
  }

  // Audit TvSettingsPage in Dark Mode at 360x800, 1280x720, and 683x384 (200% zoom)
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('button', { name: 'Kembali' }).click();
  await page.getByRole('button', { name: 'Pengaturan TV' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Pengaturan Layar TV' })).toBeVisible();

  for (const vp of [
    { width: 360, height: 800 },
    { width: 1280, height: 720 },
    { width: 683, height: 384 },
  ]) {
    await page.setViewportSize(vp);
    const label = `TvSettingsPage dark ${String(vp.width)}x${String(vp.height)}`;
    await assertNoHorizontalOverflow(page, label);
    await assertTouchTargetsAccessible(page, label);
  }

  await assertCleanRuntime(runtimeGuards, { allowedHttpErrorStatuses: [400, 409] });
});
