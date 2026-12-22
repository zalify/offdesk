# Arrange screens in sections

Use a section to give several screens a visible boundary and a shared label on the canvas. A title note
alone has no boundary. A section can also reserve space for work the person plans to add.

## Add an area

Put one record per section in `notes` in `project/canvas.json`. For example, these two adjacent
320 × 640 artboards have an 80 px gap and 80 px of space around them.

```json
{
  "boards": {
    "Main.dc.html": { "x": 200, "y": 400, "w": 320, "h": 640 },
    "Ticket.dc.html": { "x": 600, "y": 400, "w": 320, "h": 640 }
  },
  "notes": {
    "journey": { "kind": "section", "x": 120, "y": 320, "w": 880, "h": 800, "name": "Book a trip", "color": "teal" }
  }
}
```

This is an excerpt. Keep the rest of the index, including `order`. Use the usual note id rules.
Supply a string `name` and omit `text` entirely. Both dimensions are required, from 40 through
200000 CSS pixels each. An optional `color` uses the note palette. Set `page` to the page id if
this belongs off the first page. The label sits outside the rectangle. Reserve 120 px above it.

## Move a group

The editor computes membership from the rectangles on one page at the beginning of a move, copy or delete.

- A board or note qualifies if the overlap covers at least 50% of its width **and** 50% of its height.
  Use the visible bounds after rotation. A backdrop at least as large on both axes and larger on one
  stays put, even when offset. An artboard exactly the size of the section can move with it.
- A child section must fit entirely inside and be smaller on at least one axis. Count each screen once.
  Grouped notes stay together. A lock protects an object's position and prevents deletion.
- To move the section directly, drag its name or edge. Click in the unoccupied interior to select the
  smallest enclosing section. Drag there to select its contents. A selection box must fully enclose
  a section to select the section itself. Comments on a screen or note inside it stay with that object.

All coordinates in the file are absolute. For example, to shift the group above 240 px to the right,
increment each unlocked member's `x` along with the section's. The new values are 360, 440 and 840.
Changing the section alone just changes which screens fall inside its boundary.

## From Figma

Map each source section to a section entry. Retain its name, origin and dimensions. Position frames by
their offsets from that origin, including irregular gaps. Apply the 80 px inset when composing a new area
yourself. Imported spacing takes precedence.
