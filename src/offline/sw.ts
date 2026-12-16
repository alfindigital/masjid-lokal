// Service worker of the PWA build (T08, TECH_SPEC §1.2/§3.3/§5, SECURITY §5).
// Compiled by scripts/lib/service-worker-build.mjs into dist/sw.js, whose first line
// defines __PRECACHE_MANIFEST__ from the emitted files. First-party code only.
//
// install  : cache the whole shell, verified by SHA-256, or fail (never activates then).
// activate : take control, then delete older shell caches. Never touches IndexedDB.
// fetch    : navigations → cached index.html; precached assets → cache; rest → network.
// message  : VERIFY re-checks every cached byte; SKIP_WAITING only on the user's choice.
import { messageType, SKIP_WAITING_MESSAGE, VERIFY_MESSAGE, type VerifyReply } from './protocol';
import {
  cacheName, installShell, shellResponseUrl, staleShellCaches, verifyShell,
  type CacheLike, type PrecacheManifest, type ShellDeps,
} from './shell-cache';

declare const __PRECACHE_MANIFEST__: PrecacheManifest;

interface ExtendableEventLike extends Event { waitUntil(promise: Promise<unknown>): void }
interface FetchEventLike extends ExtendableEventLike { readonly request: Request; respondWith(response: Promise<Response>): void }
interface MessageEventLike extends ExtendableEventLike { readonly data: unknown; readonly ports: readonly MessagePort[] }

interface WorkerScope {
  readonly registration: { readonly scope: string };
  readonly clients: { claim(): Promise<void> };
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install' | 'activate', listener: (event: ExtendableEventLike) => void): void;
  addEventListener(type: 'fetch', listener: (event: FetchEventLike) => void): void;
  addEventListener(type: 'message', listener: (event: MessageEventLike) => void): void;
}

const worker = globalThis as unknown as WorkerScope;
const manifest = __PRECACHE_MANIFEST__;
const current = cacheName(manifest.version);

function hex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function openCache(name: string): Promise<CacheLike> {
  const cache = await caches.open(name);
  return {
    put: (url, response) => cache.put(url, response),
    // Vary from the server (e.g. Origin on module scripts) must not hide a cached asset.
    match: (url) => cache.match(url, { ignoreVary: true }),
  };
}

const deps: ShellDeps = {
  fetch: (url, init) => fetch(url, init),
  open: openCache,
  has: (name) => caches.has(name),
  remove: (name) => caches.delete(name),
  digest: async (bytes) => hex(await crypto.subtle.digest('SHA-256', bytes)),
};

worker.addEventListener('install', (event) => {
  // No skipWaiting here: an update waits until the user chooses it (TECH_SPEC §3.3).
  event.waitUntil(installShell(manifest, worker.registration.scope, deps));
});

worker.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    await worker.clients.claim();
    const stale = staleShellCaches(await caches.keys(), current);
    await Promise.all(stale.map((name) => caches.delete(name)));
  })());
});

async function respond(target: string, request: Request): Promise<Response> {
  const cached = await (await openCache(current)).match(target);
  return cached ?? fetch(request);
}

worker.addEventListener('fetch', (event) => {
  const { url, method, mode } = event.request;
  const target = shellResponseUrl({ url, method, mode }, worker.registration.scope, manifest);
  if (target === null) return;
  event.respondWith(respond(target, event.request));
});

worker.addEventListener('message', (event) => {
  const type = messageType(event.data);
  if (type === SKIP_WAITING_MESSAGE.type) {
    event.waitUntil(worker.skipWaiting());
    return;
  }
  const [port] = event.ports;
  if (type !== VERIFY_MESSAGE.type || port === undefined) return;
  event.waitUntil(
    verifyShell(manifest, worker.registration.scope, deps)
      .catch((error: unknown) => ({ ok: false, version: manifest.version, problems: [String(error)] }))
      .then((result) => {
        const reply: VerifyReply = { type: 'masjid-lokal:verify-result', ...result };
        port.postMessage(reply);
      }),
  );
});
