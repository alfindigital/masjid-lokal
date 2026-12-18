import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

// NFR-06 / DESIGN_SPEC §2: WCAG 2.x contrast of the token pairs the UI actually
// uses, computed from src/client/ui/tokens.css. Text needs 4.5:1, UI component
// boundaries and the focus ring need 3:1. Disabled controls (opacity 0.55) are
// exempt under WCAG 1.4.3 and are not measured here.

const css = readFileSync(resolve('src/client/ui/tokens.css'), 'utf8');
const globalCss = readFileSync(resolve('src/client/ui/global.css'), 'utf8');

function extractThemeBlock(selectorRegex: RegExp, label: string): string {
  const match = selectorRegex.exec(css);
  if (match === null) {
    throw new Error(`Theme selector ${label} not found in tokens.css`);
  }
  const openBrace = css.indexOf('{', match.index);
  if (openBrace === -1) {
    throw new Error(`Opening brace for ${label} not found in tokens.css`);
  }
  let depth = 0;
  for (let i = openBrace; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        return css.slice(openBrace + 1, i);
      }
    }
  }
  throw new Error(`Closing brace for ${label} not found in tokens.css`);
}

function token(block: string, name: string, themeLabel: string): string {
  const match = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(block);
  if (match?.[1] === undefined) {
    throw new Error(`token --${name} not found in ${themeLabel}`);
  }
  return match[1];
}

function luminance(hex: string): number {
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

const TEXT = 4.5;
const UI = 3;

const PAIRS: readonly [string, string, string, number][] = [
  ['body text on background', 'text', 'background', TEXT],
  ['body text on panel', 'text', 'surface', TEXT],
  ['body text on subtle surface', 'text', 'surface-subtle', TEXT],
  ['body text on raised surface', 'text', 'surface-raised', TEXT],
  ['body text on primary soft', 'text', 'primary-soft', TEXT],
  ['muted text on panel', 'muted-text', 'surface', TEXT],
  ['muted text on background', 'muted-text', 'background', TEXT],
  ['muted text on subtle surface', 'muted-text', 'surface-subtle', TEXT],
  ['primary button label', 'on-primary', 'primary', TEXT],
  ['primary hover button label', 'on-primary', 'primary-hover', TEXT],
  ['secondary button label / success mark', 'primary', 'surface', TEXT],
  ['primary text on background', 'primary', 'background', TEXT],
  ['primary text on primary soft', 'primary', 'primary-soft', TEXT],
  ['primary text on raised surface', 'primary', 'surface-raised', TEXT],
  ['danger button label', 'on-primary', 'danger', TEXT],
  ['danger hover button label', 'on-primary', 'danger-btn-hover', TEXT],
  ['danger text / invalid border on panel', 'danger', 'surface', TEXT],
  ['danger text on background', 'danger', 'background', TEXT],
  ['danger text on danger soft', 'danger', 'danger-soft', TEXT],
  ['danger text on raised surface', 'danger', 'surface-raised', TEXT],
  ['warning banner text', 'warning-text', 'warning-surface', TEXT],
  ['links and link buttons on panel', 'focus', 'surface', TEXT],
  ['links on background', 'focus', 'background', TEXT],
  ['focus ring on panel', 'focus', 'surface', UI],
  ['focus ring on background', 'focus', 'background', UI],
  ['form control border on panel', 'control-border', 'surface', UI],
  ['form control border on background', 'control-border', 'background', UI],
  ['category emerald', 'cat-emerald-fg', 'cat-emerald-bg', TEXT],
  ['category teal', 'cat-teal-fg', 'cat-teal-bg', TEXT],
  ['category blue', 'cat-blue-fg', 'cat-blue-bg', TEXT],
  ['category amber', 'cat-amber-fg', 'cat-amber-bg', TEXT],
  ['category violet', 'cat-violet-fg', 'cat-violet-bg', TEXT],
  ['category rose', 'cat-rose-fg', 'cat-rose-bg', TEXT],
  ['category slate', 'cat-slate-fg', 'cat-slate-bg', TEXT],
  ['category indigo', 'cat-indigo-fg', 'cat-indigo-bg', TEXT],
];

const LIGHT_BLOCK = extractThemeBlock(/(?:^|\n):root\s*\{/, 'light (:root)');
const DARK_BLOCK = extractThemeBlock(
  /(?:^|\n):root\[data-theme=['"]dark['"]\]\s*\{/,
  "dark (:root[data-theme='dark'])",
);

describe('token contrast (WCAG AA)', () => {
  describe('light theme (:root)', () => {
    test.each(PAIRS)('%s: --%s on --%s', (_label, fg, bg, minimum) => {
      expect(
        contrast(token(LIGHT_BLOCK, fg, 'light'), token(LIGHT_BLOCK, bg, 'light')),
      ).toBeGreaterThanOrEqual(minimum);
    });

    test('light --border is decorative only (< 3:1)', () => {
      expect(
        contrast(token(LIGHT_BLOCK, 'border', 'light'), token(LIGHT_BLOCK, 'surface', 'light')),
      ).toBeLessThan(UI);
    });
  });

  describe("dark theme (:root[data-theme='dark'])", () => {
    test.each(PAIRS)('%s: --%s on --%s', (_label, fg, bg, minimum) => {
      expect(
        contrast(token(DARK_BLOCK, fg, 'dark'), token(DARK_BLOCK, bg, 'dark')),
      ).toBeGreaterThanOrEqual(minimum);
    });

    test('dark --border is decorative only (< 3:1)', () => {
      expect(
        contrast(token(DARK_BLOCK, 'border', 'dark'), token(DARK_BLOCK, 'surface', 'dark')),
      ).toBeLessThan(UI);
    });
  });

  test('the measurement itself: black on white is 21:1 and identical colours are 1:1', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#145a45', '#145a45')).toBe(1);
  });

  test('form controls must not use decorative --border and global.css must not hardcode light fade colors', () => {
    const controls = globalCss + css;
    expect(controls).not.toMatch(/(input|select|textarea)[^{]*\{[^}]*border:\s*1px solid var\(--border\)/);
    expect(globalCss).not.toContain('rgb(246 245 243');
  });
});
