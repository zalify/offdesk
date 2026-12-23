import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JOB_SCOPE, problems } from './ci-result.mjs';
import { scopeFor } from './changed-scope.mjs';

/** The `needs` context when every applicable job succeeds and the rest are skipped. */
function needsFor(scope, overrides = {}) {
  const outputs = Object.fromEntries(Object.entries(scope).map(([key, value]) => [key, String(value)]));
  const jobs = Object.fromEntries(Object.entries(JOB_SCOPE).map(([name, key]) => [name, { result: scope[key] ? 'success' : 'skipped', outputs: {} }]));
  for (const [name, result] of Object.entries(overrides)) jobs[name] = { result, outputs: {} };
  return { changes: { result: 'success', outputs }, ...jobs };
}
const typical = {
  frontend: scopeFor(['packages/app/components/TerminalWorkspace.web.tsx'], 'push'),
  rust: scopeFor(['crates/hub/src/main.rs'], 'push'),
  docs: scopeFor(['docs/setup-lan.md', 'README.md'], 'push'),
  site: scopeFor(['site/worker.js'], 'push'),
  everything: scopeFor(['site/worker.js', 'Cargo.toml', '.github/workflows/ci.yml'], 'push'),
};

test('skipped jobs that do not apply pass, for every typical change', () => {
  for (const [name, scope] of Object.entries(typical)) assert.deepEqual(problems(needsFor(scope)), [], name);
  assert.ok(Object.values(needsFor(typical.docs)).slice(1).every(job => job.result === 'skipped'));
});
test('an applicable job that failed, was cancelled or was skipped never passes', () => {
  for (const [change, scope] of Object.entries(typical)) {
    for (const [job, key] of Object.entries(JOB_SCOPE).filter(([, key]) => scope[key])) {
      for (const result of ['failure', 'cancelled', 'skipped']) {
        const found = problems(needsFor(scope, { [job]: result }));
        assert.equal(found.length, 1, `${change} ${job} ${key} ${result}`);
        assert.ok(found[0].startsWith(`${job}: ${result}, expected success`), found[0]);
      }
    }
  }
});
test('every problem is listed, and a cancelled job says it is not a test failure', () => {
  const found = problems(needsFor(typical.rust, { 'rust-check': 'failure', e2e: 'cancelled' }));
  assert.equal(found.length, 2);
  assert.match(found[0], /^rust-check: failure, expected success$/);
  assert.match(found[1], /^e2e: cancelled.*not a test failure/);
});
test('a job that ran although it does not apply is reported', () => {
  assert.deepEqual(problems(needsFor(typical.docs, { 'rust-check': 'success' })), ['rust-check: success, expected skipped']);
});
test('failed change detection, a bad scope and unknown or missing jobs fail', () => {
  assert.deepEqual(problems({ changes: { result: 'failure', outputs: {} } }), ['changes: failure, expected success']);
  assert.equal(problems({ changes: { result: 'success', outputs: { site: 'true', runtime: '' } } }).length, 2);
  assert.match(problems(needsFor(typical.docs, { 'new-check': 'success' }))[0], /^new-check: not listed/);
  const missing = needsFor(typical.rust);
  delete missing.e2e;
  assert.deepEqual(problems(missing), ['e2e: missing, expected success']);
});
test('ci.yml: ci-result needs every job, and each job runs on the scope listed here', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const jobs = Object.fromEntries(workflow.slice(workflow.indexOf('\njobs:\n')).split(/\n(?=  [a-z0-9-]+:\n)/).slice(1).map(block => [block.match(/^  ([a-z0-9-]+):/)[1], block]));
  const needs = jobs['ci-result'].match(/\n    needs: \[(.*)\]/)[1].split(', ');
  assert.deepEqual(new Set(needs), new Set(Object.keys(jobs).filter(name => name !== 'ci-result')));
  assert.deepEqual(new Set(needs), new Set(['changes', ...Object.keys(JOB_SCOPE)]));
  for (const [name, key] of Object.entries(JOB_SCOPE)) assert.ok(jobs[name].includes(`\n    if: needs.changes.outputs.${key} == 'true'\n`), name);
});
