import { test as base, expect, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { preview, type PreviewServer } from 'vite';

// Serves the production PWA build (`dist`, built by `npm run build`) with
// `vite preview` once per worker and points `baseURL` at it, so specs can use
// `page.goto('/')`. Every test still gets a fresh browser context, so its
// IndexedDB starts empty (A07: no state carried between tests).

interface WorkerFixtures {
  previewOrigin: string;
}

async function startPreview(): Promise<{ server: PreviewServer; origin: string }> {
  const server = await preview({
    configFile: false,
    root: resolve('.'),
    logLevel: 'silent',
    build: { outDir: 'dist' },
    preview: { host: '127.0.0.1', port: 0, strictPort: true, open: false },
  });
  const url = server.resolvedUrls?.local[0];
  if (url === undefined) throw new Error('vite preview did not report a local URL');
  return { server, origin: new URL(url).origin };
}

export const test = base.extend<object, WorkerFixtures>({
  previewOrigin: [
    // eslint-disable-next-line no-empty-pattern -- Playwright requires an object pattern for fixture dependencies.
    async ({}, use) => {
      const { server, origin } = await startPreview();
      await use(origin);
      await server.close();
    },
    { scope: 'worker' },
  ],
  baseURL: async ({ previewOrigin }, use) => {
    await use(previewOrigin);
  },
});

export { expect };

/** A canned response that replaces one path of the preview server. */
export interface Override { status?: number; contentType?: string; body: string }

/** A per-test `vite preview` over `dist` whose responses a test can replace (T08 update drills). */
export interface PreviewHandle {
  origin: string;
  /** Every path that reached the server, in order (query stripped). */
  requests: string[];
  override(path: string, response: Override | null): void;
  close(): Promise<void>;
}

/**
 * Starts a private preview server for tests that change what the server returns
 * (a new sw.js, a failing asset) or shut the server down to prove offline use.
 * Other specs keep the shared worker-scoped server behind `baseURL`.
 */
export async function startPreviewServer(): Promise<PreviewHandle> {
  const overrides = new Map<string, Override>();
  const requests: string[] = [];
  const server = await preview({
    configFile: false,
    root: resolve('.'),
    logLevel: 'silent',
    build: { outDir: 'dist' },
    preview: { host: '127.0.0.1', port: 0, strictPort: true, open: false },
    plugins: [{
      name: 'e2e-overrides',
      configurePreviewServer(previewServer) {
        previewServer.middlewares.use((request, response, next) => {
          const path = (request.url ?? '/').split('?')[0] ?? '/';
          requests.push(path);
          const replaced = overrides.get(path);
          if (replaced === undefined) {
            next();
            return;
          }
          response.statusCode = replaced.status ?? 200;
          response.setHeader('content-type', replaced.contentType ?? 'text/plain; charset=utf-8');
          response.setHeader('cache-control', 'no-store');
          response.end(replaced.body);
        });
      },
    }],
  });
  const url = server.resolvedUrls?.local[0];
  if (url === undefined) throw new Error('vite preview did not report a local URL');
  return {
    origin: new URL(url).origin,
    requests,
    override(path, response) {
      if (response === null) overrides.delete(path);
      else overrides.set(path, response);
    },
    close: () => server.close(),
  };
}

/** Fills the setup form (FR-01) and waits until the book is persisted and shown. */
export async function createBook(page: Page, opening = '1.000.000'): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Nama masjid').fill('Masjid Uji');
  await page.getByLabel('Tanggal mulai').fill('2026-10-01');
  await page.getByLabel('Saldo awal').fill(opening);
  await page.getByRole('button', { name: 'Buat buku' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Masjid Uji' })).toBeVisible();
}

/** Opens the entry form from the summary quick actions. */
export async function openEntryForm(page: Page, kind: 'Uang masuk' | 'Uang keluar' | 'Pindahkan dana'): Promise<void> {
  await page.getByRole('link', { name: 'Ringkasan' }).click();
  await page.getByRole('button', { name: kind }).click();
}

/** Records an income of `amount` (Indonesian grouping) on `date` with category Donasi. */
export async function recordIncome(page: Page, date: string, amount: string): Promise<void> {
  await openEntryForm(page, 'Uang masuk');
  await page.getByLabel('Tanggal transaksi').fill(date);
  await page.getByLabel('Nominal').fill(amount);
  await page.getByLabel('Kategori').selectOption({ label: 'Donasi' });
  await page.getByRole('button', { name: 'Simpan catatan', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Catatan tersimpan' })).toBeVisible();
}

/** The persistent balance figure in the book header. */
export function totalBalance(page: Page) {
  return page.getByTestId('total-balance');
}
