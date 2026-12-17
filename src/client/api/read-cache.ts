// Weak-signal local read cache (TECH_SPEC §3.4).
// Stores ONLY non-secret read payloads and the last selected public masjid ID.
// Never persists session tokens, cookies, passwords, or auth headers.

const PREFIX = 'masjid-lokal:v2:';
const LAST_MASJID_KEY = `${PREFIX}last-masjid-id`;
const CACHE_PREFIX = `${PREFIX}cache:`;

const FORBIDDEN_CACHE_KEY_RE =
  /(?:^|[:._-])(token|password|cookie|session|secret|credential|auth)(?:$|[:._-])/i;
const FORBIDDEN_OBJECT_KEY_RE =
  /^(token|password|passwordhash|passwordsalt|cookie|setcookie|sessiontoken|authorization|secret|credential)$/i;

export interface CachedPayload<T> {
  cachedAt: string;
  data: T;
}

function getStorage(): Storage | null {
  try {
    const candidate: unknown = (globalThis as { localStorage?: unknown }).localStorage;
    if (
      typeof candidate === 'object' &&
      candidate !== null &&
      typeof (candidate as Partial<Storage>).getItem === 'function' &&
      typeof (candidate as Partial<Storage>).setItem === 'function' &&
      typeof (candidate as Partial<Storage>).removeItem === 'function'
    ) {
      return candidate as Storage;
    }
    return null;
  } catch {
    return null;
  }
}

function containsForbiddenKeys(value: unknown, seen = new Set<object>()): boolean {
  if (typeof value !== 'object' || value === null) return false;
  if (seen.has(value)) return false;
  seen.add(value);

  if (Array.isArray(value)) {
    return value.some((item) => containsForbiddenKeys(item, seen));
  }

  for (const [key, item] of Object.entries(value)) {
    if (FORBIDDEN_OBJECT_KEY_RE.test(key)) return true;
    if (containsForbiddenKeys(item, seen)) return true;
  }
  return false;
}

export function getLastMasjidId(): string | null {
  const storage = getStorage();
  if (storage === null) return null;
  try {
    const value = storage.getItem(LAST_MASJID_KEY);
    return value !== null && value.trim().length > 0 ? value : null;
  } catch {
    return null;
  }
}

export function setLastMasjidId(masjidId: string | null): void {
  const storage = getStorage();
  if (storage === null) return;
  try {
    if (masjidId === null || masjidId.trim().length === 0) {
      storage.removeItem(LAST_MASJID_KEY);
    } else {
      storage.setItem(LAST_MASJID_KEY, masjidId);
    }
  } catch {
    // Storage unavailable or full: ignore cleanly.
  }
}

export function writeReadCache(cacheKey: string, data: unknown): boolean {
  if (cacheKey.trim().length === 0 || FORBIDDEN_CACHE_KEY_RE.test(cacheKey)) {
    return false;
  }
  if (containsForbiddenKeys(data)) {
    return false;
  }
  const storage = getStorage();
  if (storage === null) return false;

  try {
    const envelope: CachedPayload<unknown> = {
      cachedAt: new Date().toISOString(),
      data,
    };
    storage.setItem(`${CACHE_PREFIX}${cacheKey}`, JSON.stringify(envelope));
    return true;
  } catch {
    return false;
  }
}

export function readReadCache<T>(cacheKey: string): CachedPayload<T> | null {
  if (cacheKey.trim().length === 0 || FORBIDDEN_CACHE_KEY_RE.test(cacheKey)) {
    return null;
  }
  const storage = getStorage();
  if (storage === null) return null;

  try {
    const raw = storage.getItem(`${CACHE_PREFIX}${cacheKey}`);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    const cachedAt = record['cachedAt'];
    if (typeof cachedAt !== 'string' || !Object.hasOwn(record, 'data')) {
      return null;
    }
    if (containsForbiddenKeys(record['data'])) {
      return null;
    }
    return { cachedAt, data: record['data'] as T };
  } catch {
    return null;
  }
}

export function clearMasjidReadCache(): void {
  const storage = getStorage();
  if (storage === null) return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key?.startsWith(PREFIX)) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      storage.removeItem(key);
    }
  } catch {
    // Ignore storage access errors on clear.
  }
}
