# Animals and their movement

Give the animal a part to play. A dog's ears can register a sound before the head turns. A swallow banks into
a gust. A group needs different sizes, timings, directions and markings. Plan that behavior before drawing.
Share the setting's surfaces and illumination with the people in `reference/people.md`.

## Cast and animate

Create the animal once in shared code or a scene's `init`. Build its performance in `init`. In this example
`k` is the scene kit. The floor is at 450 px on a 960 by 540 stage. Leave headroom for the jump.

```js
const pup = k.animal({
  animal:'beagle',
  paint:{coat:'tricolor',color:'#c47a38',tint:{ear:'#623728',tip:'#fff8d9'}},
  build:{height:0.44,ears:1.12,head:1.06}
})
this.leap = pup.act([
  {t:0,x:185,y:450,meter:265,facing:63,do:'sit',look:'up'},
  {t:0.65,do:'stand',look:'ahead',wag:0.7},
  {t:1.8,x:450,move:'trot'},
  {t:2.55,x:662,move:'jump',height:108},
  {t:3.2,do:'bow'}, {t:4,do:'sit',look:'back'}
])
```

In `render` after the ground, call `this.leap.draw(c,t,{style:'soft',light:[-1,-1]})` on the set's canvas
context. `this.leap.at(t)` returns the geometry even without drawing. Use its `p` points for a contact such
as a ball arriving at `p.mouth`. Read `this.leap.notes()` and check the approach, apex and landing.

- At ground level use the middle of the stance for `x,y`. Use the position in space for swimming or flying.
  Supply `meter` in pixels per meter, shared with all subjects at this depth. Use `pup.height` to size a
  nearby prop. Move closer for a small animal. A silhouette usually needs more room horizontally than its
  measured height. Try a three-quarter view. Facing angles run from front at 0 to right at 90 and left at -90.
- Position keys can set `move` to `walk`, `trot`, `canter`, `run`, `hop`, `jump`, `fly`, `glide`, `swim` or
  `slide` as appropriate. For a jump give the destination floor and desired rise in pixels. Use a time-only
  key to hold at a spot. Vary the pacing. Allow a moment to settle when changing posture.
- Ground animals can `sit`, `lie`, `loaf`, `sleep`, `curl`, `roll`, `stretch`, `bow`, `sniff`, `graze`, `drink`,
  `eat`, `crouch`, `stalk`, `rear`, `beg`, `paw` or `howl` with `do`, among other actions. For birds try `perch`,
  `sing`, `peck`, `display`, `fly`, `glide`, `hover` or `land`. Keep flight explicit across waypoints. Finish
  perched or standing. Show insects resting, hovering and flying. A swimmer can keep fin and body motion
  through a stationary beat.
- Give `look` a point or a direction such as `'up'`, `'us'`, `'ahead'`, `'back'` or `'down'`. Release with
  `null`. Change ear position, lids, brow, jaw, tongue or head tilt with `face`. Let ears respond independently.
  Use `wag` between zero and one. Follow the reaction into the body.
- `pose` can target `hips`, `chest`, `head`, `nose`, `foreNear`, `hindFar`, `tailTip` or `trunkTip`. Anatomical
  sides also work, as in `foreL`. Inspect the result against obstacles, the floor and nearby characters.

## Shape and paint

Start from a listed animal. The name alone is sufficient, as in `k.animal('heron')`. A `picture book ` prefix
gives a more illustrated treatment. Use `build.height` in meters. Depending on the body plan, adjust `body`,
`head`, `neck`, `legs`, `muzzle`, `eyes`, `ears`, `paws`, `girth`, `tail`, `span` or `beak` as proportions.
Try a named paint such as `bay` for a horse or `orange tabby` for a cat. `paint.tint` overrides individual
markings. The cast object's `colors` lists color slots. The draw options include `colors`, `ink`, `line`,
`flat`, `shadow`, `simple`, `rim`, `facet` and a custom `paint` callback. Keep a continuous marking across
articulated joints.

For a species you draw yourself, observe its outer contour first. Connect the base of the tail to the spine.
For fish, draw a body that narrows into a moving tail, including the characteristic jaw and gill position.
Offset the fin strokes along the traveling wave and paint the far fins behind the body. Distinguish a disc
fish, a long predator and a ray by outline, even before markings. In distant flocks, simplify each animal as
it recedes. Limit the number of fully detailed subjects moving simultaneously and check playback.

