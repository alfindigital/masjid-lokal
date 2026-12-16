// Shared helpers for the single-file portable artifact (TECH_SPEC §1.2, SECURITY §5).
import { hashSource, portableCspProblems, sha256Base64 } from './csp.mjs';
import { attr, cspMetas, cspPlacementProblems, parseElements, textOf } from './html.mjs';

export { sha256Base64 };

export const PORTABLE_FILE_NAME = 'masjid-lokal-offline.html';
export const MAX_ARTIFACT_BYTES = 5 * 1024 * 1024;

/** Attributes that can make a browser fetch or navigate to another resource. */
export const URL_ATTRIBUTES = new Set([
  'src',
  'href',
  'srcset',
  'action',
  'formaction',
  'poster',
  'data',
  'manifest',
  'background',
  'xlink:href',
  'ping',
]);

const EMBEDDING_TAGS = new Set(['iframe', 'frame', 'object', 'embed', 'img', 'video', 'audio', 'source', 'base']);

/**
 * Escapes text placed inside <script>. `</script` becomes `<\/script`, which is
 * the same string in JS string, template and regex contexts.
 * @param {string} code
 * @returns {string}
 */
export function escapeScriptText(code) {
  if (code.includes('<!--')) {
    throw new Error('PORTABLE_SCRIPT_UNSAFE: bundle contains "<!--", which can change HTML script parsing');
  }
  return code.replace(/<\/(script)/gi, '<\\/$1');
}

/**
 * @param {string} css
 * @returns {string}
 */
export function escapeStyleText(css) {
  return css.replace(/<\/(style)/gi, '<\\/$1');
}

/**
 * Meta CSP for the file URL build: only the inline script/style hashes may run,
 * and no fetch/XHR/WebSocket/image/frame destination is allowed.
 * @param {string} scriptText
 * @param {string} styleText
 * @returns {string}
 */
export function portableCsp(scriptText, styleText) {
  return [
    "default-src 'none'",
    `script-src ${hashSource(scriptText)}`,
    `style-src ${hashSource(styleText)}`,
    "connect-src 'none'",
    "img-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

/**
 * @param {{ scriptText: string; styleText: string; csp: string }} parts
 * @returns {string}
 */
export function renderPortableHtml({ scriptText, styleText, csp }) {
  return [
    '<!doctype html>',
    '<html lang="id">',
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${csp}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>Masjid Lokal (portable)</title>',
    `<style>${styleText}</style>`,
    '</head>',
    '<body>',
    '<noscript>Aktifkan JavaScript untuk memakai Masjid Lokal.</noscript>',
    '<div id="root"></div>',
    `<script>${scriptText}</script>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

/** @typedef {import('./html.mjs').HtmlNode} HtmlNode */

/**
 * @param {HtmlNode[]} elements
 * @returns {string[]}
 */
function resourceProblems(elements) {
  /** @type {string[]} */
  const problems = [];
  const scripts = elements.filter((el) => el.tagName === 'script');
  const styles = elements.filter((el) => el.tagName === 'style');
  const links = elements.filter((el) => el.tagName === 'link');
  if (scripts.length !== 1) problems.push(`expected exactly 1 <script>, found ${String(scripts.length)}`);
  if (styles.length !== 1) problems.push(`expected exactly 1 <style>, found ${String(styles.length)}`);
  if (links.length > 0) problems.push(`found ${String(links.length)} <link> element(s); portable must not link resources`);
  for (const el of elements) {
    const tag = el.tagName ?? '?';
    if (EMBEDDING_TAGS.has(tag)) problems.push(`found <${tag}>; portable must not embed resources`);
    for (const { name, value } of el.attrs ?? []) {
      if (URL_ATTRIBUTES.has(name)) problems.push(`<${tag}> has ${name}="${value}"`);
    }
  }
  for (const script of scripts) {
    const type = attr(script, 'type');
    if (type !== undefined) problems.push(`<script type="${type}"> must be a classic script without type`);
  }
  if (!elements.some((el) => el.tagName === 'div' && attr(el, 'id') === 'root')) problems.push('missing <div id="root">');
  return problems;
}

/**
 * Exactly one CSP meta, placed before every resource element, whose directives
 * are locked down and whose hashes equal those of the parsed inline texts.
 * @param {HtmlNode[]} elements
 * @returns {{ problems: string[]; csp: string | undefined }}
 */
function cspProblems(elements) {
  const metas = cspMetas(elements);
  const [meta] = metas;
  if (meta === undefined) return { problems: ['missing Content-Security-Policy meta'], csp: undefined };
  if (metas.length > 1) {
    return { problems: [`expected exactly 1 Content-Security-Policy meta, found ${String(metas.length)}`], csp: undefined };
  }
  const csp = attr(meta, 'content') ?? '';
  const inline = {
    scriptTexts: elements.filter((el) => el.tagName === 'script').map(textOf),
    styleTexts: elements.filter((el) => el.tagName === 'style').map(textOf),
  };
  return { problems: [...cspPlacementProblems(elements, meta), ...portableCspProblems(csp, inline)], csp };
}

/**
 * Parses the HTML with a spec-compliant parser (parse5) and checks that it is
 * self-contained and that its CSP is locked down with hashes recomputed from
 * the parsed inline texts. When `expected` is given, the parsed inline
 * script/style text must also equal it exactly, proving escaping did not end
 * an element early.
 * @param {string} html
 * @param {{ scriptText: string; styleText: string; csp: string }} [expected]
 * @returns {string[]} problems (empty when valid)
 */
export function inspectPortableHtml(html, expected) {
  const elements = parseElements(html);
  const { problems: cspIssues, csp } = cspProblems(elements);
  const problems = [...resourceProblems(elements), ...cspIssues];
  if (expected === undefined) return problems;
  const script = elements.find((el) => el.tagName === 'script');
  const style = elements.find((el) => el.tagName === 'style');
  if (script !== undefined && textOf(script) !== expected.scriptText) {
    problems.push('parsed <script> text differs from the bundle (escaping or CR normalisation broke it)');
  }
  if (style !== undefined && textOf(style) !== expected.styleText) {
    problems.push('parsed <style> text differs from the CSS bundle');
  }
  if (csp !== undefined && csp !== expected.csp) problems.push('parsed CSP differs from the generated CSP');
  return problems;
}

/**
 * @param {string} html
 * @returns {string}
 */
export function inlineScriptText(html) {
  return parseElements(html)
    .filter((el) => el.tagName === 'script')
    .map(textOf)
    .join('\n');
}
