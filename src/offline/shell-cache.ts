// Service-worker shell logic (T08, TECH_SPEC §1.2/§5), free of worker globals so it is
// unit-tested with fakes. src/offline/sw.ts wires it to caches/fetch/crypto.
//
// - install: fetch every manifest entry (HTTP cache bypassed), check the SHA-256 of each
//   body, and only then keep the new versioned cache; any failure rejects the install
//   and deletes the partial new cache (never a cache that existed before). Older caches
//   are never touched here.
// - verify: re-read every cached entry and compare bytes; readiness depends on this.
// - routing: navigations get the cached index.html (hash routing), precached assets
//   come from the cache, everything else goes to the network untouched.

export interface PrecacheEntry { url: string; sha256: string; bytes: number }
export interface PrecacheManifest { version: string; entries: PrecacheEntry[] }

export const CACHE_PREFIX = 'masjid-lokal-shell-';
export const SHELL_DOCUMENT = 'index.html';

export interface CacheLike {
  put(url: string, response: Response): Promise<void>;
  match(url: string): Promise<Response | undefined>;
}

export interface ShellDeps {
  fetch(url: string, init?: RequestInit): Promise<Response>;
  open(name: string): Promise<CacheLike>;
  has(name: string): Promise<boolean>;
  remove(name: string): Promise<boolean>;
  /** Lowercase hex SHA-256. */
  digest(bytes: ArrayBuffer): Promise<string>;
}

export interface VerifyResult { ok: boolean; version: string; problems: string[] }

export function cacheName(version: string): string {
  return `${CACHE_PREFIX}${version}`;
}

/** Older shell caches of this app; the current one and caches of anything else are kept. */
export function staleShellCaches(names: readonly string[], current: string): string[] {
  return names.filter((name) => name.startsWith(CACHE_PREFIX) && name !== current);
}

function entryUrl(entry: PrecacheEntry, scope: string): string {
  return new URL(entry.url, scope).href;
}

async function fetchVerified(entry: PrecacheEntry, scope: string, deps: ShellDeps): Promise<Response> {
  const url = entryUrl(entry, scope);
  const response = await deps.fetch(url, { cache: 'reload', credentials: 'same-origin' });
  if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
  const body = await response.arrayBuffer();
  if (body.byteLength !== entry.bytes || (await deps.digest(body)) !== entry.sha256) {
    throw new Error(`content differs from the build (${String(body.byteLength)} of ${String(entry.bytes)} bytes)`);
  }
  const type = response.headers.get('content-type');
  return new Response(body, { status: 200, headers: type === null ? {} : { 'content-type': type } });
}

/**
 * Installs the complete shell or rejects with SHELL_INSTALL_FAILED. Only a cache this
 * install created is removed on failure; a cache that already existed under the same name
 * (e.g. the active one) is never deleted.
 */
export async function installShell(manifest: PrecacheManifest, scope: string, deps: ShellDeps): Promise<void> {
  const name = cacheName(manifest.version);
  const existed = await deps.has(name);
  try {
    const verified = await Promise.all(
      manifest.entries.map(async (entry) => {
        try {
          return { url: entryUrl(entry, scope), response: await fetchVerified(entry, scope, deps) };
        } catch (error: unknown) {
          throw new Error(`${entry.url}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
        }
      }),
    );
    const cache = await deps.open(name);
    for (const { url, response } of verified) await cache.put(url, response);
  } catch (error: unknown) {
    if (!existed) await deps.remove(name);
    throw new Error(`SHELL_INSTALL_FAILED: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

/** Re-reads every cached entry; ok only when all exist with the build's bytes. */
export async function verifyShell(manifest: PrecacheManifest, scope: string, deps: ShellDeps): Promise<VerifyResult> {
  const name = cacheName(manifest.version);
  if (!(await deps.has(name))) return { ok: false, version: manifest.version, problems: [`cache ${name} missing`] };
  const cache = await deps.open(name);
  const problems: string[] = [];
  for (const entry of manifest.entries) {
    const cached = await cache.match(entryUrl(entry, scope));
    if (cached === undefined) {
      problems.push(`${entry.url} missing`);
      continue;
    }
    const body = await cached.arrayBuffer();
    if (body.byteLength !== entry.bytes || (await deps.digest(body)) !== entry.sha256) problems.push(`${entry.url} differs`);
  }
  return { ok: problems.length === 0, version: manifest.version, problems };
}

export interface RequestFacts { url: string; method: string; mode: string }

/** The cached URL that answers this request, or null to leave it to the network. */
export function shellResponseUrl(request: RequestFacts, scope: string, manifest: PrecacheManifest): string | null {
  if (request.method !== 'GET') return null;
  const url = new URL(request.url);
  const base = new URL(scope);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return null;
  if (request.mode === 'navigate') return new URL(SHELL_DOCUMENT, scope).href;
  const target = `${url.origin}${url.pathname}`;
  const entry = manifest.entries.find((item) => entryUrl(item, scope) === target);
  return entry === undefined ? null : target;
}
