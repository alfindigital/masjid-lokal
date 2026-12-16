import { createHash } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { buildPrecacheManifest, renderServiceWorker } from '../../scripts/lib/precache.mjs';
import {
  CACHE_PREFIX, cacheName, installShell, shellResponseUrl, staleShellCaches, verifyShell,
  type CacheLike, type PrecacheManifest, type ShellDeps,
} from '../../src/offline/shell-cache';

// T08 / TECH_SPEC §1.2, §5: the worker installs the whole shell or nothing, verifies
// every cached byte before readiness is claimed, and never touches foreign caches.

const SCOPE = 'https://masjid.example/app/';
const enc = (value: string) => new TextEncoder().encode(value);
const WORKER_CODE = 'self.worker=1;';

const FILES: Record<string, string> = {
  'index.html': '<!doctype html><div id="root"></div>',
  'assets/index-AAAA.js': 'console.log("app")',
  'assets/index-BBBB.css': 'body{margin:0}',
  'manifest.webmanifest': '{"name":"Masjid Lokal"}',
};

function manifest(): PrecacheManifest {
  return buildPrecacheManifest(Object.entries(FILES).map(([path, content]) => ({ path, content: enc(content) })), WORKER_CODE);
}

class FakeCache implements CacheLike {
  readonly store = new Map<string, Response>();
  put(url: string, response: Response): Promise<void> { this.store.set(url, response); return Promise.resolve(); }
  match(url: string): Promise<Response | undefined> { return Promise.resolve(this.store.get(url)?.clone()); }
}

interface Harness { deps: ShellDeps; caches: Map<string, FakeCache>; removed: string[]; fetched: string[] }

/** Network served from `body(path)`; a returned Response replaces the normal one. */
function harness(override: (path: string) => Response | Error | undefined = () => undefined, existing: Record<string, FakeCache> = {}): Harness {
  const caches = new Map(Object.entries(existing));
  const removed: string[] = [];
  const fetched: string[] = [];
  const deps: ShellDeps = {
    fetch: (url) => {
      fetched.push(url);
      const path = url.slice(SCOPE.length);
      const replaced = override(path);
      if (replaced instanceof Error) return Promise.reject(replaced);
      if (replaced !== undefined) return Promise.resolve(replaced);
      const body = FILES[path];
      return Promise.resolve(body === undefined ? new Response('missing', { status: 404 }) : new Response(body, { headers: { 'content-type': 'text/plain' } }));
    },
    open: (name) => {
      const cache = caches.get(name) ?? new FakeCache();
      caches.set(name, cache);
      return Promise.resolve(cache);
    },
    has: (name) => Promise.resolve(caches.has(name)),
    remove: (name) => { removed.push(name); return Promise.resolve(caches.delete(name)); },
    digest: (bytes) => Promise.resolve(createHash('sha256').update(new Uint8Array(bytes)).digest('hex')),
  };
  return { deps, caches, removed, fetched };
}

describe('installShell: all or nothing', () => {
  test('caches every manifest entry with its exact bytes under the versioned cache', async () => {
    const h = harness();
    await installShell(manifest(), SCOPE, h.deps);
    const cache = h.caches.get(cacheName(manifest().version));
    expect(cache?.store.size).toBe(Object.keys(FILES).length);
    expect(await (await cache?.match(`${SCOPE}assets/index-AAAA.js`))?.text()).toBe(FILES['assets/index-AAAA.js']);
  });

  test('fetches with the HTTP cache bypassed so a stale browser cache cannot poison the shell', async () => {
    const requests: RequestInit[] = [];
    const h = harness();
    const fetchSpy: ShellDeps['fetch'] = (url, init) => { requests.push(init ?? {}); return h.deps.fetch(url, init); };
    await installShell(manifest(), SCOPE, { ...h.deps, fetch: fetchSpy });
    expect(requests.every((init) => init.cache === 'reload')).toBe(true);
  });

  test('an HTTP error on one asset rejects the install and deletes the partial new cache', async () => {
    const h = harness((path) => (path === 'assets/index-BBBB.css' ? new Response('nope', { status: 500 }) : undefined));
    await expect(installShell(manifest(), SCOPE, h.deps)).rejects.toThrow(/SHELL_INSTALL_FAILED.*assets\/index-BBBB\.css/);
    expect(h.removed).toEqual([cacheName(manifest().version)]);
    expect(h.caches.has(cacheName(manifest().version))).toBe(false);
  });

  test('a truncated asset (200 but partial body) rejects the install by hash', async () => {
    const h = harness((path) => (path === 'assets/index-AAAA.js' ? new Response('console.lo') : undefined));
    await expect(installShell(manifest(), SCOPE, h.deps)).rejects.toThrow(/SHELL_INSTALL_FAILED.*assets\/index-AAAA\.js/);
    expect(h.caches.has(cacheName(manifest().version))).toBe(false);
  });

  test('a network error rejects the install', async () => {
    const h = harness((path) => (path === 'index.html' ? new TypeError('Failed to fetch') : undefined));
    await expect(installShell(manifest(), SCOPE, h.deps)).rejects.toThrow(/SHELL_INSTALL_FAILED/);
  });

  // Fix round 1: same entries + different worker code used to give the same cache name;
  // a failed install must never delete a cache that existed before it started.
  test('a failed install never deletes a same-name cache that existed before the install', async () => {
    const active = new FakeCache();
    await active.put(`${SCOPE}index.html`, new Response('active shell'));
    const name = cacheName(manifest().version);
    const h = harness((path) => (path === 'assets/index-AAAA.js' ? new Response('console.lo') : undefined), { [name]: active });
    await expect(installShell(manifest(), SCOPE, h.deps)).rejects.toThrow(/SHELL_INSTALL_FAILED/);
    expect(h.removed).not.toContain(name);
    expect(await (await h.caches.get(name)?.match(`${SCOPE}index.html`))?.text()).toBe('active shell');
  });

  test('a failed update install leaves the old active cache untouched', async () => {
    const old = new FakeCache();
    await old.put(`${SCOPE}index.html`, new Response('old shell'));
    const h = harness((path) => (path === 'manifest.webmanifest' ? new Response('', { status: 503 }) : undefined), { [`${CACHE_PREFIX}old`]: old });
    await expect(installShell(manifest(), SCOPE, h.deps)).rejects.toThrow();
    expect(h.removed).not.toContain(`${CACHE_PREFIX}old`);
    expect(await (await h.caches.get(`${CACHE_PREFIX}old`)?.match(`${SCOPE}index.html`))?.text()).toBe('old shell');
  });
});

