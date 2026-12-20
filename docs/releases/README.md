# Release notes

One note per release, named by the release date, the line and the version
([Releasing](../releasing.md) has the two lines):

| Line | Tag | Note |
|---|---|---|
| Hub, node and CLI | `vX.Y.Z` | `<YYYY-MM-DD>-hub-<version>.md`, e.g. `2026-12-21-hub-0.57.0.md` |
| Apps (desktop, Android, iOS) | `shell-vX.Y.Z` | `<YYYY-MM-DD>-shell-<version>.md`, e.g. `2026-12-21-shell-0.57.0.md` |

The note goes into the preparation PR, and the draft release links to it
(`scripts/release-line.mjs` finds it by the `-<line>-<version>.md` ending).
Notes up to 0.56.1 are named `<YYYY-MM-DD>-<version>.md` and covered every
component at one version.

## Template

```markdown
# Offdesk Hub v0.57.0 (2026-12-21)
<!-- or: # Offdesk apps 0.57.0 (shell-v0.57.0, 2026-12-21) -->

One or two sentences: what this release is for, and what it sits on top of.
For an app release, say which Hub it expects if it needs a newer one.

## Changes
- **Short title (#PR)**: what changed, for whom.

## Checks
- **Before publishing**: CI on main is green. Also checked: …
- **After publishing**:
  - Hub line: the `Release` workflow publishes `vX.Y.Z` as Latest and the
    offdesk.dev mirror syncs; a Hub on the previous version offers the update.
  - Shell line: the `Release apps` workflow publishes `shell-vX.Y.Z`,
    `desktop-latest` and `app-vX.Y.Z` follow it, and the offdesk.dev mirror
    syncs; a desktop app and an Android app on the previous version offer the
    update, and TestFlight has the iOS build.
```
