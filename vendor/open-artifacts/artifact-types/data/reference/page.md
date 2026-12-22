# The page: its HTML, marks and scripts

Read this before you write the page or change its HTML or scripts. It says what the dashboard drops from a page, how
each value shown names its source, and what scripts get: `d3`, `dash` and `openartifacts`. `SKILL.md` has the
datasets a page reads, `reference/one-writer.md` who writes what in a page, and `reference/design-defaults.md` how it
should look.

## `files/<name>` — `{text}`

`index.html` is the page, and names are flat. A `<script src>` or stylesheet `<link>` naming another file loads it.
Before you write the page, read `reference/one-writer.md`: who writes what in it, and how what the data decides is
drawn. Scripts run in order once the page is in place, each in its own scope. Anything two scripts share goes on
`window`. The page is mounted in `<div id="dash-root">` in the dashboard's own document, so CSS for `body`, `html` or
a bare tag restyles the dashboard: the page's styles and selectors are on classes of its own. These are silently
dropped: a `<script src>` or `<link>` naming anything but the dashboard's files, a `type="module"` script (there is
no React), `on…=` attributes, and each `<iframe>`, `<object>`, `<embed>` and `<base>` with its contents. A
`<form>` stays: submitting it runs your listeners and never leaves the page, as long as it is submitted by a button,
Enter or `requestSubmit()` (`form.submit()` skips the listeners and navigates). An image's `src` is a `data:` URL or
the `/_blob/<id>` url that `open-artifacts upload` printed for the image file. Use no
network, storage or cookies: rows kept in a reader's browser would outlast their access, so what people enter goes
in the store as saved rows. Data values are untrusted, saved rows as much as any: `textContent` and d3's
`.text()` show them, but `innerHTML` and `.html()` would run what they hold. Link to or open a URL
from the data only if its scheme is `https:` or `http:`; anything else stays plain text.

## Every value names its source

**Every figure, chart and table comes from a dataset**, so its source can be shown. Only a fixed reference the person
chose, like a goal, is a constant in a script. Something that never came from data, such as a countdown or the total
of what a reader is typing, is ordinary code.

**Marks.** The smallest element that shows a value has `data-source="<id>"` and `data-field="<column>"`. When the
value comes from one row, it also has `data-where="col=value"` or `data-row="0"`, the row's number. A number in a
sentence is marked too, in an element of its own, so the sentence can still say the finding. One that the query
doesn't give (a share, a change, a total) is a `dash.calc`: readers can't check a number that a script worked out on
the side. `data-where` matches a cell's whole text, and `a=1&amp;b=2` matches both. `&`, `=` and `%` in a name or
value are percent-encoded. A chart with its legend has one `data-source` on its container, with ids separated by
spaces. Mark everything your scripts read. `runs` lists a mark that matches nothing, or a number that differs from
its one cell or calc. Words, dates and marks over several rows aren't compared.

A table of rows is marked once: `data-source` and `data-row-key="<column>"` (`"a,b"` for two) on the `<table>`, and
`data-field` on each `<th>`. A `<th>` of computed values names its calc in `data-source`, and the calc's rows carry
the same key. The dashboard marks the cells. It finds a row by its key cell's text as the data has it, or by
`data-key` on the `<tr>` (for two, `"a,b"`, each percent-encoded). A cell stays unmarked, silently, unless its `<th>`
names a real column and its key exactly one row.

What a person selects is named to you by the nearest `id` in the HTML, so give headings, tabs, cards and charts one.

## Linking to a chart or table

Choose a short id that survives sorting, filtering and redraws. Mark the whole reading unit. Keep the source on
the mark it describes so one chart on a tab can have a different source from its neighbor.

```html
<section id="breakdown" role="tabpanel" aria-labelledby="open-counts" hidden>
  <figure id="traffic" data-embeddable>
    <figcaption>Bikes crossing each bridge, morning count</figcaption>
    <div data-source="bikes" id="bars"></div>
    <p>Blue bars count riders between 7 and 9 am.</p>
  </figure>
</section>
```

