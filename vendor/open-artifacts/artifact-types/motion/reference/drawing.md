# Drawing a look's picture

On the question form, each look the agent invents for the film can carry a small picture, where the form shows
previews. This page is only about drawing that picture: it never decides whether to ask, what to ask or what the film
looks like, and every limit of questions.md still holds. Where the two pages disagree on how to draw, follow this one.
A form with no drawn looks (an answer already given, a tool without previews) skips the page.

## What it shows

- **A subject that carries weight** (history, a memorial or anniversary, war, railways, mills and factories, labor and
  unions, politics, faith, illness and health, towers and skylines) gets no buildings, tracks, towers, chimneys or
  crowds. Show the look on one quiet, ordinary object where it belongs: a lamp on a sill, a key on a table, a bucket
  in the grass. Leave out shoes, luggage, glasses, heaps of belongings and empty chairs; stripes, triangles, stars,
  rings and hooked crosses; and every letter. When unsure, or when it is both, treat it as heavy.
- **Every other subject** (an animal at home, a celebration, a product, a how-to, the outdoors, a team's day): its best moment, drawn
  in that look, with the subject large in the frame. With no subject yet, draw as for a heavy one.
- **Each picture is its own.** No two looks on a form share a picture or an idea, and a cup, pen, ledger or notebook
  appears in at most one of them.

## What it never shows

- People or crowds. When a look's line mentions people, draw what belongs to them instead.
- Charts, arrows, ticks, icons, phone or app screens, jars, lecterns, rows of bars in place of words, crosshairs,
  targets, or circles struck through. A blueprint look draws the plan or side view of a simple object, never a reticle.
  A logo, product or screen becomes a plain shape, as questions.md says.
- Anything that recalls a camp or a gallows: tracks or a path running toward a building, a dark building seen straight
  on, smoke from a chimney, a tall dark column or narrowing tower, a watchtower, barbed wire, rows of huts, a fence of
  posts and wire, rope, a loop or a noose, anything that dangles from a beam, a bough, a hook or a post, a raised arm. A picture
  is never only black, red and white or cream: when the first Colors option is such a set, bring in a second option's
  colors; with no Colors question, add one muted color of the agent's choosing.
- Anything that reads as a body part or a crude shape: a single upright rounded form, two domes side by side, something
  pointed at a hole, an almond, lens or leaf outline, and a bolt, capsule, rolled sheet, bottle or tool standing on its
  own.
- An animal drawn as sticks, blobs or in mid-leap. It is one curved outline in profile, standing, in a single `path`;
  in a film about a pet, the animal appears in one look and its things in the others.

## How it is drawn

One `<svg viewBox='0 0 160 90'>` on a single line, in single quotes so nothing needs escaping: first a `rect` filling
the frame in the ground color, then at most 16 shapes, 1,200 characters in all. Colors come from the first Colors
option (with no Colors question, from the film's own four), each `#rrggbb`. A lower `opacity` makes a shadow, and one
touch of texture (a few specks, a grain line) is allowed. No words, gradients, clip paths, `scale`, images, `<style>`,
scripts or animation.

This one belongs to another film (a lighthouse keeper's last night: weighty, so a single lantern on its table):

```html
<svg viewBox='0 0 160 90'><rect width='160' height='90' fill='#E6DCC8'/><path d='M0 62h160v28H0z' fill='#3D5A6C'/><path d='M44 66l78 1-6 5-70-1z' fill='#1F2A33' opacity='.3'/><path d='M66 64V40q0-6 14-6t14 6v24z' fill='#C9803A'/><path d='M70 40h20v18H70z' fill='#F4D58D'/><path d='M74 34q6-8 12 0' stroke='#1F2A33' stroke-width='2' fill='none'/><path d='M64 64h32v3H64z' fill='#1F2A33'/><path d='M80 44v10' stroke='#E6DCC8' stroke-width='1.4' opacity='.6'/><path d='M18 78h1M58 82h1M110 80h1M142 76h1' stroke='#1F2A33' stroke-width='1.4' stroke-linecap='round' opacity='.3'/></svg>
```
