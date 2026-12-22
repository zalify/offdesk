# Pages

Read this when a board has more than one page, when a request's view context has `page`, or when someone asks
for a new page, to move things between pages, or to link to a page or show a card of one.

A board can be split into pages. Each page is a separate canvas and only one is on screen at a time: the list
at the top left of the board opens the others. Only items on the open page are visible.
On reload, each tab restores the page and view it last showed. A link to an item, group or page takes priority.
When a deletion or undo removes the open page, the board shows the first remaining page at its own last view or fits its content.

## Which page a request is about

- `page` in the view context is the id of the page the person has open. On a board with only the first page it
  is left out.
- Work on that page unless the request names another page or the whole board: place, change, tidy and sum up
  only what is on it.
- If what you change makes something on another page wrong, don't touch that page; say what is now out of date
  and offer to fix it. The person can't see it change from where they are.
- Told no page, take the page the request fits.

## Which page an element is on

- An element's `page` field holds its page's id. An element without one is on the first page, `p1`.
- Write `page` as the first field of every element you add to any other page, so none slips onto `p1`.
  The area of your claim takes the same `page`.
- An arrow connects two things on the same page. `open-artifacts check` warns about an arrow whose ends sit on
  different pages: it shows on neither.
- To move an element to another page, `update` its `page`; move the arrows on it with it.
- Ids and `board/meta` `order` span all pages: a new id must not exist on any page, and `order` still lists
  every element of every page.
- Elements on other pages don't take room on this one. Look for open ground among what shares the page.
- The limit of 3,000 items counts every page together.

When a table changes page, keep the stickers anchored to its rows with the table. Retain their `cell`
values and all the existing row and column ids. A search may show matches on other pages. Limit a
replacement to the current page to keep edits local.

## The page list

`board/pages` is `{"pages": {"<id>": {"name": "…", "at": 2, "parent": null}}}`:

- `at` sorts the list; a page with a `parent` is listed under that page.
- `"gone": true` marks a page someone deleted. Leave it: its id stays taken.
- The first page is listed even before it has an entry, and so is any page an element names. A page without a
  name shows as "Page" and its place in the list.

Add a page only when someone asks for one. `update` `board/pages` with nothing but the new entry: an id of `p`
and a number no page has used, its `name`, and an `at` higher than any other page's. Then add its elements with
that `page`. Never `set` `board/pages` once it has entries: a `set` drops every page it doesn't list.

## Subpages and links to pages

A page with a `parent` is a subpage: the list shows it indented under that page, and people can fold it away.
Give a page a `parent` only when the board is an overview of several parts that each need room of their own;
for anything else a flat list is enough.

Text and cards can point at a page of the same board with `#page-<id>`:

- `[@Name](#page-<id>)` in `text` is a mention: it shows the page's current name, so it stays right when someone
  renames the page. `[label](#page-<id>)` is an ordinary link with your words.
- `{"type": "link", "x", "y", "href": "#page-<id>", "look": "page"}` is a 240×176 card with a small picture of what
  is on that page, its name and the pages it sits under. Without `look` it is a 320×56 card with the name only.
- Clicking any of them opens that page, and Back returns. One to a page that was deleted says so.
- The board's `view_url` with `#page-<id>` opens the board on that page.

For example, on a board whose only entry is `p1`, this `update` to `board/pages` adds a child.

```json
{ "pages": { "p2": { "name": "Interview notes", "at": 2, "parent": "p1" } } }
```

A separate `set` on a new element id with `{"page":"p2","type":"text","x":40,"y":60,"text":"Open questions"}`
places a heading on the child. A link in the first page can use `[@Interview notes](#page-p2)`.

A crowded page gets slow to pan and zoom. When one is filling up, or the person turns to a new subject, suggest
a new page.
