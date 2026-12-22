# What people can do in the Slides editor

Point viewers to built-in editor controls instead of recreating them in slide markup. Mention control names in English as written here (their screen may localize them). Shortcuts below use Mac keys (`⌘` = Ctrl and `⌥` = Alt on Windows/Linux). Read-only viewers cannot edit the deck.

## Navigation, views, and guides

- **View menu**: switch between **One slide** and **Grid** (`⇧⌘0`), toggle **Slide thumbnails**, **Speaker notes**, and **Rulers**.
- **Slide lines**: when the thumbnail rail is hidden (a narrow window, or **Slide thumbnails** off), a short line per slide at the stage's left edge stands in for it; resting the pointer there (or focusing it and pressing Enter) opens a card of thumbnails to pick, drag, or right-click.
- **Rulers and guides**: with **Rulers** turned on, drag from either ruler (or use **Guides** in the **Properties** tab) to place deck-wide snap guides; drag a guide back to remove it. **Zero point** toggles ruler origin between top-left and center.
- **Grid view**: groups thumbnails under their sections so viewers can drag slides or sections, multi-select, create or rename sections, and jump back into editing by double-clicking any card.
- **Zoom**: pinching over the floating tools zooms the current slide or the Canvas view without resizing the tools.
- **Find and replace** (`⌘F`): searches slide copy, tables, charts, and speaker notes. Press `⌘/` to open the shortcut reference.
- **Speaker notes**: supports bold, italic, bulleted lists, and numbered lists in the notes pane toolbar.

## Slides and canvas setup

- **Add slide** inserts starter layouts (Title, Bullets, Table, Quote, and more).
- A slide's context menu includes **Duplicate**, **Cut**, **Copy**, **Paste**, **Move to beginning**, **Move to end**, **Delete**, **Set as thumbnail**, **Copy link to slide**, and **Skip slide** (which keeps the slide in the file while hiding it from Present and deck exports).
- With nothing selected, the **Properties** tab controls **Slide size** (Widescreen 16:9, Standard 4:3, Portrait 9:16, Square, A4, Letter, or custom aspect up to 3:1—changing size does not reflow existing slides), **Transition** (Fade, Push, Magic move, plus 12 directional/iris styles), **Advance** (manual or timed auto-advance in seconds), **Loop**, **Guides**, and **Background**.

## Editing objects, charts, diagrams, animations, and layers

- **Bottom toolbar**: insert **Text**, **Media** (Image, Video, Embed a video link, or linked Artifact), **Table**, and **Shapes** (including lines and curved connectors), or expand **Ask agent** to send a scoped request directly from the selection.
- **Direct manipulation**: move, multi-select resize (with **Lock ratio**), rotate, align (including single-element **Align to slide**), group (`⌘G`), and lock (`⇧⌘L`). Double-click text, shapes, or chart titles/labels to edit directly.
- **Formatting and context actions**: the floating format bar and **Properties** tab edit fonts (up to 32 families per deck), font size (up to 1000 px), vertical alignment, highlight and clear formatting (**More formatting**), colors/tokens from installed design systems, borders, shadows, flips, **Contact shadow**, **Reflection**, cropping, video/audio **Trim** and **Hide icon**, connector **Dot**/**Diamond** heads, **Unmerge cells**, **Paste to replace** (`⇧⌘R`), **Copy properties**/**Paste properties**, and **Update on other slides** for repeated footers or templates.
- **Charts and diagrams**: native charts expose **Chart type**, **Edit data** (spreadsheet grid with TSV paste and row/column swap), series colors, secondary axis, labels, gridlines, and data table toggles in **Properties**. Structured diagrams (`data-diagram`) expose **Diagram type** (9 layouts) and **Edit steps** (add, remove, indent, outdent, reorder).
- **Right panel tabs**: switch between **Properties**, **Theme** (design system look, palette, sync status), **Animate** (add, time, reorder, preview, and remove per-element animations), and **Layers** (inspect layer tree, hover-highlight, reorder, lock, or delete elements).

## Presenting, importing, exporting, and history

- **Present** (`⌘Return`): starts from the current slide or from the beginning, in **Full screen**, **This window**, or **New window**, with optional **Speaker notes** window. Use an arrow key, Space or a click to advance. Press `B` or `W` for a blank screen and `Esc` to exit. Press `S` to pause or resume slide timers, repeating animations and live code frames. If a slide has **Loop** on, the show returns to its first slide after the last.
- **Import PowerPoint or PDF** works on an empty deck. A PowerPoint import can retain editable charts and text, reusable layouts, links, builds and notes. A PDF becomes slide images. **Import the rest** resumes from the same file. **Details** on the **Import summary** identifies pages worth reviewing.
- Editable PowerPoint keeps supported entrances and exits, including steps that start automatically. Offline HTML keeps transition styles and timing. Code frames become still pictures on export.
- **Exports**: the **Download** menu beside **Present** (and the Shell's **Share › Export** tab, alongside invite links) exports **PDF** (optional speaker notes and slide range), **PowerPoint (.pptx)** (either editable using current or basic fonts, or rasterized picture slides—preserving native charts, math, merged cells, transitions, and rich notes), standalone **HTML** (with slide range and interactive playback), and current-slide **PNG**. PowerPoint is for editing, HTML for offline playback, PDF for fixed pages, PNG for one image. Check conversion details for fonts and effects. Copy links from the live deck for the latest edits.
- **Another app** (Canva and the like): there is no Send to. The person exports PDF, HTML or PowerPoint (.pptx) from **Share → Export** (the **Download** menu in an editor opened on its own) and imports the file there.
- **Collaboration and history**: when another viewer joins a shared deck, click their avatar beside **Download** to **Follow** them or choose **Follow me**; pin comments (`⌥⌘M`) in the top bar; open **History** in the top bar to browse or restore saved versions.
- **Best handled by the agent**: creating new charts from scratch, adding merged table cells or UnicodeMath formulas, authoring code frames (`project/scene.js`), building complex custom diagrams, applying a new deck-wide visual direction, or installing a design system.
