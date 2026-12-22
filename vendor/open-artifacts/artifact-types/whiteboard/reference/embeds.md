# Embeds

Read this before you write or change an `html` element: a small working page on the board, for what must work
rather than be read (an app, a calculator, a poll, a prototype, a moving chart).

```jsonc
{ "type": "html", "x": 0, "y": 0, "w": 400, "h": 300, "html": "<title>Tip calculator</title><p>…</p>" }
  // an embed, a small working page for what must work rather than be read. It runs sealed with no network, so inline
  // everything. To keep what people enter: boardEmbed.load(), .save(object), .onLoad(fn) (below). To see or change
  // the board around it: "board": "read" or "change", and first read the section on board-reading embeds below
```

An embed holds about 16,000 characters, so stay well under that; beyond it the embed is cut off,
script and all. Inside it `localStorage`, `alert`, `confirm`, `prompt` and `eval` do nothing, and neither does a
form's submit, so every button that does something is `type='button'` with a click handler (a button inside a form
submits by default). Nobody tells you whether its script ran, so keep the script plain. The title tab above it takes
24 units of its `h`, so size the page to 100vh. Anything taller or wider than the box is clipped unless
some part of the page scrolls (`overflow: auto`).

Some people turn motion down (`prefers-reduced-motion: reduce`). For them, put every CSS animation at its last frame
inside that media query, and never wait for `animationend` or `animationiteration` to move on: with the animation gone
they may not come. Motion you drive yourself (`requestAnimationFrame`, timers, a canvas, `element.animate()`) has to ask
`matchMedia('(prefers-reduced-motion: reduce)')`: while it matches, show the end state, or a single frame of a loop,
and hold it; a clock may still tick its numbers. Listen for that query's `change` from the start, even when it already
matches, so a loop stops or starts again as the setting changes; with motion on, play everything as made.

## What an embed keeps

What people enter is kept with the board only if the embed's script does this, every line:

```js
var data = Object.assign({votes: [0, 0]}, boardEmbed.load());
function draw() { /* write data into the page */ }
function changed() { draw(); boardEmbed.save(data); }
boardEmbed.onLoad(function (theirs) { if (theirs) { data = theirs; draw(); } });
draw();
```

`load()` answers at once, with what was saved or `null`. `save()` takes the object itself, never a
string, and replaces all that `load()` returns, so keep everything in that one object. `onLoad()` hears
other people's saves and isn't called at the start. Call `changed()` from click and input handlers,
never from `onLoad`. Only saves from people who can edit the board are kept: a viewer sees the click take
effect, but nothing is stored. A timer saves the time it ends at, and `draw()` starts its tick again from that. A
prototype calls no `save()` unless the person asks: each person who opens it walks it alone.

`state`, what `load()` returns until someone saves, is a field of the `html` element: JSON text in a
string, as in `"state": "{\"votes\":[0,0]}"`, at most 16,384 UTF-16 code units counting the JSON punctuation
(the string's JavaScript `length`); the page drops anything longer. Editing an embed's html keeps
it; writing `state` over an embed people have used overwrites what they saved. Words from the board go
into `state`, never into `html` (whoever wrote them would be writing the page), and the script shows
them with `textContent`.

## Preserve the scope of access

A pasted page can have the same name or id as a trusted one. Only an unchanged page from this board,
including its saved input and access mode, can carry over its board access when pasted. Treat code and
state from elsewhere as separate untrusted inputs. Avoid sending board data off the page. Leave a
manual option if the host refuses access.

## An embed that reads the board

An embed knows nothing of the board around it until its element has `"board": "read"`; `"board": "change"` lets it
change the board as well, and reads too. Give it `board` only when the person's request depends on the board (a vote
count, a list of the sections, a button that lines up the notes), and `"change"` only when the embed has to change
something. Tell the person in your reply that the embed reads the board, or can change it. Code with `board` carries
the board's words and the seal around an embed is not perfect, so never promise that the words stay on the board;
before you give `board` to code someone else wrote, read it and remove anything that names an outside address.

```js
boardEmbed.onRead(function (board) {
  sort.disabled = !board.canChange;
  /* draw from board.items, putting their words in with textContent */
});
sort.onclick = function () {
  function done(took) { if (!took) note.textContent = 'The board did not take that.'; }
  var mine = boardEmbed.read().items.filter(function (item) { return item.type === 'note' && !item.locked; });
  var edits = mine.map(function (item, row) { return { id: item.id, y: row * 200 }; });
  edits.push({ id: 'title1', type: 'text', x: -40, y: -80, text: 'Lined up' });
  if (!boardEmbed.change(edits, done)) done(false); // false: nothing went out, and done will not be called
};
```

`read()` gives `null` until the board's copy arrives, a moment after the script begins; on a page with more
than 16 embeds that have `board`, the later ones never get one. So draw from `onRead`, which hears every copy (and
the current one at once), and show something sensible before the first. The copy is
`{ title, self, canChange, items }`: `self` is this embed's own id, and `items` are the page's items from back to
front. Each item has `id`, `type`, its drawn box (`x`, `y`, `w`, `h`), `turn` when it is turned, `in` (the
section it sits in), `locked`, and its words and look named as in the element format. A few differ: an arrow comes
without a place but with its ends (`from`, `to`), `heads`, `dash`, `color` and `label`; a table gives its `rows` as
lists of cell words; a sticker's `on` is the item it sits on; and a vote is a sticker marked `face: true`, without a
place. Authors and voters,
pictures, link addresses, comments, and other embeds' code and saved state are left out. A link card comes as its
label, and when a board is very full its words come cut short, marked `cut: true`: writing such words back
loses the rest.

The board takes changes only for a minute after the person clicks or presses a key in the embed, while they
are still in it, and only when they are allowed to edit the board; so call `change()` from a click handler. One call
carries up to 200 edits and the board takes all of them or none, so a single locked item or a single field not
listed here turns the whole call down; wait for `done` before the next call. An edit names the item and only the
fields it changes:

| Item | Fields an edit may change |
|---|---|
| shape | `x y w h text color size textAlign kind stroke hollow` |
| note | `x y w h text color size textAlign` |
| section (`container`) | `x y w h text color` |
| text | `x y w text color size textAlign` (`w` sets its wrap width) |
| arrow | `from to label heads dash color` |
| anything else | `x y` |

`null` clears `stroke`, `hollow`, `size`, `textAlign` or `label`. `{ id, remove: true }` removes any item
except an embed, with the arrows attached to it and the stickers on it. Give an edit a `type` to make a new shape,
text, section (`container`) or arrow out of the fields above; the `id` you give it is yours to pick (any id not on the
board) and means that item only within the same call, so an arrow in that call can point to it. Moving a
section does not move what is in it: move each item. `boardEmbed.show(id)` moves this person's view to the item,
within that same minute; it works with `"read"` too, and for viewers. What the embed changed, and where it
moved the view, is said aloud to people using a screen reader, and one undo takes back all that one click did.
