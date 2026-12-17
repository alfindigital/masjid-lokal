import { describe, expect, test } from 'vitest';
import {
  checkPortableHtml,
  checkPrecache,
  checkPwaAssetText,
  checkPwaIndexHtml,
  checkServiceWorkerText,
  checkWebManifest,
} from '../../scripts/lib/artifact-checks.mjs';
import { PWA_CSP, parseCsp } from '../../scripts/lib/csp.mjs';
import { buildPrecacheManifest, renderServiceWorker, sha256Hex } from '../../scripts/lib/precache.mjs';
import {
  escapeScriptText,
  escapeStyleText,
  portableCsp,
  renderPortableHtml,
  sha256Base64,
} from '../../scripts/lib/portable-html.mjs';

// SECURITY §5 / TECH_SPEC §1.2: verify:artifacts must reject every way the two
// artifacts could load or navigate to another origin, and a CSP that does not
// actually lock the portable file down. One named test per vector.

/** Mirrors the real portable bundle: React namespaces, error-decoder text, Blob download. */
const REALISTIC_SCRIPT = [
  'var ns="http://www.w3.org/2000/svg",xl="http://www.w3.org/1999/xlink";',
  'var err="https://react.dev/errors/";',
  'var u=URL.createObjectURL(new Blob(["{}"]));URL.revokeObjectURL(u);',
  'document.getElementById("root");',
].join('');
const REALISTIC_CSS = ':root{color-scheme:light}body{margin:0;font-family:system-ui,sans-serif}.panel{padding:1rem}';

/** Builds a portable document whose CSP hashes match the (possibly tampered) script/style. */
function portable(code = REALISTIC_SCRIPT, css = REALISTIC_CSS): string {
  const scriptText = escapeScriptText(code);
  const styleText = escapeStyleText(css);
  return renderPortableHtml({ scriptText, styleText, csp: portableCsp(scriptText, styleText) });
}

/** Replaces the CSP meta content of a portable document. */
function withPortableCsp(edit: (csp: string) => string): string {
  const html = portable();
  const match = /content="([^"]*)"/.exec(html);
  if (match?.[1] === undefined) throw new Error('fixture has no CSP');
  return html.replace(match[1], edit(match[1]));
}

/** Mirrors dist/index.html as Vite emits it (attribute quotes escaped as &#39;). */
function pwaIndex({ csp = PWA_CSP, head = '', body = '' } = {}): string {
  return [
    '<!doctype html>',
    '<html lang="id">',
    '  <head>',
    '    <meta charset="UTF-8" />',
    `    <meta http-equiv="Content-Security-Policy" content="${csp.replaceAll("'", '&#39;')}">`,
    '    <meta name="viewport" content="width=device-width, initial-scale=1" />',
    '    <title>Masjid Lokal</title>',
    '    <script type="module" crossorigin src="/assets/index-Cw3bXAJv.js"></script>',
    '    <link rel="stylesheet" crossorigin href="/assets/index-Bsb26xMw.css">',
    '    <link rel="manifest" href="/manifest.webmanifest">',
    head,
    '  </head>',
    '  <body>',
    '    <noscript>Aktifkan JavaScript untuk memakai Masjid Lokal.</noscript>',
    '    <div id="root"></div>',
    body,
    '  </body>',
    '</html>',
    '',
  ].join('\n');
}

const OTHER_HASH = `'sha256-${sha256Base64('something else')}'`;

describe('positive: current artifact shapes pass', () => {
  test('realistic portable document passes every portable check', () => {
    expect(checkPortableHtml(portable())).toEqual([]);
  });

  test('realistic dist/index.html with the canonical PWA CSP passes', () => {
    expect(checkPwaIndexHtml(pwaIndex())).toEqual([]);
  });

  test('realistic dist/assets JS and CSS pass, including relative and data: url() in CSS', () => {
    expect(checkPwaAssetText('dist/assets/index.js', REALISTIC_SCRIPT)).toEqual([]);
    expect(checkPwaAssetText('dist/assets/index.css', REALISTIC_CSS)).toEqual([]);
    expect(
      checkPwaAssetText('dist/assets/fonts.css', '@font-face{src:url(./inter.woff2)}.i{background:url("data:image/png;base64,AA==")}'),
    ).toEqual([]);
  });
});

