import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { clearStamp, digestFiles, freshnessProblems, stampProblems, writeStamp } from '../../scripts/lib/build-stamp.mjs';

// M1 (M0 review): verify:artifacts and test:e2e must refuse outputs that were built
// from other sources (or edited after the build), so a stale artifact is never tested.

const text = (value: string) => new TextEncoder().encode(value);

describe('M1: stamp comparison (pure)', () => {
  const current = { inputs: 'in-1', outputs: 'out-1' };

  test('a matching stamp has no problems', () => {
    expect(stampProblems('pwa', { target: 'pwa', inputs: 'in-1', outputs: 'out-1', builtAt: 'x' }, current)).toEqual([]);
  });

  test('a missing stamp is refused', () => {
    expect(stampProblems('pwa', null, current).join('\n')).toMatch(/dist\/ has no build stamp; run npm run build/);
  });

  test('sources changed since the build are refused as stale', () => {
    const stamp = { target: 'portable' as const, inputs: 'in-0', outputs: 'out-1', builtAt: 'x' };
    expect(stampProblems('portable', stamp, current).join('\n')).toMatch(/dist-portable\/ is stale: sources changed since it was built; run npm run build:portable/);
  });

  test('outputs edited after the build are refused', () => {
    const stamp = { target: 'pwa' as const, inputs: 'in-1', outputs: 'out-0', builtAt: 'x' };
    expect(stampProblems('pwa', stamp, current).join('\n')).toMatch(/dist\/ changed after its build/);
  });

  test('the digest depends on path and content, not on listing order', () => {
    const a = { path: 'src/a.ts', content: text('a') };
    const b = { path: 'src/b.ts', content: text('b') };
    expect(digestFiles([a, b])).toBe(digestFiles([b, a]));
    expect(digestFiles([a, b])).not.toBe(digestFiles([a, { ...b, content: text('B') }]));
    expect(digestFiles([a])).not.toBe(digestFiles([{ ...a, path: 'src/c.ts' }]));
  });
});

describe('M1: stamps on a real directory', () => {
  let root = '';

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'masjid-lokal-stamp-'));
    await mkdir(join(root, 'src'), { recursive: true });
    await mkdir(join(root, 'dist'), { recursive: true });
    await writeFile(join(root, 'src/app.ts'), 'export const a = 1;\n');
    await writeFile(join(root, 'package-lock.json'), '{"lockfileVersion":3}\n');
    await writeFile(join(root, 'dist/index.html'), '<!doctype html>\n');
    await writeStamp(root, 'pwa');
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test('a fresh build passes', async () => {
    expect(await freshnessProblems(root, ['pwa'])).toEqual([]);
  });

  test('editing a source file after the build makes dist/ stale', async () => {
    await writeFile(join(root, 'src/app.ts'), 'export const a = 2;\n');
    expect((await freshnessProblems(root, ['pwa'])).join('\n')).toMatch(/dist\/ is stale/);
  });

  test('changing the lockfile after the build makes dist/ stale', async () => {
    await writeFile(join(root, 'package-lock.json'), '{"lockfileVersion":3,"x":1}\n');
    expect((await freshnessProblems(root, ['pwa'])).join('\n')).toMatch(/dist\/ is stale/);
  });

  test('editing an output after the build is refused', async () => {
    await writeFile(join(root, 'dist/index.html'), '<!doctype html><script></script>\n');
    expect((await freshnessProblems(root, ['pwa'])).join('\n')).toMatch(/dist\/ changed after its build/);
  });

  test('a build that cleared its stamp and failed leaves no stamp', async () => {
    await clearStamp(root, 'pwa');
    expect((await freshnessProblems(root, ['pwa'])).join('\n')).toMatch(/dist\/ has no build stamp/);
  });

  test('a missing output directory is reported', async () => {
    expect((await freshnessProblems(root, ['portable'])).join('\n')).toMatch(/dist-portable\/ has no build stamp/);
  });
});
