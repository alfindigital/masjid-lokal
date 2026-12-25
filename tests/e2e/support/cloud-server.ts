import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import {
  test as base,
  expect,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { Miniflare } from 'miniflare';

const WORKER_BUNDLE_PATH = resolve('dist/worker/index.js');
const ASSETS_DIR_PATH = resolve('dist/client');
const INDEX_HTML_PATH = resolve(ASSETS_DIR_PATH, 'index.html');
const MIGRATIONS_DIR_PATH = resolve('migrations');

function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = '';
  let inSingleQuote = false;
  let inLineComment = false;

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i] ?? '';
    const next = sql[i + 1] ?? '';

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        current += ch;
      }
      continue;
    }

    if (!inSingleQuote && ch === '-' && next === '-') {
      inLineComment = true;
      i += 1;
      continue;
    }

    if (ch === "'") {
      current += ch;
      if (inSingleQuote && next === "'") {
        current += next;
        i += 1;
      } else {
        inSingleQuote = !inSingleQuote;
      }
      continue;
    }

    if (!inSingleQuote && ch === ';') {
      const trimmed = current.trim();
      if (/^CREATE TRIGGER\b/i.test(trimmed) && !/\bEND$/i.test(trimmed)) {
        current += ch;
        continue;
      }
      if (trimmed.length > 0) statements.push(trimmed);
      current = '';
      continue;
    }

    current += ch;
  }

  const tail = current.trim();
  if (tail.length > 0) statements.push(tail);
  return statements;
}

export interface CspViolationRecord {
  violatedDirective: string;
  effectiveDirective: string;
  blockedURI: string;
}

export interface HttpErrorRecord {
  method: string;
  path: string;
  status: number;
}

export interface RuntimeGuards {
  pageErrors: string[];
  consoleErrors: string[];
  externalRequests: string[];
  httpErrors: HttpErrorRecord[];
  pages: Set<Page>;
}

export interface CloudServerHandle {
  origin: string;
  close: () => Promise<void>;
}

export async function startCloudServer(): Promise<CloudServerHandle> {
  let bundle: string;
  let migrationStatements: string[];
  try {
    bundle = readFileSync(WORKER_BUNDLE_PATH, 'utf8');
    readFileSync(INDEX_HTML_PATH, 'utf8');
    const migrationFiles = readdirSync(MIGRATIONS_DIR_PATH)
      .filter((file) => file.endsWith('.sql'))
      .sort();
    if (migrationFiles.length === 0) {
      throw new Error('No SQL migration files found in migrations/');
    }
    migrationStatements = migrationFiles.flatMap((file) =>
      splitSqlStatements(readFileSync(resolve(MIGRATIONS_DIR_PATH, file), 'utf8')),
    );
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `E2E_MISSING_BUILD: Jalankan 'npm run build' terlebih dahulu sebelum menjalankan test:e2e (${detail}).`,
      { cause: err },
    );
  }

  const mf = new Miniflare({
    host: 'localhost',
    port: 0,
    enableDevRegistry: false,
    telemetry: { enabled: false },
    workers: [
      {
        config: {
          name: 'masjid-lokal',
          compatibilityDate: '2026-12-01',
          manifest: {
            mainModule: 'index.js',
            modules: {
              'index.js': {
                type: 'esm',
                contents: bundle,
              },
            },
          },
          env: {
            ASSETS: { type: 'assets' },
            ENABLE_FOREIGN_CURRENCY: { type: 'text', value: 'true' },
            DB: { type: 'd1', id: 'e2e-masjid-db' },
          },
          assets: {
            directory: ASSETS_DIR_PATH,
            hasUserWorker: true,
            notFoundHandling: '404-page',
            runWorkerFirst: [
              '/*',
              '!/assets/*',
              '!/icon.svg',
              '!/icon-192.png',
              '!/icon-512.png',
              '!/manifest.webmanifest',
            ],
          },
        },
      },
    ],
  });

  try {
    const readyUrl = await mf.ready;
    const db = await mf.getD1Database('DB');
    if (migrationStatements.length > 0) {
      await db.batch(migrationStatements.map((stmt) => db.prepare(stmt)));
    }
    const origin = `http://localhost:${readyUrl.port}`;
    return {
      origin,
      close: async () => {
        await mf.dispose();
      },
    };
  } catch (err) {
    await mf.dispose();
    throw err;
  }
}

