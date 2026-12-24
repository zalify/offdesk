# HTML file previews

The file browser can show an `.html` file of a machine as a web page: open the
file, then **Preview**. The page is drawn on your device, so it scrolls and
zooms like any page, and its scripts run.

Available in the desktop app and the Android app. iOS and a plain browser show
the file's source only.

## How it works

- The page gets a WebView of its own: a separate window on the desktop, a
  full-screen dialog on Android (✕ closes it, ↻ reloads, Back goes back).
- It is served at the file's absolute path. Relative links (`react.js`) and
  absolute ones written for the machine itself (`file:///Users/me/app/a.css`)
  both resolve: `file://` URLs in HTML, CSS, scripts and SVG are rewritten to
  plain absolute paths.
- Each file the page asks for is read from the machine through the app's
  existing connection (LAN, public Hub or the encrypted managed route), like a
  download. Nothing new is exposed on the Hub. Up to 20 MB per file.
- Links to other sites open in your browser. Scripts, styles and fonts from
  other sites (a CDN) load as usual, straight from the device.
- Reload to see changes; nothing is cached.

## What the page can read

Only files inside the git checkout that holds the previewed file (or the
file's own folder, outside a checkout), and never hidden files or folders
such as `.env` or `.git/`. Anything else gets a 403.

The page cannot call the app: the preview WebView has no access to Offdesk's
commands. It is never put inside the app's own WebView, because on Android
every frame there can reach them.

Treat a preview like opening the file in a browser on the machine: its scripts
run and can make network requests, so only preview files you trust.

## Artifacts and canvases

Pages pushed by an agent, canvas boards and HTML blocks in a doc are drawn inside the
app's page, through one component: `ArtifactFrame` (`packages/app/components`). Don't
write an `<iframe>` for them yourself; `odk-ui-architecture.test.ts` checks this.

- The frame is sandboxed without `allow-same-origin`, so the page can't read the app's
  page, its storage or the key Tauri asks for with every command.
- On Android every frame gets Tauri's bridge and its key, so `ArtifactFrame` turns scripts
  off there, for all pages. One that has scripts can look unfinished, so it comes with
  **Open full preview** (`RunArtifactButton`): the preview WebView described above, where
  scripts run and the app is out of reach. The page can read nothing but itself there.
- A paired iOS app only loads its own origin, and WebKit asks about frames too: `srcdoc`
  and remote frames are cancelled and stay white. There the frame loads the bundled
  `artifact-frame.html`, and the HTML is posted into it. That page has the app's address,
  so the invoke key alone keeps an artifact from calling commands: never add
  `allow-same-origin` to it.

## Open Artifacts editors in the paired iOS app

Slides, sheets, whiteboards and the other editors are framed from the Hub's address. A
paired iOS app can't do that (see above), so it serves them itself:

- The page asks the shell (`oa_frame_open`), then frames
  `offdesk-oa://<artifact>/oa/<type>/<id>/`. `oa_frame.rs` answers each request by reading
  `/oa/…` or `/oa-assets/…` from the Hub over the encrypted connection, and nothing else of
  the Hub. Uploads and live changes (`/ws/open-artifacts/{id}/events`) use that connection too.
- Every artifact is an origin of its own, apart from the app's, so an editor keeps its
  storage and its nested frames and still can't read the app's page.
- Tauri counts a custom scheme as a local page, so the invoke key alone keeps a page there
  from calling commands. Never give that frame `allow-top-navigation`: as the app's own
  window it would get the key.
- Built editor files (`assets/`, named by their content) are kept in the app's cache, by Hub.

It needs an app and a Hub that both have this; otherwise the page says which one to update.
