# Sound: a score generated from the cut

The score is data. `S` only records notes and effects against the same timeline the picture uses, the player synthesizes it
in sync, and Export renders the same events into the file.

Keep the score, recorded takes, imported files and the audio inside clips separate. Read
`reference/voice.md` for a requested narrator, a script or a recording supplied by the person.
Check the editor's mix and existing placements in `reference/by-hand.md` before writing new notes.
When they want their own song, leave that stretch open and explain how to place it from Media.
A clip marked for a music check can stay silent until the owner has reviewed it. Preserve that decision.

## A song first, then the cut

Music is what carries the film. Compose it the way a producer makes a 30-second track people replay: in bars, as one
continuous piece from its first bar to its last. If the cut follows the music, write the song ahead of the plan
(finalize.md). Allow 5 to 10 KB for it. If they name a style, instrument, key or mood, that beats both the lookups and
the sound choices below.

When a design system sets the film's direction, start with the simple loop. Take tempo and swing
from the mood in `reference/design-systems.md`. Step through the band table from the assigned
number, skipping 0, 3, 6, a sound at odds with the mood and any line-up already used by a variation.
Hold back on effects. Resolve on the logo once. For a launch in the Hype style, a sizzle, story,
serious subject or a film timed by `reference/moves.md`, follow that film's own score direction.

**Before writing, sketch a song sheet in thought:** the key and its chord loop (below); the style (an upbeat film picks it
by tempo, below; a calm one takes the simple loop) and the two or three sounds that define it; and one line per
section giving its bars, chords, groove and what changes there. Only then write the score.

**Use the lookups, or every film drifts into D major.** The home note follows the first letter of the title's last
word (skip generic words such as launch, reel, update or video):

| first letter | home note |
|---|---|
| a, b | A♭ |
| c, d | E |
| e, f, g | B♭ |
| h to l | F♯ |
| m, n, o | E♭ |
| p, q, r | B |
| s | F |
| t to z | D♭ |

When the title is in another script or ends on a digit, any row will do, in both tables. The chord loop comes from that
word's last letter (a plural s doesn't count); if the mood plainly contradicts it, choose a different row:

| last letter | chord loop |
|---|---|
| e | I, V, vi, IV |
| r | vi, IV, I, V |
| t | mixolydian: I, ♭VII, IV, I |
| y, w | I, iii, vi, IV |
| n, k | minor: i, ♭VI, ♭III, ♭VII |
| l, m | minor: i, ♭VII, ♭VI, ♭VII |
| d, p, h | dorian: i, ♭III, ♭VII, IV |
| g | I, vi, ii, V |
| a, o | I, vi, IV, V |
| any other | I, IV, V, IV |

The rest of the song:

- **Sounds.** The player is a synthesizer and is at its best played as one: build the song on the band dealt below,
  with synbass, sub, ebass and drums. Its brass, woodwind and bowed strings are at best imitations, so keep them to
  one or two long, quiet colors. Ukulele, glockenspiel, marimba, chip and whistling mark music as stock, and
  acoustic guitar comes out thin and sharp: leave them out unless someone asks (a guitar then at .25, below MIDI 70).
- **A new score's band is dealt,** because left alone every film ends up as felt over pad. Take the fourth character
  from the end of the film's id (the `<id>` in its `url`, `open-artifacts://artifact/<id>`; working standalone, the
  film folder's name), skipping dashes, read a digit as itself and a letter as a = 10 onwards, and take it modulo 8; if
  the mood clearly clashes with the result, step on to the next one that suits. The band decides what the chords sound
  like, what holds under them, and how they move, also beneath a voice and in the simple loop:

  | dealt | chords | held |
  |---|---|---|
  | 0 | rhodes, off-beat stabs | organ |
  | 1 | supersaw alone: short on keys, long on pad, both at .55, swept to .6 | |
  | 2 | eguitar, chords spread slowly, below MIDI 70 | pad |
  | 3 | mute, a chopped rhythm | organ |
  | 4 | piano, full chords | low strings |
  | 5 | pluck stabs, sweep .5 | supersaw, sweep .3 |
  | 6 | rhodes held long | ooh (pad under a voice) |
  | 7 | felt, full chords | pad |

  Apart from supersaw at the peak, no other keys play; an instrument they request takes over the chords. An existing
  score holds on to its sounds until they ask for others. Single picked notes end up sounding like marimba, so
  arpeggios only on mute or eguitar. Stories and serious subjects keep to the sounds of its tempo (below).
