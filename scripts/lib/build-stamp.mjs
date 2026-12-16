// Build stamps (M1, M0 review): every build records the digest of its inputs (sources,
// public files, build scripts, lockfile) and of the files it wrote. verify:artifacts and
// the Playwright global setup refuse outputs whose stamp is missing, whose inputs changed
// since (stale), or whose files were edited after the build.
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { relative, resolve } from 'node:path';

/** @typedef {'pwa' | 'portable'} BuildTarget */
/** @typedef {{ target: BuildTarget; inputs: string; outputs: string; builtAt: string }} BuildStamp */
/** @typedef {{ path: string; content: Uint8Array }} FileContent */

/** @type {Record<BuildTarget, { dir: string; command: string }>} */
export const BUILD_TARGETS = {
  pwa: { dir: 'dist', command: 'npm run build' },
  portable: { dir: 'dist-portable', command: 'npm run build:portable' },
};

export const STAMP_DIR = '.build-stamps';
/** Directories whose files feed both builds (missing ones are skipped). */
const INPUT_DIRS = ['src', 'public', 'scripts/lib'];
/** Single files that feed both builds (missing ones are skipped). */
const INPUT_FILES = ['index.html', 'package.json', 'package-lock.json', 'vite.config.ts', 'scripts/build-portable.mjs'];

/**
 * SHA-256 over every (path, content) pair sorted by path.
 * @param {FileContent[]} files
 * @returns {string}
 */
export function digestFiles(files) {
  const hash = createHash('sha256');
  for (const file of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    hash.update(`${file.path}\0${String(file.content.byteLength)}\0`);
    hash.update(file.content);
  }
  return hash.digest('hex');
}

/**
 * @param {BuildTarget} target
 * @param {BuildStamp | null} stamp
 * @param {{ inputs: string; outputs: string }} current
 * @returns {string[]}
 */
export function stampProblems(target, stamp, current) {
  const { dir, command } = BUILD_TARGETS[target];
  if (stamp === null) return [`${dir}/ has no build stamp; run ${command}`];
  /** @type {string[]} */
  const problems = [];
  if (stamp.inputs !== current.inputs) problems.push(`${dir}/ is stale: sources changed since it was built; run ${command}`);
  if (stamp.outputs !== current.outputs) problems.push(`${dir}/ changed after its build (outputs differ from the stamp); run ${command}`);
  return problems;
}

/**
 * @param {string} root
 * @param {string} dir absolute directory
 * @returns {Promise<FileContent[]>}
 */
async function readTree(root, dir) {
  /** @type {import('node:fs').Dirent[]} */
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true, recursive: true });
  } catch {
    return [];
  }
  const files = entries.filter((entry) => entry.isFile()).map((entry) => resolve(entry.parentPath, entry.name));
  return Promise.all(files.map(async (file) => ({ path: relative(root, file).replaceAll('\\', '/'), content: await readFile(file) })));
}

/**
 * @param {string} root
 * @returns {Promise<FileContent[]>}
 */
export async function collectInputs(root) {
  const trees = await Promise.all(INPUT_DIRS.map((dir) => readTree(root, resolve(root, dir))));
  const singles = await Promise.all(
    INPUT_FILES.map(async (path) => {
      try {
        return [{ path, content: await readFile(resolve(root, path)) }];
      } catch {
        return [];
      }
    }),
  );
  return [...trees.flat(), ...singles.flat()];
}

/**
 * @param {string} root
 * @param {BuildTarget} target
 * @returns {string}
 */
function stampPath(root, target) {
  return resolve(root, STAMP_DIR, `${target}.json`);
}

/**
 * @param {string} root
 * @param {BuildTarget} target
 * @returns {Promise<{ inputs: string; outputs: string; hasOutputs: boolean }>}
 */
async function currentDigests(root, target) {
  const outputs = await readTree(root, resolve(root, BUILD_TARGETS[target].dir));
  return { inputs: digestFiles(await collectInputs(root)), outputs: digestFiles(outputs), hasOutputs: outputs.length > 0 };
}

/**
 * Call at the start of a build: a build that fails afterwards leaves no stamp.
 * @param {string} root
 * @param {BuildTarget} target
 */
export async function clearStamp(root, target) {
  await rm(stampPath(root, target), { force: true });
}

/**
 * Call after the build wrote its last file.
 * @param {string} root
 * @param {BuildTarget} target
 * @returns {Promise<BuildStamp>}
 */
export async function writeStamp(root, target) {
  const { inputs, outputs } = await currentDigests(root, target);
  /** @type {BuildStamp} */
  const stamp = { target, inputs, outputs, builtAt: new Date().toISOString() };
  await mkdir(resolve(root, STAMP_DIR), { recursive: true });
  await writeFile(stampPath(root, target), `${JSON.stringify(stamp, null, 2)}\n`, 'utf8');
  return stamp;
}

/**
 * @param {string} root
 * @param {BuildTarget} target
 * @returns {Promise<BuildStamp | null>}
 */
async function readStamp(root, target) {
  try {
    if (!(await stat(stampPath(root, target))).isFile()) return null;
    const value = /** @type {Partial<BuildStamp>} */ (JSON.parse(await readFile(stampPath(root, target), 'utf8')));
    if (value.target !== target || typeof value.inputs !== 'string' || typeof value.outputs !== 'string') return null;
    return { target, inputs: value.inputs, outputs: value.outputs, builtAt: String(value.builtAt) };
  } catch {
    return null;
  }
}

/**
 * @param {string} root
 * @param {BuildTarget[]} [targets]
 * @returns {Promise<string[]>}
 */
export async function freshnessProblems(root, targets = ['pwa', 'portable']) {
  /** @type {string[]} */
  const problems = [];
  for (const target of targets) {
    const stamp = await readStamp(root, target);
    const current = await currentDigests(root, target);
    if (stamp !== null && !current.hasOutputs) problems.push(`${BUILD_TARGETS[target].dir}/ is missing; run ${BUILD_TARGETS[target].command}`);
    else problems.push(...stampProblems(target, stamp, current));
  }
  return problems;
}
