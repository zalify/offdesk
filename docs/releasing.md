# Releasing

Offdesk is released on three lines, each with its own tag, version and
workflow:

| | Hub line | Desktop line | Mobile line |
|---|---|---|---|
| What | the Hub (with the web UI built in), the node and the CLI | the desktop app: macOS, Windows, Linux | the phone apps: Android, iOS |
| Tag | `vX.Y.Z` | `desktop-vX.Y.Z` | `mobile-vX.Y.Z` |
| Version from | `[workspace.package] version` in `Cargo.toml` | `"version"` in `packages/desktop/src-tauri/tauri.conf.json` | `"version"` in `packages/desktop/src-tauri/tauri.android.conf.json` and `tauri.ios.conf.json` (both, the same) |
| Workflow | `Release` (`release.yml`) | `Release desktop` (`release-desktop.yml`) | `Release mobile` (`release-mobile.yml`) |
| Builds | four Rust targets | three desktop platforms (about 40 minutes) | Android and iOS (about an hour; iOS also goes to TestFlight) |
| GitHub release | `Offdesk Hub vX.Y.Z`, marked **Latest** | `Offdesk desktop X.Y.Z`, never Latest | `Offdesk mobile X.Y.Z`, never Latest |
| Also moves | the offdesk.dev mirror | `desktop-latest`, the offdesk.dev mirror | `app-vX.Y.Z`, the offdesk.dev mirror |

The versions are independent: a Hub at 2026.1222.0, a desktop app at
2026.1221.1 and phone apps at 2026.1218.0 are normal together, and none is
"behind" another. A desktop-only fix ships only a desktop release, so phones get no update without
a change and TestFlight no extra build; a phone-only fix likewise leaves the
desktop app alone.

The Android and iOS versions come from Tauri's platform overrides
(`tauri.android.conf.json`, `tauri.ios.conf.json`), which Tauri merges over
`tauri.conf.json` when it builds for that platform, so the desktop app's
version in `tauri.conf.json` never reaches a phone. The two overrides must
say the same version; the mobile **prepare** job and
`scripts/release-line.test.mjs` check it.

## Versions

Every line is versioned by its release date in Beijing time (Asia/Shanghai):
**`YYYY.MMDD.N`**, where N counts that line's releases of the day from 0. The
month and day are one number with no leading zero, which semver forbids: 21
December 2026 is `2026.1221.0`, its second release that day `2026.1221.1`, and
5 January 2027 is `2027.105.0`. Plain semver order is then date order, across
months and years, and every date version is above the `0.x` versions released
before (the Hub up to 0.56.7, the apps up to 0.57.1), so every installed Hub,
node, CLI, desktop app and phone app takes the first one as an update. Tags
follow: `v2026.1221.0`, `desktop-v2026.1221.0`, `mobile-v2026.1221.0`.

Two platforms cannot take such a version, so they get one derived from the
date, which keeps the same order:

| Where | Derived | Example (2026.1221.0) | Why |
|---|---|---|---|
| Android `versionCode` | `YYMMDDNN` | `26122100` | the installed app's updater and Android refuse a lower code; 0.57.1 was `57001` |
| Windows Installer ProductVersion (the `.msi`) | `YY.MM.DDNN` | `26.12.2100` | an MSI version's first two numbers stop at 255 |

Everything else (macOS `CFBundleShortVersionString`, the Windows `.exe`, the
Linux packages, the desktop updater's `latest.json`, iOS
`CFBundleShortVersionString`, `Cargo.toml`) takes the date version as it is.
The iOS build number (`CFBundleVersion`) stays the CI run's.

`scripts/release-line.mjs` computes the next version and writes it:

```sh
node scripts/release-line.mjs next-version desktop   # prints e.g. 2026.1221.1
node scripts/release-line.mjs bump desktop           # writes it (and the MSI version)
node scripts/release-line.mjs bump mobile            # Android + iOS + versionCode
node scripts/release-line.mjs bump hub               # Cargo.toml
node scripts/release-line.mjs bump mobile 2026.1222.0  # a version of your choosing
```