Give the matching tab button `id="open-counts"`, `role="tab"` and `aria-controls="breakdown"`. Wire a click to
reveal that panel, update `aria-selected` and redraw at the available width. Leave hidden panels mounted.
On startup, select the tab named by `location.hash` if it is a tab. Otherwise render the default tab and let
the viewer locate a card such as `#traffic`. Reapply the initial tab on reload even if it was last set by your
own code. Call `dash.setLink` on user navigation and avoid replacing a card link during initialization.

Use a unique, literal id in the page markup. The allowed characters and reserved names are in `SKILL.md`.
Check the link in a fresh tab and at a narrow width. A chart which only works after another tab was opened
needs its draw or visibility handler fixed.

## What scripts get

Scripts get `d3` v7 (all but d3-dsv, d3-fetch, d3-polygon and d3-random) and `dash`:

- `dash.data(id)` → `{status, data, message, refreshing, truncated, meta}`. `status` is `"ok"`, `"loading"`,
  `"connect"`, `"declined"`, `"error"` or `"missing"`. `data` is the rows, objects by column, with their order in
  `dash.data(id).columns`, or whatever else the source holds. Until `"ok"` it is `[]`, or `null` for a calc. Reading a
  source loads it, and while it refreshes it stays `"ok"` with the last data. `truncated` is true if a parser or
  loader said rows are missing, or saved rows passed 1,000. A calc is `refreshing` while any input is, and
  `truncated` when any input is.
- `dash.onData(fn)` runs `fn` now, and again whenever data, a filter or the width changes, whatever the status. A
  `fn` that returns early on a bad status leaves the last chart up instead of the placeholder (`—`).
- `dash.calc(id, {inputs, fn, title, description})` declares a value worked out from datasets, such as a share or a
  total. It is read like a dataset. One that returns rows is marked as a dataset is, so several numbers can be one row
  of one calc. One that returns a single value is marked by its id alone, and a record's fields can't be marked. `fn`
  gets each input's rows and returns plain data. List each source `fn` reads once in `inputs`; one that takes no
  arguments and reads no source can leave `inputs` out or pass `[]`. A source that holds a value instead of rows (a
  JSON object, say) gives that value, as another calc does, and a text file `[]`. It runs again when an input changes, and when a
  filter does if `fn` calls `dash.params()`. Anything else it
  uses goes stale in silence. Readers see `fn`'s text, so name its parameters, as in `(signups, targets) =>`. An
  input that didn't load stops it with status `"error"`, except that when every input that stopped it is `"connect"`
  or `"declined"`, the calc has that status too (`"connect"` if any input has it).
- `dash.loader(id, {description, fn})` says how an answer becomes rows. Before you write one, for a file too, read
  "A loader" in `reference/sources.md`. It should only reshape: anything that changes a number belongs in the query
  or a calc. Calcs and loaders are declared once, at a script's top level.
- `dash.draw` fills drawings (`reference/one-writer.md`). `dash.colors` is the series colors. `dash.refresh(id)` runs
  a source again, and from a draw or `onData` would never stop. `dash.params()`, `dash.setParams({name: value})` and
  `dash.resetParams()` handle filters, `dash.setLink(name)` links.

A script also gets `openartifacts`, whose `use(name)` resolves to what the page may reach, or `null`: `"db"`, the store
for saved rows ("Saved rows" in `reference/features.md`); `"user"`, whose `me()` says who is reading; `"downloads"`,
whose `save({name, data})` hands the reader a file; and `"assets"`, uploads, only for those who can edit. In the
embedded view (`#view-inline`, in `reference/sharing.md`) only `"db"`, to read, and `"user"` are there. There is no
top-level `await`, so call it inside a function, on what the reader does. What the page shows from saved rows still
comes from their dataset, through `dash.data`. A script written before the rename may say `openartifact`: it is the
same object.
