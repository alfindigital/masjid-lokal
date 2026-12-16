// Builds dist/sw.js after the PWA bundle is written (T08): compiles src/offline/sw.ts
// to one classic IIFE script and prefixes it with the precache manifest generated from
// the files actually emitted into dist/ (scripts/lib/precache.mjs). Used by vite.config.ts.
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { build } from 'vite';
import { SW_FILE_NAME, buildPrecacheManifest, renderServiceWorker } from './precache.mjs';

/**
 * @param {string} dir
 * @returns {Promise<{ path: string; content: Uint8Array }[]>} paths relative to dir with `/`
 */
async function emittedFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  const files = entries.filter((entry) => entry.isFile()).map((entry) => resolve(entry.parentPath, entry.name));
  return Promise.all(files.map(async (file) => ({ path: relative(dir, file).replaceAll('\\', '/'), content: await readFile(file) })));
}

/**
 * @param {string} root
 * @returns {Promise<string>} compiled worker code
 */
async function compileWorker(root) {
  const result = await build({
    configFile: false,
    root,
    publicDir: false,
    logLevel: 'warn',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: {
      write: false,
      minify: true,
      sourcemap: false,
      copyPublicDir: false,
      emptyOutDir: false,
      lib: { entry: resolve(root, 'src/offline/sw.ts'), formats: ['iife'], name: 'MasjidLokalWorker', fileName: () => SW_FILE_NAME },
    },
  });
  const outputs = Array.isArray(result) ? result : [result];
  const [first] = outputs;
  if (outputs.length !== 1 || first === undefined || !('output' in first)) {
    throw new Error('SW_BUILD_FAILED: expected exactly one in-memory build output');
  }
  const chunks = first.output.filter((item) => item.type === 'chunk');
  const [chunk] = chunks;
  if (chunks.length !== 1 || chunk === undefined || chunk.type !== 'chunk' || first.output.length !== 1) {
    throw new Error(`SW_BUILD_FAILED: expected one JS chunk, got ${first.output.map((item) => item.fileName).join(', ')}`);
  }
  return chunk.code;
}

/**
 * @param {string} root project root
 * @param {string} outDir absolute dist directory (already written by Vite)
 * @returns {Promise<import('./precache.mjs').PrecacheManifest>}
 */
export async function writeServiceWorker(root, outDir) {
  const code = await compileWorker(root);
  const manifest = buildPrecacheManifest(await emittedFiles(outDir), code);
  await writeFile(resolve(outDir, SW_FILE_NAME), renderServiceWorker(manifest, code), 'utf8');
  return manifest;
}
