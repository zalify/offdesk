# Saving a film

The initial format choices are MP4 and GIF, covering the complete timeline. The range selector, MOV, HTML
and source ZIP in this guide each depend on the options available in the open film.

Use Export in the editor, or open its export panel from a host that offers it. The page warns
about a rough cut. Pick the intended version and aspect ratio first. For an additional shape,
follow `reference/ratios.md`. Reuse the film unless the person asked for a separate one.

## Movie and GIF

When the range selector is visible, choose the whole timeline or one scene. The latter starts at
zero in the file. Cuts, trims, playing speed and the sound mix apply. Where there are captions,
choose words on the picture or off. MP4 also offers a separate selectable track in compatible
players. **Save subtitles** downloads a ZIP containing an SRT file for the selection.

| Output | Choose it for | Watch for |
| --- | --- | --- |
| MP4 | A playable movie with music, speech and audible clips. Choose 720p or 1080p, quality and full, half or quarter frame rate. | Available heights depend on encoding support. The ordinary download budgets 48 MiB. A transparent stage comes out black. |
| MOV | Lossless QuickTime Animation frames with alpha and PCM sound for editing over another picture. | Select a transparent background in the film first. This file can be very large. Keep enough disk space for temporary frames and the output. |
| GIF | A short silent loop, standard or small. | A transparent stage comes out black. Keep it under 50 MiB. |

Where supported, select a file destination first to stream an MP4 to disk. The page offers this
by default from one minute. On capable devices this also offers 2160p. A selectable subtitle track
uses a regular download. If the browser or host cannot write the destination, use the available
download option and check the result. A host download accepts up to 512 MiB. A larger file goes
through the browser.

Keep the page open while encoding. Check any warnings about a missing font, an unavailable
original, a silent clip, a lost voice or a repeated frame. A successful save alone says nothing
about those issues. Reconnect a device file before saving a full-quality movie.

## Editable and offline formats

- Standalone HTML inlines the active film, player, assets and available transcript for offline
  playback. The transcript can be expanded on the page.
- Source ZIP carries `cut.js`, `film.json`, `modules/`, `assets/`, the readme, and the material
  available for reuse. This can include licensed fonts, `index.html`, `transcript.txt` and
  `score.mid`. MIDI represents playable notes and drums. Keep the rendered movie to hear the mix,
  speech, ambience, sound effects and recorded clips.
- Both use the full version. Each file has a 64 MiB budget, which includes the player and inlined
  content. The ZIP may omit the page or fonts it cannot include. Read the export report.
- Resolve local videos in **Local videos** first. Only the smaller copies approved for sharing
  can go into these formats. A missing copy stops the export. An excluded soundtrack is removed
  from the video in the portable file. With no permission for copies, export a movie instead.

To return to editing from a source ZIP, use `open-artifacts import <file.zip> [--folder <dir>]`
from the installed application, or its Import command. This creates a new film. The importer
also accepts a package with `film/meta.json` and `film/script.js`. It validates titles, module
names, text encoding and media, then restores the cut, modules and assets. Player, MIDI,
transcript, fonts and readme can be made again. Check any notes about other files. A shared
excerpt remains limited to its saved range. Importing it grants no access to the original.
Run `check` and, for an older scene format, follow the upgrade instructions in `reference/cli.md`.

## Rendering from an owner page

For integrations with a browser, a film page opened at `#render` reads an immutable snapshot.
Use `#render?version=<id>` for another version. This is an owner operation. The normal editor and
the stills command are separate.

1. Poll `window.__filmRender.state()` until `ready` or `failed`. Use `durationMs` for the film clock.
2. Start once with `window.__filmRender.start({height:720,fps:24,maxBytes:32*1024*1024})`.
   Supply integers. Height is 144 through 1080, fps is 1 through 60 and the byte limit is
   1 through 64 MiB. A range requires both `fromMs` and `toMs`. It starts inside the film,
   at most an hour in, and runs up to 60 seconds. The last range can extend beyond the end.
   Optional `filmMaxBytes` sets the budget for the full film when estimating a range's bitrate.
3. Poll for `done` or `failed`. `progress` counts updates. `done` and `total` count frames.
   Call `abort()` on the same object to stop an active render. Use a fresh page for another job.
4. On success inspect `held`, `failedScenes`, `clipsBlank`, `fontsAbsent`, `voiceLost`,
   `clipSoundLost` and `missing`. Read the MP4 as base64 using `await window.__filmRender.read(offset, length)`.
   Decode each chunk separately. Use byte offsets and lengths up to 1 MiB until `bytes` is reached.
   The render page can read approved copies of local media. It cannot reconnect a device.
