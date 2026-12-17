import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

// NFR-06 / DESIGN_SPEC §2: WCAG 2.x contrast of the token pairs the UI actually
// uses, computed from src/client/ui/tokens.css. Text needs 4.5:1, UI component
// boundaries and the focus ring need 3:1. Disabled controls (opacity 0.55) are
// exempt under WCAG 1.4.3 and are not measured here.

const css = readFileSync(resolve('src/client/ui/tokens.css'), 'utf8');

function token(name: string): string {
  const match = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(css);
  if (match?.[1] === undefined) throw new Error(`token --${name} not found`);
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
  ['muted text on panel', 'muted-text', 'surface', TEXT],
  ['muted text on background', 'muted-text', 'background', TEXT],
  ['primary button label', 'on-primary', 'primary', TEXT],
  ['secondary button label / success mark', 'primary', 'surface', TEXT],
  ['danger button label', 'on-primary', 'danger', TEXT],
  ['danger text / invalid border on panel', 'danger', 'surface', TEXT],
  ['warning banner text', 'warning-text', 'warning-surface', TEXT],
  ['links and link buttons', 'focus', 'surface', TEXT],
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

describe('token contrast (WCAG AA)', () => {
  test.each(PAIRS)('%s: --%s on --%s', (_label, fg, bg, minimum) => {
    expect(contrast(token(fg), token(bg))).toBeGreaterThanOrEqual(minimum);
  });

  test('the measurement itself: black on white is 21:1 and identical colours are 1:1', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#145a45', '#145a45')).toBe(1);
  });

  test('the light --border is decorative only: below 3:1, so controls must not use it', () => {
    expect(contrast(token('border'), token('surface'))).toBeLessThan(UI);
    const controls = readFileSync(resolve('src/client/ui/global.css'), 'utf8') + css;
    expect(controls).not.toMatch(/(input|select|textarea)[^{]*\{[^}]*border:\s*1px solid var\(--border\)/);
  });
});
