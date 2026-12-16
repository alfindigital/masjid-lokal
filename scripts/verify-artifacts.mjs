// Static artifact gate (T01; T08 adds the precache manifest, the service worker, the web
// app manifest and build stamps). Reads the build outputs and runs the pure checks in
// lib/artifact-checks.mjs (unit-tested per vector in tests/unit/artifact-checks.test.ts).
// Prints sizes and SHA-256.
import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import { extname, relative, resolve } from 'node:path';
import {
  TEXT_ASSET_EXTENSIONS,
  checkPortableHtml,
  checkPrecache,
  checkPwaAssetText,
  checkPwaIndexHtml,
  checkServiceWorkerText,
  checkWebManifest,
} from './lib/artifact-checks.mjs';
import { freshnessProblems } from './lib/build-stamp.mjs';
import { MAX_ARTIFACT_BYTES, PORTABLE_FILE_NAME } from './lib/portable-html.mjs';
import { SW_FILE_NAME } from './lib/precache.mjs';

const root = resolve(import.meta.dirname, '..');
const portableDir = resolve(root, 'dist-portable');
const pwaDir = resolve(root, 'dist');

/** @typedef {{ path: string; bytes: number; sha256: string }} FileInfo */

/**
 * @param {string} dir
 * @returns {Promise<string[]>} absolute file paths
 */
async function listFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => resolve(entry.parentPath, entry.name));
}

/**
 * @param {string} file
 * @returns {Promise<FileInfo>}
 */
async function describe(file) {
  const content = await readFile(file);
  return {
    path: relative(root, file).replaceAll('\\', '/'),
    bytes: (await stat(file)).size,
    sha256: createHash('sha256').update(content).digest('hex'),
  };
}

/**
 * @param {string} dir
 * @returns {Promise<boolean>}
 */
async function exists(dir) {
  try {
    return (await stat(dir)).isDirectory();
  } catch {
    return false;
  }
}

/** @returns {Promise<{ problems: string[]; files: FileInfo[] }>} */
async function verifyPortable() {
  if (!(await exists(portableDir))) return { problems: ['dist-portable/ missing; run npm run build:portable'], files: [] };
  const files = await listFiles(portableDir);
  const described = await Promise.all(files.map(describe));
  /** @type {string[]} */
  const problems = [];
  if (files.length !== 1) problems.push(`dist-portable must contain exactly 1 file, found ${String(files.length)}`);
  const html = described.find((file) => file.path === `dist-portable/${PORTABLE_FILE_NAME}`);
  if (html === undefined) return { problems: [...problems, `missing dist-portable/${PORTABLE_FILE_NAME}`], files: described };
  if (html.bytes > MAX_ARTIFACT_BYTES) problems.push(`portable is ${String(html.bytes)} bytes > 5 MiB`);
  const text = await readFile(resolve(root, html.path), 'utf8');
  problems.push(...checkPortableHtml(text));
  return { problems, files: described };
}

/**
 * T08: dist/sw.js carries a precache manifest equal to the emitted files and stays
 * first-party; dist/manifest.webmanifest keeps every URL on the app origin.
 * @param {FileInfo[]} described
 * @returns {Promise<string[]>}
 */
async function pwaOfflineProblems(described) {
  const relativeToDist = described.map((file) => ({ ...file, path: file.path.slice('dist/'.length) }));
  /** @type {string[]} */
  const problems = [];
  if (!relativeToDist.some((file) => file.path === SW_FILE_NAME)) problems.push(`missing dist/${SW_FILE_NAME}`);
  else {
    const swText = await readFile(resolve(pwaDir, SW_FILE_NAME), 'utf8');
    problems.push(...checkPrecache(swText, relativeToDist), ...checkServiceWorkerText(swText));
  }
  if (!relativeToDist.some((file) => file.path === 'manifest.webmanifest')) problems.push('missing dist/manifest.webmanifest');
  else problems.push(...checkWebManifest(await readFile(resolve(pwaDir, 'manifest.webmanifest'), 'utf8')));
  return problems;
}

