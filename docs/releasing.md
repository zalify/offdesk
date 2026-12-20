# Releasing

Offdesk is released on two lines, each with its own tag, version and workflow:

| | Hub line | Shell line |
|---|---|---|
| What | the Hub (with the web UI built in), the node and the CLI | the apps: desktop (macOS, Windows, Linux), Android, iOS |
| Tag | `vX.Y.Z` | `shell-vX.Y.Z` |
| Version from | `[workspace.package] version` in `Cargo.toml` | `"version"` in `packages/desktop/src-tauri/tauri.conf.json` |
| Workflow | `Release` (`.github/workflows/release.yml`) | `Release apps` (`.github/workflows/release-shell.yml`) |
| Builds | four Rust targets | three desktop platforms, Android and iOS (about an hour; iOS also goes to TestFlight) |
| GitHub release | `Offdesk Hub vX.Y.Z`, marked **Latest** | `Offdesk apps X.Y.Z`, never Latest |
| Also moves | the offdesk.dev mirror | `desktop-latest`, `app-vX.Y.Z`, the offdesk.dev mirror |

The two numberings are independent: a Hub at 0.60.0 next to an app at 0.57.2
is normal, and neither is "behind" the other. The app versions continue from
0.56.1, the last release that held every component, so the desktop and Android
updaters keep seeing higher numbers.

Interface-only changes need neither: the `Publish Web UI` workflow ships them
to installed apps over the air (see [Web UI updates](web-ui-updates.md)). A
Hub release also refreshes the interface built into the Hub, which is what
browsers get.

## Which line a change needs

**Hub line** — anything the Hub, node or CLI run: `crates/hub`, `crates/machine`,
`crates/cli`, `crates/protocol` and the other workspace crates the binaries
link, and the interface as browsers see it from a Hub (built into
`offdesk-hub`).

**Shell line** — anything that only reaches people inside an installed app:

- `packages/desktop/**`: the Tauri shell (`src-tauri/src`, `tauri*.conf.json`,
  `capabilities`, `Cargo.toml` and `Cargo.lock`, `build.rs`, icons, DMG and
  Windows bundling), its native iOS and Android projects (`src-tauri/gen/apple`,
  `src-tauri/gen/android`, `Info.ios.plist`), and the shell's own Tauri plugins
  (`android-updater`, `android-downloads`, `android-file-preview`,
  `android-keepalive`, `ios-tabbar`, `keystore`);
- the workspace crates the shell compiles in, the path dependencies of
  `packages/desktop/src-tauri/Cargo.toml`: `crates/secure` and
  `crates/ui-updates` (the Hub links `crates/secure` too, so a change there
  usually needs both lines);
- `scripts/desktop-sidecars.sh` and `scripts/build-tmux-sidecar.sh`, which
  package what ships inside the desktop app.

`SHELL_PATHS` in `scripts/release-line.mjs` is that list. On every pull request
and push to main, CI's **Change Scope** job writes a note to its job summary
when a change touches one of them: *合并后需要发壳线版本 / Needs a shell release
after merge*. It is only a note and never fails the check. Two things it
cannot see:

- Interface code that calls a native command or plugin the shell does not have
  yet. Ship the shell release first; until installed apps have it, the
  interface must cope with the command missing.
- A change to `packages/desktop/src-tauri/Cargo.lock` that only moves the
  workspace version of `offdesk-secure` after a Hub version bump. The note
  says so; that alone needs no shell release.

The desktop app also ships a Hub, a node and (on macOS) tmux built from the
shell release's commit. They are a seed: once installed they update from the
Hub line, so a Hub change does not need a shell release to reach desktop
users.

## Prepare and tag

Releases are cut from main. Each line has its own preparation PR; one PR may
prepare both when both are due.

### Hub line

