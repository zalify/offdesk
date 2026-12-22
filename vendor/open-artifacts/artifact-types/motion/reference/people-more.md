# Special poses and shared movement

Use alongside `reference/people.md`. Give each person a task worth watching. Establish the same floor line,
scale, clothing, eyelines and lighting as for everyone around them.

## Chairs and walking aids

Use `wheelchair:true` or the desired frame color on `kit.person`. Keep the person's full standing height as
the measure. Let travel move the chair and leave the legs to the rig. A passenger and companion can share
one path. In scene setup, with two people already cast, use the seated **actor** in the companion's key.

```js
const passenger = visitor.act([
  {t:0, x:330, y:458, meter:190, facing:78, pushed:true},
  {t:0.4}, {t:3.5, x:702}, {t:3.8, do:'wave'}
])
const guide = host.act([{t:0, push:visitor}])
```

Draw both at the same time. Give the guide room behind the wheels. Leave out `pushed` for someone propelling
their own chair. A cane, walker or crutches come from `kit.person.held` with the kind `cane`, `walker` or
`crutches`. Put the result in `has` in the first key. Allow time for a weight shift and watch the ground
contacts through the turn. Crutches can specify the weaker leg with `weak`.

## Young children and carriers

Let `body.years` and `body.height` set proportions. A toddler takes short steps. To reach a low object, lower
the hips first, put the object just ahead of the feet, give the child a `take` action and end with `rest:true`.
A baby can be shown wrapped with `baby.draw(c,x,y,meter,look)`. Put the blanket color on a `wear` entry with
`is:'blanket'`. Use `crawl` on a clear floor with room for the entire body.

For a small child, use `has:child.on('hip')` on the adult's first key. Choose `'back'` for a piggyback ride or
`'carrier'` for a front carrier. Draw only the adult's performance. The child travels with it. Plan one free
hand for the hip position, both hands occupied for the back and a clear chest for the carrier. Establish a
different arrangement across a cut.

## A bed in side view

Give the floor point below the hips, with `facing:90` for feet to screen right or `-90` for left. Bed dimensions
are in meters. Leave time to shift weight between `lie` or `side`, `propped`, `situp`, `edge` and `stand`.
Hold the standing pose before walking. Draw the bed frame and mattress using the reported geometry, behind
the actor. Bedding follows the pose. Set `blanket` to a color, or to `false` to leave it off.

```js
const g = sleeper.at(t)
if (g.bed) {
  const {head,foot,top,floor} = g.bed
  c.fillStyle = '#a9bdb7'
  c.fillRect(Math.min(head,foot), top, Math.abs(foot-head), floor-top)
}
g.draw(c, look)
```

Check cuffs and elbows against the mattress and make sure the floor under the feet agrees with the room.