describe('verifyShell: readiness only after every cached byte matches', () => {
  test('a complete cache verifies and reports its version', async () => {
    const h = harness();
    await installShell(manifest(), SCOPE, h.deps);
    expect(await verifyShell(manifest(), SCOPE, h.deps)).toEqual({ ok: true, version: manifest().version, problems: [] });
  });

  test('a missing entry fails verification', async () => {
    const h = harness();
    await installShell(manifest(), SCOPE, h.deps);
    h.caches.get(cacheName(manifest().version))?.store.delete(`${SCOPE}index.html`);
    const result = await verifyShell(manifest(), SCOPE, h.deps);
    expect(result.ok).toBe(false);
    expect(result.problems.join('\n')).toMatch(/index\.html missing/);
  });

  test('a corrupted cached body fails verification', async () => {
    const h = harness();
    await installShell(manifest(), SCOPE, h.deps);
    await h.caches.get(cacheName(manifest().version))?.put(`${SCOPE}assets/index-BBBB.css`, new Response('body{'));
    const result = await verifyShell(manifest(), SCOPE, h.deps);
    expect(result.ok).toBe(false);
    expect(result.problems.join('\n')).toMatch(/assets\/index-BBBB\.css differs/);
  });

  test('an absent cache fails verification without creating one', async () => {
    const h = harness();
    const result = await verifyShell(manifest(), SCOPE, h.deps);
    expect(result.ok).toBe(false);
    expect(h.caches.size).toBe(0);
  });
});

describe('cache cleanup touches only older shell caches', () => {
  test('only other masjid-lokal shell caches are stale; the current and foreign caches are kept', () => {
    const current = cacheName('v2');
    expect(staleShellCaches([cacheName('v1'), current, 'other-app-cache', 'masjid-lokal-user-data'], current)).toEqual([cacheName('v1')]);
  });
});

describe('fetch routing from the cached shell', () => {
  const m = manifest();

  test('a same-origin navigation is answered with the cached index.html (hash routing)', () => {
    expect(shellResponseUrl({ url: `${SCOPE}?x=1`, method: 'GET', mode: 'navigate' }, SCOPE, m)).toBe(`${SCOPE}index.html`);
  });

  test('a precached asset is answered from the cache', () => {
    expect(shellResponseUrl({ url: `${SCOPE}assets/index-AAAA.js`, method: 'GET', mode: 'cors' }, SCOPE, m)).toBe(`${SCOPE}assets/index-AAAA.js`);
  });

  test('a cross-origin, non-GET or unknown request is left to the network', () => {
    expect(shellResponseUrl({ url: 'https://evil.example/app/index.html', method: 'GET', mode: 'navigate' }, SCOPE, m)).toBeNull();
    expect(shellResponseUrl({ url: `${SCOPE}assets/index-AAAA.js`, method: 'POST', mode: 'cors' }, SCOPE, m)).toBeNull();
    expect(shellResponseUrl({ url: `${SCOPE}sw.js`, method: 'GET', mode: 'same-origin' }, SCOPE, m)).toBeNull();
  });
});

describe('build-side manifest generation', () => {
  test('lists every emitted file except sw.js, sorted, with a content-derived version', () => {
    const files = [{ path: 'sw.js', content: enc('x') }, { path: 'b.js', content: enc('b') }, { path: 'a.css', content: enc('a') }];
    const generated = buildPrecacheManifest(files, WORKER_CODE);
    expect(generated.entries.map((entry) => entry.url)).toEqual(['a.css', 'b.js']);
    const changed = buildPrecacheManifest([...files.slice(0, 2), { path: 'a.css', content: enc('A') }], WORKER_CODE);
    expect(changed.version).not.toBe(generated.version);
  });

  test('a release that changes only the worker code gets a new version (and cache name)', () => {
    const files = [{ path: 'index.html', content: enc('x') }];
    expect(buildPrecacheManifest(files, 'self.v=1;').version).not.toBe(buildPrecacheManifest(files, 'self.v=2;').version);
  });

  test('the rendered worker starts with the manifest the compiled code reads', () => {
    const text = renderServiceWorker(manifest(), 'self.x=1;');
    expect(text.split('\n')[0]).toBe(`const __PRECACHE_MANIFEST__ = ${JSON.stringify(manifest())};`);
  });
});