1. Open a PR that:
   - sets `[workspace.package] version` in `Cargo.toml` to the new version,
     above the newest `vX.Y.Z` release;
   - runs `cargo update -w` at the root so `Cargo.lock` matches;
   - adds `docs/releases/<YYYY-MM-DD>-hub-<version>.md` (see
     [Release notes](#release-notes)).

   Leave `tauri.conf.json` alone. `packages/desktop/src-tauri/Cargo.lock` may
   be left behind (it records `offdesk-secure` at the old workspace version);
   the next shell preparation refreshes it.
2. Merge it once CI passes.
3. Tag the merge commit and push the tag:

   ```sh
   git tag v0.57.0 <merge commit>
   git push origin v0.57.0
   ```

### Shell line

1. Open a PR that:
   - sets `"version"` in `packages/desktop/src-tauri/tauri.conf.json` to the
     new app version, above every app release so far (`shell-vX.Y.Z`,
     `app-vX.Y.Z`, and the `vX.Y.Z` releases up to 0.56.1 that held the apps);
   - runs `cargo check` in `packages/desktop/src-tauri` so its lockfile picks
     up the current workspace version of `offdesk-secure` (`cargo update -p`
     there would also move other crates);
   - adds `docs/releases/<YYYY-MM-DD>-shell-<version>.md`.

   Leave `Cargo.toml`'s version alone.
2. Merge it once CI passes.
3. Tag the merge commit and push the tag:

   ```sh
   git tag shell-v0.57.0 <merge commit>
   git push origin shell-v0.57.0
   ```

### Both lines

Use a lightweight tag, as above: with an annotated one (`git tag -a`), the
Android build in the tag's own run can't fetch the tag ("would clobber
existing tag") and nothing publishes. If that happened, dispatch `Release apps`
with `components: android` (below); it checks out main first, so the fetch
works.

Never move a tag that has been pushed. If a release needs another code change,
ship the next patch version of that line.

Each workflow's **prepare** job refuses a tag that does not match its own
version file, and a version that is not above everything its line has already
published (the updaters only ever move up, and an existing `app-vX.Y.Z` must
never be overwritten). The checks live in `scripts/release-line.mjs`, tested by
`scripts/release-line.test.mjs`.

## Release notes

Each release has a note in `docs/releases/`, named by the release date, the
line and the version:

- `docs/releases/<YYYY-MM-DD>-hub-<version>.md` for `vX.Y.Z`;
- `docs/releases/<YYYY-MM-DD>-shell-<version>.md` for `shell-vX.Y.Z`.

The draft release links to it. Notes from before the split are named
`<YYYY-MM-DD>-<version>.md` and covered every component; a Hub release still
finds a note under that name. [`docs/releases/README.md`](releases/README.md)
has the template.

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

### `release-shell.yml` — the shell line

| Job | What it does | Produces |
|---|---|---|
| **prepare** | checks the tag against `tauri.conf.json` and the published app releases; creates the draft release `shell-vX.Y.Z` ("Offdesk apps X.Y.Z"), not Latest | the draft |
| **desktop** (`desktop.yml`) | builds the desktop app, with a Hub, node and tmux from the same commit inside; signs and notarizes on macOS; checks the DMG's drag-to-install layout | `Offdesk_X.Y.Z_universal.dmg`, `Offdesk_universal.app.tar.gz`, `Offdesk.Dev_X.Y.Z_x64_en-US.msi`, `Offdesk.Dev_X.Y.Z_x64-setup.exe`, `Offdesk.Dev_X.Y.Z_amd64.AppImage`, `Offdesk.Dev_X.Y.Z_amd64.deb`, `Offdesk.Dev-X.Y.Z-1.x86_64.rpm`, the `.sig` beside each updater bundle, `latest.json` |
| **android** (`mobile-android.yml`) | builds and signs the APKs with the release key (version code from the version: 0.57.0 → 57000), starts the signed x86_64 APK on an emulator | `offdesk-X.Y.Z-arm64-v8a.apk`, `-x86_64.apk`, `-universal.apk` |
| **ios** (`mobile-ios.yml`) | builds the iOS app (build number `<run>.<attempt>`), checks it holds the Web UI public key, uploads it to TestFlight for internal testers | `offdesk-X.Y.Z.ipa` |
| **publish** | checks every app file is on the draft, and that `latest.json` names this version, every desktop platform and files of this release under `/releases/download/shell-vX.Y.Z/`; publishes it (not Latest) | |
| **updater-channel** (`desktop-updater-channel.yml`) | copies `latest.json` into the `desktop-latest` prerelease, then mirrors the release and the manifest to offdesk.dev | `desktop-latest/latest.json` |
| **android-compat-release** | publishes `app-vX.Y.Z` with copies of the three APKs (see [below](#the-app-vxyz-copy)) | `app-vX.Y.Z` |
| **mirror** | copies `app-vX.Y.Z` to offdesk.dev and writes `updates/releases.json` again | |

Release builds take the `stable` Web UI channel. The three builds run in
parallel; publishing waits for all of them.

Installed desktop apps update from
`releases/download/desktop-latest/latest.json` (and its offdesk.dev copy),
which is built into every shipped app, so that pointer stays.
`desktop-updater-channel.yml` can be dispatched by hand to retry that step for
a published `shell-vX.Y.Z` release; it refuses a release without
`latest.json`, such as a Hub one.

The iOS build reaches TestFlight's internal testers during the **ios** job,
before publishing. Offering it to external testers is a separate step:
dispatch `TestFlight Release Distribution` with `release_tag`
`shell-vX.Y.Z` and the build number from the iOS job.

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
The identifier only reaches the app's sidecars with a shell release.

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
| The installer (`curl -fsSL https://offdesk.dev/install \| sh`) | the newest `vX.Y.Z` in the listing; `shell-v*` and `app-v*` never match |
| The Hub's "newer release" check (`crates/hub/src/versions.rs`) and the app's Hub upgrade buttons | the newest published `vX.Y.Z` |
| GitHub's `/releases/latest` | the Hub line |
| The desktop updater | `desktop-latest/latest.json`, which the shell line moves |
| The Android updater, apps after 0.56.x | the newest `shell-vX.Y.Z`, `app-vX.Y.Z` or `vX.Y.Z` release holding an APK for the phone |
| The Android updater, apps 0.23.0 to 0.56.x | `app-vX.Y.Z` (the compat copy) and `vX.Y.Z` with APKs (none after 0.56.1) |
| The iPhone notice, apps after 0.56.x | the newest `shell-vX.Y.Z` or `vX.Y.Z` holding an `.ipa`, or `ios-vX.Y.Z`, a day after publishing |
| offdesk.dev `/mac`, `/windows`, `/linux`, `/desktop`, `/apk…` | the newest release of any line holding that file (`shell-vX.Y.Z` over its `app-vX.Y.Z` copy) |

In the app, Settings shows the two apart: the Hub card shows the Hub's version
and offers a Hub update from the Hub line; the desktop update card shows the
app's own version and updates it from `desktop-latest`. They are never
compared with each other. When the phone app is about to open a Hub's
interface, it compares that Hub with the Hub version it was built with (the
Cargo version at the shell release's commit), not with the app's version.

## When a build fails

Nothing is published while any build of a line fails. The release stays a
draft, and for the shell line `desktop-latest` and the `app-v` copy are left
alone; only TestFlight may already have the iOS build.

- **A flaky failure:** open the run and choose **Re-run failed jobs**. That
  runs the failed build again, then the publish steps.
- **Again, later:**
  - Hub line: dispatch `Release` with `tag` `vX.Y.Z`. It rebuilds the binaries
    from the tag into the same draft, replacing them, and publishes.
  - Shell line: dispatch `Release apps` with `tag` `shell-vX.Y.Z` and
    `components` set to `desktop`, `android` or `ios` to rebuild that one into
    the same draft (the others keep their assets), or `all`. It publishes once
    the draft is complete.

  Both refuse a tag whose release is already published.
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
before, and is safe to re-run. `release.yml`, `release-shell.yml` (also
through `desktop-updater-channel.yml`) and `ui-release.yml` run it after
publishing. They need the repository secrets `CLOUDFLARE_ACCOUNT_ID` and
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
node scripts/mirror-release.mjs v0.57.0 --updates

# An app release, its Android copy, the listing and the desktop updater
# manifest:
node scripts/mirror-release.mjs shell-v0.57.0 app-v0.57.0 --updates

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

Android apps from 0.23.0 to 0.56.x look for updates only among `vX.Y.Z` and
`app-vX.Y.Z` releases, and `vX.Y.Z` is the Hub alone now. So after publishing
a shell release, `release-shell.yml` creates the release `app-vX.Y.Z`, with
the shell release's version, holding copies of its three APKs. It is
published but never Latest, and its description says it exists only for
those apps and links the full `shell-vX.Y.Z` release. (Before the split this
copy served apps up to 0.9.x, which read only `app-v*`; it serves them too.)

Apps after 0.56.x also read `shell-vX.Y.Z`. Once Android installs are on such
an app, delete the `android-compat-release` job (and the `app-v` tag from the
`mirror` job) in `release-shell.yml` and this section, and update
[Android app updates](android-updates.md). The `app-v*` releases that already
exist can stay.

iPhones on apps up to 0.56.x look for `vX.Y.Z` releases with an `.ipa`, so
their in-app notice no longer appears after the split; TestFlight itself still
tells testers about new builds.

## History

- **Before 0.23.0:** each part had its own tag and release: `v*` for the Hub,
  node and CLI (up to `v0.22.0`), `desktop-v*`, `app-v*` and `ios-v*` for the
  apps (up to 0.9.x).
- **0.23.0 to 0.56.1:** one `vX.Y.Z` tag built every component into one
  release, at one version kept in both `Cargo.toml` and `tauri.conf.json`.
- **After 0.56.1:** the two lines above.

Those releases stay as they are. Nothing builds the old `desktop-v*`, `app-v*`
or `ios-v*` tags any more, and pushing one starts no workflow. A `vX.Y.Z` tag
from before the split can only be rebuilt as a Hub release now.
