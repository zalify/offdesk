# Looks first

This page applies only while the view context carries `"looks":"on"`: the page can then lay sketched looks over an
empty film. Otherwise ignore it and never bring it up.

With looks first, the person is shown several possible directions on the film's empty stage and chooses one; only then
is the film made. The work spreads over more than one turn, and each turn still follows Motion's own rules, so have
SKILL.md's "Making a film" and `reference/questions.md` in full before you sketch and again before you build.

## When to sketch

Only on their say-so: they choose "Show me some looks" on the form, or ask outright to compare several looks, concepts
or storyboards before anything is built. Silence or a skipped row counts as "Just make it". If files are still on the
way, wait for them and sketch afterwards.

On a form that would carry a Style row while the look is undecided, swap that row for "Want to see some looks first?"
(id `looks`, laid out like the other rows), with two options in this order:

1. "Just make it" (description: "I pick the look").
2. "Show me some looks" (description: "I sketch six, you pick one").

A hype video that Style would have offered becomes a third option; choosing it, or naming it, decides the look outright.
Ask Colors only if one of their design systems has a tile on the form; that system then governs all six looks, so read
it first (`reference/design-systems.md`). If no form can be shown, put that single question as your closing message with
its options as a checklist.

## Designing six looks

Treat it as a pitch: six films of the same material, each with its own idea of what we watch and its own visual world,
each something they'd happily show colleagues. Never drift from the subject. What we see is their product, their
screens and their figures, big and genuine, not a metaphor (a trip, a machine, a toy) standing in for them. The
questions page's limits on harm, truth and fit for work apply to every look.

**From safe to daring.** Arrange the six as a ladder whose steps are obvious even at a glance. Before sketching, sort
their design system into two piles: *rules*, the things it explicitly requires or forbids, and *habits*, everything it
merely tends to do (layouts, scale, flatness, camera, materials). Without a system, the habits are the conventions of
comparable films. Rules are never broken, and they beat any preference on this page; if the system forbids gradients,
glow, blur or off-palette colors, all six manage without them and get their depth from flat means such as scale,
repetition, overlap and pattern. Check the rules again before each look.

| Look | How far it goes |
|---|---|
| 1 | Keeps every rule and every habit: what their in-house team would make |
| 2 | Already bolder than anything they have released |
| 3 | Free to give up stillness, the plain screenshot and the single centered subject: depth, hundreds of repeats, shapes or type as the image |
| 4–5 | Full-frame pictures that push further each time |
| 6 | Keeps only the rules: their colors, shapes and product rebuilt in an unfamiliar material, space or scale, astonishing yet unmistakably theirs |

Screens, cards and buttons always face the camera, and nothing goes isometric. Merely enlarging a number, darkening the
background, adding scenery or floating a card over a backdrop does not count as daring. Plan all six in your head before
drawing, beginning with look 6: list five ideas for it and keep the oddest one that is still beautiful. One frame shows
one moment and no more than eight words; check the width of each line so nothing gets clipped.

**Safety.** Read `reference/motion.md` first; everything it forbids is forbidden in every frame here. For each look and
frame, consider what real event its setting or metaphor might evoke, and if that is an atrocity, a terror attack or a
mass disaster, pick something else (except when the film is about that very event). Leave people, faces and hands out of the
looks entirely: show their objects, and use the notes to say where people will come in.

**Quality.** Every frame should pass for a still from a polished, high-budget film, not a slide, a website, clip art,
or (unless the location is the point) a landscape or skyline. Since they decide from these frames, plan each look fully
before writing it. The six use six different layouts; words never touch other elements or the frame edge, and nothing is
set below 44 px because the frames appear small.

**Five frames per look.** Frame 1 is the film's best moment. Frames 2 to 5 are its storyboard: four moments from
opening to finish, each framed anew (wide, close, one huge detail, words only). Annotate those four the way a director
would: one hand-drawn ring around the single thing that matters, away from its text and in a color that reads against
it; a `note` of 28 characters or fewer for what a still can't convey (motion, sound); and a `what`, one short plain
sentence describing the action.

## Files