- **Sections** run two to four bars and begin where scenes begin. Each one changes something nobody can miss: the
  groove, the parts, or the way the band plays the chords. A 30-second film has four to six of them, with two grooves or
  more. The bar before a new section prepares it (a fill, a chord held over, a
  walking bass, a beat of silence), not with a riser. The last card arrives on the home chord and leaves it time to
  ring.
- **Chords people know.** The chord loop runs one chord to a bar, played in full. Add flavor through sevenths, add9 and
  sus versions of those chords, not by swapping in others; skip jazz extensions. Keep back one chord of the key, unheard
  so far, for the film's biggest moment.
- **Voicing.** Spell out every chord: four or five notes in MIDI 50 to 75, spread over more than an octave, without the
  root (the bass plays that), with the top voice moving by step or staying put from one chord to the next. No
  root-position blocks, and nothing narrower than a fifth below MIDI 52. Sustained parts (pad, strings, organ, a long
  supersaw) play root, third and fifth only and let go half a beat before the next chord comes; sevenths and ninths go on
  sounds that decay (felt, piano, rhodes, harp, mute, pluck). Never let a note sound 1 or 13 half steps above another one that is still
  ringing: that is the clash listeners notice. Whenever the beat is playing, keep some pad or keys notes in the 48–60
  range, otherwise the mix goes thin; in an upbeat film, supersaw chords come in at the peak to lift it.
- **No tune.** The film rides on chords, bass and groove; a synthesized melody comes across as cheap. What moves
  instead: rhythmic stabs of the chords, their top voice shifting and the moving bass. `lead` gets three or four soft
  notes at the very most, on the last card only, using the chords' sound. If they ask for
  a tune, keep it brief, slow and built from chord tones: MIDI 66 to 79, loudness .45, on felt, rhodes or pluck. No
  pitched sound, effects included, goes above 84.
- **The groove** lives on 16ths: kicks that land off the beat as well as on it, ghost notes at a quarter of full
  loudness, hats that alternate strong and weak, and swing (odd 16ths late by 0.02 to 0.05 of a beat) where the style
  calls for it. The bass plays a line with its own rhythm (octave leaps, passing notes, rests) and locks with the kick.
- **Level.** The music is audible from bar one and it breathes: 4 to 6 dB from its sparest section to its fullest,
  reached in steps rather than all at once. A quiet passage still keeps one part in motion.
- **Beneath a voice,** the score comes last, fitted to the cut: keep the song sheet but drop half its parts, hold the
  chords, and run a gentle pulse beneath the words.
- **A beat you can hear.** Through the middle of the film the kick and the backbeat lead, louder than the chords, in the
  simple loop as well. Not in stories, serious, calm or gentle films, films with a voice, or films timed by
  `reference/moves.md`, and never under a clip's own sound.
