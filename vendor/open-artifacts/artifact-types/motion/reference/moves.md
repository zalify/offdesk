# Directing a product demo with kit.move

Use for an interface sequence that should read as one continuous camera move, or to edit an existing
`kit.move` scene. Keep an illustrated character scene, a reel or a shader composition on its own drawing path.
Measure the real product first (`reference/recreate-ui.md`). Decide what the viewer needs to understand,
the click that makes it happen, and which element will carry attention into the following shot.

## Set the rhythm

Plan the pictures and sound together. Let a wide shot explain the layout. Move close enough to read a single
control, demonstrate it, then pull back to show its effect. Aim to make the important words at least 36 px
in a 1080p frame. Show a convincing result inside the product. If the customer supplied no content, invent a
clearly illustrative example. Vary the scale and direction, giving the viewer time to catch up at each stop.
In a tutorial, keep the path especially simple. In a launch, give a few important moments extra emphasis.
Put a number or an array of scene seconds in `peak` to mark them for the score.

## One module per shot

The example assumes a 960 by 540 stage and CSS variables `--ground` and `--ink`. Use film-specific classes.
Keep the outer boxes measurable at setup. Apply decorative transforms inside them. Avoid `display:none` on
elements the move needs to locate. The screen belongs in `html`. Use `back` for art that pans more slowly
(`far` sets its rate), `over` for marks that stay put while the camera moves. Use real images from this
film with explicit dimensions. Keep any privacy masks in the image's moving wrapper.

```js
kit.scene('parcel', kit.move.scene('parcel', {
  ground: 'ground', ink: 'ink', peak: [1.64],
  html: '<div class="ticket" style="position:absolute;left:225px;top:114px;width:510px;height:312px;background:#fff;border-radius:24px">' +
    '<h1 class="stop" style="margin:44px;font:600 40px system-ui">North pier</h1>' +
    '<div class="scan" style="margin:44px;padding:24px;background:#164845;color:white;font:600 26px system-ui">Check arrival</div></div>',
  come: [['.ticket', 0, {from:'down', by:30}]],
  say: [['.stop', 0.15]],
  cam: [{t:0}, {t:1, on:'.scan', fit:0.83}, {t:2.8, on:'.ticket', fit:0.82}],
  cursor: [{t:0, x:795, y:430}, {t:1.5, on:'.scan', dx:126, click:true}, {t:2.2, hide:true}],
  step(t, s) {
    const button = s.q('.scan')
    button.textContent = t < 1.64 ? 'Check arrival' : 'Arrived at 09:40'
    button.style.background = t < 1.64 ? '#164845' : '#2243a0'
  }
}))
```

- **Framing.** A `cam` key's `t` marks the fast part of a move. Allow roughly 0.4 seconds of approach and
  a second to settle, more for `slow`. Give `on` one selector or several, `fit` for the occupied fraction and
  `max` to cap the magnification. Alternatively set `x`, `y` and `zoom`. Offset with `dx` and `dy`.
  The motion can be `cut`, `quick`, `glide`, `slow` or `snap`.
- **Pointer.** A cursor key arrives at `t`. Use coordinates or target an element by `on`. A Boolean click
  follows 0.14 seconds later. A number specifies the delay. Coordinate a drag with `hold` and `fly`.
  Style hover with `[data-hover]`. Move the pointer away from text. For a phone set `touch:true`, choose
  `pointer` color and optionally `square:true`. Show the entire device briefly, then lift the useful part
  into a readable close-up.
- **Entrances and exits.** `come` and `go` take rows with selector, time and options such as `by`, `gap`,
  `pop`, `from` or `to`. For four successive entrances pass `kit.move.run(1,4,0.6,0.36)` as the time.
  This accelerates from 0.6 to 0.36 seconds between events. Early entrances can be visible on frame zero.
- **Moving parts.** In `fly` use `{el:'.pin',t:1.8,to:'.dock',arc:48,fill:true}` to travel and resize.
  You may also specify a destination by coordinates, relative offset, size, turn or tilt. For a handoff,
  `become:[{t:2,from:'.sum',to:'.receipt'}]` opens the next shape at its resting position. Add `stay:true`
  to keep the first. To escape clipping, `lift:[{el:'.fare',as:'detail',t:1,x:480,y:270,size:2,back:3}]`
  makes a separate `.detail` that can take subsequent moves. Use a clipped region of the original image
  to show a close-up of a screenshot.
- **Words.** `say` takes a selector, start, optional end and optional time per word. Use `rise:true` for
  vertical entries. Use `type:[['.query',1,12]]` for twelve characters per second. Bring a mixed-direction
  phrase or changing counter in as a single element. Time the reveals to spoken cues.
- **State.** On every frame, `step(t,s)` has `s.q`, `s.all` and `s.kit`. Derive state from the given time even
  when seeking backwards. Use `kit.move.E.glide(t - 2)` and its siblings for supporting animation. Reserve
  separate CSS translate, scale and rotate properties for the person's edits. Use `transform` on an inner box.

## Crossing a cut

In `shared.js`, use `window.W ||= {}` and put a dictionary on `W.joins`. Each key names the **arriving** scene.
Let the player coordinate both sides. `W.firm = true` avoids spring overshoot. In a restrained sequence choose
`W.calm = true` with simple cuts and an occasional carry. In a lively sequence alternate the joins and use
`peak:true` sparingly.

| Join | What it needs |
|---|---|
| `{kind:'carry',keep:'.ticket',w:430}` | The same selector at top level or lifted in both scenes |
| `{kind:'grow',from:'.scan',ground:'ink',round:8}` | A source in the outgoing shot and a surrounding color |
| `{kind:'shrink',on:'.inbox',ground:'ground'}` | A destination in the incoming shot |
| `{kind:'push',from:'.route'}` | The detail to enter |
| `{kind:'pull'}` | Space for a retreat |
| `{kind:'whip',dir:'left'}` | A direction, also right, up or down |

In `score.js` after layout, use `S.scene(T.parcel, (n, at) => kit.move.sound('parcel', n, at, {notes:[60,64,67]}))`.
This places accents near peaks. Set `level` for gain, `kinds` to substitute a sound or silence one with `null`,
and `all:true` only if every gesture needs a cue.

Inspect the seam and the frame just after each camera key. Check cursor clearance, captions, held text,
visible feedback, empty starts and warnings prefixed `kit.move`. Make corrections in the corresponding keys.
After changing scene order, revisit the join on each affected side and the score calls. A person's chosen
transition or hidden scene can already change which joins play.
