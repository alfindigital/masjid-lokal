import type { PublicTvDto } from '../../shared/contracts';

// Weak-signal local read cache (TECH_SPEC §3.4).
// Stores ONLY non-secret read payloads, theme preference, and the last selected public masjid ID.
// Never persists session tokens, cookies, passwords, or auth headers.

const PREFIX = 'masjid-lokal:v2:';
export const LAST_MASJID_KEY = `${PREFIX}last-masjid-id`;
const THEME_PREFERENCE_KEY = `${PREFIX}theme-preference`;
const CACHE_PREFIX = `${PREFIX}cache:`;

export type ThemePreference = 'system' | 'light' | 'dark';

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
      if (key?.startsWith(PREFIX) && key !== THEME_PREFERENCE_KEY) {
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

export function readThemePreference(): ThemePreference {
  const storage = getStorage();
  if (storage === null) return 'system';
  try {
    const value = storage.getItem(THEME_PREFERENCE_KEY);
    if (value === 'light' || value === 'dark' || value === 'system') {
      return value;
    }
    return 'system';
  } catch {
    return 'system';
  }
}

const VALID_THEME_PREFERENCES = new Set<string>(['system', 'light', 'dark']);

export function writeThemePreference(preference: ThemePreference): boolean {
  if (!VALID_THEME_PREFERENCES.has(preference)) {
    return false;
  }
  const storage = getStorage();
  if (storage === null) return false;
  try {
    storage.setItem(THEME_PREFERENCE_KEY, preference);
    return true;
  } catch {
    return false;
  }
}

export function readTvSnapshot(slug: string): CachedPayload<PublicTvDto> | null {
  const normalized = slug.trim();
  if (normalized.length === 0) return null;
  const loaded = readReadCache<unknown>(`tv:${normalized}`);
  if (loaded === null) return null;
  if (typeof loaded.data !== 'object' || loaded.data === null || Array.isArray(loaded.data)) {
    return null;
  }
  return { cachedAt: loaded.cachedAt, data: loaded.data as PublicTvDto };
}

export function writeTvSnapshot(slug: string, data: PublicTvDto): boolean {
  const normalized = slug.trim();
  if (normalized.length === 0) return false;
  return writeReadCache(`tv:${normalized}`, data);
}
