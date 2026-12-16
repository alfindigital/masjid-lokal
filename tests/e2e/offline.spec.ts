import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, openEntryForm, recordIncome, startPreviewServer, test, totalBalance, type PreviewHandle } from './support/app';
import { downloadBackup, setupBook } from './support/backup';
import {
  DIRTY_BLOCK, NOT_READY, READY, RELOAD_NEEDED, SHELL_PREFIX, UPDATED_ELSEWHERE, UPDATE_READY, codeOnlyRelease, hasWaitingWorker,
  marker, markPage, nextRelease, openReady, publish, settleUpdate, shellCaches,
} from './support/offline';

// T08 — FR-10 / NFR-04 / TECH_SPEC §1.2, §3.3, §5 against the production build
// (`vite preview` over dist/, never the dev server), and FR-11 on the portable file.
// PWA: readiness only after the worker controls the page and verified its cache; cold
// reopen from a new page while offline (and with the server shut down); a failed asset
// fetch never claims readiness and never replaces the old cache; updates wait for the
// user, are blocked while the entry form is dirty, and never delete the book.
// Not covered: real network loss (only emulation + a closed server), Android, browser
// storage eviction, and the install prompt (needs PNG icons; not claimed).

test.describe('PWA offline readiness (production build)', () => {
  let server: PreviewHandle | undefined;

  test.afterEach(async () => {
    await server?.close().catch(() => undefined);
    server = undefined;
  });

  test('ready PWA reopens offline and can reach ledger', async ({ context, page }) => {
    await page.goto('/');
    await expect(page.getByText(READY, { exact: true })).toBeVisible();
    await page.close();
    await context.setOffline(true);
    const reopened = await context.newPage();
    await reopened.goto('/');
    await expect(reopened.getByRole('heading', { name: 'Masjid Lokal' })).toBeVisible();
  });

  test('FR-10/NFR-04: after readiness the core loop sends nothing; a new page reopens the book offline with the server gone and records', async ({ context }) => {
    server = await startPreviewServer();
    const page = await openReady(context, server);
    const before = server.requests.length;
    await setupBook(page, 'Masjid Uji');
    await recordIncome(page, '2026-10-17', '200.000');
    await page.getByRole('link', { name: 'Laporan' }).click();
    await page.getByRole('link', { name: 'Data' }).click();
    expect(server.requests.slice(before)).toEqual([]);

    await page.close();
    await server.close();
    await context.setOffline(true);
    const reopened = await context.newPage();
    await reopened.goto(`${server.origin}/`);
    await expect(reopened.getByRole('heading', { level: 1, name: 'Masjid Uji' })).toBeVisible();
    await expect(reopened.getByText(READY, { exact: true })).toBeVisible();
    await recordIncome(reopened, '2026-10-18', '50.000');
    await expect(totalBalance(reopened)).toHaveText('Rp1.250.000');
  });

  test('a failed asset fetch during the first install shows no readiness and keeps no partial cache', async ({ context }) => {
    server = await startPreviewServer();
    server.override('/icon.svg', { status: 500, body: 'gagal' });
    const page = await context.newPage();
    await page.goto(`${server.origin}/`);
    await expect(page.getByRole('heading', { name: 'Masjid Lokal' })).toBeVisible();
    await expect(page.getByText(NOT_READY)).toBeVisible();
    await expect(page.getByText(READY, { exact: true })).toHaveCount(0);
    expect(await shellCaches(page)).toEqual([]);
    expect(await page.evaluate(() => navigator.serviceWorker.controller === null)).toBe(true);
  });

  test('a partial asset fetch during an update keeps the old cache serving and offers no update', async ({ context }) => {
    server = await startPreviewServer();
    const page = await openReady(context, server);
    const oldCaches = await shellCaches(page);
    expect(oldCaches).toHaveLength(1);

    publish(server, await nextRelease('truncated'));
    await settleUpdate(page);
    expect(await hasWaitingWorker(page)).toBe(false);
    await expect(page.getByText(UPDATE_READY)).toHaveCount(0);
    await expect(page.getByText(READY, { exact: true })).toBeVisible();
    expect(await shellCaches(page)).toEqual(oldCaches);

    await page.close();
    await server.close();
    await context.setOffline(true);
    const reopened = await context.newPage();
    await reopened.goto(`${server.origin}/`);
    await expect(reopened.getByRole('heading', { name: 'Masjid Lokal' })).toBeVisible();
    await expect(reopened.getByText(READY, { exact: true })).toBeVisible();
  });

  test('fix round 1: a failed install of a worker-code-only release keeps the active cache and offline reopen', async ({ context }) => {
    server = await startPreviewServer();
    const page = await openReady(context, server);
    const oldCaches = await shellCaches(page);
    publish(server, await codeOnlyRelease());
    await settleUpdate(page);
    expect(await hasWaitingWorker(page)).toBe(false);
    expect(await shellCaches(page)).toEqual(oldCaches);
    await expect(page.getByText(READY, { exact: true })).toBeVisible();

    await page.close();
    await server.close();
    await context.setOffline(true);
    const reopened = await context.newPage();
    await reopened.goto(`${server.origin}/`);
    await expect(reopened.getByRole('heading', { name: 'Masjid Lokal' })).toBeVisible();
    await expect(reopened.getByText(READY, { exact: true })).toBeVisible();
  });

  test('fix round 1: a failed update re-checks the active cache and withdraws readiness when it is gone', async ({ context }) => {
    server = await startPreviewServer();
    const page = await openReady(context, server);
    await page.evaluate(async (prefix) => {
      for (const name of await caches.keys()) if (name.startsWith(prefix)) await caches.delete(name);
    }, SHELL_PREFIX);
    publish(server, await nextRelease('truncated'));
    await settleUpdate(page);
    await expect(page.getByText(NOT_READY)).toBeVisible();
    await expect(page.getByText(READY, { exact: true })).toHaveCount(0);
  });

  test('fix round 1: a hard reload (worker bypassed) asks for a normal reload instead of preparing forever', async ({ context }) => {
    server = await startPreviewServer();
    const page = await openReady(context, server);
    const cdp = await context.newCDPSession(page);
    const loaded = page.waitForEvent('load');
    await cdp.send('Page.reload', { ignoreCache: true });
    await loaded;
    expect(await page.evaluate(() => navigator.serviceWorker.controller === null)).toBe(true);
    await expect(page.getByText(RELOAD_NEEDED)).toBeVisible();
    await expect(page.getByText(READY, { exact: true })).toHaveCount(0);
    await page.reload();
    await expect(page.getByText(READY, { exact: true })).toBeVisible();
  });

  test('TECH_SPEC §3.3: a dirty entry form blocks activation; updating once clean reloads and keeps the book', async ({ context }) => {
    server = await startPreviewServer();
    const page = await openReady(context, server);
    await setupBook(page, 'Masjid Uji');
    const oldCaches = await shellCaches(page);
    const release = await nextRelease('complete');
    publish(server, release);
    await settleUpdate(page);
    await expect(page.getByText(UPDATE_READY)).toBeVisible();
    await expect(page.getByText('Simpan cadangan dulu')).toBeVisible();

    await openEntryForm(page, 'Uang masuk');
    await page.getByLabel('Nominal').fill('75.000');
    const update = page.getByRole('button', { name: 'Perbarui aplikasi' });
    await expect(update).toBeDisabled();
    await expect(page.getByText(DIRTY_BLOCK)).toBeVisible();
    await markPage(page);
    expect(await hasWaitingWorker(page)).toBe(true);
    expect(await shellCaches(page)).toEqual(expect.arrayContaining(oldCaches));
    await expect(page.getByLabel('Nominal')).toHaveValue('75.000');
    expect(await marker(page)).toBe(1);

    await page.getByLabel('Nominal').fill('');
    await expect(update).toBeEnabled();
    const reloaded = page.waitForEvent('load');
    await update.click();
    await reloaded;
    expect(await marker(page)).toBeUndefined();
    await expect(page.getByText(READY, { exact: true })).toBeVisible();
    // activate deletes no database: the book is still there after the switch.
    await expect(page.getByRole('heading', { level: 1, name: 'Masjid Uji' })).toBeVisible();
    expect(await page.evaluate(async () => (await indexedDB.databases()).map((db) => db.name))).toContain('masjid-lokal');
    expect(await shellCaches(page)).toEqual([release.cache]);
  });

  test('an update chosen in another tab never reloads a tab with an unsaved form', async ({ context }) => {
    server = await startPreviewServer();
    const dirtyTab = await openReady(context, server);
    await setupBook(dirtyTab, 'Masjid Uji');
    const otherTab = await openReady(context, server);
    await otherTab.bringToFront();
    publish(server, await nextRelease('complete'));
    await settleUpdate(otherTab);
    await expect(otherTab.getByText(UPDATE_READY)).toBeVisible();

    // AGENTS.md: bring a tab to front before using it (hidden headless tabs get no frames).
    await dirtyTab.bringToFront();
    await expect(dirtyTab.getByText(UPDATE_READY)).toBeVisible();
    await openEntryForm(dirtyTab, 'Uang masuk');
    await dirtyTab.getByLabel('Nominal').fill('75.000');
    await markPage(dirtyTab);
    await otherTab.bringToFront();
    const reloaded = otherTab.waitForEvent('load');
    await otherTab.getByRole('button', { name: 'Perbarui aplikasi' }).click();
    await reloaded;

    await dirtyTab.bringToFront();
    await expect(dirtyTab.getByText(UPDATED_ELSEWHERE)).toBeVisible();
    await expect(dirtyTab.getByRole('button', { name: 'Muat ulang' })).toBeDisabled();
    await expect(dirtyTab.getByLabel('Nominal')).toHaveValue('75.000');
    expect(await marker(dirtyTab)).toBe(1);
  });
});

