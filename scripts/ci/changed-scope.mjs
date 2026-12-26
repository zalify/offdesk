import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { appsOf, releaseHint } from '../release-line.mjs';

// What the Android check (APK build for both ABIs, native updater tests, real
// APK startup on an emulator) depends on: the parts of the app shell that go
// into the Android app (release-line.mjs's appsOf: the shared Tauri shell,
// its Android plugins and native project, the crates it links, but not the
// desktop bundling or the iOS project), the toolchain locks, the check
// itself, and the screens and pairing code its startup test reads. Its
// history (2026-09 to 2026-10) caught real bugs only through these paths;
// changes elsewhere met emulator flakes. Pushes to main still run it on every
// runtime change, so a miss here surfaces right after merge rather than at
// release.
const ANDROID_PATHS = [
  /^(Cargo\.toml|package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/,
  /^scripts\/android-startup-smoke\.py$/,
  /^scripts\/ci\//,
  /^\.github\/workflows\/ci\.yml$/,
  /^packages\/app\/app\/(login|_layout)\.tsx$/,
  /^packages\/app\/components\/(HubPickerPanel|ConnectionRoutesPanel|SecureConnectionPanel)\.tsx$/,
  /^packages\/app\/lib\/(secureTransport|platform|serverUrl|desktopHub|useMobileHubSwitch|uiUpdates[^/]*)\.tsx?$/,
];
const needsAndroidCheck = path => appsOf(path).includes('android') || ANDROID_PATHS.some(re => re.test(path));

// Files that a release preparation bumps: the Hub's (Cargo.toml) and the
// desktop app's (tauri.conf.json) version, and the shell's lockfile, which
// then records the workspace crates at the new version. A change to nothing
// but those version lines builds the same Android app, so it does not run
// the Android check; any other change to them does.
export const VERSION_FILES = ['Cargo.toml', 'packages/desktop/src-tauri/tauri.conf.json', 'packages/desktop/src-tauri/Cargo.lock'];

/** Whether a unified diff (`git diff -U0`) changes nothing but version
 * lines: `version = "…"` (TOML) or `"version": "…"` (JSON). */
export function versionOnlyDiff(diff) {
  const changed = diff.split('\n').filter(line => /^[-+]/.test(line) && !/^(---|\+\+\+) /.test(line));
  return changed.length > 0 && changed.every(line => /^[-+]\s*("version"\s*:|version\s*=)\s*"[^"]*",?\s*$/.test(line));
}

const isRuntimePath = p => {
  if (p === 'site/public/install' || p === 'site/public/install.ps1' || p === 'site/install.test.mjs') return true;
  return !(p.startsWith('site/') || p.startsWith('docs/') || /^(README(?:\.[^/]+)?\.md|CHANGELOG(?:\.[^/]+)?\.md|LICENSE|COPYING)$/.test(p) || p === '.github/workflows/site.yml');
};

// Granular PR scopes: a pure-frontend PR skips rust-check and windows-check
// while keeping frontend-build, layout-guard, native-check and e2e (prebuilt
// Rust binaries hit cache); a pure-Rust PR skips layout-guard while keeping
// rust-check, windows-check, native-check, frontend-build and e2e. Any
// unclassified runtime path opts into both scopes, and pushes to main run
// every scope whenever runtime is true.
const RUST_PATHS = [
  /^crates\//,
  /^Cargo\.(toml|lock)$/,
  /^packages\/desktop\/src-tauri\//,
  /^Dockerfile(?:\.[^/]+)?$/,
  /^e2e\//,
  /^site\/public\/install/,
  /^site\/install\.test\.mjs$/,
  /^\.github\/workflows\/ci\.yml$/,
  /^scripts\/ci\//,
];
const FRONTEND_PATHS = [
  /^packages\/app\//,
  /^packages\/shared\//,
  /^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|playwright\.config\.ts|tsconfig\.json|vitest\.config\.ts)$/,
  /^vendor\/open-artifacts\//,
  /^e2e\//,
  /^\.github\/workflows\/ci\.yml$/,
  /^scripts\/ci\//,
];
const matchesRust = path => RUST_PATHS.some(re => re.test(path));
const matchesFrontend = path => FRONTEND_PATHS.some(re => re.test(path));
const needsRustCheck = path => matchesRust(path) || !matchesFrontend(path);
const needsFrontendCheck = path => matchesFrontend(path) || !matchesRust(path);

