# Suggesting

An update can propose its change instead of making it: the person sees it in the page with the words struck and
added in the text, and accepts or rejects it there. Suggest when the person asks for it ("suggest", "propose", "as
suggestions", "so I can review"); otherwise write directly.

```json
{"tab": "Plan", "suggest": true, "ops": [
  {"op": "replace", "target": {"kind": "find", "text": "$95k"}, "source": {"text": "$90k"}},
  {"op": "insert", "target": {"kind": "blocks", "ids": ["bnb33mnd10h.120"]}, "side": "after",
   "source": {"markdown": "Q3: $80k."}}]}
```

- `"suggest": true` beside the ops makes the whole update one suggestion. The answer adds its `suggestId` (`sg_…`)
  and `members` (how many runs of words and blocks it holds). `"suggest": "<suggestId>"` adds to one of your own
  still open (`not_yours` for anyone else's; one no longer open answers `noop` with the notice `nothing_open`).
- A suggestion inserts, deletes or replaces: words inside one block (`find`, `chars`), whole blocks (`blocks`,
  `root`), or what a table cell holds (`replace` on a `cell` target); or it changes a block's settings with `set`
  (next point). Any other op (`format`, `move`, `wrap`, `split`, `join`…), words across two blocks and deleting a
  cell are refused with `op_not_proposable`. It takes no `ifHash` or `force` (`bad_op`); `ifRev` is its only guard.
- A setting: `{"op": "set", "target": {"kind": "blocks", "ids": ["…"]}, "attrs": {"heading": 2}}` in a suggesting
  call. It takes a heading level (1–6, `null` for body text), a list's `kind` (`bullet`, `ordered`, `check`),
  `start` or `numbering`, an item's `checked` or its `toggle` (true or null on a bullet), a code block's `language`, and `type` (`paragraph` or `codeBlock`)
  to turn one into the other; a cell's `header` (`true`, `null` for off), `align`, `background` or `colwidth`
  (several cells in one `set`: all their ids); at a picture (`chars`), its `align`, `width`, `dims` or `crop`. The block keeps its
  look until the person accepts. A block takes one open change: another of yours of a different kind on it is
  `op_not_proposable`, one on a block someone else's suggestion holds is `others_pending`, and a block holding any
  open suggestion can't become a code block or stop being one.
- Rows and columns: a row is a block, so a suggestion adds one with an `insert` of a `tableRow` (a cell for each
  column) beside a row and takes one out with a `delete` of its id. A column is its cells: `delete` every cell of it
  in one op, or one `insert` of an empty cell with `"each": true` at every row's cell beside it. A row moves as a
  `delete` of it and an `insert` of a copy where it goes, in one call.
- The view marks its words `<del s='sg_…'>` and `<ins s='sg_…'>`, and a block it adds or deletes carries
  `suggest='ins'` or `'del'` and `s='sg_…'`. Both end with `<suggestions>`: each open one with `by`, `at`,
  `via='agent'` for an agent's, `mine='1'` for yours, and `asOf`. One without `via` is the person's, made in
  Suggesting mode in the page: leave it to them, and write around it as around any open suggestion. `read <root> <tab> --suggestions` lists the same
  as JSON; add `--at <rev>` for the ones a kept version held (the newest one at or before that rev), who made them
  and when.
- The person's own suggestions can hold more kinds of part, which yours can't: words they restyle, shown as
  `<fmt s='sg_…' change='+bold -italic'>…</fmt>` (the words keep their look until it is accepted; `change` names
  each mark put on with `+`, taken off with `-`, and a link, highlight or text colour as `+link=<url>`,
  `+highlight=green`, `+textColor=red`); a new paragraph break, shown as an added (`suggest='ins'`) block holding
  words with no `<ins>` (they were in the doc already: rejected, they go back onto the end of the paragraph before;
  the outline keeps such a block); and a break taken out, a block with `suggest='join'` (accepted, its words go onto the end of
  the paragraph before, and a list item takes the items after it along); a quote, list or caption put round blocks
  already there, a container with `suggest='wrap'` (rejected, it goes and its blocks stay); one of those to be taken
  off, `suggest='unwrap'` (accepted, the same); and a picture's new alignment, size or crop, shown as
  `<attr s='sg_…' proposed='{"align":"center"}'>…</attr>` round the picture (it keeps its current look until accepted).
  A block's new settings, theirs or yours, read `suggest='attr'` with the new values in `proposed='{"heading":2}'`.
  A captioned picture deleted and accepted leaves its caption lines behind as paragraphs.
  To change a block's shape yourself, replace it with the new markdown.
- Until the person accepts it, it is not in the doc as it reads: `--markdown` and `export` keep the struck words and
  leave out the added ones.
- Accepting and rejecting are the person's (`decide_needs_a_person`). Take back your own with `{"op": "decide",
  "suggestId": "sg_…", "verdict": "withdraw", "asOf": "<its asOf from your last read>"}`, the only op in its call.
  `suggestion_changed`: it changed since you read it (the person typed in it), so read again; its `data.asOf` is
  the one now. One already decided answers `noop` with the notice `nothing_open`.
- To revise the wording of a pending addition you made, use a plain `replace` on just those words. It keeps
  the suggestion id and updates its `asOf`. A plain insertion between two characters of the addition joins
  it. At its outer edge, use `"suggest": "<suggestId>"` to include new words in the suggestion. Leave text
  and blocks in other people's suggestions alone (`in_suggestion` or `others_pending`).
- To suggest an embedded chart or diagram, read `reference/charts.md`. Make its node with inline data and
  propose the embed in one batch. The page asks a person to review its source before accepting it.
- In Suggesting a person may add words inside a block they proposed deleting. Rejecting the deletion keeps
  the words. Accepting removes the block with them. Withdrawing takes the proposed words back.
- What the person types inside words or blocks a suggestion adds joins it, and goes with it when they accept or
  reject it.
- The person can take an accept or reject back (undo in the page): the suggestion is open again with the same
  `suggestId`, except in blocks written since. One you saw decided may be open again, so read before you write
  near it.
