/**
 * Our environment variables' names before 0.23 (`OPEN_ARTIFACT_*`, when Open Artifacts was "Open Artifact"): a daemon
 * of 0.22 or older starts a type server with only those. A server built with this SDK reads the new name first, then
 * the old one. No Node.js module is imported here: browser code shares the modules that use it.
 */

const PREFIX = 'OPEN_ARTIFACTS_';
const LEGACY_PREFIX = 'OPEN_ARTIFACT_';

/** The value of `name` (an `OPEN_ARTIFACTS_*` variable) in `env`, else of its old name (`OPEN_ARTIFACT_*`). */
export function envOrLegacy(env: Readonly<Record<string, string | undefined>>, name: string): string | undefined {
  const value = env[name];
  if (value || !name.startsWith(PREFIX)) return value;
  return env[LEGACY_PREFIX + name.slice(PREFIX.length)] || value;
}