// Only known non-runtime paths may bypass the app suite. Unknown/new paths
// deliberately opt into full CI. The website also ships the real installer.
// Pull requests run the Android, Rust and frontend checks only for the paths
// above; other events run them whenever the runtime suite runs.
// `versionOnly` names the VERSION_FILES whose change is only a version bump.
export function scopeFor(paths, eventName = 'pull_request', versionOnly = []) {
  // The release mirror script shares worker.js's rules, so its tests run with the site's.
  const site = paths.some(p => p.startsWith('site/') || p === '.github/workflows/site.yml' || p === '.github/workflows/ci.yml' || p.startsWith('scripts/ci/') || p.startsWith('scripts/mirror-release'));
  const runtimePaths = paths.filter(isRuntimePath);
  const runtime = runtimePaths.length > 0;
  const rust = runtime && (eventName !== 'pull_request' || runtimePaths.some(needsRustCheck));
  const frontend = runtime && (eventName !== 'pull_request' || runtimePaths.some(needsFrontendCheck));
  const android = runtime && (eventName !== 'pull_request' || paths.some(p => !versionOnly.includes(p) && needsAndroidCheck(p)));
  return { site, runtime, rust, frontend, android };
}

/** The two revisions an event compares, or null when everything should run. */
export function diffRange(event, eventName, cwd = process.cwd()) {
  let base, head;
  if (eventName === 'pull_request') {
    base = event.pull_request?.base?.sha;
    head = event.pull_request?.head?.sha;
  } else if (eventName === 'push') {
    base = event.before;
    head = event.after;
    // A newly created branch has no previous revision: run all checks.
    if (/^0+$/.test(base ?? '')) return null;
  } else return null;
  if (![base, head].every(sha => /^[a-f0-9]{40,64}$/.test(sha ?? ''))) throw new Error('Missing or invalid diff revision');
  // PR scope excludes work that landed on the base branch after branching.
  if (eventName === 'pull_request') base = git(cwd, ['merge-base', base, head]).trim();
  return { base, head };
}

const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });

export function changedPaths(event, eventName, cwd = process.cwd()) {
  const range = diffRange(event, eventName, cwd);
  if (!range) return null;
  // Disable rename detection: runtime -> docs must include the runtime deletion.
  // NUL delimiters preserve filenames containing whitespace/newlines.
  return git(cwd, ['diff', '--name-only', '--no-renames', '-z', range.base, range.head, '--']).split('\0').filter(Boolean);
}

/** The VERSION_FILES among `paths` whose change is only a version bump. */
export function versionOnlyFiles(range, paths, cwd = process.cwd()) {
  return VERSION_FILES.filter(file => paths.includes(file) && versionOnlyDiff(git(cwd, ['diff', '-U0', '--no-renames', range.base, range.head, '--', file])));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const eventName = process.env.GITHUB_EVENT_NAME;
  const range = diffRange(event, eventName);
  const paths = range && changedPaths(event, eventName);
  const versionOnly = paths ? versionOnlyFiles(range, paths) : [];
  const scope = paths === null ? { site: true, runtime: true, rust: true, frontend: true, android: true } : scopeFor(paths, eventName, versionOnly);
  for (const [key, value] of Object.entries(scope)) appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
  console.log(`Changed paths: ${paths?.length ?? 'unknown'}; version bumps only: ${versionOnly.join(', ') || 'none'}; site=${scope.site}; runtime=${scope.runtime}; rust=${scope.rust}; frontend=${scope.frontend}; android=${scope.android}`);
  // Only a note: changes to the app shell reach people through a
  // desktop-vX.Y.Z or mobile-vX.Y.Z release, not over the air or with the
  // Hub (docs/releasing.md).
  const hint = paths && releaseHint(paths);
  if (hint) {
    console.log('::notice title=Needs an app release::This change touches the app shell; after merging, release the desktop or mobile app (see the job summary).');
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, hint);
  }
}