export async function installContextGuards(
  context: BrowserContext,
  origin: string,
): Promise<RuntimeGuards> {
  const guards: RuntimeGuards = {
    pageErrors: [],
    consoleErrors: [],
    externalRequests: [],
    httpErrors: [],
    pages: new Set<Page>(),
  };

  await context.addInitScript(() => {
    const win = window as unknown as {
      __cspViolations?: CspViolationRecord[];
      __copiedTexts?: string[];
    };
    win.__cspViolations = [];
    win.__copiedTexts = [];

    window.addEventListener('securitypolicyviolation', (event) => {
      win.__cspViolations?.push({
        violatedDirective: event.violatedDirective,
        effectiveDirective: event.effectiveDirective,
        blockedURI: event.blockedURI,
      });
    });

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: (text: string) => {
          win.__copiedTexts?.push(text);
          return Promise.resolve();
        },
      },
    });
  });

  const bindPage = (page: Page) => {
    guards.pages.add(page);
    page.on('pageerror', (err) => {
      guards.pageErrors.push(err.message);
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        guards.consoleErrors.push(msg.text());
      }
    });
    page.on('response', (res) => {
      const status = res.status();
      if (status >= 400) {
        let path = res.url();
        try {
          path = new URL(res.url()).pathname;
        } catch {
          // Keep raw URL string when parsing fails.
        }
        guards.httpErrors.push({
          method: res.request().method(),
          path,
          status,
        });
      }
    });
    page.on('request', (req) => {
      const url = req.url();
      if (
        !url.startsWith(origin) &&
        !url.startsWith('data:') &&
        !url.startsWith('blob:') &&
        !url.startsWith('about:')
      ) {
        guards.externalRequests.push(url);
      }
    });
  };

  for (const existing of context.pages()) {
    bindPage(existing);
  }
  context.on('page', bindPage);

  return guards;
}

export async function createIsolatedContext(
  browser: Browser,
  origin: string,
): Promise<{ context: BrowserContext; page: Page; guards: RuntimeGuards }> {
  const context = await browser.newContext({ baseURL: origin });
  const guards = await installContextGuards(context, origin);
  const page = await context.newPage();
  return { context, page, guards };
}

export async function readCspViolations(guards: RuntimeGuards): Promise<CspViolationRecord[]> {
  const all: CspViolationRecord[] = [];
  for (const page of guards.pages) {
    if (page.isClosed()) continue;
    try {
      const items = await page.evaluate(() => {
        const win = window as unknown as { __cspViolations?: CspViolationRecord[] };
        return win.__cspViolations ?? [];
      });
      all.push(...items);
    } catch {
      // Page navigated or closed mid-check; ignore evaluation error.
    }
  }
  return all;
}

export async function readCopiedTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const win = window as unknown as { __copiedTexts?: string[] };
    return win.__copiedTexts ?? [];
  });
}

const HTTP_CONSOLE_ERROR_RE = /^Failed to load resource: the server responded with a status of (\d{3})/;
const ABORTED_CONSOLE_ERROR_PREFIX = 'Failed to load resource: net::ERR_';

export async function assertCleanRuntime(
  guards: RuntimeGuards,
  options?: {
    allowedHttpErrorStatuses?: readonly number[];
    expectedAbortedConsoleErrors?: number;
  },
): Promise<void> {
  const violations = await readCspViolations(guards);
  expect(violations, 'Expected 0 CSP violations').toEqual([]);
  expect(guards.pageErrors, 'Expected 0 uncaught page errors').toEqual([]);
  expect(guards.externalRequests, 'Expected 0 external network requests').toEqual([]);

  const allowed = new Set(options?.allowedHttpErrorStatuses ?? []);
  const unexpectedHttpErrors = guards.httpErrors.filter((item) => {
    if (item.method === 'GET' && item.path === '/api/auth/me' && item.status === 401) {
      return false;
    }
    return !allowed.has(item.status);
  });
  expect(unexpectedHttpErrors, 'Expected 0 unexpected HTTP 4xx/5xx responses').toEqual([]);

  const observedAllowedStatuses = new Set(
    guards.httpErrors
      .filter(
        (item) =>
          (item.method === 'GET' && item.path === '/api/auth/me' && item.status === 401) ||
          allowed.has(item.status),
      )
      .map((item) => item.status),
  );
  const abortedConsoleErrors: string[] = [];
  const unexpectedConsoleErrors = guards.consoleErrors.filter((text) => {
    const match = HTTP_CONSOLE_ERROR_RE.exec(text);
    if (match?.[1] !== undefined) {
      const status = Number(match[1]);
      return !observedAllowedStatuses.has(status);
    }
    if (text.startsWith(ABORTED_CONSOLE_ERROR_PREFIX)) {
      abortedConsoleErrors.push(text);
      return false;
    }
    return true;
  });
  expect(
    abortedConsoleErrors.length,
    'Expected exact count of intentionally aborted network console errors',
  ).toBe(options?.expectedAbortedConsoleErrors ?? 0);
  expect(unexpectedConsoleErrors, 'Expected 0 unexpected console errors').toEqual([]);
}

