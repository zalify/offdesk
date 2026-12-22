# Live artifacts on a slide

A slide can display another local or hosted Open Artifacts item live inside a pinned frame so viewers can interact with it during a presentation. Check `embeds` in the viewer context (`reference/view-state.md`) and list candidate artifacts with `Artifact {action: "list", scope: "all"}` before embedding.

```html
<section id="metrics">
<div data-live data-artifact="LINK" style="padding:128px;inset:0;position:absolute">
<h2><a href="LINK">Revenue dashboard</a></h2>
<p>Regional breakdown and quarterly pace</p>
</div>
</section>
```

## Layout and fallback cover

- The embedded artifact fills the pinned container: `inset:0` covers the full slide, or use explicit `left`/`top`/`width`/`height` to pair it beside slide copy.
- When embedding a motion artifact, reserve roughly 175 px of height for playback chrome in frames narrower than 1024 px, or 90 px in wider frames.
- Elements pinned after the `<div data-artifact>` layer above it.
- Keep the child elements inside the `<div>` as a readable fallback cover using block or flex flow (avoid CSS grid, pinned children, or `::before` inside the cover). That cover renders wherever a live frame is unavailable—such as PDF/PPTX/PNG downloads, slides that also hold an `<x-embed>`, or pop-out presenter windows.
- Anyone who can open the deck can read the fallback cover text, and it remains as written until edited.
- Use the canonical `open-artifacts://artifact/...` address for `LINK`. Bare `data-live` opens a read-only preview, the same as `data-live="read"`. The editor can store that explicit mode when saving. Use `data-live="edit"` only for an editable frame in an editor that allows it. Presentations always open previews read-only.
- Use `data-call` for an optional short, plain-text frame label. To change the target, update `data-artifact` and the link in the cover.

## Showing charts from a Data dashboard

When a deck presents live metrics and the user already has a matching Data artifact:

1. **Discover safely.** Run `Artifact {action: "list", type: "data"}`. Inspect a dashboard only when the user named or linked it, or when it is their own artifact clearly matching the deck's topic. Never modify the dashboard or run state-changing queries; skip sample/placeholder datasets.
2. **Pin cleanly.** Reference a specific chart card using `LINK#<id>` where `<id>` comes from an existing `data-embeddable` section or single-chart card (never invent an ID). Give a chart its own slide below a short title—for example `box-sizing:border-box;width:1664px;height:660px;left:128px;top:300px` (a single KPI card fits well around `560×420`).
3. **Keep prose honest.** Live charts update independently of slide text. Date any summary numbers written next to a chart and source them directly from the dashboard's data files; otherwise state only the metric name in the title.
4. **Inform the viewer.** State which dashboard supplied each embedded chart, note that pop-out presenter windows display the static cover, and mention that anyone with access to the deck can read any numbers written in slide copy. Draw a native `<x-chart>` instead whenever the viewer wants a static or self-contained chart.