/** @returns {Promise<{ problems: string[]; files: FileInfo[]; scanned: number; skipped: string[] }>} */
async function verifyPwa() {
  if (!(await exists(pwaDir))) return { problems: ['dist/ missing; run npm run build'], files: [], scanned: 0, skipped: [] };
  const described = await Promise.all((await listFiles(pwaDir)).map(describe));
  /** @type {string[]} */
  const problems = [];
  const total = described.reduce((sum, file) => sum + file.bytes, 0);
  if (total > MAX_ARTIFACT_BYTES) problems.push(`PWA build is ${String(total)} bytes > 5 MiB`);
  if (!described.some((file) => file.path === 'dist/index.html')) {
    return { problems: [...problems, 'missing dist/index.html'], files: described, scanned: 0, skipped: [] };
  }
  const html = await readFile(resolve(pwaDir, 'index.html'), 'utf8');
  problems.push(...checkPwaIndexHtml(html));
  problems.push(...(await pwaOfflineProblems(described)));
  const others = described.filter((file) => file.path !== 'dist/index.html');
  const textFiles = others.filter((file) => TEXT_ASSET_EXTENSIONS.includes(extname(file.path).toLowerCase()));
  for (const file of textFiles) {
    problems.push(...checkPwaAssetText(file.path, await readFile(resolve(root, file.path), 'utf8')));
  }
  const skipped = others.filter((file) => !textFiles.includes(file)).map((file) => file.path);
  return { problems, files: described, scanned: textFiles.length, skipped };
}

/**
 * @param {string} label
 * @param {FileInfo[]} files
 */
function printFiles(label, files) {
  console.log(`\n${label}`);
  for (const file of files) console.log(`  ${file.path}  ${String(file.bytes)} bytes  sha256=${file.sha256}`);
}

async function main() {
  const portable = await verifyPortable();
  const pwa = await verifyPwa();
  printFiles('Portable artifact (dist-portable/)', portable.files);
  printFiles('PWA static build (dist/)', pwa.files);
  // M1: refuse outputs built from other sources or edited after their build.
  const stale = await freshnessProblems(root);
  const problems = [...stale, ...portable.problems, ...pwa.problems];
  if (problems.length > 0) {
    console.error(`\nverify:artifacts FAILED (${String(problems.length)} problem(s)):`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exitCode = 1;
    return;
  }
  console.log(
    [
      '\nverify:artifacts OK (static text checks only; runtime behaviour is covered by test:e2e, not here):',
      '  both: build stamps match (src/, public/, scripts/lib/, index.html, package*.json, vite.config.ts and',
      '    scripts/build-portable.mjs unchanged since the build; output files unchanged since the build);',
      '    <meta charset> is the first element of <head>; scripts without navigation APIs',
      '    (window.open, open(, location.assign/replace, location.href =, location =).',
      '  portable: exactly 1 file <= 5 MiB; parse5 structure (1 classic <script>, 1 <style>, no <link>/embeds/URL attributes);',
      "    1 CSP meta in <head> before resources, fetch/navigation directives exactly 'none', script-src/style-src only",
      '    sha256 hashes equal to the parsed inline texts; no meta refresh or style attributes; inline CSS without url()/@import;',
      '    inline script without network APIs, without IndexedDB/service-worker APIs (indexedDB, IDBFactory, any IDB* interface,',
      '    navigator.serviceWorker, serviceWorker.register) and without absolute URLs outside the inert allowlist.',
      '  PWA: dist/ <= 5 MiB; dist/index.html CSP equals PWA_CSP and precedes resources; every URL attribute (each srcset',
      '    candidate) same-origin relative; no meta refresh or style attributes; inline <style> without @import/remote url();',
      `    ${String(pwa.scanned)} other text file(s) under dist/ scanned for @import, remote url() and absolute URLs outside the inert allowlist`,
      '    (scheme URLs, //host.tld, //localhost, //single-label and //[ipv6], optional port).',
      '  PWA offline: dist/sw.js starts with a precache manifest listing every other dist/ file once with its current size',
      '    and SHA-256 (version derived from the entries, relative paths only), without importScripts/import(;',
      '    dist/manifest.webmanifest is JSON with relative start_url, scope and icons.',
      pwa.skipped.length === 0 ? '  Not scanned: none.' : `  Not scanned (non-text): ${pwa.skipped.join(', ')}.`,
    ].join('\n'),
  );
}

main().catch((/** @type {unknown} */ error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