`next-version` takes today's date in Beijing and an N one above that line's
tags of today on `origin` (`git ls-remote --tags origin`; the local tags when
origin can't be reached). It only sees pushed tags: if a preparation PR for
the same line is still open, bump past its version by hand. N stops at 99.
Each line's **prepare** job refuses a tag that is not a date version, or whose
derived numbers are missing or wrong.

## Which line a change needs

**Hub line** — anything the Hub, node or CLI run: `crates/hub`, `crates/machine`,
`crates/cli`, `crates/protocol` and the other workspace crates the binaries
link, and the interface as browsers see it from a Hub (built into
`offdesk-hub`).

**Desktop and mobile lines** — anything that only reaches people inside an
installed app. Which app it reaches decides the line:

| Change | Desktop | Mobile |
|---|---|---|
| The shared Tauri shell: `packages/desktop/src-tauri/src`, `tauri.conf.json`, `capabilities`, `permissions`, `Cargo.toml` and `Cargo.lock`, `build.rs`; the `keystore` plugin; the workspace crates the shell compiles in, `crates/secure` and `crates/ui-updates` (the Hub links `crates/secure` too, so a change there usually needs the Hub line as well) | yes | yes |
| Desktop bundling: `tauri.macos.conf.json`, `tauri.sidecars.*.conf.json`, `dmg/`, `windows/`, the desktop icons in `icons/`; `scripts/desktop-sidecars.sh` and `scripts/build-tmux-sidecar.sh`, which package what ships inside the desktop app | yes | |
| Android: `src-tauri/gen/android`, `tauri.android.conf.json`, `icons/android`, the `android-updater`, `android-downloads`, `android-file-preview` and `android-keepalive` plugins | | yes |
| iOS: `src-tauri/gen/apple`, `Info.ios.plist`, `tauri.ios.conf.json`, `icons/ios`, the `ios-tabbar` plugin | | yes |

`appsOf` in `scripts/release-line.mjs` is that table. On every pull request
and push to main, CI's **Change Scope** job writes a note to its job summary
when a change touches one of them: *合并后需要发桌面版 / Needs a desktop
release after merge* and/or *合并后需要发手机版 / Needs a mobile release after
merge*. It is only a note and never fails the check. Two things it cannot see:

- Interface code that calls a native command or plugin the shell does not have
  yet. Ship the app release first; until installed apps have it, the
  interface must cope with the command missing.
- A change to `packages/desktop/src-tauri/Cargo.lock` that only moves the
  workspace version of `offdesk-secure` after a Hub version bump. The note
  says so; that alone needs no app release.

The same table decides CI's **Android Updater Check** (an Android build, the
native updater's tests and a start on an emulator) on pull requests: it runs
for changes that reach the Android app, the toolchain locks, the check itself
and the few screens its startup test reads, and not for desktop-only, iOS-only,
Hub-only or documentation changes. A preparation PR that only bumps the Hub's
or the desktop app's version (`Cargo.toml`, `tauri.conf.json` and the shell's
`Cargo.lock` changing nothing but version lines) skips it too. Pushes to main
run it with every runtime change.

The desktop app also ships a Hub, a node and (on macOS) tmux built from the
desktop release's commit. They are a seed: once installed they update from
the Hub line, so a Hub change does not need a desktop release to reach desktop
users.

## Prepare and tag

Releases are cut from main. Each line has its own preparation PR; one PR may
prepare more than one when they are due together.

### Hub line

