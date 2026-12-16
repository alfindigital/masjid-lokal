import { resolve } from 'node:path';
import { freshnessProblems } from '../../../scripts/lib/build-stamp.mjs';

// M1 (M0 review): E2E runs against dist/ and dist-portable/. Refuse to start when either
// is missing, was built from other sources, or was edited after its build, so a stale
// artifact is never reported as tested.
export default async function globalSetup(): Promise<void> {
  const problems = await freshnessProblems(resolve('.'));
  if (problems.length > 0) {
    throw new Error(`E2E_STALE_ARTIFACTS: rebuild before testing (npm run build && npm run build:portable):\n- ${problems.join('\n- ')}`);
  }
}
