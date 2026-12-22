# Versions

Read this before you look back through a tab's versions, say what a tab held earlier, or put one back. `--history`
and `--at` are reads of a tab, and `restore` is an op of an update: `SKILL.md` has how to send both.

Every write lands in its tab's history, marked by who made it: `agent` (you: one version per call of the script),
`human` (the person, typing in the page: edits close together are one version, until a 30-second pause or 5
minutes) or `system` (what the tab held before its history began). The page's History panel shows the same, with
Restore. The newest 500 versions of each tab are kept. (`open-artifacts history` is the other types' history; a
doc's versions are per tab, below.)

- `read <root> <tab> --history` → the versions, newest first: `rev`, `by`, `user` (for a person), `at`,
  `restoredFrom` (a restore).
- `read <root> <tab> --at <rev>` → the full view of the tab at the newest version at or before that rev, with who
  made it and `latest`, the rev now. Older than the history: `no_history`, with the oldest kept.
- `{"tab": …, "ifRev": <the rev now>, "ops": [{"op": "restore", "rev": N}]}` puts the whole tab back as it stood at
  version `N`, as a new version (by you, `restoredFrom: N`); nothing is lost, the versions since stay in the history.
  It is the only op in its call, `ifRev` must be the rev now (`guard_mismatch` otherwise), and `N` is a version
  `--history` lists. Restoring what the tab already holds answers `noop`.
- Restore only when the person asks: it rewinds everyone's edits since, not just yours. To take back part of your
  own change, write it back instead.

A drawing keeps its published appearance with a saved version. Restoring it creates a fresh publication.
A version that still holds a proposed drawing cannot be restored. Choose a version after the decision or
bring back the specific text you need. See `reference/charts.md` to inspect a picture at a particular revision.
