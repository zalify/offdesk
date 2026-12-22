# Let the editor direct a scene

The second tab, **Tweaks**, works during playback. Use this guide when someone asks for controls or keyframes.
For an existing film, change only the shots they mean. For a new film, add the fields as you finish the scenes.
Tell them where to find the controls. Keep existing fields on every write, even if you have no request to add any.
Read `reference/by-hand.md` before touching a film with `tuned.json`.

## Give them a useful choice

Put `controls` on the scene entry in `scenes.json`. Here the balloon can make a short hop or sail high before it
settles. In the drawing, read from the scene's kit on each frame.

```json
{
  "id": "race",
  "name": "Over the hill",
  "dur": 4,
  "controls": [
    {"id":"rise","label":"Lift","min":0,"max":300,"value":95,"stops":["Skim","Rise","Soar"],"on":"Balloon"},
    {"id":"path","label":"Route","options":["Arc","Climb","Dip"],"value":"Arc","on":"Balloon"},
    {"id":"streamers","label":"Streamers","value":true,"on":"Basket"}
  ]
}
```

```js
const p = Math.min(1, Math.max(0, t / 4))
const route = kit.control('path', 'Arc')
const height = kit.control('rise', 95)
const f = route === 'Dip' ? Math.cos(2 * Math.PI * p)
  : route === 'Climb' ? 2 * p - 1 : Math.sin(Math.PI * p)
balloon.style.transform = 'translate(' + (80 + 840 * p) + 'px,' + (380 - height * f) + 'px)'
ribbons.style.visibility = kit.control('streamers', true) ? 'visible' : 'hidden'
```

- Pick three or four changes a viewer can see at a glance, the strongest first. Give the lead at least two ways
  to move and one choice that changes the action. A detail needs a good reason to take a row. Aim for changes
  that read across at least a tenth of the picture, through most of the shot. Keep musical accents in place.
- Use words the person uses. Keep `label` within 12 characters. For `options` give two or three distinct words
  (up to eight characters each). For amounts use three or four meaningful `stops`. Counts of decorative things
  take a `step` of 1. A Boolean gives a switch. A range can often run from zero to triple its initial strength.
- Set `value` and the fallback in `kit.control(id, fallback)` to the original setting. Preserve the id for the
  lifetime of that meaning. Start with a lowercase letter, then lowercase letters or digits, 32 in all. The
  player owns names starting with an underscore. A field that belongs to a layer takes that layer's exact
  `W.plan` label in `on`. Omit it for a general setting.
- Use the value in `render`, a live draw callback or the last callback to `W.run`. A cached layer, blurred paint,
  `FX.form`, `FX.lens`, module setup, `init` and a section's `fill` can run just once. Keep the plan immutable.
  In a reel use the live chapter argument, and leave out controls you can't wire to the actual drawing.
- The player offers push and shake, plus effects such as easing, bounce, trails, warmth and grain where the scene
  supports them. Spend the rows on what distinguishes this scene. Preserve the facts, text, data encoding,
  soundtrack, colors and running time unless the request specifically involves timing.

## A rig and its keyframes

For precise direction put the named controls first. A useful rig often has five to nine sliders with the same
`on`. The limit is 12 fields per scene. If replacing simpler controls, start at the person's settings and tell
them what changed. A single continuous shot keeps its keys together.

```json
[
  {"id":"bank","on":"Glider","label":"Bank","unit":"°","min":-50,"max":50,"step":1,"keys":[[0,0],[1.6,30],[3.2,-6]],"value":-6},
  {"id":"speed","on":"Glider","label":"Speed","unit":"px/s","min":0,"max":400,"step":1,"value":180,"ease":"linear"},
  {"id":"flags","on":"Glider","label":"Flags","min":1,"max":8,"step":1,"ease":"hold","value":3}
]
```

Numbers must match their units. Skip `stops` for precise sliders. Supply a unit, keys or an easing mode to
offer the diamond. Write up to 32 ordered pairs of scene seconds and values. Allow at least 0.001 seconds
between pairs. Set `value` to the final value. The default smooths the move. `linear` keeps a constant rate
between keys and `hold` steps at the next key. Use the live angle from `kit.control('bank', -6)`. To sample
another time pass that scene second as argument three. Use `kit.controlSum('speed', 180)` for distance traveled
since this scene began, including acceleration. Multiplying the current speed by elapsed time makes it jump.

Let each slider own its contribution. Carry attached parts, reflections and shadows along. Precise controls may
allow travel outside the frame. Keep the supplied move legible and inside. On a trim subtract the head removed
from key times, retaining negative keys that shape the entry. On a stretch scale times with the action. Check
the person's keys first. A change to authored keys or the default can retire a manual adjustment.

## A board for the whole film

For a requested interface, cover the things named, even small details. Put settings common to many scenes on
the document alongside `scenes`. Allow 48 fields across eight named groups, in the person's order. Use distinct
names up to 24 characters. For example, `{"id":"flow","label":"Current","group":"River","unit":"px/s","min":0,"max":80,"step":1,"value":26}`
in that `controls` array works in all scenes. Film fields have no `on`, time curve or duration change. A local field
of the same id shadows the general one. Use `kit.control('flow', 26) * (kit.start + t)` for uninterrupted drift.
Leave the controls for a particular entrance or exit on its own scene.

## Give a reveal room to breathe

For a requested timing adjustment, a local slider can change the duration. A two-second pause at one second
into scene `race` in a 24 fps film could have this field.

```json
{"id":"wait","label":"Pause","unit":"s","min":1,"max":4,"step":0.0416667,"value":2,"lengthens":true}
```

The player adds the difference from the default to `dur` and moves subsequent scene starts. Use whole frames
and a one-frame step. Allow at least half a second in the shortened scene. No keyframes here. Shift everything
after the pause in this scene yourself, including camera and words. For instance, run the original animation
at `t < 1 ? t : Math.max(1, t + 2 - kit.control('wait', 2))`. Use real `t` for the river. In `score.js` put a
hit on the reveal at `T.race + 1 + kit.control('wait', 2, 'race')`. Check voice, captions and titles after the
pause separately. Later starts alone won't move a cue within this scene.

## Inspect the result

Use the open editor's `look/ask` protocol in `reference/look.md`. Give each request a fresh number. With
`"controls":true` the editor compares the scene fields and reports `peak` and `mean` changed fractions.
A sheet highlights weak changes (peak below 0.01). With `"controls":"race"` it shows the settings for that scene
even when their effects are large. Inspect each rig separately. A broad comparison can take a few minutes.
An empty picture list with valid measurements can mean everything cleared the threshold.

Trace general settings and timing controls to their use by hand. Do the same if the page can't measure a field,
and say which checks you couldn't see. Fix a no-op, misleading name or weak change and inspect that scene again.
A deliberately subtle handle can stay. Check extremes for collisions with text, sliding feet, clipping and rapid
flashes. Keep even extreme values within the film's limit on flashes.
