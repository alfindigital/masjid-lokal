import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { BrowserContext, Page } from '@playwright/test';
import {
  manifestVersion, parseServiceWorkerManifest, renderServiceWorker, sha256Hex, type PrecacheEntry,
} from '../../../scripts/lib/precache.mjs';
import { expect, type Override, type PreviewHandle } from './app';

// Service-worker drill helpers shared by tests/e2e/offline.spec.ts (T08) and
// tests/e2e/recovery-ui.spec.ts (T09 update gating per dirty source).

export const READY = 'Bisa dipakai tanpa internet di perangkat ini.';
export const NOT_READY = 'Belum bisa dipakai tanpa internet di perangkat ini.';
export const UPDATE_READY = 'Versi baru aplikasi siap dipasang.';
export const DIRTY_BLOCK = 'Ada catatan di formulir yang belum disimpan.';
export const UPDATED_ELSEWHERE = 'Aplikasi sudah diperbarui di tab lain.';
export const RELOAD_NEEDED = 'Muat ulang halaman seperti biasa';
export const SHELL_PREFIX = 'masjid-lokal-shell-';

/** Shell caches visible to the page. */
export function shellCaches(page: Page): Promise<string[]> {
  return page.evaluate(async (prefix) => (await caches.keys()).filter((name) => name.startsWith(prefix)), SHELL_PREFIX);
}

/** Asks the browser to check for a new worker and waits until any install attempt settled. */
export async function settleUpdate(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    if (registration === undefined) throw new Error('no service worker registration');
    await registration.update();
    for (let i = 0; i < 200 && registration.installing !== null; i += 1) await new Promise((done) => setTimeout(done, 50));
  });
}

export function hasWaitingWorker(page: Page): Promise<boolean> {
  return page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting != null);
}

export interface Release { cache: string; overrides: Record<string, Override> }

/**
 * A second release derived from the built dist/sw.js: the same worker code with one more
 * precached file. `served` is what the server really returns for that file (the complete
 * text, or a truncated one to simulate a partial asset fetch).
 */
export async function nextRelease(served: 'complete' | 'truncated'): Promise<Release> {
  const text = await readFile(resolve('dist/sw.js'), 'utf8');
  const parsed = parseServiceWorkerManifest(text);
  if (!parsed.ok) throw new Error('dist/sw.js has no precache manifest; run npm run build');
  const body = 'Catatan rilis kedua Masjid Lokal.';
  const entry: PrecacheEntry = { url: 'release-note.txt', sha256: sha256Hex(body), bytes: Buffer.byteLength(body) };
  const entries = [...parsed.manifest.entries, entry].sort((a, b) => (a.url < b.url ? -1 : 1));
  const code = text.slice(text.indexOf('\n') + 1);
  const manifest = { version: manifestVersion(entries, code), entries };
  return {
    cache: `${SHELL_PREFIX}${manifest.version}`,
    overrides: {
      '/sw.js': { contentType: 'text/javascript; charset=utf-8', body: renderServiceWorker(manifest, code) },
      '/release-note.txt': { body: served === 'complete' ? body : body.slice(0, 10) },
    },
  };
}

/**
 * Fix round 1: a release with the same precached files but different worker code, while
 * the server truncates one existing asset, so that release's install fails.
 */
export async function codeOnlyRelease(): Promise<Release> {
  const text = await readFile(resolve('dist/sw.js'), 'utf8');
  const parsed = parseServiceWorkerManifest(text);
  if (!parsed.ok) throw new Error('dist/sw.js has no precache manifest; run npm run build');
  const code = `${text.slice(text.indexOf('\n') + 1)}\n/* release 2: worker code only */`;
  const manifest = { version: manifestVersion(parsed.manifest.entries, code), entries: parsed.manifest.entries };
  return {
    cache: `${SHELL_PREFIX}${manifest.version}`,
    overrides: {
      '/sw.js': { contentType: 'text/javascript; charset=utf-8', body: renderServiceWorker(manifest, code) },
      '/icon.svg': { contentType: 'image/svg+xml', body: '<svg xmlns=' },
    },
  };
}

export function publish(server: PreviewHandle, release: Release): void {
  for (const [path, response] of Object.entries(release.overrides)) server.override(path, response);
}

export async function openReady(context: BrowserContext, server: PreviewHandle): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`${server.origin}/`);
  await expect(page.getByText(READY, { exact: true })).toBeVisible();
  return page;
}

export function markPage(page: Page): Promise<void> {
  return page.evaluate(() => { (window as unknown as { __marker?: number }).__marker = 1; });
}

export function marker(page: Page): Promise<number | undefined> {
  return page.evaluate(() => (window as unknown as { __marker?: number }).__marker);
}

