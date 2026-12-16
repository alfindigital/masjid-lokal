import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { preview, type PreviewServer } from 'vite';

// T01 / G-PLATFORM (Windows part): both distribution shells load without
// any runtime network request. The portable open/edit/download/reopen cycle
// with the real backup codec lives in portable-save.spec.ts (T06). Android
// real-device checks are manual and documented in docs/release/m0-distribution.md.

const portableUrl = pathToFileURL(resolve('dist-portable/masjid-lokal-offline.html')).href;
const HTTP_URL = /^https?:/i;

// DESIGN_SPEC §6 mismatch copy (TECH_SPEC §1.2 v0.3: mode from build, protocol only warns).
const PORTABLE_SERVED_COPY =
  'File offline ini dibuka dari situs. Data tetap hanya di sesi ini dan tidak disimpan di browser.';
const PWA_OFF_SITE_COPY = 'Versi aplikasi web ini perlu dibuka dari situsnya. Untuk tanpa internet, pakai file offline.';

/** Neither DESIGN_SPEC §6 mismatch message is shown. */
async function expectNoMismatch(page: Page): Promise<void> {
  await expect(page.getByText(PORTABLE_SERVED_COPY)).toHaveCount(0);
  await expect(page.getByText(PWA_OFF_SITE_COPY)).toHaveCount(0);
}

interface NetworkLog {
  httpAttempts: string[];
  pageErrors: string[];
}

/** Blocks every http(s) request, switches the context offline and records attempts. */
async function isolateFromNetwork(context: BrowserContext): Promise<NetworkLog> {
  const log: NetworkLog = { httpAttempts: [], pageErrors: [] };
  context.on('request', (request) => {
    if (HTTP_URL.test(request.url())) log.httpAttempts.push(request.url());
  });
  await context.route(HTTP_URL, (route) => route.abort());
  await context.setOffline(true);
  return log;
}

/** Records uncaught errors, console errors and CSP violations for one page. */
function watchErrors(page: Page, log: NetworkLog): void {
  page.on('pageerror', (error) => log.pageErrors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') log.pageErrors.push(`console: ${message.text()}`);
  });
  page.on('websocket', (socket) => log.httpAttempts.push(socket.url()));
}

test.describe('portable HTML on file URL', () => {
  test('portable opens with no network', async ({ page, context, browser }, testInfo) => {
    const log = await isolateFromNetwork(context);
    watchErrors(page, log);
    await page.route(/^https?:/, (route) => route.abort());
    await page.goto(portableUrl);
    await expect(page.getByRole('heading', { name: 'Masjid Lokal' })).toBeVisible();
    await expect(page.getByText('Mode portable')).toBeVisible();
    await expectNoMismatch(page);
    expect(log.httpAttempts).toEqual([]);
    expect(log.pageErrors).toEqual([]);
    testInfo.annotations.push({ type: 'browser-version', description: browser.version() });
    console.log(`[${testInfo.project.name}] browser version ${browser.version()}`);
  });

  test('portable CSP refuses runtime connections before they reach the network', async ({ page, context }) => {
    const log = await isolateFromNetwork(context);
    await page.goto(portableUrl);
    const outcome = await page.evaluate(async () => {
      const violations: string[] = [];
      document.addEventListener('securitypolicyviolation', (event) => {
        violations.push(event.effectiveDirective);
      });
      let fetchRejected = false;
      try {
        await fetch('https://example.invalid/probe');
      } catch {
        fetchRejected = true;
      }
      await new Promise((done) => setTimeout(done, 100));
      return { fetchRejected, violations };
    });
    expect(outcome.fetchRejected).toBe(true);
    expect(outcome.violations).toContain('connect-src');
    expect(log.httpAttempts).toEqual([]);
  });
});

test.describe('PWA static build via vite preview', () => {
  let server: PreviewServer | undefined;
  let origin = '';

  test.beforeAll(async () => {
    server = await preview({
      configFile: false,
      root: resolve('.'),
      logLevel: 'silent',
      build: { outDir: 'dist' },
      preview: { host: '127.0.0.1', port: 0, strictPort: true, open: false },
    });
    const url = server.resolvedUrls?.local[0];
    if (url === undefined) throw new Error('vite preview did not report a local URL');
    origin = new URL(url).origin;
  });

  test.afterAll(async () => {
    await server?.close();
  });

  test('pwa build shows the shell with only same-origin requests', async ({ page, context }) => {
    const externalAttempts: string[] = [];
    const pageErrors: string[] = [];
    await context.route(HTTP_URL, (route) => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      externalAttempts.push(route.request().url());
      return route.abort();
    });
    page.on('pageerror', (error) => pageErrors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') pageErrors.push(message.text());
    });
    await page.goto(`${origin}/`);
    await expect(page.getByRole('heading', { name: 'Masjid Lokal' })).toBeVisible();
    await expect(page.getByText('Mode aplikasi web')).toBeVisible();
    await expect(page.getByText('Mode portable')).toHaveCount(0);
    await expectNoMismatch(page);
    expect(externalAttempts).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});

// TECH_SPEC §1.2 v0.3 / SECURITY §5: a portable file uploaded to a site or opened by an
// HTML viewer on localhost keeps the portable mode (memory session) and warns.
test.describe('portable HTML served over http', () => {
  let server: Server | undefined;
  let origin = '';

  test.beforeAll(async () => {
    const html = await readFile(resolve('dist-portable/masjid-lokal-offline.html'));
    server = createServer((request, response) => {
      if (request.url === '/' || request.url === '/masjid-lokal-offline.html') {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        response.end(html);
        return;
      }
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('not found');
    });
    const listening = server;
    await new Promise<void>((done, fail) => {
      listening.once('error', fail);
      listening.listen(0, '127.0.0.1', () => {
        done();
      });
    });
    const { port } = listening.address() as AddressInfo;
    origin = `http://127.0.0.1:${String(port)}`;
  });

  test.afterAll(async () => {
    const listening = server;
    if (listening === undefined) return;
    await new Promise<void>((done, fail) => {
      listening.close((error) => {
        if (error === undefined) done();
        else fail(error);
      });
    });
  });

  test('portable served from a site stays portable and shows the mismatch copy', async ({ page, context }) => {
    const externalAttempts: string[] = [];
    const pageErrors: string[] = [];
    context.on('request', (request) => {
      const url = request.url();
      if (!HTTP_URL.test(url) || new URL(url).origin !== origin) externalAttempts.push(url);
    });
    await context.route(HTTP_URL, (route) => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      return route.abort();
    });
    page.on('pageerror', (error) => pageErrors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') pageErrors.push(message.text());
    });
    page.on('websocket', (socket) => externalAttempts.push(socket.url()));
    await page.goto(`${origin}/masjid-lokal-offline.html`);
    await expect(page.getByRole('heading', { name: 'Masjid Lokal' })).toBeVisible();
    await expect(page.getByText('Mode portable')).toBeVisible();
    await expect(page.getByText('Mode aplikasi web')).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: PORTABLE_SERVED_COPY })).toBeVisible();
    await expect(page.getByText(PWA_OFF_SITE_COPY)).toHaveCount(0);
    expect(externalAttempts).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
