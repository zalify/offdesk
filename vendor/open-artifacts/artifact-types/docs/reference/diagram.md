# Draw a diagram

Use a diagram for structure, ownership or the path through a decision. Use `reference/chart-definition.md` when a position or length represents data. For the calls that place a visual in a tab, see `reference/charts.md`. Keep an existing Mermaid block in its original format when editing it.

The diagram is a single SVG string in a JSON object. Here each stage is a separate comment target. The two labels have their own edit targets.

```json
{
  "svg": "<svg viewBox='0 0 760 120' aria-label='A review comes before release'><defs><marker id='arrow' orient='auto' markerWidth='8' markerHeight='5' viewBox='0 0 16 10' refY='5' refX='16'><path d='M0 0L16 5L0 10L3 5Z' fill='#5c6979'/></marker></defs><g data-anchor='review'><rect x='24' y='24' width='280' height='72' rx='8' fill='#edf1f6'/><text x='164' y='65' text-anchor='middle' data-text-id='review-name' fill='#273140'>Review</text></g><path d='M304 60H455' stroke='#5c6979' stroke-width='2' marker-end='url(#arrow)'/><g data-anchor='release'><rect x='456' y='24' width='280' height='72' rx='8' fill='#e3efff'/><text x='596' y='65' text-anchor='middle' data-text-id='release-name' fill='#204983'>Release</text></g></svg>"
}
```

## Layout

Read the diagram at the width of the text column. For a 760-unit frame, start with 14–16 units for labels, 24 units around the edges and clear gutters for connectors. Grow down the page when space gets tight. Break long labels into lines yourself. Draw paths up to the edges of boxes and keep their labels clear of arrows. Make the direction unambiguous even without colour. Name only relationships the document establishes.

Give the outer `svg` its own `aria-label` stating what the diagram conveys, and a `viewBox` with four coordinates including a positive width and height. Those dimensions set its natural size. Use up to 4096 by 8192 units, with an area at most 16 million. Keep the drawing within 262,144 characters, 3,000 elements and 32 levels of nesting.

## Editable labels and comment targets

A single line needs its own `data-text-id` on `text`. For several lines within a `text`, use one `tspan` with its own `data-text-id` per line and leave the id off the parent. Give each section a `data-anchor` on its group. Use unique, stable names of 1–64 letters from the Latin alphabet, digits, underscores or hyphens. Keep these names when moving or revising the drawing.

Use quoted XML attributes and encode special characters in label text (`&amp;`, `&lt;`). Static shapes include `rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon` and `path`. Group them in `g`. Use presentation attributes such as `fill`, `stroke`, `stroke-width`, `fill-opacity`, `font-size` and `text-anchor`. Colours can be hex values, `black`, `white`, `currentColor`, `transparent` or `none`. For an arrowhead, use a local `marker` inside `defs` and a `marker-end` reference like the example. Scripts, event attributes, stylesheets, external images, links, animation and embedded HTML are rejected.
