// Content-Security-Policy constants and checks shared by the builds and verify:artifacts.
import { createHash } from 'node:crypto';

/**
 * SECURITY §5: the PWA loads only same-origin assets; no remote font/script/telemetry.
 * Injected by vite.config.ts at build time only (the dev server relies on inline scripts).
 */
export const PWA_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "connect-src 'self'",
  "img-src 'self' data:",
  // T08: the own same-origin service worker (dist/sw.js) and web app manifest only.
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/** Portable directives that must be exactly `'none'`. */
const PORTABLE_NONE_REQUIRED = ['default-src', 'connect-src', 'object-src', 'base-uri', 'form-action'];
/** Portable directives that may be omitted (default-src 'none' applies) but, if present, must be `'none'`. */
const PORTABLE_NONE_OPTIONAL = ['img-src'];
/** Portable directives limited to sha256 hashes of the parsed inline element of that tag. */
const PORTABLE_HASHED = [
  { name: 'script-src', tag: 'script' },
  { name: 'style-src', tag: 'style' },
];
const SHA256_SOURCE = /^'sha256-[A-Za-z0-9+/]+={0,2}'$/;

/**
 * @param {string} text
 * @returns {string}
 */
export function sha256Base64(text) {
  return createHash('sha256').update(text, 'utf8').digest('base64');
}

/**
 * @param {string} text
 * @returns {string} CSP hash source for an inline element's text
 */
export function hashSource(text) {
  return `'sha256-${sha256Base64(text)}'`;
}

/**
 * Keywords such as 'NONE' are case-insensitive; hash/nonce values are not.
 * @param {string} token
 * @returns {string}
 */
function normalizeToken(token) {
  return /^'(?!sha(?:256|384|512)-|nonce-)/i.test(token) ? token.toLowerCase() : token;
}

/**
 * Parses a serialized policy into directive -> source list. Like browsers, the
 * first copy of a repeated directive wins; repeats are reported in `duplicates`.
 * @param {string} text
 * @returns {{ directives: Map<string, string[]>; duplicates: string[] }}
 */
export function parseCsp(text) {
  /** @type {Map<string, string[]>} */
  const directives = new Map();
  /** @type {string[]} */
  const duplicates = [];
  for (const raw of text.split(';')) {
    const [name, ...values] = raw.split(/[\t\n\f\r ]+/).filter((token) => token !== '');
    if (name === undefined) continue;
    const key = name.toLowerCase();
    if (directives.has(key)) {
      duplicates.push(key);
      continue;
    }
    directives.set(key, values.map(normalizeToken));
  }
  return { directives, duplicates };
}

/**
 * @param {string[] | undefined} tokens
 * @returns {boolean}
 */
function isExactlyNone(tokens) {
  return tokens?.length === 1 && tokens[0] === "'none'";
}

/**
 * Portable CSP: fetch/navigation directives exactly 'none'; script-src/style-src
 * only sha256 hashes, and exactly the hashes of the parsed inline texts.
 * @param {string} cspText meta content as parsed (entities decoded)
 * @param {{ scriptTexts: string[]; styleTexts: string[] }} inline parsed <script>/<style> texts
 * @returns {string[]}
 */
export function portableCspProblems(cspText, { scriptTexts, styleTexts }) {
  const { directives, duplicates } = parseCsp(cspText);
  const problems = duplicates.map((name) => `CSP repeats ${name}; browsers apply only the first copy`);
  const allowed = new Set([...PORTABLE_NONE_REQUIRED, ...PORTABLE_NONE_OPTIONAL, ...PORTABLE_HASHED.map((d) => d.name)]);
  for (const name of directives.keys()) {
    if (!allowed.has(name)) problems.push(`CSP has directive ${name} outside the portable set`);
  }
  for (const name of PORTABLE_NONE_REQUIRED) {
    const tokens = directives.get(name);
    if (tokens === undefined) problems.push(`CSP lacks ${name} 'none'`);
    else if (!isExactlyNone(tokens)) problems.push(`CSP ${name} must be exactly 'none', got: ${tokens.join(' ')}`);
  }
  for (const name of PORTABLE_NONE_OPTIONAL) {
    const tokens = directives.get(name);
    if (tokens !== undefined && !isExactlyNone(tokens)) {
      problems.push(`CSP ${name} must be exactly 'none', got: ${tokens.join(' ')}`);
    }
  }
  for (const { name, tag } of PORTABLE_HASHED) {
    const tokens = directives.get(name);
    if (tokens === undefined) {
      problems.push(`CSP lacks ${name}`);
      continue;
    }
    const expected = new Set((tag === 'script' ? scriptTexts : styleTexts).map(hashSource));
    for (const token of tokens) {
      if (!SHA256_SOURCE.test(token)) problems.push(`CSP ${name} allows non-hash source ${token}`);
      else if (!expected.has(token)) problems.push(`CSP ${name} hash ${token} does not match the parsed <${tag}> text`);
    }
    for (const hash of expected) {
      if (!tokens.includes(hash)) problems.push(`CSP ${name} lacks the hash of the parsed <${tag}> text`);
    }
  }
  return problems;
}

/**
 * PWA CSP must equal the canonical build policy, directive by directive.
 * @param {string} cspText meta content as parsed (entities decoded)
 * @param {string} [canonical]
 * @returns {string[]}
 */
export function pwaCspProblems(cspText, canonical = PWA_CSP) {
  const actual = parseCsp(cspText);
  const expected = parseCsp(canonical).directives;
  const problems = actual.duplicates.map((name) => `CSP repeats ${name}; browsers apply only the first copy`);
  for (const [name, tokens] of expected) {
    const got = actual.directives.get(name);
    const want = [...tokens].sort().join(' ');
    if (got === undefined) problems.push(`CSP lacks ${name} (canonical PWA_CSP: ${want})`);
    else if ([...got].sort().join(' ') !== want) {
      problems.push(`CSP ${name} is "${got.join(' ')}", canonical PWA_CSP has "${want}"`);
    }
  }
  for (const name of actual.directives.keys()) {
    if (!expected.has(name)) problems.push(`CSP has directive ${name} not in canonical PWA_CSP`);
  }
  return problems;
}
