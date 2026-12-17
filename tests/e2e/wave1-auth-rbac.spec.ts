import {
  assertCleanRuntime,
  createIsolatedContext,
  expect,
  registerUserAndCreateMasjid,
  test,
} from './support/cloud-server';

test('Wave 1 Auth, Multi-Context WA Invites, RBAC 4 Peran & Last-Admin Guard (FR-01, FR-02, NFR-06)', async ({
  browser,
  cloudServer,
  page,
  runtimeGuards,
}) => {
  // 1. Validate password floor (<10 chars) before registering Ketua / Admin
  await page.goto('/');
  await page.getByRole('tab', { name: 'Daftar' }).click();
  await page.getByLabel('Nama lengkap').fill('Ahmad Ketua');
  await page.getByLabel('Email').fill('ketua@masjid.test');
  await page.getByLabel('Kata sandi').fill('pendek');
  await page.getByRole('button', { name: 'Daftar akun' }).click();
  await expect(page.locator('#auth-password-error')).toHaveText('Kata sandi minimal 10 karakter.');

  // Register Ketua & create masjid
  await registerUserAndCreateMasjid(page, {
    userName: 'Ahmad Ketua',
    email: 'ketua@masjid.test',
    password: 'SandiKetua1234',
    masjidName: 'Masjid Al-Ikhlas',
    slug: 'masjid-al-ikhlas',
    city: 'Bekasi',
    address: 'Jl. Kemakmuran No. 1',
    startDate: '2026-10-01',
  });
  await expect(page.locator('.role-pill')).toHaveText('Ketua / Admin');
  await expect(page.getByTestId('total-balance')).toHaveText('Rp0');

  // Verify HttpOnly session cookie persists on http://localhost across page reload
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Masjid Al-Ikhlas' })).toBeVisible();
  await expect(page.locator('.role-pill')).toHaveText('Ketua / Admin');

  // 2. Ketua creates WA invite links for Bendahara & Pengawas
  await page.getByRole('button', { name: 'Masjid', exact: true }).click();
  await page.getByRole('button', { name: 'Kelola' }).click();
  await expect(
    page.getByRole('heading', { level: 2, name: 'Tim Pengurus & Undangan WA' }),
  ).toBeVisible();

  await page.getByLabel('Peran undangan').selectOption('treasurer');
  await page.getByRole('button', { name: 'Buat Link Undangan WA' }).click();
  await expect(
    page.getByText('Link undangan Bendahara siap dibagikan ke WhatsApp.'),
  ).toBeVisible();
  const treasurerInviteUrl = (
    await page.getByRole('region', { name: 'Link undangan baru' }).locator('.hub-row-sub').textContent()
  )?.trim();
  expect(treasurerInviteUrl).toContain('/gabung/');

  await page.getByLabel('Peran undangan').selectOption('auditor');
  await page.getByRole('button', { name: 'Buat Link Undangan WA' }).click();
  await expect(
    page.getByText('Link undangan Pengawas siap dibagikan ke WhatsApp.'),
  ).toBeVisible();
  const auditorInviteUrl = (
    await page.getByRole('region', { name: 'Link undangan baru' }).locator('.hub-row-sub').textContent()
  )?.trim();
  expect(auditorInviteUrl).toContain('/gabung/');
  expect(auditorInviteUrl).not.toBe(treasurerInviteUrl);

  // 3. Bendahara joins via /gabung/:token in a separate isolated browser context
  const treasurerCtx = await createIsolatedContext(browser, cloudServer.origin);
  try {
    const tPage = treasurerCtx.page;
    await tPage.goto(treasurerInviteUrl ?? '/');
    await expect(tPage.getByText('Masjid Al-Ikhlas')).toBeVisible();
    await expect(tPage.locator('.role-pill')).toHaveText('Bendahara');

    await tPage.getByRole('tab', { name: 'Daftar' }).click();
    await tPage.getByLabel('Nama lengkap').fill('Siti Bendahara');
    await tPage.getByLabel('Email').fill('bendahara@masjid.test');
    await tPage.getByLabel('Kata sandi').fill('SandiBendahara1234');
    await tPage.getByRole('button', { name: 'Daftar & gabung' }).click();

    await expect(tPage.getByRole('heading', { level: 1, name: 'Masjid Al-Ikhlas' })).toBeVisible();
    await expect(tPage.locator('.role-pill')).toHaveText('Bendahara');
    await expect(tPage.getByRole('button', { name: 'Catat', exact: true })).toBeVisible();

    // Bendahara records cash entry
    await tPage
      .getByLabel('Aksi cepat catat kas')
      .getByRole('button', { name: '+ Masuk' })
      .click();
    await tPage.getByLabel('Nominal (Rp)').fill('250000');
    await tPage.getByLabel('Keterangan publik (opsional)').fill('Infak dari Bendahara');
    await tPage.getByRole('button', { name: 'Simpan', exact: true }).click();
    await expect(tPage.getByTestId('total-balance')).toHaveText('Rp250.000');
    await expect(tPage.getByText('Infak dari Bendahara')).toBeVisible();

    // Bendahara cannot see admin-only Publikasi & Tim Pengurus on Masjid Hub
    await tPage.getByRole('button', { name: 'Masjid', exact: true }).click();
    await expect(tPage.getByText('Target Dana Program')).toBeVisible();
    await expect(tPage.getByText('Publikasi & Tim Pengurus')).toHaveCount(0);

    await assertCleanRuntime(treasurerCtx.guards);
  } finally {
    await treasurerCtx.context.close();
  }

  // 4. Verify single-use invite token cannot be reused
  const reuseCtx = await createIsolatedContext(browser, cloudServer.origin);
  try {
    await reuseCtx.page.goto(treasurerInviteUrl ?? '/');
    await expect(
      reuseCtx.page.getByText('Tautan undangan ini sudah pernah digunakan.'),
    ).toBeVisible();
    await assertCleanRuntime(reuseCtx.guards, { allowedHttpErrorStatuses: [410] });
  } finally {
    await reuseCtx.context.close();
  }

  // 5. Pengawas joins via /gabung/:token in a separate isolated context (read-only)
  const auditorCtx = await createIsolatedContext(browser, cloudServer.origin);
  try {
    const aPage = auditorCtx.page;
    await aPage.goto(auditorInviteUrl ?? '/');
    await expect(aPage.locator('.role-pill')).toHaveText('Pengawas');

    await aPage.getByRole('tab', { name: 'Daftar' }).click();
    await aPage.getByLabel('Nama lengkap').fill('Budi Pengawas');
    await aPage.getByLabel('Email').fill('pengawas@masjid.test');
    await aPage.getByLabel('Kata sandi').fill('SandiPengawas1234');
    await aPage.getByRole('button', { name: 'Daftar & gabung' }).click();

    await expect(aPage.getByRole('heading', { level: 1, name: 'Masjid Al-Ikhlas' })).toBeVisible();
    await expect(aPage.locator('.role-pill')).toHaveText('Pengawas');
    await expect(aPage.getByTestId('total-balance')).toHaveText('Rp250.000');
    await expect(aPage.getByText('Infak dari Bendahara')).toBeVisible();

    // Pengawas has 3 tabs only, no Catat tab, no write dock, no Koreksi button
    await expect(aPage.locator('nav.nav-3')).toBeVisible();
    await expect(aPage.getByRole('button', { name: 'Catat', exact: true })).toHaveCount(0);
    await expect(aPage.getByRole('button', { name: '+ Masuk' })).toHaveCount(0);
    await expect(aPage.getByRole('button', { name: 'Koreksi' })).toHaveCount(0);

    // Pengawas can access Export JSON but not CSV/v1 import or Team admin
    await aPage.getByRole('button', { name: 'Masjid', exact: true }).click();
    await expect(aPage.getByText('Publikasi & Tim Pengurus')).toHaveCount(0);
    await aPage
      .locator('.hub-row')
      .filter({ hasText: 'Impor & Ekspor Data' })
      .getByRole('button', { name: 'Buka' })
      .click();
    await expect(aPage.getByRole('button', { name: 'Unduh Cadangan JSON' })).toBeVisible();
    await expect(aPage.getByText('Pratinjau Impor CSV')).toHaveCount(0);

    await assertCleanRuntime(auditorCtx.guards);
  } finally {
    await auditorCtx.context.close();
  }

  // 6. Ketua verifies member list, last-admin guard, and updates Pengawas role -> Sekretaris
  await page.getByRole('button', { name: 'Kembali' }).click();
  await page.getByRole('button', { name: 'Kelola' }).click();
  await expect(page.getByRole('heading', { level: 3, name: 'Daftar Pengurus (3)' })).toBeVisible();

  const ketuaRow = page.locator('.team-member-row').filter({ hasText: 'Ahmad Ketua (Anda)' });
  await expect(ketuaRow.getByLabel('Ubah peran')).toBeDisabled();
  await expect(ketuaRow.getByRole('button', { name: 'Cabut akses' })).toBeDisabled();
  await expect(
    ketuaRow.getByText('Minimal harus ada satu Ketua / Admin aktif pada masjid ini.'),
  ).toBeVisible();

  const pengawasRow = page.locator('.team-member-row').filter({ hasText: 'Budi Pengawas' });
  await pengawasRow.getByLabel('Ubah peran').selectOption('secretary');
  await expect(
    page.getByText('Peran Budi Pengawas diubah menjadi Sekretaris.'),
  ).toBeVisible();
  await expect(pengawasRow.locator('.entry-badge')).toHaveText('Sekretaris');

  // 7. Second admin joins and demotes self to Bendahara -> clean transition with zero 403 errors
  await page.getByLabel('Peran undangan').selectOption('admin');
  await page.getByRole('button', { name: 'Buat Link Undangan WA' }).click();
  await expect(
    page.getByText('Link undangan Ketua / Admin siap dibagikan ke WhatsApp.'),
  ).toBeVisible();
  const secondAdminInviteUrl = (
    await page.getByRole('region', { name: 'Link undangan baru' }).locator('.hub-row-sub').textContent()
  )?.trim();
  expect(secondAdminInviteUrl).toContain('/gabung/');

  const secondAdminCtx = await createIsolatedContext(browser, cloudServer.origin);
  try {
    const a2Page = secondAdminCtx.page;
    await a2Page.goto(secondAdminInviteUrl ?? '/');
    await expect(a2Page.locator('.role-pill')).toHaveText('Ketua / Admin');

    await a2Page.getByRole('tab', { name: 'Daftar' }).click();
    await a2Page.getByLabel('Nama lengkap').fill('Dewi Admin Dua');
    await a2Page.getByLabel('Email').fill('admin2@masjid.test');
    await a2Page.getByLabel('Kata sandi').fill('SandiAdminDua1234');
    await a2Page.getByRole('button', { name: 'Daftar & gabung' }).click();

    await expect(a2Page.getByRole('heading', { level: 1, name: 'Masjid Al-Ikhlas' })).toBeVisible();
    await expect(a2Page.locator('.role-pill')).toHaveText('Ketua / Admin');

    await a2Page.getByRole('button', { name: 'Masjid', exact: true }).click();
    await a2Page.getByRole('button', { name: 'Kelola' }).click();
    await expect(
      a2Page.getByRole('heading', { level: 2, name: 'Tim Pengurus & Undangan WA' }),
    ).toBeVisible();

    const selfAdminRow = a2Page.locator('.team-member-row').filter({ hasText: 'Dewi Admin Dua (Anda)' });
    await expect(selfAdminRow.getByLabel('Ubah peran')).toBeEnabled();
    await selfAdminRow.getByLabel('Ubah peran').selectOption('treasurer');

    await expect(
      a2Page.getByRole('heading', { level: 2, name: 'Program & Kas Masjid' }),
    ).toBeVisible();
    await expect(a2Page.getByText('Peran Anda diubah menjadi Bendahara.')).toBeVisible();
    await expect(a2Page.getByRole('banner').locator('.role-pill')).toHaveText('Bendahara');
    await expect(
      a2Page.getByRole('region', { name: 'Profil masjid dan akun' }).locator('.role-pill'),
    ).toHaveText('Bendahara');
    await expect(a2Page.getByText('Publikasi & Tim Pengurus')).toHaveCount(0);

    await assertCleanRuntime(secondAdminCtx.guards);
  } finally {
    await secondAdminCtx.context.close();
  }

  await assertCleanRuntime(runtimeGuards);
});
