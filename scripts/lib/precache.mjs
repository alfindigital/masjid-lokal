// Precache manifest for the PWA service worker (T08, TECH_SPEC §1.2/§5).
// Generated at build time from the files Vite emitted into dist/ (never a hand-kept list)
// and embedded as the first line of dist/sw.js, so any asset change also changes the
// worker bytes and the browser sees an update. verify:artifacts parses the same line.
import { createHash } from 'node:crypto';

export const SW_FILE_NAME = 'sw.js';
/** Global the compiled worker reads (src/offline/sw.ts declares it). */
export const MANIFEST_GLOBAL = '__PRECACHE_MANIFEST__';
const MANIFEST_LINE = new RegExp(`^const ${MANIFEST_GLOBAL} = (.*);\\n`);

/**
 * @typedef {{ url: string; sha256: string; bytes: number }} PrecacheEntry
 * @typedef {{ version: string; entries: PrecacheEntry[] }} PrecacheManifest
 */

/**
 * @param {Uint8Array | string} content
 * @returns {string}
 */
export function sha256Hex(content) {
  return createHash('sha256').update(content).digest('hex');
}

/**
 * Version = first 16 hex of SHA-256 over the serialized entries AND the compiled worker
 * code, so a release that changes any asset or only the worker gets a new cache name
 * (a failed install of it can then never touch the active cache).
 * @param {PrecacheEntry[]} entries
 * @param {string} code compiled worker code (dist/sw.js after the manifest line)
 * @returns {string}
 */
export function manifestVersion(entries, code) {
  return sha256Hex(`${JSON.stringify(entries)}\n${code}`).slice(0, 16);
}

/**
 * @param {{ path: string; content: Uint8Array }[]} files paths relative to dist/ with `/` separators
 * @param {string} code compiled worker code that will follow the manifest line
 * @returns {PrecacheManifest} every file except sw.js, sorted by url
 */
export function buildPrecacheManifest(files, code) {
  const entries = files
    .filter((file) => file.path !== SW_FILE_NAME)
    .map((file) => ({ url: file.path, sha256: sha256Hex(file.content), bytes: file.content.byteLength }))
    .sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));
  return { version: manifestVersion(entries, code), entries };
}

/**
 * @param {PrecacheManifest} manifest
 * @param {string} code compiled worker (classic script reading the manifest global)
 * @returns {string} dist/sw.js text
 */
export function renderServiceWorker(manifest, code) {
  return `const ${MANIFEST_GLOBAL} = ${JSON.stringify(manifest)};\n${code}`;
}

/**
 * @param {string} swText
 * @returns {string} the compiled worker code after the manifest line
 */
export function serviceWorkerCode(swText) {
  const newline = swText.indexOf('\n');
  return newline === -1 ? '' : swText.slice(newline + 1);
}

/**
 * @param {string} swText
 * @returns {{ ok: true; manifest: PrecacheManifest } | { ok: false }}
 */
export function parseServiceWorkerManifest(swText) {
  const match = MANIFEST_LINE.exec(swText);
  if (match?.[1] === undefined) return { ok: false };
  try {
    const value = /** @type {unknown} */ (JSON.parse(match[1]));
    if (!isManifest(value)) return { ok: false };
    return { ok: true, manifest: value };
  } catch {
    return { ok: false };
  }
}

/**
 * @param {unknown} value
 * @returns {value is PrecacheManifest}
 */
function isManifest(value) {
  if (typeof value !== 'object' || value === null) return false;
  const { version, entries } = /** @type {{ version?: unknown; entries?: unknown }} */ (value);
  return typeof version === 'string' && Array.isArray(entries) && entries.every(isEntry);
}

/**
 * @param {unknown} value
 * @returns {value is PrecacheEntry}
 */
function isEntry(value) {
  if (typeof value !== 'object' || value === null) return false;
  const { url, sha256, bytes } = /** @type {{ url?: unknown; sha256?: unknown; bytes?: unknown }} */ (value);
  return typeof url === 'string' && typeof sha256 === 'string' && typeof bytes === 'number';
}