1. Open a PR that:
   - runs `node scripts/release-line.mjs bump hub`, which sets
     `[workspace.package] version` in `Cargo.toml` to the next date version;
   - runs `cargo update -w` at the root so `Cargo.lock` matches;
   - adds `docs/releases/<YYYY-MM-DD>-hub-<version>.md` (see
     [Release notes](#release-notes)).

   Leave the Tauri configs alone. `packages/desktop/src-tauri/Cargo.lock` may
   be left behind (it records `offdesk-secure` at the old workspace version);
   the next app preparation refreshes it.
2. Merge it once CI passes.
3. Tag the merge commit and push the tag:

   ```sh
   git tag v2026.1221.0 <merge commit>
   git push origin v2026.1221.0
   ```

### Desktop line

1. Open a PR that:
   - runs `node scripts/release-line.mjs bump desktop`, which sets
     `"version"` in `packages/desktop/src-tauri/tauri.conf.json` and the MSI
     version in `tauri.windows.conf.json`;
   - runs `cargo check` in `packages/desktop/src-tauri` so its lockfile picks
     up the current workspace version of `offdesk-secure` (`cargo update -p`
     there would also move other crates);
   - adds `docs/releases/<YYYY-MM-DD>-desktop-<version>.md`.

   Leave `Cargo.toml`'s version and the Android and iOS overrides alone.
2. Merge it once CI passes.
3. Tag the merge commit and push the tag:

   ```sh
   git tag desktop-v2026.1221.0 <merge commit>
   git push origin desktop-v2026.1221.0
   ```

### Mobile line

1. Open a PR that:
   - runs `node scripts/release-line.mjs bump mobile`, which sets `"version"`
     in both `packages/desktop/src-tauri/tauri.android.conf.json` and
     `tauri.ios.conf.json`, and `bundle.android.versionCode` in the first;
   - runs `cargo check` in `packages/desktop/src-tauri`, as for the desktop
     line;
   - adds `docs/releases/<YYYY-MM-DD>-mobile-<version>.md`.

   Leave `Cargo.toml`'s version and `tauri.conf.json` alone.
2. Merge it once CI passes.
3. Tag the merge commit and push the tag:

   ```sh
   git tag mobile-v2026.1221.0 <merge commit>
   git push origin mobile-v2026.1221.0
   ```
4. Once the **ios** job has uploaded the build, offer it to external testers:
   dispatch `TestFlight Release Distribution` with `release_tag`
   `mobile-vX.Y.Z` and the build number from that job.

### Every line

Use a lightweight tag, as above: with an annotated one (`git tag -a`), the
Android build in the tag's own run can't fetch the tag ("would clobber
existing tag") and nothing publishes. If that happened, dispatch `Release
mobile` with `components: android` (below); it checks out main first, so the
fetch works.

Never move a tag that has been pushed. If a release needs another code change,
ship the line's next version (`next-version` gives N+1 the same day).

Each workflow's **prepare** job refuses a tag that does not match its own
version file, and a version that is not above everything its line has already
published (the updaters only ever move up, TestFlight wants a higher version,
and an existing `app-vX.Y.Z` must never be overwritten). The checks live in
`scripts/release-line.mjs`, tested by `scripts/release-line.test.mjs`.

`shell-vX.Y.Z` is retired. A pushed `shell-v` tag starts only `Release apps
(retired)`, which builds nothing and fails with directions; delete the tag
(`git push --delete origin shell-vX.Y.Z`) and tag the desktop or mobile line
instead.

## Release notes

Each release has a note in `docs/releases/`, named by the release date, the
line and the version:

- `docs/releases/<YYYY-MM-DD>-hub-<version>.md` for `vX.Y.Z`;
- `docs/releases/<YYYY-MM-DD>-desktop-<version>.md` for `desktop-vX.Y.Z`;
- `docs/releases/<YYYY-MM-DD>-mobile-<version>.md` for `mobile-vX.Y.Z`.

The draft release links to it. Notes from before the split are named
`<YYYY-MM-DD>-<version>.md` and covered every component, and the two shell
releases have `<YYYY-MM-DD>-shell-<version>.md`; a Hub release still finds a
note under the oldest name. [`docs/releases/README.md`](releases/README.md)
has the templates.

## What the workflows do

### `release.yml` — the Hub line

| Job | What it does | Produces |
|---|---|---|
| **prepare** | checks the tag against `Cargo.toml`'s version and the published `vX.Y.Z` releases; creates the draft release `vX.Y.Z` ("Offdesk Hub vX.Y.Z") with the asset table, the install line and the link to the release note | the draft |
| **hub** (`build.yml`) | builds `offdesk`, `offdesk-node`, `offdesk-hub` for four platforms, the Hub with the web UI built in; on macOS signs them with the Developer ID and notarizes them ([below](#signing-and-notarization)) | `offdesk-<platform>`, `offdesk-node-<platform>`, `offdesk-hub-<platform>` for `linux-x64`, `linux-arm64`, `darwin-x64`, `darwin-arm64` (12 files) |
| **manifest** | downloads the 12 binaries from the draft, signs their SHA-256 and size (`scripts/release-binaries/manifest.mjs`, the `OFFDESK_UI_SIGNING_KEY` secret), checks the result against `vars.OFFDESK_UI_PUBLIC_KEY` | `offdesk-binaries.json` |
| **publish** | checks all 12 binaries and `offdesk-binaries.json` are on the draft and no app file is, and that the manifest is signed by the release key, names this version and still matches every binary's size and GitHub digest; publishes it as **Latest** | |
| **mirror** | copies the release to offdesk.dev and writes `updates/releases.json` again | the [mirror](#the-offdeskdev-mirror) copy |

It builds no app, and never touches `desktop-latest` or an `app-vX.Y.Z`
release.

### `release-desktop.yml` — the desktop line

| Job | What it does | Produces |
|---|---|---|
| **prepare** | checks the tag against `tauri.conf.json` and the published desktop releases; creates the draft release `desktop-vX.Y.Z` ("Offdesk desktop X.Y.Z"), not Latest | the draft |
| **desktop** (`desktop.yml`) | builds the desktop app, with a Hub, node and tmux from the same commit inside; signs and notarizes on macOS; checks the DMG's drag-to-install layout | `Offdesk_X.Y.Z_universal.dmg`, `Offdesk_universal.app.tar.gz`, `Offdesk.Dev_X.Y.Z_x64_en-US.msi`, `Offdesk.Dev_X.Y.Z_x64-setup.exe`, `Offdesk.Dev_X.Y.Z_amd64.AppImage`, `Offdesk.Dev_X.Y.Z_amd64.deb`, `Offdesk.Dev-X.Y.Z-1.x86_64.rpm`, the `.sig` beside each updater bundle, `latest.json` |
| **publish** | checks every installer is on the draft and no phone or Hub file is, and that `latest.json` names this version, every desktop platform and files of this release under `/releases/download/desktop-vX.Y.Z/`; publishes it (not Latest) | |
| **updater-channel** (`desktop-updater-channel.yml`) | copies `latest.json` into the `desktop-latest` prerelease, then mirrors the release, the manifest and the release listing to offdesk.dev | `desktop-latest/latest.json` |

Installed desktop apps update from
`releases/download/desktop-latest/latest.json` (and its offdesk.dev copy),
which is built into every shipped app, so that pointer stays; only the desktop
line moves it. `desktop-updater-channel.yml` can be dispatched by hand to
retry that step for a published `desktop-vX.Y.Z` release; it refuses a
release without `latest.json`, such as a Hub or a mobile one.

### `release-mobile.yml` — the mobile line

| Job | What it does | Produces |
|---|---|---|
| **prepare** | checks the tag against `tauri.android.conf.json` and `tauri.ios.conf.json` and the published phone releases; creates the draft release `mobile-vX.Y.Z` ("Offdesk mobile X.Y.Z"), not Latest | the draft |
| **android** (`mobile-android.yml`) | builds and signs the APKs with the release key (version code `YYMMDDNN` from the date version: 2026.1221.0 → 26122100), starts the signed x86_64 APK on an emulator | `offdesk-X.Y.Z-arm64-v8a.apk`, `-x86_64.apk`, `-universal.apk` |
| **ios** (`mobile-ios.yml`) | builds the iOS app (build number `<run>.<attempt>`), checks it holds the Web UI public key, uploads it to TestFlight for internal testers | `offdesk-X.Y.Z.ipa` |
| **publish** | checks the three APKs and the `.ipa` are on the draft and no desktop or Hub file is (above all no `latest.json`); publishes it (not Latest) | |
| **android-compat-release** | publishes `app-vX.Y.Z` with copies of the three APKs (see [below](#the-app-vxyz-copy)) | `app-vX.Y.Z` |
| **mirror** | copies `mobile-vX.Y.Z` and `app-vX.Y.Z` to offdesk.dev and writes `updates/releases.json` again | |

The two builds run in parallel; publishing waits for both. The iOS build
reaches TestFlight's internal testers during the **ios** job, before
publishing. Offering it to external testers is a separate step: dispatch
`TestFlight Release Distribution` with `release_tag` `mobile-vX.Y.Z` and the
build number from the iOS job.

Release builds of both app lines take the `stable` Web UI channel.

## Signing and notarization

### The Hub, node and CLI on macOS

`build.yml` signs the two darwin builds (`darwin-arm64`, `darwin-x64`) before
uploading them, with `scripts/release-binaries/sign-macos.sh`:

- **Developer ID**: the same certificate as the desktop app
  (`APPLE_DEVELOPER_ID_CERTIFICATE`, `APPLE_DEVELOPER_ID_CERTIFICATE_PASSWORD`,
  `APPLE_DEVELOPMENT_TEAM`), imported into a temporary keychain that is
  deleted afterwards.
- `codesign --force --options runtime --timestamp`, with a **fixed
  identifier** for each program:

  | Binary | Identifier |
  |---|---|
  | `offdesk-hub-darwin-*` | `dev.offdesk.hub` |
  | `offdesk-node-darwin-*` | `dev.offdesk.node` |
  | `offdesk-darwin-*` (the CLI) | `dev.offdesk.cli` |

  macOS grants privacy permissions (files and folders, Full Disk Access,
  local network) to identifier + Team ID. With the same two in every
  release, an update keeps them. An ad-hoc signed binary is known by its
  hash instead, and asks again after each update.
- **No entitlements**: hardened runtime's defaults suit all three (no JIT,
  no unsigned libraries, no `DYLD_` variables), the same as the desktop
  app's sidecars.
- **Checked** on the runner: `codesign --verify --strict`, identifier, Team
  ID, hardened runtime, timestamp, Developer ID authority, and a designated
  requirement (`codesign -d -r -`) naming the identifier and
  `certificate leaf[subject.OU] = <team>`.
- **Notarized**: one zip of the three binaries goes to `notarytool submit
  --wait` with the App Store Connect key (`APP_STORE_CONNECT_API_KEY`,
  `_KEY_ID`, `_ISSUER_ID`). Anything but `Accepted` fails the build and
  prints Apple's log.
- **Not stapled**: a bare binary has nowhere to put a ticket. Gatekeeper
  looks it up online the first time a quarantined copy runs. The installer
  (`curl`) and the Hub's own updates write files without quarantine, so for
  them Gatekeeper doesn't ask at all; a copy downloaded with a browser needs
  the network once.

A release (`build.yml` called with a tag) fails when any of those secrets is
missing, or when Apple doesn't accept the binaries. Nothing reaches the
draft unsigned. A manual `build.yml` run signs when the secrets are there and
otherwise leaves the binaries ad-hoc signed, with a warning.

The installer and the Hub's own updates copy the files as they are and never
re-sign them.

### The same identity inside the desktop app

The app ships `offdesk-hub` and `offdesk-node` as sidecars, and the Hub
later replaces its writable copy of them with release binaries. To macOS,
both must be the same program. Tauri signs the sidecars with the same
Developer ID but without naming an identifier, so `codesign` takes it from
the binary's embedded `Info.plist`. Each of the three crates writes one in
its `build.rs` (`__TEXT,__info_plist`, `CFBundleIdentifier` as in the table
above) for every macOS build, so the identifiers match whichever way the
binary ships. `sign-macos.sh` checks that the embedded identifier is the
one it signs with, and `desktop.yml` checks the sidecars in the signed app.
The identifier only reaches the app's sidecars with a desktop release.

### `offdesk-binaries.json`

Every Hub release carries a signed manifest of its binaries:

```json
{"payload":"{\"format\":1,\"version\":\"X.Y.Z\",\"assets\":{\"offdesk-hub-darwin-arm64\":{\"sha256\":\"…\",\"size\":…},…}}","signature":"<base64 Ed25519 over payload>"}
```

The **manifest** job makes it after the binaries are signed and notarized,
from the bytes on the draft, and signs it with the Web UI release key
(`OFFDESK_UI_SIGNING_KEY`). A Hub updating itself downloads the binaries
from offdesk.dev or GitHub and checks them against this manifest with the
public key it is built with (`crates/hub/src/managed_update.rs`), and
refuses a manifest for another version. The mirror copies it like any other
asset. **publish** checks it again. A binary re-uploaded after
signing, for example by a partly re-run build, no longer matches its GitHub
digest, and the release stays a draft. In that case, re-run the
**manifest** job and then **publish**.

To make one by hand, for example for a draft:

```sh
gh release download vX.Y.Z --pattern 'offdesk*-darwin-*' --pattern 'offdesk*-linux-*' --dir bin
OFFDESK_UI_SIGNING_KEY="$(cat key.pem)" node scripts/release-binaries/manifest.mjs X.Y.Z bin > offdesk-binaries.json
```

### What only a real release shows

CI runs the scripts' tests and lints the workflows. Signing,
notarization and the manifest's upload run for real only in `build.yml` and
`release.yml` with the secrets. Check the first release after a change here:
the **hub** job's darwin logs (identifier, team, `Notarization …: Accepted`)
and the **manifest** job.

## Who reads which release

| Reader | Follows |
|---|---|
| The installer (`curl -fsSL https://offdesk.dev/install \| sh`) | the newest `vX.Y.Z` in the listing; `desktop-v*`, `mobile-v*`, `shell-v*` and `app-v*` never match |
| The Hub's "newer release" check (`crates/hub/src/versions.rs`) and the app's Hub upgrade buttons | the newest published `vX.Y.Z` |
| GitHub's `/releases/latest` | the Hub line |
| The desktop updater, every version | `desktop-latest/latest.json`, which only the desktop line moves |
| The Android updater, apps after 0.57.1 | the newest `mobile-vX.Y.Z`, `shell-vX.Y.Z`, `app-vX.Y.Z` or `vX.Y.Z` release holding an APK for the phone |
| The Android updater, apps 0.57.0 and 0.57.1 | the newest `shell-vX.Y.Z`, `app-vX.Y.Z` (the compat copy of each mobile release) or `vX.Y.Z` holding an APK |
| The Android updater, apps 0.23.0 to 0.56.x | `app-vX.Y.Z` (the compat copy) and `vX.Y.Z` with APKs (none after 0.56.1) |
| The iPhone notice | the newest `mobile-vX.Y.Z`, `shell-vX.Y.Z` or `vX.Y.Z` holding an `.ipa`, or `ios-vX.Y.Z`, a day after publishing. It is interface code, so it reads `mobile-v` once installed apps have a Web UI from after the split |
| offdesk.dev `/mac`, `/windows`, `/linux`, `/desktop` | the newest `desktop-vX.Y.Z`, `shell-vX.Y.Z` or `vX.Y.Z` holding that file |
| offdesk.dev `/apk…` | the newest `mobile-vX.Y.Z`, `shell-vX.Y.Z`, `app-vX.Y.Z` or `vX.Y.Z` holding that file (a full release over its `app-vX.Y.Z` copy) |

In the app, Settings shows the two apart: the Hub card shows the Hub's version
and offers a Hub update from the Hub line; the desktop update card shows the
app's own version and updates it from `desktop-latest`. They are never
compared with each other. When the phone app is about to open a Hub's
interface, it compares that Hub with the Hub version it was built with (the
Cargo version at the app release's commit), not with the app's version.

## When a build fails

Nothing is published while any build of a line fails. The release stays a
draft; for the desktop line `desktop-latest` is left alone, for the mobile
line the `app-v` copy, and only TestFlight may already have the iOS build.

- **A flaky failure:** open the run and choose **Re-run failed jobs**. That
  runs the failed build again, then the publish steps.
- **Again, later:**
  - Hub line: dispatch `Release` with `tag` `vX.Y.Z`. It rebuilds the binaries
    from the tag into the same draft, replacing them, and publishes.
  - Desktop line: dispatch `Release desktop` with `tag` `desktop-vX.Y.Z`. It
    rebuilds the installers into the same draft and publishes.
  - Mobile line: dispatch `Release mobile` with `tag` `mobile-vX.Y.Z` and
    `components` set to `android` or `ios` to rebuild that one into the same
    draft (the other keeps its assets), or `all`. It publishes once the draft
    is complete.

  All refuse a tag whose release is already published.
- **The fix needs a code change:** delete the draft and release the next patch
  version of that line.

Each platform workflow can still be dispatched on its own for a manual build.
It builds on the `stable` Web UI channel, keeps its output as run artifacts,
and never touches a release. The iOS release-candidate path
(`prebuilt_release`, `existing_build`) is unchanged; see
[Building](building.md#internal-ios-candidates-built-on-a-local-mac).

## Deploying a Hub you run

To put a new Hub image on your own docker host with a backup, a rehearsal and
automatic rollback, see [Deploying the Hub with rollback](hub-deploy.md).

## The offdesk.dev mirror

> offdesk.so serves the same Worker, so every path below works on both
> domains. Public links (READMEs, the website, the install command, Cloud's
> download page) use offdesk.so; installed apps, Hubs and older installers
> still ask offdesk.dev, and the Android updater accepts only offdesk.dev
> links in the listing, so the mirror keeps writing offdesk.dev links and the
> domain must stay up. offdesk.dev's own pages redirect to offdesk.so.

github.com, api.github.com and GitHub's download host are unreliable from
mainland China without a proxy; offdesk.dev is not. So every release of both
lines is also copied into the R2 bucket `offdesk-dev-releases`, which the
site's Worker (`site/worker.js`, bound as `RELEASES` in `site/wrangler.toml`)
serves:

| Path on offdesk.dev | R2 key | What it is |
|---|---|---|
| `/download/<tag>/<name>` | `download/<tag>/<name>` | a release asset, byte for byte |
| `/updates/releases.json` | `updates/releases.json` | GitHub's release listing (100 newest, no drafts), mirrored files linked on offdesk.dev |
| `/updates/desktop/latest.json` | `updates/desktop/latest.json` | the desktop updater manifest from `desktop-latest`, its links on offdesk.dev; the signatures are the same, since minisign signs the files |
| `/updates/ui/<channel>/latest.json` | `updates/ui/<channel>/latest.json` | the Web UI pointer, signed with the same key, linking the bundle on offdesk.dev |

Each mirrored tag also has `download/<tag>/.mirrored.json`, the files copied
so far with their size and digest; the Worker never serves it.

Whatever the bucket lacks falls back to GitHub: a missing file redirects to
its GitHub download, a missing `desktop/latest.json` to the one in
`desktop-latest`, a missing `releases.json` is fetched from GitHub's API by
the Worker, and a missing Web UI pointer is a 404 (the apps then read
GitHub's). The clients ask offdesk.dev first and GitHub second:

- desktop updater: both endpoints in `tauri.conf.json`, offdesk.dev first;
  the Tauri updater takes the first that answers;
- Web UI updates: offdesk.dev's pointer, then GitHub's, also when the mirror
  says the UI is current (briefly, in case the mirror lags);
- Android updater, iPhone notice, the Hub's "newer release" check and the
  installer: both listings, the newest release either names; the APK and the
  binaries download from offdesk.dev, which redirects to GitHub for what it
  lacks, and from GitHub when offdesk.dev cannot be reached.

`scripts/mirror-release.mjs` fills the bucket. It downloads with `gh` and
uploads with `npx wrangler@4 r2 object put … --remote`, skips what was copied
before, and is safe to re-run. `release.yml`, `release-desktop.yml` (through
`desktop-updater-channel.yml`), `release-mobile.yml` and `ui-release.yml` run
it after publishing. They need the repository secrets `CLOUDFLARE_ACCOUNT_ID` and
`CLOUDFLARE_API_TOKEN`, the ones the site deploys with; the token also needs
**Account → Workers R2 Storage → Edit**. Without the token the step warns and
skips, so a release never waits for the mirror; with a token that cannot
write, the step fails and says so.

### Filling it by hand

To copy what was released before the mirror existed, or to repair it, run
from a checkout with `gh` signed in and either `npx wrangler@4 login` done or
`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` set:

```sh
# A Hub release and the listing:
node scripts/mirror-release.mjs v2026.1221.0 --updates

# A desktop release, the listing and the desktop updater manifest:
node scripts/mirror-release.mjs desktop-v2026.1221.0 --updates

# A mobile release, its Android copy and the listing:
node scripts/mirror-release.mjs mobile-v2026.1221.0 app-v2026.1221.0 --updates

# The Web UI channels' bundles:
node scripts/mirror-release.mjs ui-stable ui-rc
```

A Web UI pointer for offdesk.dev has to be signed, so it first goes up with
the next `Publish Web UI` run of each channel; until then the apps read
GitHub's. `--force` uploads again what the index says is there already.
To undo a damaged copy of one file, delete it from the bucket and its entry
from `download/<tag>/.mirrored.json` (or the whole index), then run the
script for that tag again.

## The `app-vX.Y.Z` copy

No Android app released before the desktop and mobile lines split reads
`mobile-vX.Y.Z` releases: apps 0.57.0 and 0.57.1 read `shell-vX.Y.Z`,
`app-vX.Y.Z` and `vX.Y.Z`, apps from 0.23.0 to 0.56.x only `app-vX.Y.Z` and
`vX.Y.Z`, and `vX.Y.Z` is the Hub alone now. So after publishing a mobile
release, `release-mobile.yml` creates the release `app-vX.Y.Z`, with the
mobile release's version, holding copies of its three APKs. It is published
but never Latest, and its description says it exists only for those apps and
links the full `mobile-vX.Y.Z` release. (Apps up to 0.9.x, which read only
`app-v*`, find it too.) Only the mobile line makes `app-v` releases, so the
desktop line's version never collides with one.

Apps after 0.57.1 also read `mobile-vX.Y.Z`. Once Android installs are on such
an app, delete the `android-compat-release` job (and the `app-v` tag from the
`mirror` job) in `release-mobile.yml` and this section, and update
[Android app updates](android-updates.md). The `app-v*` releases that already
exist can stay.

iPhones read releases for their in-app notice through the Web UI
(`packages/app/lib/iosUpdates.ts`), which updates over the air: once the
`stable` channel carries a Web UI from after the split, installed iPhone apps
see `mobile-vX.Y.Z` releases. Until then their notice stops at 0.57.1;
TestFlight itself still tells testers about new builds. iPhones on apps up to
0.56.x look for `vX.Y.Z` releases with an `.ipa` and see no notice either way.

## History

- **Before 0.23.0:** each part had its own tag and release: `v*` for the Hub,
  node and CLI (up to `v0.22.0`), `desktop-v*`, `app-v*` and `ios-v*` for the
  apps (up to 0.9.x).
- **0.23.0 to 0.56.1:** one `vX.Y.Z` tag built every component into one
  release, at one version kept in both `Cargo.toml` and `tauri.conf.json`.
- **0.57.0 and 0.57.1** (December 2026): two lines, the Hub as `vX.Y.Z` and
  every app (desktop, Android, iOS) as `shell-vX.Y.Z` (`release-shell.yml`).
  A desktop-only fix pushed an unchanged update to phones and an extra
  TestFlight build.
- **From 2026-12-21:** the three lines above, with date versions
  (`YYYY.MMDD.N`) instead of `0.x`; the desktop line reuses the `desktop-v`
  prefix of the releases before 0.23.0, far above them.

Those releases stay as they are. Nothing builds the old `app-v*`, `ios-v*` or
`shell-v*` tags any more (a pushed `shell-v` tag fails with directions, an
`app-v` or `ios-v` tag starts nothing), and a `desktop-v*` tag is the desktop
line, whose **prepare** refuses a version below the newest desktop release. A
`vX.Y.Z` tag from before the split can only be rebuilt as a Hub release now.