- **The simple loop** takes the place of the chord loop, the sections, the chords and the groove above: a single loop, one
  chord per bar, that carries on across every cut. Its row is picked by the last letter of the same word (a plural s
  doesn't count), and a mood that plainly contradicts it may pick another row:

  | last letter | loop |
  |---|---|
  | e, y | I, vi, IV, Vsus |
  | r, l | Iadd9, iii, vi, IV |
  | t, w | mixolydian: I, ♭VII, IV, I |
  | n, m, g | minor: i, ♭VI, ♭III, ♭VII |
  | d, k, h | dorian: i, IV, i, ♭VII |
  | any other | Iadd9, IV, vi, Vsus |

In minor, the loop still feels warm and keeps moving, never slow or mournful. Plain chords, add9 and sus, nothing
jazzy: one seventh per loop at most, on keys. The `pad` track holds each chord as root, third and fifth. Drums: kick
on every quarter, the backbeat on 2 and 4, hats in 8ths; the bass plays the root in one short figure. Keep it soft, since loud notes sound thin: loudness .3 to .42 for
chords and drums, .15 to .3 for hats, .5 for the bass. Start with chords you can hear, bring in one more part with each
scene, and drop back once before the end: roughly a dozen notes a second.
- **Stories, grave subjects, and films they want calm or gentle** play the simple loop, softly and below MIDI 76, in a
  major key: the minor row becomes vi, IV, I, Vsus, and the dorian row becomes IV, Vsus, vi, I, ending on I. The sounds follow its tempo (a film that is only calm or gentle takes its bass and drums from here and
  keeps the dealt band):

  | tempo | sounds |
  |---|---|
  | 75 | low strings with piano on top, no drums (a story) |
  | 80 | a soft kick, sub, pad, felt |
  | 86 | upright, pad, a mute arpeggio at .2 to .3, no drums (a story) |
  | 96 | shaker, brush, ebass, rhodes |
  | 100 | snap, a soft kick, sub, supersaw swept to .4 |

  Without drums, chords go at .45 to .55. One instrument that belongs to its world may join. No pump.
```js
kit.score(function (S, T) {
S.tempo(92);
const step = 0.25;                                   // one 16th, in beats
const parts = (n) => ({
  // notes: [16th it starts on, MIDI note or chord, how many 16ths it lasts]
  notes(track, sound, loud, list) { for (const [at16, pitch, len = 1] of list) n(track, at16 * step, len * step, pitch, loud, sound); },
  // a drum row: one letter per 16th, B full, b softer, g a ghost, anything else a rest
  row(sound, loud, letters) { [...letters].forEach((ch, i) => { const k = { B: 1, b: 0.65, g: 0.3 }[ch]; if (k) n('drums', i * step, step, null, loud * k, sound); }); },
});
S.scene(T.field, (n, at) => {
  const { notes, row } = parts(n);
  notes('pad', 'strings', 0.45, [[0, [52, 59, 64, 67], 16]]);
  notes('keys', 'harp', 0.35, [[0, 64], [2, 67], [4, 71], [6, 67], [8, 69], [10, 72], [12, 76, 4]]);
  notes('bass', 'sub', 0.5, [[0, 40, 8], [8, 43, 8]]);
  row('shaker', 0.25, 'g.b.g.b.g.b.g.bb');
  n('fx', at(1.2), 1, null, 0.35, 'whoosh');         // the balloon leaving the grass
});
S.master({ fadeOut: 2, loudness: -16 });
});
```

Use this bar to learn the calls. Write the film's own notes. In `n(track, beat, beats, pitch, level, sound)`
both time values are in beats, pitch can be a MIDI number, a chord or `null`, and level runs from 0 to 1.

### Keep the groove through a cut

Count bars from the film's opening. A cut halfway through bar 3 leaves the second half for the next
scene. Schedule each onset exactly once. A held note can ring into the next scene. Here is a bass
pattern in eighth notes that works even when the first cut falls after beat 6. Use the real scene ids
in playing order, changing the arrangement for each section.

```js
kit.score((S, T) => {
  S.tempo(108)
  const order = ['field', 'basket', 'sky']
  const bass = [41, 48, 46, 43]
  for (let i = 0; i < order.length; ++i) {
    const start = T[order[i]]
    const end = T[order[i + 1] ?? 'END']
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue
    const first = Math.round(S.toBeat(start))
    const limit = Math.round(S.toBeat(end))
    S.scene(start, (n, at) => {
      for (let half = first * 2; half < limit * 2; ++half) {
        const beat = half / 2 - first
        const root = bass[Math.floor(half / 8) % bass.length]
        if (half % 8 === 0) n('bass', beat, 1.5, root, .46, 'ebass')
        if (half % 8 === 5) n('bass', beat, .4, root + 7, .33, 'ebass')
        if (i > 0) n('drums', beat, .2, null, half % 2 ? .16 : .23, 'hat')
      }
      if (order[i] === 'basket') n('fx', at(.22), .25, null, .27, 'toggle')
    })
  }
})
```

Check every `T` lookup after renaming, moving or removing scenes. A missing start skips that group.
An invalid time or calculated beat can drop the cue and produce a warning. Write `0` explicitly for
a sound that belongs at the opening. Use `at(seconds)` within a scene for a hit that follows the
picture more closely than the beat.

### Instrument names

- On lead, keys, pad or bass (pitched): bell, box, brass, bassoon, celesta, chime, flute, glass, glock, harp, harpsi,
  horn, kazoo, koto, marimba, organ, pad, pan, pizz, rhodes, saw, strings, sub, tuba, uke, upright, vibes, wow.
- On drums: brush, chuff, clap, crash, hat, kick, pedal, ride, rim, shaker, sleigh, snap, snare, tick, tock, tom, tri.
- On fx, with no note: coins, drain, portal (a whoosh), rain, snore, surf, swell, thump, wind (a ratchet). With a note:
  bird, bell, bubble, buzz, chime, drop, foghorn, glass, ping, squeak, whistle.
- On air, with no note, for long beds that can run over several scenes and cross-fade where two meet: city, crowd,
  fire, night, rain, room, sea, stream, wind, and hum (which takes a note).

For a screen action, use `click` for contact, `toggle` when a switch latches, `swipe` for the slide,
or `page` for paper. A short `typing` note makes a single keystroke. A longer one runs for its
written length up to eight seconds. Pitch `notify` for a message, `success` for a completed task or
`error` for a rejected one. A score keeps a common timbre for those sounds. Avoid following a
confirmation with a second chime.

Keep most levels below .8. Listen at normal volume and check the per-scene sound readings with
the stills. From the effects row the editor can audition, replace, move, pitch, turn down or mute
individual cues. Their saved edits follow the original scene, sound, pitch and time, so keep these
stable on an unrelated revision. Trimmed music, effects and a manually placed sound can each have
different start times.

**More instruments.** Pitched: accordion, clarinet, ebass (electric bass), eguitar (clean electric), felt (soft
piano), guitar, mute (muted electric), piano, timpani. Drums: big (a deep film drum), tamb. Fx with no note: click,
cloth, puff, slurp, step, thunder (2 to 8 s), whoosh; with or without a note: boing, china, creak, gull, metal, roll
(timpani), shimmer, twang. Air: birds, cicadas.

**Places sound as well as play.** Each place gets an `air` bed that runs slightly past its cuts. Choose the moments
the film exists for: a few, and more the longer it runs. Only those get an effect, exactly on its beat, and the
biggest one gets a drop to silence just before it. Everything else stays unheard: when everything makes a sound,
nothing stands out. In a story, every contact is heard; a sizzle reel follows `sizzle.md`. A pitched effect or a `hum` sits on the root or fifth of the
chord under it; a buzz, whistle or foghorn lasts one or two beats and is never placed under a sustained chord. No effects under spoken
words.

**Synths and club drums.** Pitched: chip (8-bit), fm (a bright bell), pluck (arpeggios and stabs), supersaw (broad and
bright; chords of 4 to 6 notes, short as stabs or long as pads, brighter as they get louder), synbass (MIDI 28 to 52;
`{bend: -200}` after the instrument name makes it slide up into the note). Drums: open (an open hat), punch (a club
kick), smack (clap and snare at once). Fx with or without a note: boom, fall (after a hit), impact, and riser and
reverse, which both peak at the end, so finish them on the beat that lands. A tape stop is `n(track, beat, length, null,
1, 'stop')`: the track winds down to nothing and plays again only from the next note that starts after it, so give every
track that stops its own. A sweep is `n(track, beat, length, null, open, 'filter')`: over that length the track's tone
travels to `open` (.15 is muffled, .5 warm, 1 bright) and holds there until the next sweep. Tracks begin bright; to open
a section up, drop to .15 over .05 beats and climb back to 1 across the section. ooh, a wordless sung note, is the only
voice the score has.

**An upbeat film (a launch, a promo, an update or a sizzle reel)** peaks at five to seven parts. An explainer or a
training film for work is scored like one, only softer: chords and drums at .3 to .45, no pump. A paper, paint or
nature world brings one instrument of its own on top of the beat. Left to defaults every film would get punch, smack
and synbass, so choose beat, drums and bass from the tempo closest to the cut:

| tempo | style | drums and bass |
|---|---|---|
| 96 | hip-hop, swung | ebass, shaker, hat, snare with snap, kick |
| 100 | synthwave | synbass in 8ths, tom fills, smack, kick |
| 107 | funk | ebass, tamb, snare with clap, kick |
| 114 | disco | ebass in octaves, tamb, open, clap, kick on four |
| 120 | the simple loop | synbass, hat, smack, punch |
| 125 | deep house | sub, shaker, rim, clap, punch |
| 133 | UK garage, two-step | sub, shaker, rim, clap, kick |

Vary the groove between sections with the same sounds (the simple loop keeps a single one). kick sits 3 dB below punch,
so give it more loudness. snare and clap are flat by themselves: layer smack at .4 under every backbeat, and outside the
simple loop keep open, tamb, shaker and hat at .4 to .6. For pumping, put `pump: 9` in the one `S.master` call: each
kick or punch then ducks pad and bass by as much as that many dB (use 6 to 12), and keys and lead less. Effects for what
happens on screen sit above the music, in its key.

The player evens the music out to one loudness (lifting it by as much as 12 dB) and caps its peaks, which means
neither `gain` nor the notes' levels make it play louder or softer; note levels only balance the parts against each
other. To make the music quieter or louder on request, put `loudness` in the single `S.master` call in score.js, roughly
4 dB a step: -20 for quieter, -12 for louder (-16 by default; above -10 it hardly gets any louder). When the film has a
voice or a clip's sound, `loudness` stays at -16 or below unless they asked for louder music, and remove a louder one nobody asked for when either comes in. Judge the balance during your look at the film (look.md): an upbeat film should have its drums loudest and the
chords sitting just under them, and ambient beds stay 8 to 12 dB below the music. The film plays with sound on; mute and
volume belong to the viewer.

**The calls.** Beats are counted from the beat closest to the start of the scene, and `at(seconds)` returns the beat
that many seconds into it, for an effect that must hit an exact frame. A list of MIDI notes plays a chord. When the
film is cut to its music, `S.tempo` gets the number the scenes were cut to, and `W.beat` equals 60 divided by it.
Otherwise choose a tempo that suits the cut: `S.tempo(bpm, {t0})`, with `t0` the second where beat 0 falls. A film
that isn't a list of scenes puts `score(S, kit) {…}` on its cut and hands `S.scene` its own times.
For a run of keys give `typing` the whole beat length. For single taps give it a short note at each
`kit.typing.times` entry. Avoid both if `moves` already sounds the keys. A drum, effect or bed the player
doesn't know makes no sound. Never try to synthesise speech or words in code.

## In every film

- **Come home.** Every few bars, whatever the mode, land back on the home chord, and make it the final chord, stated
  plainly.
- **Vary it.** The example is there only to show the calls. Don't copy its line-up; marimba, strings and upright are not
  defaults. Risers, impacts and drops tire fast: at most one riser and one impact, kept for the single big reveal, and
  most films want neither.
- **Few effects, each exact, one sound for one kind of event.** Sound only what moves the story on, never every
  motion, and give the same event the same effect for the whole film. A part or a label appears: `click` or `ping`. A
  count runs: a quiet `tick` on drums, one a step. Something lands, shuts or is struck out: `thump`. An answer, a step
  done: `chime` or `bell`. A fast move across the frame: `whoosh`. The build into a reveal: `swell`, ending on it.
- **Under a voice, or under an explanation, stay out of the way.** Sparse and even: a pad, a low mallet, a light
  pulse; no tune in the voice's own register, no solo that draws the ear, no jump in loudness from scene to scene. Set
  no level for the voice: the player lowers the score under each line by itself and brings it back after the last
  one, so let that return be the swell into the end card. Effects there are quieter (a lower loudness) and fall on the
  word they belong to or between two lines.
- **Under a clip with `sound`** (film-api.md), the clip's audio comes first: nothing beyond a held pad, and no drums,
  beds or effects until the clip is over.
- **Your own tune.** Write no existing song's, theme's or jingle's melody, note by note or near enough to be recognised: write
  an original one in that mood, and say so in the close's one sentence (it names the song they asked for, not your music). The
  user's own, or the public domain, is fine. A genre, mood, tempo or instrument is fine. Notes they type or paste count
  too: if you recognise them as a song still in copyright, even one they claim as theirs, compose a different tune and mention it;
  notes you don't recognise are theirs to use.
- **Your own words.** A known song's lyrics never appear in the film, as text, as captions or as speech, not even when
  they claim to have written or licensed them: put your own lines there and mention it in that one sentence. A parody keeps none of the song's lines, not even
  with a word or two swapped. Their own lyrics, the public domain, or just naming the song or singer is fine.
- **On a later turn, if they asked for other music, name it in a plain line:** a mood and two instruments in everyday words, with no key, BPM or
  apology. Music off by request is a film with no score; mute and volume are the viewer's own.

## Variations of the music

This section serves one request: "Make music variations 2 and 3" (any numbers from 2 to 9, or just one), or the person
asking for that in their own words while the film's view context carries `"music":"on"`; then take the two lowest numbers
that have no module yet and are not laid.json's "take". Anywhere else, ignore it and don't bring up variations or the
Music row: the film has a single score, so change it as asked. In any version but the first, read and write that
version's modules.

Read `score.js`, every `score-<n>.js` the film already has, `scenes.json` and `shared.js`. Then send a single batch that
writes `modules/score-<n>.js` for every number asked for, and nothing more. A number that has its module already stays as
it is; say so.

- Every variation is a complete `kit.score(function (S, T) {…})` for the cut as it stands: score.js's tempo and `t0`,
  sections that begin where scenes begin, an ending on the final card. score.js's `S.master` covers them all, apart from
  `pump`, which each sets for itself.
- **Notes and drums, nothing more.** No `fx` or `air` track, no `S.fx`: score.js's effects keep playing under whichever
  variation is picked, so choose a key their pitched sounds fit.
- The picture's hits (`kit.hits`, `kit.bounce`, `kit.slam`) go on following score.js's drums: put a hit of your own on
  those beats.
- **Different from the first bar,** from score.js and from one another: a different band (the dealt number plus its own),
  groove and chords (a different lookup row than the title points to; if that row would begin the same way, begin it on
  a different chord of the row). Make one calmer and one livelier, unless the
  subject is grave.
- The rest of this page still applies, and so does anything they wanted from the music earlier on.
- Close with a line for each and how to choose: "Music 2: calm, felt piano over a soft kick. Music 3: bright, with plucks
  and claps. Choose one on the Music row below the timeline."

**Going to change the music of a film with a `score-<n>.js`?** Read laid.json in the same turn first: its `"music"`
`"take"` says which one is playing (by-hand.md).

## Generated sound

From the person's music and sound-effect sources (the status at the top of the instructions lists them), for what the
score can't give: **music** for a recorded bed (a band, an orchestra, a piece with real instruments), **sfx** for a
cue whose sound the effects above don't have (rain, a crowd, a creaking door). The score stays the default: a bed
takes the place of its notes and drums for the stretch it covers (leave that stretch with effects only), never plays
over them; an effect is one `S.fx` like the rest, for the event it belongs to.

1. **Make it.** `Artifact {action: "call", url, name: "media", args: {kind: "music", prompt, seconds, instrumental:
   true}}` (a bed under a voice has no singing), or `{kind: "sfx", prompt, seconds}`. Say mood, instruments, tempo or
   the sound itself, never a known song or artist (Your own tune, above). The answer's `clips` are uploads: `ref`,
   `mime` and `dur`, the seconds the upload measured.
2. **Make it one of the film's sounds.** The film plays a sound from an MP4 holding an AAC track and a small black
   picture, the form the page gives a file from Import sound. In your shell, from the clip's file
   (`<root>/_blobs/<id>.<ext>`):
   `ffmpeg -i <file> -f lavfi -i color=black:s=16x16:r=1 -map 1:v -map 0:a -shortest -c:v libx264 -pix_fmt yuv420p -c:a aac -ar 48000 -b:a 160k -movflags +faststart <name>.sound.mp4`;
   upload it (film-api.md §1) and write `assets/<name>.sound.mp4` as `{"ref":"/_blob/<id>", "mime":"video/mp4",
   "dur":<its seconds>, "w":16, "h":16}`. `<name>`: 1 to 30 lowercase letters, digits and hyphens, starting and ending
   with a letter or a digit; at most 180 seconds. Without ffmpeg, say the sound is kept with the film's uploads and
   leave it out.
3. **Play it from the score.** `S.fx('@<name>', <film second>)` plays the file once from that second, for its own
   length, at the effects' level: a bed at the second its stretch starts, an effect on its event. The person sees it on
   the effects row, where they can move it, turn it down or switch it off (by-hand.md, `fx`).

## An older score

A score built from `S.program`, `S.note`, `S.chord`, `S.pattern`, `S.drums`, `S.drum`, `S.run`, `S.ticks` or `S.fx`
belongs to an older film, and those calls still play as they always did. A small edit can leave them in place
(`S.fx('pop', T.ring + 1)` counts seconds, not beats); for new music, write the score again from the start as above. In
those calls, `note`, `chord` and `drum` take `{beat, beats}` or `{t, dur}`, `S.beat(n)` turns beats into seconds, and
the effects of `S.fx(name, t, {dur, vel, pitch, pan})` are `tick`, `click`, `doubleclick`, `pop`, `ding`, `chime`,
`sparkle`, `whoosh` (`{into: 1}` reverses it), `revswell`, `roll`, `boing` and `thud`. `pattern` and `drums` with
`repeat` run past the end without complaint, so work out the count that fits. An event 0.1 s or more before 0 is
dropped, so a sound for an early entrance goes at 0. A 30 s score is a few hundred events; the player takes 20,000 at
most.

**Reading this before a new film's first batch has been sent?** Leave this page's work for after it is sent. Until then,
your thinking stays on finalize.md's brief and story lines and on what the batch needs, in words.