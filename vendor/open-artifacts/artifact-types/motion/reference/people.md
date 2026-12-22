# Drawing a cast with kit.person

Use this for original illustrated figures. Keep real photos intact and never recreate an identifiable person
from a photo. Decide who is doing what and who notices it. Give each person a silhouette, a reason to move and
a moment of stillness. Use `reference/people-more.md` for mobility aids, a passenger, toddlers or a bed.
For an animal partner see `reference/animals.md`.

## Establish the cast

Create each actor once in shared code or during scene initialization. Make a performance once per scene and
sample that performance in `render`. Here two people meet on a platform. The person at the left passes on a
book. Both performances run in the same scene so that ownership changes hands at the right moment.

```js
kit.scene('arrival', {
  init(k) {
    const canvas = document.createElement('canvas')
    canvas.width = 960
    canvas.height = 540
    canvas.style.cssText = 'width:100%;position:absolute;height:100%;inset:0'
    k.stage.append(canvas)
    this.c = canvas.getContext('2d')
    const reader = k.person({
      body:{years:57, height:1.72}, skin:'#92563b', hair:{color:'#504249',length:5,curl:0.6},
      wear:[{name:'coat',color:'#325970',sleeve:1,to:4.6},
            {name:'jeans',color:'#293745',legs:1,to:9.5},{is:'shoes',color:'#613f38'}]
    })
    const friend = k.person({
      body:{years:30, height:1.64}, skin:'#cf9163', hair:{color:'#292438',length:17,tie:{at:0.3}},
      wear:[{name:'top',color:'#ae4126',sleeve:0.75},
            {name:'slacks',color:'#574238',legs:1,to:9.5},{is:'shoes',color:'#3d323c'}]
    })
    const book = k.person.held('book', {color:'#f2aa3b'})
    this.left = reader.act([
      {t:0,x:165,y:458,meter:214,facing:76,has:book},
      {t:1.1,x:385}, {t:1.45,do:'give',to:friend}, {t:4,do:'nod'}
    ])
    this.right = friend.act([{t:0,x:559,y:458,meter:214,facing:-74},{t:0.2,do:'wave'}])
  },
  render(t) {
    const c = this.c
    c.fillStyle = '#f4e3cf'
    c.fillRect(0,0,960,540)
    c.fillStyle = '#c99367'
    c.fillRect(0,402,960,138)
    const style = {style:'soft',light:[-0.65,-1],shade:'#334374',warm:'#ffd190'}
    this.right.draw(c,t,style)
    this.left.draw(c,t,style)
  }
})
```

Adapt the canvas dimensions, background and lighting to your actual set. Give this passage about five seconds.
If the performance is a thing in `W.plan`, give it the entire drawing surface in the floor's depth group
and put the time-dependent drawing in the live callback. Avoid scaling a person twice.

## Who is on the stage

- `body.years` selects age proportions, `height` sets standing height in meters, and `heads` changes the head
  count along the body. Try about 7.5 for an adult. Tune shoulders, waist, hips, arms, legs, hands and feet by
  small amounts. Other shape settings include `fem`, `weight`, `muscle`, `neck`, `thighs`, `stoop`, `chest`
  and `belly`. Give people variety in build, age, coloring, stance and hair. Keep recurring people recognizable.
- Set `skin` explicitly. For `hair` try `color`, `length`, `curl`, `fringe`, `volume`, `recede`, `tie`, `rope`
  or `beard`. Dress for the place and weather. `wear` is an array, layered with the body. Give tops sleeves,
  colors and a hem. Use `legs:1` for separate trouser legs. Add shoes, gloves, a scarf or a backpack as needed.
  For a work badge add `{is:"lanyard", color:"#ba5336", card:"#faf0d5"}` to `wear`. Keep clothing and
  accessories clear of joints and make them read against the background.
- For a crowd, vary the gestures and starting beats. Put deeper rows higher and smaller. Let actual foreground
  silhouettes overlap the rows behind them. Keep sight lines open to the event.

## Ground, motion and contact

Use a shared horizon. In a perspective set, pixels per meter at a person's feet are the pixel distance below
the horizon divided by camera height in meters. Share that scale with nearby furniture, animals and people.
Give `meter` or set `tall` to `actor.height * meter`. The initial `x,y` are the floor mark. `facing` is in degrees,
with zero facing the audience, 90 facing right, -90 left and 180 away.

Each key gives a time in scene seconds. Repeat just the time to hold. A later position makes the figure travel.
Use about three quarters of standing height per second for an easy walk. Allow a turn at the end. Use `heading`
to separate the line of travel from the final facing. Try `move:'run'` for urgency, `'jump'` with a pixel
`height` for an obstacle or `'glide'` for a sliding seat. Check the contacts in both directions on the timeline.

- A pose can set `hips`, `chest`, `head`, `look` and handles such as `handNear`, `kneeFar`, `elbowL`, `footR`
  or `toeNear`. Give a screen point and, where needed, depth in meters toward the viewer. Use left and right
  for anatomy or near and far for the camera. Place the foot and toe together on a rung. Move the other foot
  only after the first takes weight. Release a handle with `null` or return to neutral with `rest:true`.
- A gesture key can say `do:'wave'`, `'nod'`, `'clap'`, `'point'`, `'reach'`, `'type'` or `'talk'`.
  Supply `to` for a destination, `for` for seconds, `hand` for a side. A small change in the eyes or head can
  precede a reach. Give an arm time to arrive and let the audience read the result.
- For anything held use `kit.person.held(kind, options)` once. Supply `size` in meters as width, height and
  depth, or use the item's defaults. Set `has` on the opening key, or `do:'take'` with `thing` and a `from`
  point on a surface. Use `put` with a point or `give` with another cast member. Allow a couple of seconds
  for the exchange. Keep people within reach. Let the performer draw the item and close the fingers.
- Try `cup`, `mug`, `glass`, `jug`, `bottle`, `fruit`, `sandwich`, `box`, `bag`, `bucket`, `case`, `tablet`,
  `paper`, `clipboard`, `book`, `card`, `phone`, `scanner`, `keys`, `pen`, `tray`, `plate`, `bowl`, `spoon`,
  `fork`, `brush`, `tool`, `hammer`, `screwdriver` or `wrench`. Actions include `read`, `turn`, `write`,
  `show`, `photo`, `call`, `tap`, `scan`, `eat`, `drink`, `pour` and `use`. Inspect the instant of contact.

## Finish and check

`performance.at(t)` returns geometry. The `p` dictionary holds joint locations, `near` gives the near side,
and `outline`, `shade`, `lines` and `shapes` support custom rendering. Draw the returned geometry with
`g.draw(c,look)`. Alternatively `performance.draw(c,t,look)` draws and returns it. Look at `performance.notes()`
for problems such as a reach beyond the length of the arm.

Match the rendering to the set with `style` set to `soft`, `flat`, `line`, `paper`, `comic`, `marker` or `wash`.
Use one lighting direction. Control the finish with `warm`, `shade`, `shadow`, `rim`, `ink`, `line`, `paper`,
`mono`, `facet` and `simple`. Adjust `rimWidth` for the edge lighting. Try 0.012 before making it broader.
A `flat` color makes a silhouette. For a custom surface, `paint(c,path,color,name)`
receives a path and the material to fill. Keep expensive work out of the frame loop. Check the silhouette
against busy backgrounds and inspect mid-stride, contact, seated poses and cuts for detached parts, clipping,
feet losing contact or props going through the body.
