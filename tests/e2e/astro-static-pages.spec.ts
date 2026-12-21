import {
  assertCleanRuntime,
  assertNoHorizontalOverflow,
  createIsolatedContext,
  expect,
  test,
} from './support/cloud-server';

test('prerendered "/" has the signed-out screen, valid JSON-LD without CSP violations, and routes get the right HTML', async ({
  browser,
  cloudServer,
}) => {
  const { context, page, guards } = await createIsolatedContext(browser, cloudServer.origin);
  try {
    // Raw HTML (no JavaScript) of "/".
    const raw = await (await context.request.get('/')).text();
    expect(raw).toContain('<form');
    expect(raw).toContain('Pertanyaan umum');
    expect(raw).toContain('application/ld+json');

    // Client route families get the minimal shell, nonsense paths get a real 404.
    for (const path of ['/m/masjid-baru', '/tv/masjid-baru', '/gabung/token-contoh']) {
      const res = await context.request.get(path);
      expect(res.status(), path).toBe(200);
      const html = await res.text();
      expect(html, path).toContain('<div id="root"></div>');
      expect(html, path).not.toContain('Pertanyaan umum');
      expect(html, path).toContain('noindex');
    }
    for (const path of ['/halaman-ngawur', '/m/a/b', '/m/']) {
      const res = await context.request.get(path);
      expect(res.status(), path).toBe(404);
      expect(res.headers()['content-security-policy'], path).toContain("script-src 'self'");
      expect(await res.text(), path).toContain('Halaman tidak ditemukan');
    }

    // Browser: guest sees the screen without console errors, CSP violations or overflow.
    const response = await page.goto('/');
    expect(response?.headers()['content-security-policy']).toContain("style-src 'self'");
    await expect(page.getByRole('heading', { level: 1, name: 'Masjid Lokal' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Pertanyaan umum' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Masuk', exact: true }).last()).toBeVisible();
    for (const width of [360, 390, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await assertNoHorizontalOverflow(page, `/ at ${String(width)}px`);
    }
    await assertCleanRuntime(guards);
  } finally {
    await context.close();
  }
});