// FR-11: the portable file is the same app (codec, CSV parser, UI) as a memory session on
// file://, with explicit file save and no HTTP at all during the core loop.
test.describe('portable HTML: full core loop without network', () => {
  const portableUrl = pathToFileURL(resolve('dist-portable/masjid-lokal-offline.html')).href;
  const HTTP_URL = /^https?:/i;
  const CLEAN = 'Sesi ini sama dengan file cadangan yang sudah diuji. Simpan cadangan lagi setelah ada perubahan.';

  test('FR-11: blank session → book → entry → report copy/print/CSV → backup save and read-back, zero HTTP', async ({ browser }, testInfo) => {
    const context = await browser.newContext({ acceptDownloads: true });
    const http: string[] = [];
    const errors: string[] = [];
    context.on('request', (request) => {
      if (HTTP_URL.test(request.url())) http.push(request.url());
    });
    await context.route(HTTP_URL, (route) => route.abort());
    await context.setOffline(true);
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.addInitScript(() => {
      const printed: string[] = [];
      (window as unknown as { __printed: string[] }).__printed = printed;
      window.print = () => { printed.push(document.getElementById('print-report')?.textContent ?? ''); };
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: () => Promise.reject(new DOMException('denied', 'NotAllowedError')) },
      });
    });
    await page.clock.setFixedTime(new Date('2026-10-24T03:00:00.000Z'));
    await page.goto(portableUrl);

    // Default blank session with the backup chooser; nothing is taken from any PWA book.
    await expect(page.getByText('Mode portable')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Buat buku' })).toBeVisible();
    await expect(page.getByLabel('Pilih file cadangan (JSON)')).toBeVisible();
    await expect(page.getByText(READY, { exact: true })).toHaveCount(0);

    await setupBook(page, 'Masjid Portabel');
    await recordIncome(page, '2026-10-17', '200.000');
    await page.getByRole('link', { name: 'Laporan' }).click();
    await page.getByRole('button', { name: 'Salin teks' }).click();
    await expect(page.getByRole('dialog', { name: 'Salin teks laporan' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Cetak / Simpan PDF' }).click();
    const printed = await page.evaluate(() => (window as unknown as { __printed: string[] }).__printed);
    expect(printed).toHaveLength(1);
    expect(printed[0]).toContain('Laporan Kas Masjid Portabel');
    const csv = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Unduh CSV' }).click();
    expect((await csv).suggestedFilename()).toMatch(/\.csv$/);

    const saved = await downloadBackup(page, testInfo, 'portabel.json');
    await page.getByLabel('Pilih file cadangan untuk diuji').setInputFiles(saved);
    await expect(page.getByTestId('portable-banner')).toHaveText(CLEAN);

    expect(http).toEqual([]);
    expect(errors).toEqual([]);
    await context.close();
  });
});

// DL-003 at runtime: a portable file opened from a site keeps its memory session and
// leaves neither a service worker nor an IndexedDB database on that origin.
test.describe('portable HTML served from a site', () => {
  let site: Server | undefined;
  let origin = '';

  test.beforeAll(async () => {
    const html = await readFile(resolve('dist-portable/masjid-lokal-offline.html'));
    site = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(html);
    });
    const listening = site;
    await new Promise<void>((done) => { listening.listen(0, '127.0.0.1', () => { done(); }); });
    origin = `http://127.0.0.1:${String((listening.address() as AddressInfo).port)}`;
  });

  test.afterAll(async () => {
    const listening = site;
    if (listening !== undefined) await new Promise((done) => { listening.close(done); });
  });

  test('registers no service worker and opens no IndexedDB on the serving origin', async ({ page }) => {
    await page.goto(`${origin}/masjid-lokal-offline.html`);
    await setupBook(page, 'Masjid Situs');
    await recordIncome(page, '2026-10-17', '200.000');
    const leftovers = await page.evaluate(async () => ({
      workers: (await navigator.serviceWorker.getRegistrations()).length,
      databases: (await indexedDB.databases()).length,
    }));
    expect(leftovers).toEqual({ workers: 0, databases: 0 });
  });
});