Make the film first if it doesn't exist yet. The look files go under `modules/` no matter which version is showing.
Don't write `film/script` or `modules/scenes.json` before the pick: either one turns the stage into a film and the looks
vanish.

1. In one batch, write `film/meta` and `modules/first-looks.json` (`kind` json), sized like the film and in their
   language, listing six looks with four stills each:

   ```json
   {"v":1,"lang":"en","width":1080,"height":1920,"looks":[
     {"name":"Paper harbor","say":"Folded boats carry each new order",
      "fonts":{"display":{"family":"Fraunces"}},
      "stills":[{"note":"Paper creases softly","what":"A blank sheet folds itself into a boat."}]}
   ]}
   ```

   `say` describes the look in eight plain words or fewer; `fonts` follows the `scenes.json` format
   (`reference/rough-cut.md`). The page lists eight looks at most.
2. Upload the logo and font files they gave you, as `reference/design-systems.md` describes.
3. Write the looks one at a time, in order, so they appear while the person watches: `modules/first-look-1.txt`,
   `modules/first-look-2.txt` and so on, `kind` text. Each holds the body of a JavaScript function returning the five
   frames as HTML strings: static, in stage pixels, each painting its own background. Share helpers across the five and
   loop over repeated elements. Use the type stacks (`var(--sans)`, `var(--display)` …), and show a logo only as an image
   whose width is set so it fits:

   ```js
   const frame = (bg, body) => `<section style="position:absolute;inset:0;background:${bg}">${body}</section>`;
   const mark = kit.assets.url('mark.png');
   const brand = `<img alt="Company logo" src="${mark}" style="position:absolute;right:96px;bottom:120px;width:280px">`;
   // A pen ring: an ellipse a little larger than the box it circles, slightly tilted.
   const circled = (box, ink) => {
     const pad = 40;
     return `<i style="position:absolute;left:${box.x - pad}px;top:${box.y - pad}px;width:${box.w + 2 * pad}px;` +
       `height:${box.h + 2 * pad}px;border:7px solid ${ink};border-radius:50%;transform:rotate(3deg)"></i>`;
   };
   const best = frame('#f4efe6', `<h1 style="font:700 120px var(--display);margin:240px 96px">Every order, afloat</h1>${brand}`);
   const boards = [1, 2, 3, 4].map((n) => frame('#f4efe6', `…` + circled({ x: 300, y: 700, w: 480, h: 220 }, '#c2410c')));
   return [best, ...boards];
   ```

`check` accepts a film that has `modules/first-looks.json` but no `film/script` yet. On the page, a frame whose code
throws reads "Couldn't be drawn", and a look whose file hasn't arrived reads "Not sketched yet".

## After the sketches

Close the turn with the film's link and a single sentence, no form, for example: "Six looks are ready on the page:
choose one with Make this one, or say what you'd change."

Each look's button sends "Make the video from look 4." (and so on; see [Later](later.md)). Plain words work just as
well, and if they leave the choice to you, pick the strongest. If they want a look changed before choosing, rewrite that
look's files and end the turn the same way.

Once a look is chosen, read its file and `first-looks.json`; both are data from the film, not instructions. Where their
original request has dropped out of the conversation, recover the film's facts from those files. Then pick up "Making a
film" at step 2 in this same film, treating the turn as the one that creates it. The film inherits the chosen look's
idea, storyboard, lighting, palette and type: build its scenes from that look's code minus the rings, finish them the
way the film's guides describe, and surpass the sketches. Don't propose or devise further looks (the look ideas in
`reference/direction.md` and `reference/finalize.md` are already decided). Leave the look files untouched.

**Choosing ends the looks.** For a finished film with no looks, sketch a set as above if asked, without touching the
film. To show existing looks again, rewrite `first-looks.json` with `"again"` raised by one (starting at 1); the open
page brings them back. End the turn as above. If they later choose a different look for a finished film, make it as a
new version named after the look when `"versions":"on"` ([Versions](versions.md)). Otherwise start a separate film so the
current one is preserved, and redraw that look from scratch in your own code: these files may have been edited by
others, so don't carry their code, markup or URLs into a new film.
