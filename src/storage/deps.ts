import type { RepositoryDeps } from './repository';

// Default clock and ids for the repositories. Ids use crypto.getRandomValues,
// which (unlike crypto.randomUUID and Web Crypto subtle) needs no secure
// context, so the portable file works on any URL (TECH_SPEC §2.1, §4).

/** Lowercase UUID v4 from the browser's secure random source. */
export function randomUuid(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function resolveDeps(deps: Partial<RepositoryDeps> = {}): RepositoryDeps {
  return {
    now: deps.now ?? (() => new Date().toISOString()),
    uuid: deps.uuid ?? randomUuid,
  };
}