describe('I1: portable CSP must be locked down, not merely contain the expected words', () => {
  test("connect-src 'none' followed by another source is rejected (CSP3 ignores 'none' then)", () => {
    const html = withPortableCsp((csp) => csp.replace("connect-src 'none'", "connect-src 'none' https://evil.example"));
    expect(checkPortableHtml(html).join('\n')).toMatch(/connect-src/);
  });

  test.each(['default-src', 'object-src', 'base-uri', 'form-action', 'img-src'])(
    "%s 'none' followed by another source is rejected",
    (directive) => {
      const html = withPortableCsp((csp) => csp.replace(`${directive} 'none'`, `${directive} 'none' https://evil.example`));
      expect(checkPortableHtml(html).join('\n')).toMatch(new RegExp(directive));
    },
  );

  test("script-src with 'unsafe-inline' and a CDN next to the hash is rejected", () => {
    const html = withPortableCsp((csp) => csp.replace("script-src 'sha256-", "script-src 'unsafe-inline' https://cdn.example 'sha256-"));
    const problems = checkPortableHtml(html).join('\n');
    expect(problems).toMatch(/script-src.*'unsafe-inline'/);
    expect(problems).toMatch(/script-src.*https:\/\/cdn\.example/);
  });

  test("style-src with 'unsafe-inline' next to the hash is rejected", () => {
    const html = withPortableCsp((csp) => csp.replace("style-src 'sha256-", "style-src 'unsafe-inline' 'sha256-"));
    expect(checkPortableHtml(html).join('\n')).toMatch(/style-src.*'unsafe-inline'/);
  });

  test('script-src hash that does not match the parsed <script> text is rejected', () => {
    const html = withPortableCsp((csp) => csp.replace(/script-src '[^']*'/, `script-src ${OTHER_HASH}`));
    expect(checkPortableHtml(html).join('\n')).toMatch(/script-src.*does not match/);
  });

  test('style-src hash that does not match the parsed <style> text is rejected', () => {
    const html = withPortableCsp((csp) => csp.replace(/style-src '[^']*'/, `style-src ${OTHER_HASH}`));
    expect(checkPortableHtml(html).join('\n')).toMatch(/style-src.*does not match/);
  });

  test('a directive outside the canonical set (report-uri) is rejected', () => {
    const html = withPortableCsp((csp) => `${csp}; report-uri https://evil.example/r`);
    expect(checkPortableHtml(html).join('\n')).toMatch(/report-uri/);
  });

  test('a duplicate directive whose first (effective) copy is permissive is rejected', () => {
    const html = withPortableCsp((csp) => `connect-src https://evil.example; ${csp}`);
    expect(checkPortableHtml(html).join('\n')).toMatch(/connect-src/);
  });

  test('a CSP meta placed after the script does not count as protecting it', () => {
    const html = portable();
    const meta = /<meta http-equiv="Content-Security-Policy"[^>]*>\n/.exec(html)?.[0] ?? '';
    const moved = html.replace(meta, '').replace('</body>', `${meta}</body>`);
    expect(checkPortableHtml(moved).join('\n')).toMatch(/Content-Security-Policy meta must be in <head> before/);
  });
});

describe('I1: PWA CSP must equal the canonical build CSP', () => {
  test('default-src * is rejected', () => {
    const html = pwaIndex({ csp: PWA_CSP.replace("default-src 'self'", 'default-src *') });
    expect(checkPwaIndexHtml(html).join('\n')).toMatch(/default-src/);
  });

  test('an extra remote connect-src is rejected', () => {
    const html = pwaIndex({ csp: PWA_CSP.replace("connect-src 'self'", "connect-src 'self' https://api.example") });
    expect(checkPwaIndexHtml(html).join('\n')).toMatch(/connect-src/);
  });

  test('a missing CSP meta is rejected', () => {
    const html = pwaIndex().replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '');
    expect(checkPwaIndexHtml(html).join('\n')).toMatch(/Content-Security-Policy/);
  });
});

describe('I2: portable vectors outside URL attributes', () => {
  test('CSS url(https://...) in the inline style is rejected', () => {
    const html = portable(REALISTIC_SCRIPT, `${REALISTIC_CSS}.x{background:url(https://evil.example/a.png)}`);
    expect(checkPortableHtml(html).join('\n')).toMatch(/url\(/);
  });

  test('CSS @import url(https://...) in the inline style is rejected', () => {
    const html = portable(REALISTIC_SCRIPT, `@import url(https://evil.example/a.css);${REALISTIC_CSS}`);
    expect(checkPortableHtml(html).join('\n')).toMatch(/@import/);
  });

  test('style="background:url(https://...)" attribute is rejected', () => {
    const html = portable().replace('<div id="root">', '<div id="root" style="background:url(https://evil.example/x.png)">');
    expect(checkPortableHtml(html).join('\n')).toMatch(/style attribute/);
  });

  test('meta http-equiv=refresh to another origin is rejected', () => {
    const html = portable().replace('<title>', '<meta http-equiv="refresh" content="0;url=https://evil.example/"><title>');
    expect(checkPortableHtml(html).join('\n')).toMatch(/refresh/);
  });
});

// TECH_SPEC §1.2 v0.3 / SECURITY §5 (DL-003): the portable bundle never opens IndexedDB
// or registers a service worker on whatever origin opens it.
describe('I3: portable script must not contain IndexedDB or service-worker APIs', () => {
  test('indexedDB in the inline script is rejected', () => {
    const html = portable(`${REALISTIC_SCRIPT}var r=window.indexedDB.open("masjid-lokal");`);
    expect(checkPortableHtml(html).join('\n')).toMatch(/IndexedDB\/service-worker API indexedDB\b/);
  });

  test('IDBFactory in the inline script is rejected', () => {
    const html = portable(`${REALISTIC_SCRIPT}var ok=typeof IDBFactory!=="undefined";`);
    expect(checkPortableHtml(html).join('\n')).toMatch(/IndexedDB\/service-worker API IDBFactory\b/);
  });

  // T03: idb's proxy wrapper references IDB interfaces at module level even when openDB is unused.
  test('IDBDatabase in the inline script is rejected', () => {
    const html = portable(`${REALISTIC_SCRIPT}var t=[IDBDatabase];`);
    expect(checkPortableHtml(html).join('\n')).toMatch(/IndexedDB\/service-worker API IDB\* interface/);
  });

  test('IDBTransaction in the inline script is rejected', () => {
    const html = portable(`${REALISTIC_SCRIPT}var d=x instanceof IDBTransaction;`);
    expect(checkPortableHtml(html).join('\n')).toMatch(/IndexedDB\/service-worker API IDB\* interface/);
  });

  test('IDBObjectStore in the inline script is rejected', () => {
    const html = portable(`${REALISTIC_SCRIPT}var p=IDBObjectStore.prototype;`);
    expect(checkPortableHtml(html).join('\n')).toMatch(/IndexedDB\/service-worker API IDB\* interface/);
  });

  test('IDBCursor in the inline script is rejected', () => {
    const html = portable(`${REALISTIC_SCRIPT}var c=IDBCursor.prototype.advance;`);
    expect(checkPortableHtml(html).join('\n')).toMatch(/IndexedDB\/service-worker API IDB\* interface/);
  });

  test('navigator.serviceWorker in the inline script is rejected', () => {
    const html = portable(`${REALISTIC_SCRIPT}var c=navigator.serviceWorker;`);
    expect(checkPortableHtml(html).join('\n')).toMatch(/IndexedDB\/service-worker API navigator\.serviceWorker\b/);
  });

  test('serviceWorker.register on an aliased container is rejected', () => {
    const html = portable(`${REALISTIC_SCRIPT}var n=navigator;n.serviceWorker.register("./sw.js");`);
    expect(checkPortableHtml(html).join('\n')).toMatch(/IndexedDB\/service-worker API serviceWorker\.register\b/);
  });
});

describe('I2: PWA vectors outside dist/index.html URL attributes', () => {
  test('absolute URL inside dist/assets/*.js is rejected', () => {
    const problems = checkPwaAssetText('dist/assets/index.js', `${REALISTIC_SCRIPT}navigator.sendBeacon("https://evil.example/b")`);
    expect(problems.join('\n')).toMatch(/https:\/\/evil\.example\/b/);
  });

  test('protocol-relative URL inside dist/assets/*.js is rejected', () => {
    const problems = checkPwaAssetText('dist/assets/index.js', `${REALISTIC_SCRIPT}var img="//evil.example/p.gif";`);
    expect(problems.join('\n')).toMatch(/\/\/evil\.example\/p\.gif/);
  });

  test('CSS url(https://...) inside dist/assets/*.css is rejected', () => {
    const problems = checkPwaAssetText('dist/assets/index.css', `${REALISTIC_CSS}.x{background:url( "https://evil.example/a.png" )}`);
    expect(problems.join('\n')).toMatch(/url\(/);
  });

  test('CSS url(//host) inside dist/assets/*.css is rejected', () => {
    const problems = checkPwaAssetText('dist/assets/index.css', `${REALISTIC_CSS}.x{background:url(//evil.example/a.png)}`);
    expect(problems.join('\n')).toMatch(/url\(/);
  });

  test('CSS @import inside dist/assets/*.css is rejected', () => {
    const problems = checkPwaAssetText('dist/assets/index.css', `@import "https://evil.example/a.css";${REALISTIC_CSS}`);
    expect(problems.join('\n')).toMatch(/@import/);
  });

  test('srcset whose second candidate is absolute is rejected', () => {
    const html = pwaIndex({ body: '<img alt="" srcset="a.png 1x, https://evil.example/b.png 2x">' });
    expect(checkPwaIndexHtml(html).join('\n')).toMatch(/https:\/\/evil\.example\/b\.png/);
  });

  test('inline <style>@import ...</style> in dist/index.html is rejected', () => {
    const html = pwaIndex({ head: '<style>@import url(https://evil.example/a.css);</style>' });
    expect(checkPwaIndexHtml(html).join('\n')).toMatch(/@import/);
  });

  test('meta http-equiv=refresh in dist/index.html is rejected', () => {
    const html = pwaIndex({ head: '<meta http-equiv="Refresh" content="0;url=https://evil.example/">' });
    expect(checkPwaIndexHtml(html).join('\n')).toMatch(/refresh/i);
  });

  test('style attribute in dist/index.html is rejected', () => {
    const html = pwaIndex({ body: '<div style="background:url(https://evil.example/x.png)"></div>' });
    expect(checkPwaIndexHtml(html).join('\n')).toMatch(/style attribute/);
  });

  test('URL attribute with leading whitespace is still treated as absolute', () => {
    const html = pwaIndex({ head: '<link rel="stylesheet" href="  https://evil.example/a.css">' });
    expect(checkPwaIndexHtml(html).join('\n')).toMatch(/evil\.example/);
  });
});

// M7 (M0 review): a <meta charset> after other head content can make the browser
// re-parse the document; the charset declaration must come first in <head>.
describe('M7: <meta charset> must be the first element in <head>', () => {
  test('dist/index.html with the CSP meta before <meta charset> is rejected', () => {
    const html = pwaIndex().replace('    <meta charset="UTF-8" />\n', '').replace('<title>', '<meta charset="UTF-8" />\n<title>');
    expect(checkPwaIndexHtml(html).join('\n')).toMatch(/<meta charset> must be the first element in <head>/);
  });

  test('dist/index.html without any <meta charset> is rejected', () => {
    const html = pwaIndex().replace('    <meta charset="UTF-8" />\n', '');
    expect(checkPwaIndexHtml(html).join('\n')).toMatch(/<meta charset> must be the first element in <head>/);
  });

  test('portable document with the CSP meta before <meta charset> is rejected', () => {
    const html = portable().replace('<meta charset="utf-8">\n', '').replace('<title>', '<meta charset="utf-8">\n<title>');
    expect(checkPortableHtml(html).join('\n')).toMatch(/<meta charset> must be the first element in <head>/);
  });
});

// M2 (M0 review): URL heuristics also cover local/IP/single-label hosts and navigation APIs.
describe('M2: protocol-relative URLs to local, IP and single-label hosts', () => {
  test('//localhost:5173/x in dist/assets/*.js is rejected', () => {
    const problems = checkPwaAssetText('dist/assets/index.js', `${REALISTIC_SCRIPT}var u="//localhost:5173/x";`);
    expect(problems.join('\n')).toMatch(/\/\/localhost:5173\/x/);
  });

  test('//192.168.1.10/x in the portable script is rejected', () => {
    const html = portable(`${REALISTIC_SCRIPT}var u="//192.168.1.10/x";`);
    expect(checkPortableHtml(html).join('\n')).toMatch(/\/\/192\.168\.1\.10\/x/);
  });

  test('//[::1]:8080/x in dist/assets/*.js is rejected', () => {
    const problems = checkPwaAssetText('dist/assets/index.js', `${REALISTIC_SCRIPT}var u="//[::1]:8080/x";`);
    expect(problems.join('\n')).toMatch(/\/\/\[::1\]:8080\/x/);
  });

  test('single-label host //intranet/data in the portable script is rejected', () => {
    const html = portable(`${REALISTIC_SCRIPT}var u="//intranet/data";`);
    expect(checkPortableHtml(html).join('\n')).toMatch(/\/\/intranet\/data/);
  });

  test('scheme URL to a bare IP (http://10.0.0.2) in dist/assets/*.js is rejected', () => {
    const problems = checkPwaAssetText('dist/assets/index.js', `${REALISTIC_SCRIPT}var u="http://10.0.0.2";`);
    expect(problems.join('\n')).toMatch(/http:\/\/10\.0\.0\.2/);
  });
});

describe('M2: navigation APIs that leave the document', () => {
  test('window.open( in the portable script is rejected', () => {
    const html = portable(`${REALISTIC_SCRIPT}window.open(u);`);
    expect(checkPortableHtml(html).join('\n')).toMatch(/navigation API window\.open/);
  });

  test('bare open( in dist/assets/*.js is rejected', () => {
    const problems = checkPwaAssetText('dist/assets/index.js', `${REALISTIC_SCRIPT};open(u,"_blank");`);
    expect(problems.join('\n')).toMatch(/navigation API open\(/);
  });

  test('location.assign( in dist/assets/*.js is rejected', () => {
    const problems = checkPwaAssetText('dist/assets/index.js', `${REALISTIC_SCRIPT}window.location.assign(u);`);
    expect(problems.join('\n')).toMatch(/navigation API location\.assign/);
  });

  test('location.replace( in the portable script is rejected', () => {
    const html = portable(`${REALISTIC_SCRIPT}location.replace(u);`);
    expect(checkPortableHtml(html).join('\n')).toMatch(/navigation API location\.replace/);
  });

  test('location.href = in the portable script is rejected', () => {
    const html = portable(`${REALISTIC_SCRIPT}window.location.href=u;`);
    expect(checkPortableHtml(html).join('\n')).toMatch(/navigation API location\.href =/);
  });

  test('location = in dist/assets/*.js is rejected', () => {
    const problems = checkPwaAssetText('dist/assets/index.js', `${REALISTIC_SCRIPT}window.location=u;`);
    expect(problems.join('\n')).toMatch(/navigation API location =/);
  });

  test('allowed: reading location.href, setting location.hash, idb .open( and location.reload()', () => {
    const benign = `${REALISTIC_SCRIPT}var s=typeof w.contentWindow.location.href==\`string\`;window.location.hash="#/catat";db.open(n,1);location.reload();`;
    expect(checkPwaAssetText('dist/assets/index.js', benign)).toEqual([]);
  });
});

// SECURITY §5 / TECH_SPEC §1.2: the PWA registers its own same-origin worker and manifest only.
describe('T08: PWA CSP allows the own service worker and manifest only', () => {
  test("canonical PWA_CSP has worker-src 'self' and manifest-src 'self'", () => {
    const { directives } = parseCsp(PWA_CSP);
    expect(directives.get('worker-src')).toEqual(["'self'"]);
    expect(directives.get('manifest-src')).toEqual(["'self'"]);
  });

  test('worker-src * in dist/index.html is rejected', () => {
    const html = pwaIndex({ csp: PWA_CSP.replace("worker-src 'self'", 'worker-src *') });
    expect(checkPwaIndexHtml(html).join('\n')).toMatch(/worker-src/);
  });

  test('a remote manifest-src in dist/index.html is rejected', () => {
    const html = pwaIndex({ csp: PWA_CSP.replace("manifest-src 'self'", "manifest-src 'self' https://cdn.example") });
    expect(checkPwaIndexHtml(html).join('\n')).toMatch(/manifest-src/);
  });
});

interface DistFile { path: string; content: Uint8Array }
type Manifest = ReturnType<typeof buildPrecacheManifest>;

/** A dist/ listing (paths relative to dist/) with contents. */
function distFiles(): DistFile[] {
  const text = (value: string) => new TextEncoder().encode(value);
  return [
    { path: 'index.html', content: text(pwaIndex()) },
    { path: 'assets/index-Cw3bXAJv.js', content: text(REALISTIC_SCRIPT) },
    { path: 'assets/index-Bsb26xMw.css', content: text(REALISTIC_CSS) },
    { path: 'manifest.webmanifest', content: text('{"name":"Masjid Lokal"}') },
    { path: 'icon.svg', content: text('<svg xmlns="http://www.w3.org/2000/svg"></svg>') },
  ];
}

function described(files: DistFile[]) {
  return files.map((file) => ({ path: file.path, bytes: file.content.byteLength, sha256: sha256Hex(file.content) }));
}

const SW_CODE = '(function(){self.addEventListener("install",function(){});})();';

/** sw.js text whose embedded manifest was edited after generation. */
function tamperedSw(edit: (manifest: Manifest) => Manifest): string {
  return renderServiceWorker(edit(buildPrecacheManifest(distFiles(), SW_CODE)), SW_CODE);
}

// T08: the precache manifest is generated from the emitted files; a stale or hand-edited
// list would make the offline shell incomplete while readiness is claimed.
describe('T08: precache manifest must equal the emitted dist/ files', () => {
  test('a generated manifest for the current files passes', () => {
    const files = distFiles();
    const swText = renderServiceWorker(buildPrecacheManifest(files, SW_CODE), SW_CODE);
    expect(checkPrecache(swText, described(files))).toEqual([]);
  });

  // Fix round 1: a release that changes only the worker code must get a new cache name,
  // otherwise a failed install of that release could touch the active cache.
  test('a version not derived from the worker code is rejected', () => {
    const files = distFiles();
    const swText = renderServiceWorker(buildPrecacheManifest(files, 'self.oldWorker=1;'), SW_CODE);
    expect(checkPrecache(swText, described(files)).join('\n')).toMatch(/precache version .* is not derived from its entries and worker code/);
  });

  test('an emitted file missing from the manifest is rejected', () => {
    const files = distFiles();
    const swText = renderServiceWorker(buildPrecacheManifest(files.filter((file) => file.path !== 'icon.svg'), SW_CODE), SW_CODE);
    expect(checkPrecache(swText, described(files)).join('\n')).toMatch(/dist\/icon\.svg is not precached/);
  });

  test('a manifest entry without an emitted file is rejected', () => {
    const files = distFiles();
    const swText = renderServiceWorker(buildPrecacheManifest(files, SW_CODE), SW_CODE);
    const fewer = described(files).filter((file) => file.path !== 'manifest.webmanifest');
    expect(checkPrecache(swText, fewer).join('\n')).toMatch(/precache lists manifest\.webmanifest, which is not in dist\//);
  });

  test('a stale hash (file rebuilt after the manifest) is rejected', () => {
    const files = distFiles();
    const swText = renderServiceWorker(buildPrecacheManifest(files, SW_CODE), SW_CODE);
    const rebuilt = described(files).map((file) => (file.path === 'index.html' ? { ...file, sha256: sha256Hex(new Uint8Array([1])) } : file));
    expect(checkPrecache(swText, rebuilt).join('\n')).toMatch(/precache hash for index\.html differs/);
  });

  test('a version not derived from the entries is rejected', () => {
    const swText = tamperedSw((manifest) => ({ ...manifest, version: '0000000000000000' }));
    expect(checkPrecache(swText, described(distFiles())).join('\n')).toMatch(/precache version .* is not derived from its entries/);
  });

  test('an absolute entry URL is rejected', () => {
    const swText = tamperedSw((manifest) => ({
      ...manifest,
      entries: [...manifest.entries, { url: 'https://cdn.example/x.js', sha256: 'a'.repeat(64), bytes: 1 }],
    }));
    expect(checkPrecache(swText, described(distFiles())).join('\n')).toMatch(/entry https:\/\/cdn\.example\/x\.js is not a relative same-origin path/);
  });

  test('a parent-directory entry URL is rejected', () => {
    const swText = tamperedSw((manifest) => ({
      ...manifest,
      entries: [...manifest.entries, { url: '../secret.txt', sha256: 'a'.repeat(64), bytes: 1 }],
    }));
    expect(checkPrecache(swText, described(distFiles())).join('\n')).toMatch(/entry \.\.\/secret\.txt is not a relative same-origin path/);
  });

  test('sw.js listing itself is rejected', () => {
    const self = { url: 'sw.js', sha256: sha256Hex(SW_CODE), bytes: SW_CODE.length };
    const swText = tamperedSw((manifest) => ({ ...manifest, entries: [...manifest.entries, self] }));
    const files = [...described(distFiles()), { path: 'sw.js', sha256: self.sha256, bytes: self.bytes }];
    expect(checkPrecache(swText, files).join('\n')).toMatch(/precache lists sw\.js itself/);
  });

  test('a duplicate entry is rejected', () => {
    const swText = tamperedSw((manifest) => ({ ...manifest, entries: [...manifest.entries, ...manifest.entries.slice(0, 1)] }));
    expect(checkPrecache(swText, described(distFiles())).join('\n')).toMatch(/precache lists .* twice/);
  });

  test('sw.js without the generated manifest line is rejected', () => {
    expect(checkPrecache(SW_CODE, described(distFiles())).join('\n')).toMatch(/dist\/sw\.js does not start with the generated precache manifest/);
  });
});

describe('T08: service worker script stays first-party', () => {
  test('a generated service worker passes', () => {
    expect(checkServiceWorkerText(renderServiceWorker(buildPrecacheManifest(distFiles(), SW_CODE), SW_CODE))).toEqual([]);
  });

  test('importScripts( in dist/sw.js is rejected (no third-party worker code)', () => {
    const code = `importScripts("./other.js");${SW_CODE}`;
    const swText = renderServiceWorker(buildPrecacheManifest(distFiles(), code), code);
    expect(checkServiceWorkerText(swText).join('\n')).toMatch(/importScripts/);
  });

  test('import( in dist/sw.js is rejected', () => {
    const code = `import("./other.js");${SW_CODE}`;
    const swText = renderServiceWorker(buildPrecacheManifest(distFiles(), code), code);
    expect(checkServiceWorkerText(swText).join('\n')).toMatch(/import\(/);
  });
});

describe('T08: web app manifest stays same-origin', () => {
  const valid = {
    name: 'Masjid Lokal', short_name: 'Masjid Lokal', lang: 'id', start_url: './', scope: './', display: 'standalone',
    background_color: '#ffffff', theme_color: '#1f5f4a', icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' }],
  };

  test('the canonical relative manifest passes', () => {
    expect(checkWebManifest(JSON.stringify(valid))).toEqual([]);
  });

  test('a manifest with relative SVG and PNG icons passes', () => {
    const icons = [
      { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
      { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    ];
    expect(checkWebManifest(JSON.stringify({ ...valid, icons }))).toEqual([]);
  });

  test('an absolute start_url is rejected', () => {
    expect(checkWebManifest(JSON.stringify({ ...valid, start_url: 'https://evil.example/' })).join('\n')).toMatch(/start_url/);
  });

  test('a protocol-relative scope is rejected', () => {
    expect(checkWebManifest(JSON.stringify({ ...valid, scope: '//evil.example/' })).join('\n')).toMatch(/scope/);
  });

  test('a remote icon is rejected', () => {
    const icons = [{ src: 'https://cdn.example/icon.png', sizes: '192x192', type: 'image/png' }];
    expect(checkWebManifest(JSON.stringify({ ...valid, icons })).join('\n')).toMatch(/icon .*https:\/\/cdn\.example\/icon\.png/);
  });

  test('a manifest that is not JSON is rejected', () => {
    expect(checkWebManifest('{name: Masjid}').join('\n')).toMatch(/not valid JSON/);
  });

  test('a manifest without start_url is rejected', () => {
    const rest: Record<string, unknown> = { ...valid };
    delete rest.start_url;
    expect(checkWebManifest(JSON.stringify(rest)).join('\n')).toMatch(/start_url/);
  });
});
