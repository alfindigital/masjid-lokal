// Post-build gate: fails when the static output regresses on SEO, CSP or routing basics.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const CLIENT_DIR = resolve('dist/client');
const WORKER_BUNDLE = resolve('dist/worker/index.js');
const MIN_WORDS = 200;

/** @type {string[]} */
const failures = [];

/**
 * @param {boolean} condition
 * @param {string} message
 */
function check(condition, message) {
  if (!condition) failures.push(message);
}

/** @param {string} name */
function readClient(name) {
  const path = resolve(CLIENT_DIR, name);
  if (!existsSync(path)) {
    failures.push(`missing build output: dist/client/${name}`);
    return '';
  }
  return readFileSync(path, 'utf8');
}

/** @param {string} html */
function visibleText(html) {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<head\b[\s\S]*?<\/head>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/** @param {string} html @param {string} pattern */
function metaContent(html, pattern) {
  const match = new RegExp(`<meta\\s+${pattern}\\s+content="([^"]*)"`, 'i').exec(html);
  return match?.[1] ?? '';
}

/** @param {string} urlOrPath */
function localFileExists(urlOrPath) {
  let pathname = urlOrPath;
  try {
    pathname = new URL(urlOrPath, 'https://local.invalid').pathname;
  } catch {
    // Keep raw value.
  }
  return existsSync(resolve(CLIENT_DIR, `.${pathname}`));
}

/** @param {string} html @param {string} label */
function checkCspSafety(html, label) {
  check(!/<style\b/i.test(html), `${label}: inline <style> would break the CSP`);
  check(!/\sstyle\s*=/i.test(html), `${label}: inline style attribute would break the CSP`);
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  for (const script of scripts) {
    const attrs = script[1] ?? '';
    const body = script[2] ?? '';
    const isJsonLd = /type="application\/ld\+json"/i.test(attrs);
    if (!isJsonLd && !/\ssrc="/i.test(` ${attrs}`)) {
      failures.push(`${label}: inline executable <script> would break the CSP`);
    }
    if (!isJsonLd && body.trim().length > 0 && /\ssrc="/i.test(` ${attrs}`)) {
      failures.push(`${label}: script has both src and inline body`);
    }
  }
  check(!/fonts\.(googleapis|gstatic)\.com/i.test(html), `${label}: Google Fonts URL found`);
  for (const match of html.matchAll(/(?:src|href)="([^"]+)"/gi)) {
    const ref = match[1] ?? '';
    if (/^https?:\/\//i.test(ref)) continue;
    if (ref.startsWith('#') || ref.startsWith('data:') || ref.startsWith('mailto:')) continue;
    check(localFileExists(ref), `${label}: referenced file does not exist: ${ref}`);
  }
}

const index = readClient('index.html');
const shell = readClient('app-shell/index.html');
const notFound = readClient('404.html');

// "/" : prerendered signed-out screen.
const words = visibleText(index).split(' ').filter((w) => w.length > 0).length;
console.log(`check-build: raw HTML of "/" has ${words} visible words`);
check(words >= MIN_WORDS, `index.html has ${words} visible words, need at least ${MIN_WORDS}`);
check(/<html lang="id"/.test(index), 'index.html: lang="id" missing');
check(/<title>[^<]{10,}<\/title>/.test(index), 'index.html: title missing');
check(metaContent(index, 'name="description"').length >= 50, 'index.html: meta description missing');
check(/<link rel="canonical" href="https:\/\/[^"]+"/.test(index), 'index.html: canonical missing');
for (const prop of ['og:title', 'og:description', 'og:image', 'og:url']) {
  check(metaContent(index, `property="${prop}"`).length > 0, `index.html: ${prop} missing`);
}
for (const name of ['twitter:card', 'twitter:image']) {
  check(metaContent(index, `name="${name}"`).length > 0, `index.html: ${name} missing`);
}
check(!/noindex/i.test(index), 'index.html must be indexable');
check(/id="root"[^>]*data-prerendered/.test(index), 'index.html: prerendered root marker missing');
check(/<form\b/.test(index), 'index.html: login form not prerendered');

const ogImage = metaContent(index, 'property="og:image"');
check(ogImage.length > 0 && localFileExists(ogImage), `og:image file missing: ${ogImage}`);

const jsonLdBlocks = [...index.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi)];
check(jsonLdBlocks.length >= 2, 'index.html: expected WebApplication and FAQPage JSON-LD');
const text = visibleText(index);
for (const block of jsonLdBlocks) {
  /** @type {unknown} */
  let data;
  try {
    data = JSON.parse(block[1] ?? '');
  } catch {
    failures.push('index.html: invalid JSON-LD');
    continue;
  }
  const record = /** @type {Record<string, unknown>} */ (data);
  if (record['@type'] === 'FAQPage') {
    const entities = /** @type {{ name: string; acceptedAnswer: { text: string } }[]} */ (
      record['mainEntity']
    );
    check(entities.length >= 4, 'FAQPage JSON-LD has fewer than 4 questions');
    for (const item of entities) {
      check(text.includes(item.name), `FAQ question not visible word for word: ${item.name}`);
      check(
        text.includes(item.acceptedAnswer.text),
        `FAQ answer not visible word for word: ${item.name}`,
      );
    }
  }
}
checkCspSafety(index, 'index.html');

// App shell for /m/:slug, /tv/:slug, /gabung/:token: no marketing text, no indexing.
check(/noindex/i.test(shell), 'app-shell: must be noindex');
check(!/canonical/i.test(shell), 'app-shell: must not declare a canonical URL');
check(visibleText(shell).split(' ').filter((w) => w.length > 0).length < 30, 'app-shell has marketing text');
check(/<div id="root"><\/div>/.test(shell), 'app-shell: empty #root missing');
check(/<script type="module"[^>]*src="\/assets\//.test(shell), 'app-shell: app script missing');
checkCspSafety(shell, 'app-shell');

// 404 page.
check(/noindex/i.test(notFound), '404.html: must be noindex');
checkCspSafety(notFound, '404.html');

// Static SEO files and worker bundle.
check(/Allow:\s*\//.test(readClient('robots.txt')), 'robots.txt must allow all bots');
check(readClient('sitemap.xml').includes('<loc>'), 'sitemap.xml has no <loc>');
check(readClient('llms.txt').length > 100, 'llms.txt missing or empty');
check(!/index\.html|app-shell/.test(readClient('sitemap.xml')), 'sitemap.xml lists a non-public page');
check(existsSync(WORKER_BUNDLE), 'dist/worker/index.js missing (wrangler dry-run bundle)');

if (failures.length > 0) {
  console.error('check-build FAILED:');
  for (const message of failures) console.error(`  - ${message}`);
  process.exit(1);
}
console.log('check-build: OK');
