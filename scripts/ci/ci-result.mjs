import { pathToFileURL } from 'node:url';

// Which Change Scope output decides whether each job in ci.yml applies. A job
// added to ci-result's `needs` must be added here too: an unknown one fails.
export const JOB_SCOPE = {
  'site-check': 'site',
  'rust-check': 'rust',
  'windows-check': 'rust',
  'native-check': 'runtime',
  'frontend-build': 'runtime',
  'layout-guard': 'frontend',
  'e2e-binaries': 'runtime',
  'e2e': 'runtime',
  'android-check': 'android',
};

export const SCOPE_KEYS = ['site', 'runtime', 'rust', 'frontend', 'android'];

/** What is wrong with a run, one line per problem; empty when it passes.
 * `needs` is the `needs` context of the ci-result job. A job that does not
 * apply must be skipped, one that applies must succeed: a skipped, cancelled
 * or failed applicable job never passes. */
export function problems(needs) {
  if (needs.changes?.result !== 'success') return [`changes: ${needs.changes?.result ?? 'missing'}, expected success`];
  const scope = needs.changes.outputs ?? {};
  const invalid = SCOPE_KEYS.filter(key => !['true', 'false'].includes(scope[key]));
  if (invalid.length) return invalid.map(key => `changes: invalid ${key} scope ${JSON.stringify(scope[key])}`);
  const found = Object.keys(needs).filter(name => name !== 'changes' && !(name in JOB_SCOPE)).map(name => `${name}: not listed in scripts/ci/ci-result.mjs`);
  for (const [name, key] of Object.entries(JOB_SCOPE)) {
    const wanted = scope[key] === 'true' ? 'success' : 'skipped';
    const result = needs[name]?.result ?? 'missing';
    if (result !== wanted) found.push(`${name}: ${result}, expected ${wanted}${result === 'cancelled' ? ' (the run was cancelled or the job timed out; this is not a test failure)' : ''}`);
  }
  return found;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const found = problems(JSON.parse(process.env.RESULTS));
  for (const problem of found) console.log(`::error title=CI Result::${problem}`);
  if (found.length) process.exitCode = 1;
  else console.log('All applicable checks passed.');
}