interface CloudFixtures {
  cloudServer: CloudServerHandle;
  runtimeGuards: RuntimeGuards;
}

export const test = base.extend<CloudFixtures>({
  // eslint-disable-next-line no-empty-pattern
  cloudServer: async ({}, use) => {
    const server = await startCloudServer();
    try {
      await use(server);
    } finally {
      await server.close();
    }
  },
  baseURL: async ({ cloudServer }, use) => {
    await use(cloudServer.origin);
  },
  runtimeGuards: async ({ context, cloudServer }, use) => {
    const guards = await installContextGuards(context, cloudServer.origin);
    await use(guards);
  },
});

export { expect };

export async function registerUserAndCreateMasjid(
  page: Page,
  input: {
    userName: string;
    email: string;
    password: string;
    masjidName: string;
    slug?: string;
    city?: string;
    address?: string;
    startDate?: string;
    currency?: string;
  },
): Promise<void> {
  await page.goto('/');
  await page.getByRole('tab', { name: 'Daftar' }).click();
  await page.getByLabel('Nama lengkap').fill(input.userName);
  await page.getByLabel('Email').fill(input.email);
  await page.getByLabel('Kata sandi').fill(input.password);
  await page.getByRole('button', { name: 'Daftar akun' }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Buat Masjid Baru' })).toBeVisible();
  await page.getByLabel('Nama masjid').fill(input.masjidName);
  if (input.slug !== undefined) {
    await page.getByLabel('Tautan publik (slug)').fill(input.slug);
  }
  if (input.city !== undefined) {
    await page.getByLabel('Kota / Kabupaten (opsional)').fill(input.city);
  }
  if (input.address !== undefined) {
    await page.getByLabel('Alamat lengkap (opsional)').fill(input.address);
  }
  if (input.currency && input.currency !== 'IDR') {
    await page.getByLabel('Mata uang', {exact:true}).selectOption(input.currency);
    await page.getByLabel('Saya memilih').check();
  }
  if (input.startDate !== undefined) {
    await page.getByLabel('Mulai pembukuan').fill(input.startDate);
  }
  await page.getByRole('button', { name: 'Buat masjid & mulai' }).click();
  await expect(page.getByRole('heading', { level: 1, name: input.masjidName })).toBeVisible();
}

export function isPngMagicHeader(bytes: Uint8Array): boolean {
  const expected = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < expected.length) return false;
  return expected.every((val, idx) => bytes[idx] === val);
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const typeBytes = Buffer.from(type, 'ascii');
  const lengthBuf = Buffer.alloc(4);
  lengthBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBytes, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lengthBuf, typeBytes, Buffer.from(data), crcBuf]);
}

/** Generates a real valid RGBA PNG buffer in memory using node:zlib. */
export function makeTestPngBuffer(
  width = 64,
  height = 64,
  rgba: readonly [number, number, number, number] = [20, 90, 69, 255],
): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = 1 + width * 4;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < width; x += 1) {
      const px = rowStart + 1 + x * 4;
      raw[px] = rgba[0];
      raw[px + 1] = rgba[1];
      raw[px + 2] = rgba[2];
      raw[px + 3] = rgba[3];
    }
  }
  const compressed = deflateSync(raw);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export async function assertNoHorizontalOverflow(page: Page, contextLabel: string): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    metrics.scrollWidth,
    `Horizontal overflow detected on ${contextLabel}: scrollWidth=${String(metrics.scrollWidth)} > innerWidth=${String(metrics.innerWidth)}`,
  ).toBeLessThanOrEqual(metrics.innerWidth);
}

export async function assertTouchTargetsAccessible(
  page: Page,
  contextLabel: string,
): Promise<void> {
  const failures = await page.evaluate(() => {
    const selector = [
      'button',
      'a[href]',
      'input:not([type="checkbox"]):not([type="radio"])',
      'select',
      'textarea',
      '.field-check label',
      '.choice-item label',
      'summary',
    ].join(', ');

    const bad: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>(selector)) {
      const rect = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (rect.width === 0 || rect.height === 0) continue;
      if (rect.width < 43.5 || rect.height < 43.5) {
        const name = (el.getAttribute('aria-label') ?? el.textContent).trim().slice(0, 40);
        bad.push(`${el.tagName.toLowerCase()}("${name}") ${String(Math.round(rect.width))}x${String(Math.round(rect.height))}`);
      }
    }
    return bad;
  });

  expect(
    failures,
    `Touch target <44px on ${contextLabel}: ${failures.join(', ')}`,
  ).toEqual([]);
}