## Available names

These are drawing families. The grouping indicates which body and movement model to expect.

| Family | Animal names |
|---|---|
| bear | badger, bear, bear cub, black bear, brown bear, ferret, koala, otter, panda, polar bear, raccoon, red panda, skunk, weasel, wolverine |
| cat | bobcat, cat, cheetah, cougar, jaguar, kitten, leopard, lion, lioness, lynx, ocelot, panther, persian, siamese, snow leopard, tiger |
| deer | antelope, deer, elk, fawn, gazelle, giraffe, ibex, impala, moose, okapi, reindeer, stag |
| dog | arctic fox, basset hound, beagle, border collie, bulldog, chihuahua, cocker spaniel, collie, corgi, coyote, dachshund, dalmatian, desert fox, dingo, doberman, dog, fox, german shepherd, golden retriever, great dane, greyhound, hound, husky, jack russell, jackal, labrador, mastiff, poodle, pug, puppy, saint bernard, shepherd, shiba inu, spaniel, terrier, whippet, wolf |
| farm | alpaca, bison, boar, buffalo, bull, calf, camel, cow, goat, highland cow, lamb, llama, ox, pig, piglet, ram, sheep, yak |
| fish | angelfish, angler, barracuda, bass, betta, blue tang, carp, catfish, clownfish, cod, discus, eel, fish, flying fish, goldfish, koi, lionfish, mackerel, marlin, moray eel, parrotfish, pike, piranha, pufferfish, salmon, sardine, seabass, seahorse, swordfish, tadpole, trout, tuna |
| heavy | asian elephant, elephant, elephant calf, hippo, hippopotamus, mammoth, rhino, rhinoceros, walrus, white rhino |
| herp | alligator, axolotl, bearded, chameleon, cobra, crocodile, day, dragon, frilled, frog, gecko, iguana, komodo, komodo dragon, lizard, newt, python, rattlesnake, salamander, snake, toad, tortoise, tree frog, turtle, viper |
| horse | donkey, draft horse, foal, horse, mare, mule, pony, stallion, unicorn, zebra |
| insect | ant, bat, bee, beetle, bumblebee, butterfly, caterpillar, centipede, cockroach, cricket, damselfly, dragonfly, firefly, fly, fruit, grasshopper, jumping, ladybug, luna, mantis, mosquito, moth, scarab, scorpion, slug, snail, spider, stick, swallowtail, tarantula, wasp, widow, woolly, worm |
| marine | crab, cuttlefish, fiddler, hermit crab, jellyfish, lobster, octopus, prawn, scallop, sea turtle, sealion, shrimp, squid, starfish |
| perching | american robin, blackbird, blue jay, blue tit, bluebird, budgie, bullfinch, canary, cardinal, chickadee, cockatoo, crow, dove, finch, goldfinch, hoopoe, hummingbird, kingfisher, lark, macaw, magpie, nightingale, oriole, parrot, phoenix, pigeon, raven, roadrunner, robin, sparrow, starling, swallow, swift, toucan, woodpecker, wren |
| raptor | bald eagle, barn owl, eagle, falcon, golden eagle, hawk, kestrel, little owl, osprey, owl, snowy owl, tawny, vulture |
| running | cassowary, chick, chicken, dodo, emu, hen, kiwi, ostrich, peacock, pheasant, quail, rooster, turkey |
| saurian | ankylosaurus, ceratopsian, griffin, monster, plesiosaur, pterosaur, sauropod, serpent, spinosaurus, stegosaur, theropod, velociraptor, wyvern |
| shark | great white shark, hammerhead, manta ray, ray, shark, stingray, tiger shark, whale shark |
| shore | albatross, cormorant, crane, duck, duckling, egret, emperor penguin, flamingo, gannet, goose, gull, heron, ibis, little penguin, mallard, pelican, penguin, puffin, rockhopper, sandpiper, seagull, stork, swan, tern |
| small mammal | beaver, bunny, capybara, chipmunk, guinea pig, hamster, hare, hedgehog, kangaroo, meerkat, mouse, rabbit, rat, squirrel, wallaby |
| whale | beluga, blue whale, dolphin, humpback whale, killer whale, manatee, narwhal, orca, porpoise, sea lion, seal, sperm whale, whale, white whale |
