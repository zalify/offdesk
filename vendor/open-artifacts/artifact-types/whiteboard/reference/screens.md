# Screen sketches

Read this before you sketch a screen: a wireframe, a lo-fi mock, the layout of a page, a form or an app view. A
screen sketch is one `image` whose `sketch` field holds HTML; the page turns that HTML into a pen drawing, so you
describe the screen and never draw it:

```json
{ "type": "image", "x": 0, "y": 0, "w": 480, "by": "agent", "alt": "Sign-in screen", "sketch": "<main title=\"Sign in\"><h2>Welcome back</h2><input placeholder=\"Email\"><button class=\"bg-blue-500\">Sign in</button></main>" }
```

- `w` must be given, 200 to 1,200. Write no `src` and no `h`: the page measures the height from what the screen
  holds, and the store keeps only `sketch`, `w` and the usual `x`, `y`, `by`, `alt`. Use `update` to move a screen or
  change its width.
- With no `style` it is drawn in plain pen. `draft`, `marker`, `blueprint` and `comic` draw it in that look; other
  styles are dropped. People can't restyle a screen, so pick the look when you write it.

For a product the person wants to try out, see [embeds.md](embeds.md). For a layout whose copy
they will edit directly on the board, use ordinary blocks and text. Words in a sketch can be found,
but automatic replacements skip its markup.

## The markup

- Arrange it with Tailwind classes: `flex`, `grid`, gaps, padding, widths. `border` outlines a box and `bg-*` fills
  it. `bg-gray-200` is grey; any other colour, `bg-blue-500` say, turns into the closest board colour whatever its
  shade. Colour one or two things that matter, not every box.
- Words are drawn as real text in headings, labels, buttons, fields, list items and table cells. A `p` stands for
  body copy: the page draws a squiggle matching the length of its text, and a heading with no words turns into a
  squiggle too. Write only the words a person needs to read on that screen.
- Give `<main>` a `title` and the page writes it over the top of the frame as the screen's name; add no separate
  caption.
- `nav` draws tabs and `<ol class="flex">` a stepper; `aria-current` on one of their items marks where the person
  is. `img` is a box with a cross through it. Inputs, text areas, selects, checkboxes, radio buttons, buttons,
  tables and `hr` are drawn as what they are.
- The frame is as tall as its contents. To fix the height, set it on `<main>` with an inline style such as
  `height:600px`; the frame then grows only when what is inside needs more.

## Limits

The markup holds up to 16,000 characters and 16 levels of nesting. A screen with more than about 120 pieces of text,
and every screen past what one board can draw, shows as a grey box that says why; ask the person before cutting it
down. `check` reports markup that is empty or too long and a screen without a numeric `w`.

## Changing a screen

Write its `sketch` again, whole: there is no way to change one part. On the board, people can pick one part of a
screen and nudge it or hide it. The page writes that into the part's own start tag, as `translate` or `visibility`
in its inline `style`; when you write the screen again, carry those over. People can't edit the words of a screen
on the board, so when they want different words they tell you, and you write the screen again with them. Keep the
`w`, `x` and `y` they may have changed.

`partId` in the request’s `context` means they picked one part of the selected screen: it reads like `2 of 3 in its HTML:
button “Save”`. "This" is then that part alone; change it and leave the rest of the screen as it is.

For a flow of several screens, set them side by side at the same width and join them with arrows.

## Arrows to one part

An arrow can start or end at one part of a screen: give that end's side the part's words instead of an edge, as in
`"to": "e3", "toSide": "Email"`. A part with no words goes by its tag, counted in markup order among parts with that
tag: `"img"`, `"img 2"`. The page finds the part each time it draws, wherever it has moved to, and brings the arrow
in level with it from the side that crosses least of the screen; it never names a guessed point, so don't aim a free
end at a spot inside a screen. A side naming a part that isn't there, or a hidden one, falls back to the whole screen.
