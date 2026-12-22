# Pictures, video and SVG

How pictures and clips get into a deck, how to show them, and the rules for drawings. Fonts:
`fonts.md`.

## How pictures travel

Every picture FILE is uploaded: `open-artifacts upload <root> <file>…` (with the Artifact tool, `call` `upload`
with `{file: "<absolute path>"}`) prints one line per file, the url first:

```
/_blob/3f9c0b7e2a4d4c1e9b8a7f6e5d4c3b2a	image/jpeg	482113	reef.jpg	2400x1600
```

After the name comes a picture's size in pixels, or a sound file's seconds (`12.34s`), where measured.
The slide keeps only that url, written exactly as printed in `src`. The same bytes always get the same
url, so uploading a file twice is harmless. The one exception is a design system's picture copied in
with its install (`deck-files.md`): it is not uploaded, and its `src` is its path in the deck,
`project/ds/<folder>/<path>`, with no leading `/`.

The picture's bytes never go into a slide: never write a `data:` URI, an http(s) URL, a bare file name
or base64 (all errors). Nothing fetches URLs: save the image as a file and upload it.

- `png`, `jpg`, `gif`, `webp` and `avif` upload as they are. A photo much bigger than it will show is
  worth shrinking first to about 2× its box (the page itself downscales pictures people add to a
  2560px edge). One file is 25 MB at most.
- An `svg` file uploads too and shows through `<img>`, as a static image: scripts never run and external
  references never load. An SVG drawing up to 500 KB can also go directly into the slide as `<svg>` code
  (SVG, below).
- Any other format (`bmp`, `tiff`, `heic`, a PDF page): convert opaque photos to `jpg` and graphics with transparency to `png` first, stripping EXIF location metadata during conversion.
- Cannot upload? Never write the picture into the slide another way. Leave an empty frame where it
  belongs, `<img alt="what goes here" style="width:…;height:…">` with no `src`: it keeps its box and
  people can fill it on the page. The editor shows a checkerboard in a frame with neither a picture
  nor a background. That pattern disappears during the show. Tell the person which pictures are missing.

In short. Pictures: png, jpg, gif, webp, avif or svg (SVG rules: SVG, below); clips: mp4 (H.264) or
webm; fonts: woff2, woff, ttf or otf; 25 MB each at most. Any other format: convert it first. A
system's: a file at a path under its `project/` is copied in Creating's step 3 (`SKILL.md`); one it
names by id (`/_blob/<id>`) is uploaded here from `<its root>/_blobs/<id>.<ext>`. Can't upload, or a
file refused: a sized `<img alt="what goes here" style="width:…;height:…">` with no `src`, or a basic
face instead; say which files.

