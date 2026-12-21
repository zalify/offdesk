# Release notes

One note per release, named by the release date, the line and the version
([Releasing](../releasing.md) has the three lines):

| Line | Tag | Note |
|---|---|---|
| Hub, node and CLI | `vX.Y.Z` | `<YYYY-MM-DD>-hub-<version>.md`, e.g. `2026-12-21-hub-2026.1221.0.md` |
| Desktop app (macOS, Windows, Linux) | `desktop-vX.Y.Z` | `<YYYY-MM-DD>-desktop-<version>.md`, e.g. `2026-12-22-desktop-2026.1222.0.md` |
| Phone apps (Android, iOS) | `mobile-vX.Y.Z` | `<YYYY-MM-DD>-mobile-<version>.md`, e.g. `2026-12-22-mobile-2026.1222.0.md` |

The note goes into the preparation PR, and the draft release links to it
(`scripts/release-line.mjs` finds it by the `-<line>-<version>.md` ending).
The versions are date versions, `YYYY.MMDD.N` ([Versions](../releasing.md#versions)).
Notes up to 0.56.1 are named `<YYYY-MM-DD>-<version>.md` and covered every
component at one version; the notes for 0.57.0 and 0.57.1, the retired
`shell-vX.Y.Z` line, are `<YYYY-MM-DD>-shell-<version>.md` and covered every
app.

## Templates

### Hub line

```markdown
# Offdesk Hub v2026.1221.0 (2026-12-21)

One or two sentences: what this release is for, and what it sits on top of.

## Changes
- **Short title (#PR)**: what changed, for whom.

## Checks
- **Before publishing**: CI on main is green. Also checked: …
- **After publishing**: the `Release` workflow publishes `vX.Y.Z` as Latest
  and the offdesk.dev mirror syncs; a Hub on the previous version offers the
  update.
```

### Desktop line

```markdown
# Offdesk desktop 2026.1222.0 (desktop-v2026.1222.0, 2026-12-22)

One or two sentences: what this release is for. Say which Hub it expects if
it needs a newer one.

## Changes
- **Short title (#PR)**: what changed, for whom (macOS, Windows, Linux).

## Checks
- **Before publishing**: CI on main is green. Also checked: …
- **After publishing**: the `Release desktop` workflow publishes
  `desktop-vX.Y.Z`, `desktop-latest` follows it and the offdesk.dev mirror
  syncs; a desktop app on the previous version offers the update, and
  https://offdesk.dev/mac serves the new DMG.
```

### Mobile line

```markdown
# Offdesk mobile 2026.1222.0 (mobile-v2026.1222.0, 2026-12-22)

One or two sentences: what this release is for. Say which Hub it expects if
it needs a newer one.

## Changes
- **Short title (#PR)**: what changed, for whom (Android, iOS).

## Checks
- **Before publishing**: CI on main is green (the Android Updater Check
  included). Also checked: …
- **After publishing**: the `Release mobile` workflow publishes
  `mobile-vX.Y.Z` and `app-vX.Y.Z` and the offdesk.dev mirror syncs; an
  Android app on the previous version offers the update, TestFlight has the
  iOS build, and `TestFlight Release Distribution` offered it to external
  testers.
```
