import { describe, expect, test } from 'vitest';
import { createWorkerApp, isClientRoutePath } from '../../src/worker/app';
import type { WorkerEnv } from '../../src/worker/env';

interface AssetsRecorder {
  env: Pick<WorkerEnv, 'ASSETS'> & { ASSETS: Fetcher };
  requestedPaths: string[];
}

// Mimics Workers Static Assets with not_found_handling "404-page".
function fakeAssets(): AssetsRecorder {
  const requestedPaths: string[] = [];
  const pages = new Map<string, string>([
    ['/', 'MARKETING-HOME'],
    ['/app-shell/', 'APP-SHELL'],
    ['/robots.txt', 'robots'],
  ]);
  const assets = {
    fetch: (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const request = new Request(input, init);
      const path = new URL(request.url).pathname;
      requestedPaths.push(path);
      const body = pages.get(path);
      if (body !== undefined) {
        return Promise.resolve(new Response(body, { status: 200 }));
      }
      return Promise.resolve(new Response('NOT-FOUND-PAGE', { status: 404 }));
    },
  };
  return { env: { ASSETS: assets }, requestedPaths };
}

async function get(path: string, method = 'GET') {
  const recorder = fakeAssets();
  const app = createWorkerApp();
  const response = await app.fetch(
    new Request(`http://localhost${path}`, { method }),
    { DB: {} as D1Database, ...recorder.env },
  );
  return { response, text: await response.text(), requestedPaths: recorder.requestedPaths };
}

describe('client route families get the app shell, not the marketing page', () => {
  test.each(['/m/masjid-al-ikhlas', '/tv/masjid-al-ikhlas', '/gabung/abc123token', '/m/x/'])(
    '%s serves /app-shell/ with status 200',
    async (path) => {
      const result = await get(path);
      expect(result.response.status).toBe(200);
      expect(result.text).toBe('APP-SHELL');
      expect(result.requestedPaths).toEqual(['/app-shell/']);
    },
  );

  test('keeps the strict security headers on the app shell', async () => {
    const { response } = await get('/tv/masjid-al-ikhlas');
    expect(response.headers.get('content-security-policy')).toContain("script-src 'self'");
    expect(response.headers.get('content-security-policy')).toContain("style-src 'self'");
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('x-frame-options')).toBe('DENY');
  });

  test('"/" still gets the prerendered signed-out page', async () => {
    const result = await get('/');
    expect(result.text).toBe('MARKETING-HOME');
    expect(result.requestedPaths).toEqual(['/']);
  });

  test.each(['/nonsense', '/m/', '/m', '/tv/a/b', '/gabung/', '/mm/x', '/app/m/x'])(
    '%s falls through to the real 404 page with status 404',
    async (path) => {
      const result = await get(path);
      expect(result.response.status).toBe(404);
      expect(result.text).toBe('NOT-FOUND-PAGE');
      expect(result.requestedPaths).not.toContain('/app-shell/');
      expect(result.response.headers.get('content-security-policy')).toContain(
        "default-src 'self'",
      );
    },
  );

  test('non-read methods on client routes never reach the shell', async () => {
    const result = await get('/m/masjid-al-ikhlas', 'POST');
    expect(result.response.status).toBe(404);
    expect(result.requestedPaths).not.toContain('/app-shell/');
  });

  test('static files still pass through unchanged', async () => {
    const result = await get('/robots.txt');
    expect(result.text).toBe('robots');
  });

  test('isClientRoutePath matches exactly one segment under /m, /tv and /gabung', () => {
    expect(isClientRoutePath('/m/a')).toBe(true);
    expect(isClientRoutePath('/tv/a/')).toBe(true);
    expect(isClientRoutePath('/gabung/t')).toBe(true);
    expect(isClientRoutePath('/m/')).toBe(false);
    expect(isClientRoutePath('/m/a/b')).toBe(false);
    expect(isClientRoutePath('/x/a')).toBe(false);
  });
});
