// Pure checks for verify:artifacts (no file system access), unit-tested in
// tests/unit/artifact-checks.test.ts. verify-artifacts.mjs only reads files.
//
// Scope (what a clean result means): static text inspection of the artifacts.
// Not covered: runtime behaviour, binary assets, and URLs assembled at runtime
// or hidden behind JS/CSS escapes other than the ones detected here.
import { PWA_CSP, pwaCspProblems } from './csp.mjs';
import { attr, cspMetas, cspPlacementProblems, parseElements, textOf } from './html.mjs';
import { URL_ATTRIBUTES, inlineScriptText, inspectPortableHtml } from './portable-html.mjs';
import { SW_FILE_NAME, manifestVersion, parseServiceWorkerManifest, serviceWorkerCode } from './precache.mjs';

/** @typedef {import('./html.mjs').HtmlNode} HtmlNode */

/**
 * URLs allowed to appear as plain strings in the bundle because they are never
 * requested: XML namespaces used by react-dom and React's error-decoder link text.
 */
export const INERT_URL_PREFIXES = ['http://www.w3.org/', 'https://react.dev/errors/'];

/** Browser APIs that would open a network channel from the portable bundle. */
const NETWORK_API_PATTERNS = [
  /\bfetch\s*\(/,
  /\bXMLHttpRequest\b/,
  /\bWebSocket\b/,
  /\bEventSource\b/,
  /\bsendBeacon\b/,
  /\bimportScripts\b/,
  /\bimport\s*\(/,
  /\bserviceWorker\b/,
];

/**
 * TECH_SPEC §1.2 v0.3 / SECURITY §5 (DL-003): the portable bundle is a memory session
 * on any origin that opens it, so it must not contain IndexedDB or service-worker code.
 * @type {ReadonlyArray<readonly [name: string, pattern: RegExp]>}
 */
const PORTABLE_STORAGE_SW_APIS = [
  ['indexedDB', /\bindexedDB\b/],
  ['IDBFactory', /\bIDBFactory\b/],
  // Any other IDB* interface (IDBDatabase, IDBTransaction, IDBObjectStore, IDBCursor, ...), e.g. idb's proxy wrapper.
  ['IDB* interface', /\bIDB[A-Z][A-Za-z]*\b/],
  ['navigator.serviceWorker', /\bnavigator\s*\??\.\s*serviceWorker\b/],
  ['serviceWorker.register', /\bserviceWorker\s*\??\.\s*register\b/],
];

/** `scheme://...` anywhere (also catches the tail of CSS-escaped schemes such as `\68ttps://`). */
const SCHEME_URL = /[a-z][a-z0-9+.-]*:\/\/[^\s"'`()<>\\]*/gi;
/** Protocol-relative `//host.tld...` not preceded by a scheme, path or escape character. */
const PROTOCOL_RELATIVE_URL = /(?<![\w+.:/\\-])\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+[^\s"'`()<>\\]*/gi;
/**
 * M2: protocol-relative `//localhost`, `//intranet` (single label) or `//[::1]`, optionally with a
 * port, followed by a path/query/fragment, a quote or the end. `//TODO:` style text does not match.
 */
const PROTOCOL_RELATIVE_LOCAL_URL = /(?<![\w+.:/\\-])\/\/(?:\[[0-9a-f:.]+\]|[a-z0-9-]+)(?::\d+)?(?=[/?#"'`]|$)[^\s"'`()<>\\]*/gim;
/**
 * M2: script APIs that navigate the document (or a new window) to another URL. Reading
 * `location.href`, setting `location.hash` and `location.reload()` stay allowed.
 * @type {ReadonlyArray<readonly [name: string, pattern: RegExp]>}
 */
const NAVIGATION_API_PATTERNS = [
  ['window.open', /\b(?:window|self|globalThis|top|parent)\s*\??\.\s*open\s*\(/],
  ['open(', /(?<![\w$.])open\s*\(/],
  ['location.assign', /\blocation\s*\??\.\s*assign\s*\(/],
  ['location.replace', /\blocation\s*\??\.\s*replace\s*\(/],
  ['location.href =', /\blocation\s*\.\s*href\s*=(?!=)/],
  ['location =', /\blocation\s*=(?!=)/],
];
/** A URL value that leaves the document's origin: any scheme, `//host`, or `\\host`. */
const NON_RELATIVE_URL = /^(?:[a-z][a-z0-9+.-]*:|[\\/]{2})/i;
/** Asset files scanned as text; other files under dist/ are reported as not scanned. */
export const TEXT_ASSET_EXTENSIONS = ['.js', '.mjs', '.css', '.html', '.svg', '.json', '.txt', '.webmanifest', '.map'];

/**
 * @param {string} text
 * @returns {string[]} absolute (scheme or protocol-relative) URLs not on the inert allowlist
 */
export function absoluteUrls(text) {
  const found = [
    ...(text.match(SCHEME_URL) ?? []),
    ...(text.match(PROTOCOL_RELATIVE_URL) ?? []),
    ...(text.match(PROTOCOL_RELATIVE_LOCAL_URL) ?? []),
  ];
  return [...new Set(found)].filter((url) => !INERT_URL_PREFIXES.some((prefix) => url.startsWith(prefix)));
}

/**
 * Browsers strip leading/trailing C0 controls and spaces and remove tab/newline
 * anywhere before resolving a URL attribute; do the same before classifying it.
 * @param {string} value
 * @returns {string}
 */
function normalizeUrlValue(value) {
  return value.replace(/[\t\n\r]/g, '').replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, ''); // eslint-disable-line no-control-regex
}

/**
 * @param {string} value srcset attribute value
 * @returns {string[]} the URL of every candidate (not only the first)
 */
function srcsetUrls(value) {
  return value
    .split(',')
    .map((candidate) => normalizeUrlValue(candidate).split(/[\x00-\x20]+/)[0] ?? '') // eslint-disable-line no-control-regex
    .filter((url) => url !== '');
}

/**
 * @param {string} css
 * @param {string} label where the CSS came from, for messages
 * @param {'portable' | 'pwa'} mode portable allows no url() at all; PWA allows relative and data: url()
 * @returns {string[]}
 */
export function cssProblems(css, label, mode) {
  /** @type {string[]} */
  const problems = [];
  if (/@import\b/i.test(css)) problems.push(`${label} uses @import`);
  for (const match of css.matchAll(/\burl\(\s*(['"]?)([^'")]*)/gi)) {
    const target = (match[2] ?? '').trim();
    if (mode === 'portable') problems.push(`${label} uses url(${target}); portable must not load resources`);
    else if (target.includes('\\') || (NON_RELATIVE_URL.test(target) && !/^data:/i.test(target))) {
      problems.push(`${label} url(${target}) is not same-origin relative`);
    }
  }
  for (const url of absoluteUrls(css)) problems.push(`${label} contains absolute URL ${url}`);
  return problems;
}

/**
 * M7: the encoding declaration must be the first element of <head>, before the CSP
 * meta and everything else, so the parser never has to restart with another encoding.
 * @param {HtmlNode[]} elements
 * @param {string} label
 * @returns {string[]}
 */
function charsetProblems(elements, label) {
  const head = elements.find((el) => el.tagName === 'head');
  const first = head?.childNodes?.find((child) => child.tagName !== undefined);
  if (first?.tagName === 'meta' && attr(first, 'charset') !== undefined) return [];
  const found = first === undefined ? 'nothing' : `<${first.tagName ?? '?'}${first.attrs?.[0] === undefined ? '' : ` ${first.attrs[0].name}`}>`;
  return [`${label} <meta charset> must be the first element in <head> (found ${found})`];
}

/**
 * @param {string} text script text
 * @param {string} label
 * @returns {string[]}
 */
function navigationProblems(text, label) {
  return NAVIGATION_API_PATTERNS.filter(([, pattern]) => pattern.test(text)).map(
    ([name]) => `${label} uses navigation API ${name}, which can leave the document`,
  );
}

/**
 * Checks shared by both HTML artifacts: no meta refresh, no style attributes,
 * and inline <style> text free of CSS import rules and remote url().
 * @param {HtmlNode[]} elements
 * @param {string} label
 * @param {'portable' | 'pwa'} mode
 * @returns {string[]}
 */
function commonHtmlProblems(elements, label, mode) {
  /** @type {string[]} */
  const problems = [...charsetProblems(elements, label)];
  for (const el of elements) {
    const tag = el.tagName ?? '?';
    if (tag === 'meta' && attr(el, 'http-equiv')?.trim().toLowerCase() === 'refresh') {
      problems.push(`${label} has <meta http-equiv="refresh">, which navigates without user action`);
    }
    if (attr(el, 'style') !== undefined) problems.push(`${label} <${tag}> has a style attribute (inline CSS is not scanned or hashed)`);
    if (tag === 'style') problems.push(...cssProblems(textOf(el), `${label} <style>`, mode));
  }
  return problems;
}

/**
 * @param {string} scriptText
 * @returns {string[]}
 */
function portableScriptProblems(scriptText) {
  /** @type {string[]} */
  const problems = [];
  for (const pattern of NETWORK_API_PATTERNS) {
    if (pattern.test(scriptText)) problems.push(`portable script uses network API ${pattern.source}`);
  }
  for (const [name, pattern] of PORTABLE_STORAGE_SW_APIS) {
    if (pattern.test(scriptText)) {
      problems.push(`portable script uses IndexedDB/service-worker API ${name}; portable must stay a memory session (TECH_SPEC §1.2)`);
    }
  }
  problems.push(...navigationProblems(scriptText, 'portable script'));
  for (const url of absoluteUrls(scriptText)) problems.push(`portable script contains non-allowlisted URL ${url}`);
  return problems;
}

/**
 * Portable artifact: structure + locked-down CSP (inspectPortableHtml), shared
 * HTML checks, and the inline script scanned for network APIs, IndexedDB/service-worker
 * APIs and URLs.
 * @param {string} html portable HTML text
 * @returns {string[]} problems (empty when valid)
 */
export function checkPortableHtml(html) {
  const elements = parseElements(html);
  return [
    ...inspectPortableHtml(html),
    ...commonHtmlProblems(elements, 'portable', 'portable'),
    ...portableScriptProblems(inlineScriptText(html)),
  ];
}

/**
 * PWA dist/index.html: CSP equal to the canonical PWA_CSP and placed first,
 * every URL attribute (each srcset candidate) same-origin relative, shared HTML checks.
 * @param {string} html dist/index.html text
 * @param {string} [canonicalCsp]
 * @returns {string[]}
 */
export function checkPwaIndexHtml(html, canonicalCsp = PWA_CSP) {
  const label = 'dist/index.html';
  const elements = parseElements(html);
  /** @type {string[]} */
  const problems = [];
  const metas = cspMetas(elements);
  const [meta] = metas;
  if (meta === undefined) problems.push(`${label} lacks a Content-Security-Policy meta`);
  else if (metas.length > 1) problems.push(`${label} has ${String(metas.length)} Content-Security-Policy metas, expected 1`);
  else {
    problems.push(...cspPlacementProblems(elements, meta).map((problem) => `${label} ${problem}`));
    problems.push(...pwaCspProblems(attr(meta, 'content') ?? '', canonicalCsp).map((problem) => `${label} ${problem}`));
  }
  for (const el of elements) {
    for (const { name, value } of el.attrs ?? []) {
      if (!URL_ATTRIBUTES.has(name)) continue;
      const urls = name === 'srcset' ? srcsetUrls(value) : [normalizeUrlValue(value)];
      for (const url of urls) {
        if (NON_RELATIVE_URL.test(url)) problems.push(`${label} <${el.tagName ?? '?'} ${name}="${url}"> is not same-origin relative`);
      }
    }
  }
  problems.push(...commonHtmlProblems(elements, label, 'pwa'));
  return problems;
}

/**
 * A text file under dist/ other than index.html (JS, CSS, ...): no CSS import rule, no
 * remote url(), and no absolute URL outside the inert allowlist.
 * @param {string} path path relative to the repo, e.g. dist/assets/index.js
 * @param {string} text file text
 * @returns {string[]}
 */
export function checkPwaAssetText(path, text) {
  if (path.toLowerCase().endsWith('.css')) return cssProblems(text, path, 'pwa');
  /** @type {string[]} */
  const problems = [];
  if (/@import\b/i.test(text)) problems.push(`${path} contains @import`);
  for (const match of text.matchAll(/(?<![\w$.])url\(\s*\\?['"`]?\s*([^'"`)]*)/g)) {
    const target = (match[1] ?? '').trim();
    if (NON_RELATIVE_URL.test(target) && !/^data:/i.test(target)) problems.push(`${path} contains url(${target})`);
  }
  if (/\.m?js$/i.test(path)) problems.push(...navigationProblems(text, path));
  for (const url of absoluteUrls(text)) problems.push(`${path} contains absolute URL ${url}`);
  return problems;
}

/**
 * A precache URL must name a file under the worker scope: no scheme, no `//host`,
 * no root `/`, no backslash, no query/fragment and no `.`/`..` segment.
 * @param {string} url
 * @returns {boolean}
 */
function isScopedRelativePath(url) {
  if (url === '' || NON_RELATIVE_URL.test(url) || /^[\\/]/.test(url) || /[\\?#]/.test(url)) return false;
  return url.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

/** @typedef {{ path: string; bytes: number; sha256: string }} EmittedFile path relative to dist/ */

/**
 * T08: the manifest embedded in dist/sw.js must list every emitted file except sw.js
 * exactly once with its current size and SHA-256, and its version must be derived from
 * those entries and the worker code that follows the manifest line. A stale or hand-edited list would make readiness lie about the cache.
 * @param {string} swText dist/sw.js text
 * @param {EmittedFile[]} files every file under dist/ (paths relative to dist/)
 * @returns {string[]}
 */
export function checkPrecache(swText, files) {
  const parsed = parseServiceWorkerManifest(swText);
  if (!parsed.ok) return [`dist/${SW_FILE_NAME} does not start with the generated precache manifest`];
  const { version, entries } = parsed.manifest;
  /** @type {string[]} */
  const problems = [];
  if (version !== manifestVersion(entries, serviceWorkerCode(swText))) {
    problems.push(`precache version ${version} is not derived from its entries and worker code`);
  }
  const emitted = new Map(files.map((file) => [file.path, file]));
  const seen = new Set();
  for (const entry of entries) {
    if (seen.has(entry.url)) problems.push(`precache lists ${entry.url} twice`);
    seen.add(entry.url);
    if (entry.url === SW_FILE_NAME) problems.push(`precache lists ${SW_FILE_NAME} itself`);
    if (!isScopedRelativePath(entry.url)) {
      problems.push(`precache entry ${entry.url} is not a relative same-origin path`);
      continue;
    }
    const file = emitted.get(entry.url);
    if (file === undefined) problems.push(`precache lists ${entry.url}, which is not in dist/`);
    else if (file.sha256 !== entry.sha256 || file.bytes !== entry.bytes) {
      problems.push(`precache hash for ${entry.url} differs from the emitted file (stale manifest)`);
    }
  }
  for (const file of files) {
    if (file.path !== SW_FILE_NAME && !seen.has(file.path)) problems.push(`dist/${file.path} is not precached`);
  }
  return problems;
}

/**
 * SECURITY §5 / TECH_SPEC §1.1: the worker is first-party code only; it never pulls
 * other scripts in. (URLs and remote url() are covered by checkPwaAssetText.)
 * @param {string} swText dist/sw.js text
 * @returns {string[]}
 */
export function checkServiceWorkerText(swText) {
  /** @type {string[]} */
  const problems = [];
  if (/\bimportScripts\b/.test(swText)) problems.push(`dist/${SW_FILE_NAME} uses importScripts; the worker must not load other scripts`);
  if (/\bimport\s*\(/.test(swText)) problems.push(`dist/${SW_FILE_NAME} uses import(; the worker must not load other scripts`);
  return problems;
}

/**
 * T08: the web app manifest keeps start_url, scope and every icon on the app origin.
 * @param {string} text dist/manifest.webmanifest text
 * @returns {string[]}
 */
export function checkWebManifest(text) {
  const label = 'manifest.webmanifest';
  /** @type {unknown} */
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return [`${label} is not valid JSON`];
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return [`${label} is not a JSON object`];
  const manifest = /** @type {Record<string, unknown>} */ (value);
  /** @type {string[]} */
  const problems = [];
  for (const key of ['start_url', 'scope']) {
    const url = manifest[key];
    if (typeof url !== 'string') problems.push(`${label} lacks ${key}`);
    else if (NON_RELATIVE_URL.test(url.trim())) problems.push(`${label} ${key} "${url}" is not same-origin relative`);
  }
  const icons = Array.isArray(manifest['icons']) ? /** @type {unknown[]} */ (manifest['icons']) : [];
  for (const icon of icons) {
    const src = typeof icon === 'object' && icon !== null ? /** @type {Record<string, unknown>} */ (icon)['src'] : undefined;
    if (typeof src !== 'string' || NON_RELATIVE_URL.test(src.trim())) problems.push(`${label} icon ${String(src)} is not same-origin relative`);
  }
  for (const url of absoluteUrls(text)) problems.push(`${label} contains absolute URL ${url}`);
  return problems;
}

