// Builds dist-portable/masjid-lokal-offline.html: one self-contained HTML file
// with the IIFE bundle and CSS inlined (TECH_SPEC §1.2). No chunks, no dynamic
// import, no external src/href. The result is re-parsed with parse5 before write.
import react from '@vitejs/plugin-react';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'vite';
import { clearStamp, writeStamp } from './lib/build-stamp.mjs';
import {
  MAX_ARTIFACT_BYTES,
  PORTABLE_FILE_NAME,
  escapeScriptText,
  escapeStyleText,
  inspectPortableHtml,
  portableCsp,
  renderPortableHtml,
} from './lib/portable-html.mjs';

const root = resolve(import.meta.dirname, '..');
const outDir = resolve(root, 'dist-portable');

/**
 * @typedef {{ type: 'chunk'; fileName: string; code: string; imports: string[]; dynamicImports: string[] }} Chunk
 * @typedef {{ type: 'asset'; fileName: string; source: string | Uint8Array }} Asset
 */

/** @returns {Promise<(Chunk | Asset)[]>} */
async function bundle() {
  const result = await build({
    configFile: false,
    root,
    publicDir: false,
    logLevel: 'warn',
    plugins: [react()],
    // TECH_SPEC §1.2 v0.3: the portable bundle is portable by build, whatever URL opens it.
    define: { 'process.env.NODE_ENV': JSON.stringify('production'), __DISTRIBUTION__: JSON.stringify('portable') },
    build: {
      write: false,
      minify: true,
      sourcemap: false,
      cssCodeSplit: false,
      copyPublicDir: false,
      // DL-003: the portable branch of src/storage/select.ts never uses idb, but idb's
      // module-level proxy setup would survive tree-shaking. Declaring idb free of side
      // effects lets the unused module drop out; verify:artifacts rejects any IDB* left.
      rolldownOptions: {
        treeshake: { moduleSideEffects: [{ test: /[\\/]node_modules[\\/]idb[\\/]/, sideEffects: false }] },
      },
      lib: {
        entry: resolve(root, 'src/app/bootstrap.ts'),
        formats: ['iife'],
        name: 'MasjidLokalPortable',
        fileName: () => 'masjid-lokal-portable.js',
        cssFileName: 'masjid-lokal-portable',
      },
    },
  });
  const outputs = Array.isArray(result) ? result : [result];
  const [first] = outputs;
  if (outputs.length !== 1 || first === undefined || !('output' in first)) {
    throw new Error('PORTABLE_BUILD_FAILED: expected exactly one in-memory build output');
  }
  return /** @type {(Chunk | Asset)[]} */ (/** @type {unknown} */ (first.output));
}

/**
 * @param {(Chunk | Asset)[]} output
 * @returns {{ code: string; css: string }}
 */
function pickSingleFile(output) {
  const chunks = output.filter((item) => item.type === 'chunk');
  const assets = output.filter((item) => item.type === 'asset');
  const cssAssets = assets.filter((item) => item.fileName.endsWith('.css'));
  /** @type {string[]} */
  const problems = [];
  if (chunks.length !== 1) problems.push(`expected 1 JS chunk, got ${String(chunks.length)}`);
  if (assets.length !== cssAssets.length) {
    problems.push(`unexpected non-CSS assets: ${assets.map((a) => a.fileName).join(', ')}`);
  }
  if (cssAssets.length > 1) problems.push(`expected at most 1 CSS asset, got ${String(cssAssets.length)}`);
  const [chunk] = chunks;
  if (chunk !== undefined && (chunk.imports.length > 0 || chunk.dynamicImports.length > 0)) {
    problems.push('JS chunk has static or dynamic imports');
  }
  if (problems.length > 0 || chunk === undefined || chunk.type !== 'chunk') {
    throw new Error(`PORTABLE_BUILD_NOT_SINGLE_FILE: ${problems.join('; ')}`);
  }
  const [cssAsset] = cssAssets;
  const css = cssAsset === undefined || cssAsset.type !== 'asset' ? '' : String(cssAsset.source);
  return { code: chunk.code, css };
}

async function main() {
  // M1: a build that fails after this point leaves no stamp, so verify:artifacts and
  // test:e2e refuse the previous file instead of testing it.
  await clearStamp(root, 'portable');
  const { code, css } = pickSingleFile(await bundle());
  const scriptText = escapeScriptText(code);
  const styleText = escapeStyleText(css);
  const csp = portableCsp(scriptText, styleText);
  const html = renderPortableHtml({ scriptText, styleText, csp });

  const problems = inspectPortableHtml(html, { scriptText, styleText, csp });
  if (problems.length > 0) {
    throw new Error(`PORTABLE_HTML_INVALID:\n- ${problems.join('\n- ')}`);
  }
  const bytes = Buffer.byteLength(html, 'utf8');
  if (bytes > MAX_ARTIFACT_BYTES) {
    throw new Error(`PORTABLE_TOO_LARGE: ${String(bytes)} bytes > ${String(MAX_ARTIFACT_BYTES)}`);
  }

  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  const target = resolve(outDir, PORTABLE_FILE_NAME);
  await writeFile(target, html, 'utf8');
  await writeStamp(root, 'portable');
  console.log(`portable: wrote ${target} (${String(bytes)} bytes, parse5 validation passed)`);
}

main().catch((/** @type {unknown} */ error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