When you read a slide, its `src` values are uploads (`/_blob/<id>`) or a design system's files
(`project/ds/<folder>/…`). Keep every `src` exactly as it is when you edit the slide, and keep
`data-crop` (a person's crop, `ZOOM X% Y%`) unless the `src` changes.
Preserve `data-alt` and `data-alt-kept` on the same picture. On replacement, follow `revising.md` so
a later change to the decorative setting cannot bring back the previous picture's description.

## Making a picture

When to generate one: SKILL.md, Generated media. A real place or thing shown as it is: a photo
from a search (`photo-library.md`) beats a generated one. Their own product, people or venue is never generated:
leave a sized empty frame (above) and ask for the file.

- **Your app's own image tool, where the status puts it first** (built in: it costs the person nothing more): make
  the picture with it, prompted as below, then upload the file (above) with `provenance: {kind: "image", app: true,
  request: {prompt}}`. For what it cannot do (reference pictures, a transparent background) or when it fails, the
  next way.
- **`image` in the status** (at the top of the instructions; `Artifact {action: "call", url, name: "media"}` with no
  `kind` says the same): `Artifact {action: "call", url, name: "media", args: {kind: "image", prompt, aspect: "16:9",
  quality: "draft"}}`, with a precise prompt (the subject, the setting, the framing, the light, the look, in the
  deck's colors; no words to show in it), the aspect of the box it fills, `draft` while you are still trying ideas
  and the default (`standard`) once you know what you want. One picture at a time, unless the person asked for
  choices (`count`, up to 4). Each of `images` is already an upload: its `ref` goes in `<img src>` like any other, its
  `w` and `h` setting the box's proportions. To keep later pictures in the same look, pass the first one's `ref` in
  `references`, where the source takes them.
- **No `image`, but another image tool of yours,** or one the person names: make it with that, then upload the file
  (above) with its `provenance` (`{kind: "image", source: "<the tool>", request: {prompt}}`), so the editor's
  **Regenerate image…** comes back to you.
- **Neither:** no picture; type and shapes carry the slide. Say in one line that an image source can be set up in
  Settings → Models on the Open Artifacts home page.

A refusal is `{error: {code, message, fix?}}`: say why in a few plain words, with its `fix`, and go on without that
picture (`session_expired` and `rate_limited` are the person's to fix in Settings → Models). A slow call answers
`{task, pending: true}`: its result arrives later in a message that starts with "[Artifact task finished]"; don't
call again meanwhile. If you can see pictures, look at it before you place it, and write its `alt` from what it
shows.

**Made again.** Asked to make the selected picture again with the tool that made it, use that same tool (not another
source), keep its frame, and put the new upload in its place.

**Making a clip.** With `video` in the status, for a few seconds of motion behind a cover or a section page, or one
that shows a process; never their own product, people or venue. A clip takes minutes and costs more than a picture:
one per slide that needs it, the shortest that works, `quality: "draft"` first. Make its still first (a picture, as
above), then `Artifact {action: "call", url, name: "media", args: {kind: "video", prompt, seconds, aspect: "16:9",
firstFrame: "/_blob/<still>"}}` when the status says the source starts on a picture you give, so the clip opens on its
still. It answers as a task; its `videos[0].ref` is the clip, written as below with `data-video-sound="on"` only when
it has sound (`audio`) the slide wants. A clip the deck's upload refused comes back in the deck's `media/` folder
instead: say so, and keep the still.

## Video

A slide accepts short video clips up to 32 MB in `.mp4` (H.264) or `.webm` format. First upload both the clip and
a still frame of it (a picture), then write the picture as an `<img>` and name the clip on it:

```html
<img src="/_blob/<still>" data-video="/_blob/<clip>" alt="what it shows" style="width:960px;height:540px;object-fit:cover">
```

With no options set, the clip plays, looping, while its slide is presented (with a play button while it is paused,
and restart, play and sound controls at its bottom-left) and in a web page someone downloads. In the editor it
shows its picture (the video's cover image) under a centred play button until it is started; clicking a clip that
is playing pauses it. Thumbnails, the overview and every other download use that picture alone, which is why a clip
always needs one: without a still the frame is dark. `<video src="/_blob/<clip>"
poster="/_blob/<still>" aria-label="what it shows">` is read as the same thing and saved as the
`<img>`. `data-video` takes only an uploaded `/_blob/<id>` (anything else is dropped; the picture
stays).

Options on an uploaded clip:

- `data-video-sound="on"`: plays its sound (muted without it).
- `data-video-loop="off"`: plays once and stops on its last frame (it loops by default).
- `data-video-start="click"`: when presenting, the picture stays up until the frame is clicked or the
  presenter steps forward (default: it starts with the slide).
- `data-video-delay="1.5"`: seconds (0–60) a clip that starts by itself waits.
- `data-video-after="2"`: wait for click step 2 before advancing to a click-triggered clip (`"none"` plays only on direct click).
- `data-video-trim="5 20"`: play only between seconds 5 and 20.
- `data-video="project/sound/<name>.mp3"` (or `.wav`) with optional `data-video-hidden`: an embedded slide audio track stored under `project/sound/`, served with byte-range seeking during presentation. Keep these attributes intact when editing imported slides.

A clip a person adds in the editor gets sound on (when it has a sound track), loop off and start on a
click. `data-video-still="clip"` marks a still the editor took from the clip itself: don't put it on a
picture you chose, and drop it when you change the picture.

A presented slide runs no more than four clips at the same time.

**A hosted video** (YouTube, Vimeo, Loom, Google Drive) is named by its id, never its URL, on an `<img>`
with a size. Its `src`, an uploaded still, is optional: without one the page shows YouTube's own
thumbnail, and a placeholder for the others. Give it a still when you have one.

| Attribute | The id |
|---|---|
| `data-video-youtube` | the 11 characters after `v=` or `youtu.be/` |
| `data-video-vimeo` | the number in the link, then `/` and the hash after it (or after `h=`) if the link has one |
| `data-video-loom` | the last 32 characters of the link, before any `?` |
| `data-video-drive` | the characters between `/file/d/` and the next `/`, then `/` and the `resourcekey` value if the link has one |

`data-video-at="90"` starts it at that second (not for Google Drive). A hosted video shows its still and a
play button while presenting, and plays in the provider's own player once that is clicked, so it needs a
network connection when presenting; one `<img>` holds at most one video. Keep `data-video-still` as you find it: the page sets it.

If you edit a slide, keep its `data-video…` attributes as they are.

## SVG

Use SVG when crisp vector art matters: logos, charts, a diagram's curved lines. Either upload the file
and show it with `<img>`, or put the `<svg>…</svg>` code in the slide (`format.md`, Drawings). Either
way the page treats it as a sandboxed image: scripts never run and external references never load.

- SMIL animation (`<animate>`, `<animateTransform>`, `<animateMotion>`, `<set>`) plays only in `<svg>`
  code on the slide, only when presenting, and only if it changes at most three times a second with one
  `begin` and a readable `dur` (`format.md`, Motion). An `attributeName` that is an event handler,
  `href` or `xlink:href` is an error: the drawing is not shown. An uploaded file shown with `<img>`
  never plays SMIL. The editor, thumbnails, PDF, PNG, PowerPoint and Reduce Motion show the drawing at
  its own attributes, so give each element the look it should have there (no `fill="freeze"` to rely on).
- A drawing holding `<foreignObject>` is refused in the slide (an error), so it never reaches an
  export. In PowerPoint export, simple SVG shapes convert to editable geometry while complex SVGs rasterize cleanly to PNG.

Code in the slide is checked as the browser reads it: no `<script>`, `<foreignObject>`, HTML tags,
`on*=` handlers, external `href` or `url()`, `javascript:`, or SMIL that animates a handler or `href`
(errors; the full list is in `format.md`, Drawings), 500 KB at most. An svg with any of those is not
shown: its markup is dropped rather than placed on the page. A drawing
that passes is kept as you wrote it (only an `xmlns` is added if missing). An `aria-label` on the
`<svg>` is its description: set one when the drawing carries meaning (a
chart, a plan, a map); mark purely decorative drawings with `data-alt="decorative"` instead (no `<title>`).

The drawing is read as XML: write a character as itself (`—`), as its number (`&#8212;`) or as one of
XML's five names (`&amp;` `&lt;` `&gt;` `&quot;` `&apos;`).

Fonts never load inside a drawing: `<text>` renders in a fallback font and gets clipped (a warning for
each). Keep labels OUT of the svg and paint them as real text over it (`layout.md`, Labels over a
picture).

## Display treatment

Look at each picture and decide how it is best shown. Photos fill their box (`object-fit:cover`).
Screenshots and diagrams fit inside it, keeping their shape (`object-fit:contain`), on a contrasting
background, and rarely carry anything on top (diagram labels are the exception). `object-fit:fill` stretches
bitmap images (using a four-value `data-crop` for independent horizontal/vertical zoom); SVG pictures cannot be stretched.
Mirror an image horizontally, vertically, or both via `data-flip="x|y|xy"`, apply a custom mask with `data-outline`, add a floor reflection with `data-reflection="0–100"`, or add a soft underside shadow via `data-contact-shadow="0–100"` (leave breathing room below).

Text over a picture is protected the way the deck's direction says, the same way every time: a card, a
scrim (`background:rgba(20,20,19,.6)`) or a `backdrop-filter:blur()` panel.

Use only the pictures the person gave you, a design system's pictures, photos found with a photo search
your harness provides (`photo-library.md`, licensed for reuse and uploaded), or an `<x-icon>`
(sparingly). No stock-photo URLs, no emoji, no decorative art you draw yourself unless asked. With no pictures, a
deck with good structure and no images is a fine deliverable. Never make up a picture or point at a file
you do not have.

## Borders and shadows

`border`, `border-radius`, `box-shadow`, `filter` and `opacity` work on an `<img>` as anywhere else
(`layout.md`, Paint and effects); the page's properties panel writes the same properties.

In a PowerPoint download, a picture's border and shadow become a picture outline and an outer shadow,
by PowerPoint's own approximations: `dashed` and `dotted` map to its dash styles; hex, `rgb()`,
`rgba()` and named colors convert. What an office shape cannot hold is drawn without it and noted in
the notes shown with the download: a `double` border (drawn single), a shadow's spread, an `inset` or layered
shadow, a blend mode, a `filter`.

## Polygon clipping

For angular panels and images, write `clip-path:polygon(...)` on a `<div>`, `<x-shape>` or `<img>`.
Use px, percentages and `calc(N% ± Npx)` for triangles, hexagons, concave outlines and fixed corner
cuts. Put a picture's polygon on the `<img>` to keep its crop editable in PowerPoint. Only `polygon()` is
read: for rounded or round frames use `border-radius`. Examples and export behavior are below.

Give a panel or picture frame a `clip-path:polygon(...)`. The points use the border box as their
reference. Percentage coordinates can describe triangles, hexagons, arrows and concave outlines.
Mix percentages and px with `calc()` to keep a fixed distance from an edge.

```css
:root { --cut: 12px; }
.hexagon {
  clip-path: polygon(25% 0, 75% 0, 100% 50%, 75% 100%, 25% 100%, 0 50%);
}
.chamfer {
  clip-path: polygon(0 0, calc(100% - var(--cut)) 0, 100% var(--cut), 100% 100%, 0 100%);
}
```

```html
<img class="chamfer" src="/_blob/<id>" alt="The office" style="width:640px;height:400px;object-fit:cover">
```

The chamfer cuts the upper-right corner by 12px along each edge at any frame size. The same rule
can clip a panel or its contents on a `<div>`. Percentages move with the box; px distances stay
fixed when the box is resized in Slides. A `style` attribute takes no `var()`: in an inline deck,
write the polygon there with `12px` in place of the variable.

Only `polygon()` is read, with the border box as its reference (`border-box` may be written, no other
box). For a rounded or round frame use `border-radius`; `inset()`, `circle()` and `ellipse()` are
dropped. Draw any other outline in an `<svg>`.

Standalone HTML, PDF and PNG keep the CSS clip. Editable PowerPoint draws a plain filled panel as a
custom shape and a clipped `<img>` as a picture with an editable crop, cut to the polygon. A clipped
`<div>` that holds children (its text included), a polygon that crosses itself, and a clip together
with a border, a shadow, a filter or rounded corners become one picture, listed in the export notes.
Resizing an exported custom shape in PowerPoint scales its outline with it.

## On the page

The Insert menu's **Image or video…** and dropping a file onto a slide both upload the file and place
it, pictures and clips (mp4, webm, mov) alike; **Video link…** takes a hosted video's link and writes
its id. You do not need to place every picture yourself.
