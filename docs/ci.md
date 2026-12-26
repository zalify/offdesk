# CI: which checks run, and what a red X means

`.github/workflows/ci.yml` runs on every pull request and every push to `main`.
`Change Scope` sorts the changed files into five scopes, each job runs for one
of them, and `CI Result` decides whether the run passes.

## Scopes

`scripts/ci/changed-scope.mjs` sets them from the full Git diff:

| Scope | True when |
| --- | --- |
| `site` | `site/`, the site or CI workflow, `scripts/ci/` or the release mirror script changed |
| `runtime` | anything changed other than `site/`, `docs/`, the README, changelog and license files, and the site workflow. The installer in `site/public/` counts as runtime, and so does any path the script does not know |
| `rust` | on `main`: whenever `runtime` is true. On a pull request: when Rust/Cargo/Tauri/installer/Dockerfile/E2E/CI-routing or any unclassified runtime path changed (skipped for pure-frontend PRs) |
| `frontend` | on `main`: whenever `runtime` is true. On a pull request: when frontend/shared/workspace/E2E/CI-routing or any unclassified runtime path changed (skipped for pure-Rust PRs) |
| `android` | on `main`: whenever `runtime` is true. On a pull request: only when a file the Android check depends on changed (`ANDROID_PATHS`, and the Android parts in `scripts/release-line.mjs`), not for a version bump alone |

## Jobs

| Job | Runs when |
| --- | --- |
| Change Scope, CI Result | always |
| Site Build and Links | `site` |
| Rust Check, Windows Hub | `rust` |
| Layout Guard (1/2, 2/2) | `frontend` |
| Native Encryption Check, Frontend Build, E2E Rust Binaries, E2E | `runtime` |
| Android Updater Check | `android` |

So on `main`:

| Change | Site | Rust | Frontend | Other runtime | Android |
| --- | --- | --- | --- | --- | --- |
| Docs only | skipped | skipped | skipped | skipped | skipped |
| Website only | runs | skipped | skipped | skipped | skipped |
| Frontend only, or Rust only | skipped | runs | runs | runs | runs |
| CI workflow or `scripts/ci/` | runs | runs | runs | runs | runs |

On pull requests, pure-frontend changes skip Rust Check and Windows Hub, while
pure-Rust changes skip Layout Guard; E2E still runs for both (with prebuilt
Rust binaries cached when Rust did not change).

## CI Result

`scripts/ci/ci-result.mjs` compares each job with its scope:

- Its scope is false: the job must be **skipped**. That is a pass.
- Its scope is true: the job must **succeed**. Failed, cancelled, timed out or
  skipped is a failure, and each such job is listed as an error on the run.

To add a job, add it to `needs` of `ci-result` and to `JOB_SCOPE` in
`ci-result.mjs`; `ci-result.test.mjs` fails until the two and the job's `if`
agree. Run the tests with `node --test scripts/ci/*.test.mjs`.

## No run on main is cancelled

GitHub shows a commit with a red X when any of its checks failed **or was
cancelled**. So workflows that run on pushes to `main` must not cancel each
other:

| Workflow | When pushes to `main` overlap |
| --- | --- |
| CI | every commit has its own run, side by side |
| Publish Container Image | runs wait in line; one whose commit is no longer the newest skips the build, and the newest publishes |
| Cloud Web Bundle, Site | runs wait in line and each publishes, in order. They only run for some paths, so the newest commit may have no run of its own and none can be skipped |

On a pull request, a new push still cancels the older run.

`queue: max` is what makes runs wait: without it GitHub keeps one waiting run
per group and cancels the others. Older versions of actionlint do not know the
key and report it as unexpected.

## When Android Updater Check fails

It starts the real APK in an emulator (`scripts/android-startup-smoke.py`). The
run's `android-startup-evidence` artifact has the last screen (`screen.png`,
`ui.xml`) and the log. If the screen shows the launcher or a dialog of another
app, the emulator is the problem, not Offdesk.
