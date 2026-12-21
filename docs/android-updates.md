# Android app updates

The Android App checks for an update five seconds after opening, including on the
login/setup screen, and again when returning to the foreground after six hours. Settings → About → Check for updates checks immediately.
Network failures during the automatic check stay silent; manual failures show a
retryable error. A native lifecycle check after eight seconds also covers older
Hub pages with no updater UI. Successful checks defer that fallback for six
hours; failures allow another attempt after a minute. A newer release on an old
Hub is offered in a native confirmation dialog. Browser, iOS and desktop update behavior is unchanged.

Updates come from the public `zalify/offdesk` GitHub releases, read first from
offdesk.dev's copy of the listing (`https://offdesk.dev/updates/releases.json`,
see [the mirror](releasing.md#the-offdeskdev-mirror)), because github.com is
unreliable from mainland China, then from the GitHub Releases API: when the
copy offers no update, or cannot be read. The native updater selects the
highest newer stable release among the 100 most recent releases, skips drafts
and prereleases, and prefers the phone's supported ARM64/x86_64 asset, falling
back to the universal APK. GitHub's SHA-256 asset digest is required. The APK
link must be that release's own file on GitHub or on
`https://offdesk.dev/download/`; an offdesk.dev download that fails is tried
again from GitHub. Apps after 0.57.1 read `mobile-vMAJOR.MINOR.PATCH`
releases (the phone apps' own release line), `shell-vMAJOR.MINOR.PATCH` (the
retired line that held desktop and phones together, 0.57.0 and 0.57.1),
`vMAJOR.MINOR.PATCH` and `app-vMAJOR.MINOR.PATCH`; apps 0.57.0 and 0.57.1 read
all but `mobile-v`; apps from 0.23.0 to 0.56.x read only `vX.Y.Z` and `app-v`,
and apps up to 0.9.x only `app-v*`. A `vX.Y.Z` release is the Hub alone now and
holds no APK, and a `desktop-vX.Y.Z` release the desktop app alone, so neither
is ever offered. Other tags are ignored.

Tapping Install update opens a native confirmation. On Android 8 and later,
first allow Offdesk under “Install unknown apps”, return to Offdesk and tap
Install update again (the native fallback reopens its confirmation on return). Offdesk downloads the APK into its private cache, verifies
its size and SHA-256 digest, package ID, version name, increasing Android version
code and the current signing certificate set, then opens the Android system
installer. The installer asks the user to finish the update. A cancelled
installation can be retried using the cached, reverified APK. Native download
progress can be cancelled. If the App is backgrounded during download, the
installer is opened when the App returns to the foreground.

The updater takes no URL/path parameters from JavaScript. The bundled UI and
explicitly selected legacy Hub origin have check/install permissions; a native
confirmation is still required before download. Paired clients check
offdesk.dev and GitHub directly rather than forwarding update requests through
their Hub.

## Release requirements

The APKs ship in every `mobile-vX.Y.Z` release ([Releasing](releasing.md))
under the existing official filename convention (`offdesk-VERSION-arm64-v8a.apk`,
`-x86_64.apk`, `-universal.apk`), where VERSION is the phone apps' own date version
(`"version"` in `tauri.android.conf.json`, which Tauri merges over
`tauri.conf.json` for Android builds; `YYYY.MMDD.N`, see
[Versions](releasing.md#versions)). The Android version code is
`bundle.android.versionCode` beside it, `YYMMDDNN` from the same date
(2026.1221.0 → 26122100), above every earlier release's (0.57.1 was 57001),
since the updater only installs a higher one. No Android app released before the lines split (up to 0.57.1)
reads `mobile-v*` releases, so the `Release mobile` workflow also publishes an
`app-vX.Y.Z` release with copies of the same APKs, which all of them read; it
is never Latest. Keep it until Android installs are on an app that reads
`mobile-v*` ([Releasing](releasing.md#the-app-vxyz-copy)).

Keep the Android application ID and release signing key unchanged. The updater
intentionally rejects a different signer, including an unplanned signing-key
rotation. A debug-signed APK cannot update to an official release-signed APK.

Existing APKs need one manual upgrade to a release containing this feature.
Updating the Hub alone cannot install the native updater. A release marked as a
prerelease is not offered by the stable updater.

## Validation

`pnpm test` covers shared UI state, silent failures, permission retry and duplicate
requests. `pnpm e2e:test` runs the login/settings UI checks with a mocked Android
bridge in the repository's container browser; it does not emulate the Android
installer. The Android Updater Check CI job builds an ARM64 debug APK and runs
`:tauri-plugin-offdesk-android-updater:testDebugUnitTest` for native release policy
and Robolectric tests of confirmation, permission retry and foreground handoff.
Pull requests run it only when they touch what it depends on (the native app
under `packages/desktop/`, the crates it links, toolchain locks, the setup and
pairing screens; the list is in `scripts/ci/changed-scope.mjs`); every runtime
push to main runs it.

CI also builds x86_64 and runs `scripts/android-startup-smoke.py` on an Android
emulator. The test requires the real APK to render its setup page, accept input,
and remain responsive after returning to the foreground and crossing the update
timers. It also preserves a damaged pairing marker across an APK replacement and
checks that repeated cold starts show the recovery page instead of loading an old Hub.
Releases run the same test against the signed, optimized x86_64 APK before
uploading release assets. The script refuses physical devices because it
performs a fresh installation on a disposable emulator.

Before installing, the script waits until the emulator has settled (CPU at
most 25% busy over a one-second window, boot animation stopped, package manager
up, no `dex2oat` running, home screen in front, three times in a row) rather
than sleeping a fixed time, so first-boot background work does not compete
with the App's 60-second readiness deadline. It gives up after 180 seconds and
says the emulator, not the App, failed.

This covers the startup deadlock found in v0.6.3: the encrypted navigation guard
resolved an Android path from the UI-thread navigation callback, then waited for
a plugin command on that same thread. Resolve platform paths during plugin setup;
navigation callbacks must use the resolved values without mobile plugin calls.

On a real Android device, verify an upgrade between APKs signed with the same
key: accept/cancel the native confirmation, deny/grant unknown-app permission,
interrupt/retry the download, accept/cancel the system installer, and confirm
that the new App version and existing Hub pairing survive the upgrade.
