// Spec-compliant HTML parsing helpers (parse5) shared by the portable build and verify:artifacts.
import { parse } from 'parse5';

/**
 * @typedef {object} HtmlNode
 * @property {string} nodeName
 * @property {string} [tagName]
 * @property {{ name: string; value: string }[]} [attrs]
 * @property {HtmlNode[]} [childNodes]
 * @property {HtmlNode} [content]
 * @property {HtmlNode | null} [parentNode]
 * @property {string} [value]
 */

/**
 * Parses HTML and returns every element in document (pre-)order, including
 * elements inside <template> content.
 * @param {string} html
 * @returns {HtmlNode[]}
 */
export function parseElements(html) {
  const root = /** @type {HtmlNode} */ (/** @type {unknown} */ (parse(html)));
  /** @type {HtmlNode[]} */
  const out = [];
  /** @type {HtmlNode[]} */
  const stack = [root];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (node.tagName !== undefined) out.push(node);
    if (node.content !== undefined) stack.push(node.content);
    stack.push(...[...(node.childNodes ?? [])].reverse());
  }
  return out;
}

/**
 * @param {HtmlNode} element
 * @param {string} name
 * @returns {string | undefined}
 */
export function attr(element, name) {
  return element.attrs?.find((item) => item.name === name)?.value;
}

/**
 * @param {HtmlNode} element
 * @returns {string}
 */
export function textOf(element) {
  return (element.childNodes ?? [])
    .filter((child) => child.nodeName === '#text')
    .map((child) => child.value ?? '')
    .join('');
}

/**
 * @param {HtmlNode[]} elements
 * @returns {HtmlNode[]} every <meta http-equiv="Content-Security-Policy">
 */
export function cspMetas(elements) {
  return elements.filter(
    (el) => el.tagName === 'meta' && attr(el, 'http-equiv')?.trim().toLowerCase() === 'content-security-policy',
  );
}

/**
 * A meta CSP only governs content parsed after it and is ignored outside <head>,
 * so it must sit in <head> before every script, style and link element.
 * @param {HtmlNode[]} elements document order
 * @param {HtmlNode} meta
 * @returns {string[]}
 */
export function cspPlacementProblems(elements, meta) {
  const metaIndex = elements.indexOf(meta);
  const firstResource = elements.findIndex((el) => ['script', 'style', 'link'].includes(el.tagName ?? ''));
  const inHead = meta.parentNode?.tagName === 'head';
  if (!inHead || (firstResource !== -1 && firstResource < metaIndex)) {
    return ['Content-Security-Policy meta must be in <head> before every <script>, <style> and <link>'];
  }
  return [];
}
