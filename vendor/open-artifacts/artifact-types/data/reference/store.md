# The store: what `SKILL.md` leaves out

Read this before you write `dash/settings`, a dataset's `link`, a file your code made or saved rows, and before you
write `db/` with your own file tool. `SKILL.md` has the documents every dashboard has (`dash/meta`, `dash/params`,
`dash/look`, `datasets/<id>` with a live query or an attached file, `files/<name>`), and `reference/page.md` what a
page holds.

## Writing to the store

A document holds at most 256 KB, at most 32 levels deep, and a batch at most 500 writes, each path once. A refused
write to a document that exists, which names no fault of its own (its size, version or form), means the person can't
edit this dashboard.
No other copy or way of writing gets around that, so don't retry: tell them it wasn't saved and needs an editor.
`update` merges at every depth, so any argument or word of a rule that you leave out stays; arrays and scalars
replace. Use `set` to change a source's kind, or the two merge. `{"__delete__": true}` removes a key. A `null` is
stored. An object comes back with its keys in no promised order (keys that look like numbers sort first, and a key a
merge adds goes last), and so do columns taken from one: when order matters, keep it in a list, or in the columns the
page names. In `args` it is sent, and inside `rules` it makes all the rules unreadable. `dash/settings` holds `updates`,
how old a result may be when someone opens the page, which the page's Refresh data menu also writes: `update` it,
and use `set` only to create it. It also holds `autoPublish`: `false` keeps changes in the shared draft until someone
presses Publish (see `reference/remix.md`). `edit` on a dataset or file is the page's own record of the person who last changed
it there. Don't write it yourself: History tells your changes apart without it.

You may also write `db/<path>.json` with your file tool: an open page picks the change up within a moment. Prefer
`write-db` or ArtifactData: they check paths and sizes and are all or nothing.

## A source's `link`

`link` is where a person can open the sheet, file or table behind the source, written only when they gave you that
address. Sources shows it to every reader as a button beside the source's name, so it is never a guess, an address
that carries a signature or token, or one taken from rows. It is a plain `https://` address with a host, no `{{` and
no user name or password; the page ignores anything else, and `check` warns. Whenever you change `source`, change
`link` to match or remove it.

## A file your code made

**A file your code made** is for what the page can't do: a real model, a workbook, data too big or too personal to
send every reader. The rest is a `dash.calc`, which stays live. The file keeps its code, to be checked and rerun. A
CSV has no room for it, so the script writes JSON, `{rows, meta}`, reading its own text from disk, since retyped code
drifts: `meta: [{label: "fit.py", value, type: "code", lang: "python"}, {label: "Input", value: "users.csv"}]`.
Readers see it all: no secrets. `NaN` isn't JSON.

## Saved rows

**Saved rows** — `source: {kind: "store", path}` — hold what readers type or tick on the page: a note, a done
box, a goal. `path` is under `data/`. With an odd number of parts (`data/team/notes`) it is a collection, one row per
document in order of its ID, and past 1,000 rows the rest are left out and `truncated` is true. With an even number
(`data/team/notes/today`) it is one document, one row once it exists. Each row carries the document's ID as `id`.
Write the dataset with the page: it loads, with no rows, before anyone has saved one. Who saves, who sees what, and
how the page writes them: "Saved rows" in `reference/features.md`.
