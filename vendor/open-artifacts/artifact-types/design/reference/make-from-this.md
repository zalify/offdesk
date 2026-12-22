# Making something from this canvas

Read this FIRST when asked for a deck, an animation, a document, a page in another tool, or another width of a
page made from artboards on this canvas. Read it too before you answer a person who asks how to get the
design into Canva or Figma, for the whole design as files, or for a page at another screen width or a screenshot of
it (What the person exports, at the end).

## A deck, an animation or a doc made from artboards

Read `project/canvas.json` and the artboards it is to be made from: the ones named or selected (`open-artifacts
context <root>`), else all on the page in view, in reading order (rows top to bottom, each left to right;
`boards` gives each one's `x`, `y`). An artboard is one part: its `title` (or file name) names it, its copy is the
content, its look is the brief. Make the thing in its own type, never a picture of the canvas: one slide or section
per artboard unless the content asks otherwise, the text retyped as text, the images uploaded into the new artifact
(`open-artifacts upload` there, from this canvas's `_blobs/`); an installed design system goes along, installed in
the new artifact the same way from its source folder. Leave the artboards as they are: never move, resize or edit
one for this.

Then hand it over on the canvas: add one entry to `notes` in `project/canvas.json`, under a key not already there,
`"deck1":{"kind":"link","x":0,"y":680,"href":"<the new artifact's link>","linkKind":"slides"}`: `href` is the
new artifact's link verbatim (its page's url, or its folder path when it has none). Write no `title`: the card looks
the name up. Set `linkKind` to the new artifact's type (slides, motion, doc or design) when it is one of those; otherwise omit it. It draws a card 640 × 112 px that opens the
artifact. Put it on bare canvas under what it
was made from: 120 px under that artboard, left edges level (made from a whole row: under the row's first
artboard). If something stands there or a row below leaves it no room, go down its column to the first bare
ground, 120 px under the last artboard there. Never right of the rightmost artboard: that is where the next
artboard goes. It covers nothing: no artboard, name strip, title or note. On a canvas with pages give it that
artboard's `page`. One card for each artifact; none for an artifact that already has one, none for one that has
nothing to do with this canvas. No link to give: no card; say in your reply where the new artifact is. Change only
the index (`revising.md`: read it again right before you write it, change only your key). The card comes with
the work: add it unprompted. The one exception is a person who asked you to keep the design or canvas as it is;
then leave the index alone, card included, and tell them you did.

## Another design tool

Open **Share › Export** in the global frame shell to choose the file format and artboards.

- For **Figma**, select an artboard and choose its **HTML** option for Figma's capture extension. Open the exported HTML in Chrome,
  choose **Capture design** in the Figma extension, then paste onto a Figma Design page. A loopback HTTP
  preview also works for capture. The import contains editable text and visual layers. Component logic and
  props stay in the source project. [Figma Chrome extension](https://help.figma.com/hc/en-us/articles/9067379354135-Figma-Chrome-extension)
- **Canva and other tools that import files**: **PDF** (or every artboard of the page) or **PNG** for a
  picture. Canva imports a PDF as pages it can edit, swapping fonts it lacks. Never hand an import tool the
  canvas's local url: it is on this machine only.
- An artboard's HTML (**HTML**, a .zip, or **single file**) is what to give a developer or another page.

## A page at another width

A fluid PAGE (`expand: "fill"`) shows at its board's `w`. To show it at another width too, keep one source:
add an artboard that imports it, such as `project/Home-phone.dc.html` with a fixed 390 px root holding
`<dc-import name="Home" hint-size="390px,1600px"></dc-import>`, its `$preview` and `boards` entry 390 wide and as
tall as the page runs at that width (taller beats clipped). Place it beside the original on the same row. Edits
to `Home.dc.html` show in both. Never copy the page's markup into a second file: the two drift apart.

## What the person exports

Point the person to the export menu. Downloads use shortened titles with unsupported file characters removed.
A page of PNGs comes in a ZIP. When two names would coincide, including on a case-insensitive disk, the later file
gets a number such as ` (2)` before its extension. This leaves the titles and project paths intact.

Asked to send it to apps like Canva: there is no Send to here; point the person to **Share → Export** in the global frame shell to
save a file they can import there. Give an app's import tool no other link, never the editor's local address.
Asked to bring it into Figma: in the shell's **Share → Export** tab, choose **HTML** and its Figma option for the selected
artboard or all artboards on the page. The person opens that file in Chrome and captures it with Figma's Chrome
extension (Capture page, or Select element for one artboard). The canvas and the Standalone web page draw artboards
in frames and come into Figma empty.
Asked for the whole design as files to open elsewhere: **Share → Export → HTML → Entire project (.zip)** saves the
project's files (`canvas.json` included, hidden dot-files never), its uploads under `assets/`, the runtime each folder
needs, an index and a README. A large project comes as several zips (`<name>-1-of-3.zip`, …) to unpack into one folder;
past 1 GB in all, files are left out, and the README of the last zip lists every file left out and why. The person
unzips and follows the README. A one-file HTML export inlines the stylesheets an artboard `@import`s and the files
their `url()`s name; an import it can't embed is named in a notice. A PNG, JPEG or PDF of a PAGE whose frame runs far
below its content says how much blank space the file ends with: shorten the frame (`h`) when asked to fix that.
Asked to see a page at another screen width, or for a full-page screenshot of it at one: the person opens the
artboard full window (the toolbar's Play button, then the artboard) in Fill, picks the width beside Fill/Fit (the
window's, or Phone 390, Tablet 768, 1024, 1280, 1440, 1920), and chooses **Share → Export → PNG** in the shell. The preview-width option at 1× or 2× saves the
whole page at that width, as tall as its content. Point them there; you take no screenshot.
