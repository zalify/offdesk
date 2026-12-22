/**
 * Imported first by `open-artifacts-type-server`, before any module reads a variable: each `OPEN_ARTIFACT_*` that is
 * set (from before 0.23, when Open Artifacts was "Open Artifact": an older daemon, skill or script) also counts under
 * its new name, `OPEN_ARTIFACTS_*`, when that one is not set (`''` counts as set). The same rule as `adoptLegacyEnv`
 * in `@openartifactsai/harness-kit/legacy`, kept here so the type server (which the self-hosted site imports) does not
 * depend on the app kit.
 */

const LEGACY_PREFIX = 'OPEN_ARTIFACT_';

for (const key of Object.keys(process.env)) {
  if (!key.startsWith(LEGACY_PREFIX) || process.env[key] === undefined) continue;
  const name = `OPEN_ARTIFACTS_${key.slice(LEGACY_PREFIX.length)}`;
  if (process.env[name] === undefined) process.env[name] = process.env[key];
}
