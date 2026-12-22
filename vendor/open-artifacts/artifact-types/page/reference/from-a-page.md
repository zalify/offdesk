# From an existing web page

Read this before you make a page from one that already exists: the person gives a URL (or a saved page) and asks you
to translate it, rebuild it, keep a copy of it, or change one part of it.

## Lift it, never redraw it

The original's markup, stylesheets, pictures, SVGs, fonts, video and scripts are the page. Do the one change the
person asked for (the words, for a translation) and bring everything else over as it is. A redraw is a defect, not a
style choice:

- a photo or screenshot replaced by a drawing in CSS or SVG, or by a placeholder;
- an icon, logo, chart or diagram retyped by hand instead of copied from the original's SVG or file;
- a new palette, font, type scale or layout in place of the original's stylesheets;
- a widget simulated from its screenshot, with other numbers, other steps or other timing;
- an animation re-timed or left out.

`design.md` does not apply here: the original's design is the design. Use it only for what you add yourself (the
source line, a fix for translated text that no longer fits).

## 1. Capture the page as it renders

Many pages are built by their own scripts (a framework, lazy pictures, a canvas), so the HTML the server sends is not
what people see. Use a real browser when you have one (your app's browser, a browser skill, Chrome DevTools):

1. Open the URL at a desktop width, decline any cookie banner, and wait until the network is quiet.
2. Scroll to the bottom in steps, then back to the top: lazy pictures and on-scroll widgets load only when seen.
3. Run the collector below in the page and save what it returns. Save `document.documentElement.outerHTML` as
   `source.html`. Keep both in your scratch folder, not in `<root>`: they are your material, not the page.
4. Take screenshots of the original, section by section, at one width: you compare against them at the end.

With no browser of your own, use the page type's `capture` action (below): it does these four steps in headless
Chrome on this computer, runs this same collector, and downloads the files. With neither (a site, or no Chrome
here), fetch the HTML and each file it names, and tell the person that what the page's scripts draw may be missing.

```js
(() => {
  const here = location.href.split('#')[0];
  const abs = (value, base = document.baseURI) => {
    if (!value || /^(data|blob|javascript|about):/i.test(value) || /^(#|%23)/i.test(value)) return null;
    try {
      const url = new URL(value, base).href;
      return url.split('#')[0] === here ? null : url;
    } catch {
      return null;
    }
  };
  const inPage = new Set();
  const cssOnly = new Set();
  const add = (set, value, base) => {
    const url = abs(value, base);
    if (url) set.add(url);
  };
  // A srcset's candidates: a URL runs to a space (commas inside it stay, as in w_400,h_300), then its descriptor.
  const candidates = (srcset) => {
    const out = [];
    let rest = srcset;
    while ((rest = rest.replace(/^[\s,]+/, ''))) {
      let url = rest.match(/^\S+/)[0];
      rest = rest.slice(url.length);
      let descriptor = '';
      if (url.endsWith(',')) {
        url = url.replace(/,+$/, '');
      } else {
        const end = rest.includes(',') ? rest.indexOf(',') : rest.length;
        descriptor = rest.slice(0, end).trim();
        rest = rest.slice(end);
      }
      out.push([url, descriptor]);
    }
    return out;
  };
  const largest = (srcset) => {
    let best = null;
    let size = -1;
    for (const [url, descriptor] of candidates(srcset)) {
      const n = parseFloat(descriptor) || 1;
      if (n > size) [best, size] = [url, n];
    }
    return best;
  };
  const query = 'img, picture source, video, audio, track, svg image, svg use, script[src], object, embed, iframe[src], '
    + 'link[rel~="stylesheet"], link[rel~="icon"], link[rel~="apple-touch-icon"]';
  for (const el of document.querySelectorAll(query)) {
    for (const name of ['src', 'href', 'xlink:href', 'poster', 'data', 'data-src']) add(inPage, el.getAttribute(name));
    for (const name of ['srcset', 'data-srcset']) add(inPage, largest(el.getAttribute(name) || ''));
    if (el.currentSrc) add(inPage, el.currentSrc);
  }
  const urls = (text) => [...text.matchAll(/url\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^'")\s]+))\s*\)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
  for (const el of document.querySelectorAll('[style]')) for (const url of urls(el.getAttribute('style'))) add(inPage, url);
  // A rule counts as shown when its selector, without states and pseudo-elements, matches an element of the page.
  const shown = (selector) => {
    try {
      const bare = selector.split(',').map((part) => part.replace(/::?[a-z-]+(\([^)]*\))?/gi, '').trim() || '*');
      return document.querySelector(bare.join(',')) !== null;
    } catch {
      return true;
    }
  };
  const families = new Set([...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/["']/g, '')));
  const keyframes = new Set();
  const hoverSelectors = new Set();
  let hoverRules = 0;
  let rootVars = 0;
  const sheets = [];
  const walk = (rules, base) => {
    for (const rule of rules) {
      if (rule instanceof CSSImportRule) {
        add(inPage, rule.href, base);
        if (rule.styleSheet) read(rule.styleSheet);
      } else if (rule instanceof CSSKeyframesRule) {
        if (rule.name) keyframes.add(rule.name);
      } else if (rule instanceof CSSFontFaceRule) {
        const family = rule.style.getPropertyValue('font-family').replace(/["']/g, '').trim();
        add(families.has(family) ? inPage : cssOnly, urls(rule.style.getPropertyValue('src'))[0], base);
      } else if (rule.selectorText !== undefined) {
        const active = shown(rule.selectorText);
        const set = active ? inPage : cssOnly;
        for (const url of urls(rule.style.cssText)) add(set, url, base);
        if (active && /:hover\b/i.test(rule.selectorText)) {
          hoverRules++;
          if (hoverSelectors.size < 20) hoverSelectors.add(rule.selectorText.replace(/\s+/g, ' ').trim().slice(0, 120));
        }
        if (active && /(?:^|[,\s])(?::root|html)(?:$|[,\s.:[#])/i.test(rule.selectorText)) {
          for (let i = 0; i < rule.style.length; i++) if (rule.style[i].startsWith('--')) rootVars++;
        }
        if (rule.cssRules) walk(rule.cssRules, base);
      } else if (rule.cssRules) {
        walk(rule.cssRules, base);
      }
    }
  };
  const read = (sheet) => {
    try {
      walk(sheet.cssRules, sheet.href || document.baseURI);
      sheets.push({ href: sheet.href, rules: sheet.cssRules.length });
    } catch {
      sheets.push({ href: sheet.href, unreadable: true });
    }
  };
  for (const sheet of document.styleSheets) read(sheet);
  const figures = [];
  const seenFig = [];
  for (const el of document.querySelectorAll('figure, [role="region"], canvas, video')) {
    if (figures.length >= 25) break;
    if (seenFig.some((p) => p.contains(el))) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 20 || r.height < 20) continue;
    seenFig.push(el);
    const label = (el.getAttribute('aria-label') || el.querySelector('figcaption, h1, h2, h3, h4')?.textContent || el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    figures.push({
      tag: el.localName,
      ...(el.id ? { id: el.id } : {}),
      y: Math.round(r.top + scrollY),
      h: Math.round(r.height),
      svgs: el.localName === 'svg' ? 1 : el.querySelectorAll('svg').length,
      canvases: el.localName === 'canvas' ? 1 : el.querySelectorAll('canvas').length,
      buttons: el.querySelectorAll('button, input, select, [role="tab"], [role="slider"]').length,
      ...(label ? { label } : {}),
    });
  }
  const activeAnimations = typeof document.getAnimations === 'function' ? document.getAnimations().length : 0;
  const fetched = new Set();
  for (const entry of performance.getEntriesByType('resource')) add(fetched, entry.name);
  const sorted = (set, ...not) => [...set].filter((url) => !not.some((other) => other.has(url))).sort();
  return JSON.stringify({
    url: here,
    title: document.title,
    lang: document.documentElement.lang,
    svgs: document.querySelectorAll('svg').length,
    canvases: document.querySelectorAll('canvas').length,
    sheets,
    inPage: sorted(inPage),
    cssOnly: sorted(cssOnly, inPage),
    fetched: sorted(fetched, inPage, cssOnly),
    motion: {
      keyframes: [...keyframes].sort().slice(0, 60),
      hoverRules,
      hoverSelectors: [...hoverSelectors],
      activeAnimations,
      rootVars,
      figures,
    },
  }, null, 1);
})();
```

- `inPage`: every file the page shows or runs: what its elements name (the largest picture of each `srcset`, a
  video's poster, a `<use>` sprite), the stylesheets and scripts it loads, what its matching CSS rules name, and the
  fonts of the families it uses. Bring all of it; section 3 decides which of its scripts the copy runs.
- `cssOnly`: files named only by rules that match nothing on this page, mostly rules of the site's other pages.
  Bring one only when this page can show it (a hover, the dark scheme, a narrow width).
- `fetched`: other requests the browser still lists (data the scripts load, the site's API and tracking calls). Some
  sites clear that list, so it may be short.
- `motion`: cues for animations and interactive regions: CSS `@keyframes` names (`keyframes`), `:hover` rule count and
  matching selectors (`hoverRules`, `hoverSelectors`), currently running Web Animations (`activeAnimations`), `:root`
  custom properties count (`rootVars`), and major `<figure>` / `[role="region"]` / `<canvas>` / `<video>` blocks with
  their vertical position, height, and counts of SVGs, canvases, and controls (`figures`).
- A stylesheet marked `unreadable` comes from another origin: download it and look for `url(…)` in it yourself,
  resolved against the stylesheet's own address.

### With `capture`

`Artifact {"action": "call", "url": "<url>", "name": "capture", "args": {"source": "https://…"}}` (`width`: 320 to
3840, default 1440; `index`: `true` to write `index.html` too; optional `html_file`, `collected_file`, and
`screens_dir` for browser handoff) mirrors the page into the artifact's folder:

- **Direct capture (`source` alone)**: headless Chrome opens `source`, scrolls through it, runs the collector, takes
  screenshots, and mirrors every file of `inPage`.
- **Browser handoff (`html_file`, optional `collected_file` and `screens_dir`)**: when a site blocks headless Chrome
  (HTTP 403 / anti-bot check) or requires a sign-in you already have in your own browser, save the rendered HTML
  (`source.html`, or Chrome's "Webpage, Complete" with its sibling `_files/` folder), optionally the JSON returned by
  running the collector above in that browser, and optionally a folder of per-screen PNG screenshots (`screens_dir`,
  with an optional `screens.json` offset array `[0, 900, …]` or `{width, height, offsets}`), then call `capture` with
  `{"source": "https://…", "html_file": "/path/to/source.html", "collected_file": "/path/to/collected.json",
  "screens_dir": "/path/to/screens"}` (or `html_file` alone). Chrome parses the saved HTML on `about:blank` without
  making any network request to the site; relative local files beside `html_file` are copied safely into `assets/`,
  remaining remote assets are downloaded via Node, browser screenshots are imported into `_agent/capture/screens/` so
  `snapshot {"compare_capture": true}` works identically, and stylesheets + HTML are rewritten the same way.
- Every file of `inPage` goes into `<root>/assets/`, by kind (`css/`, `js/`, `fonts/`, `img/`, `media/`, `files/`),
  under its own name. Each stylesheet's `url(…)` and `@import` point at the copies, relative to the stylesheet; a
  file a stylesheet names comes along only when this page shows it (it is in `inPage`, or the browser loaded it).
- The rendered page, with every `src`, `srcset`, `href`, `poster`, `data` and `url(…)` pointed at its copy, is
  `<root>/_agent/capture/source.html`. Its paths are relative to `<root>`, as `index.html`'s are. Its scripts are
  off (`type="text/plain"`, the original type kept in `data-captured-type`): turn on only the ones section 3 keeps.
  `<base>`, a `<meta>` CSP, `integrity` and hints that would load from the site are gone; a link to another page
  keeps the site's address. `index: true` writes it as `index.html` too; without it `index.html` is never touched.
- Screenshots of the original, one per screen from the top (at most 12, in direct capture), are in
  `_agent/capture/screens/`, with their scroll offsets recorded in `screens` (`[{ path, y, width, height }]`) inside
  `_agent/capture/capture.json`. `capture.json` also keeps the collector's `motion` summary, a `scripts` split into
  `app` (likely page/widget bundles) vs `third_party` (known analytics/tag/chat vendors), and every file written or left
  out. `_agent/` is never served, shared or exported: it is your material, not the page. A cookie banner the site
  showed is in them too: leave it out of `index.html`.
- The answer lists `written` (path, address, kind, bytes), `left_out` with a `reason` each (`css_only`,
  `embedded_page` for an iframe, `private_address`, `too_large`, `total_limit`, `file_limit`, `http_error`, `not_a_file` for an HTML or
  JSON answer where a file was named, `wrong_type`, `failed`, `timeout`, `not_saved`), `screenshots`, `scripts`,
  `motion`, and `counts`.
  Bring by hand what the page needs of `left_out` (a `css_only` picture it shows on hover, a video over 16 MB).
- Limits: 16 MB a file (the most a Cloudflare site takes), 100 MB and 400 files in all, about a minute in all
  (`html_file` up to 32 MB, `collected_file` up to 16 MB).
  Chrome starts with a fresh profile and the downloads carry no cookies: nothing of the person's sign-ins goes along,
  so a page behind a sign-in captures as its sign-in page (use `html_file` handoff instead). A page that answers an
  HTTP error is refused in direct mode. A page on
  the internet gets nothing from this computer or its local network (`private_address`).
- Capture again after the original changed: a file an earlier capture wrote, unchanged since, is written over; any
  other file at that name is kept, and the copy takes the name with a short hash added.
- It runs on the person's computer only, with Chrome, Chromium or Edge; a site refuses it with `unsupported`.

Then start `index.html` directly from `_agent/capture/source.html` and `assets/css/` — never write a fresh stylesheet
from scratch. Go on with section 2 (`capture` has done its first five points: check them against `left_out`) and
section 3.

## 2. Bring the files into the folder

- Download every picture, icon, SVG file, font, stylesheet, video, audio and data file the page shows into
  `<root>/assets/`, under its original file name (with a short folder for its host when two names clash). Download
  into a new, empty folder, and check that each file is what its name says: an HTML error page saved as `.png` is a
  broken picture.
- A `srcset` keeps one or two of its candidates, the largest among them, and `src` points at one of them.
- Each stylesheet becomes a file (`assets/css/…`) with its own `url(…)` pointing at the local copies, relative to the
  stylesheet's new place. Keep `@keyframes`, transitions, `@font-face`, media queries and custom properties as they
  are: the animations come over with them.
- Inline `<svg>` stays inline, copied character for character from `source.html`, with its `<defs>`, gradients and
  `<use>` sprites. A sprite file a `<use>` names keeps its `#fragment` after the local path.
- Point every reference in the page (`src`, `srcset`, `href`, `poster`, `url(…)` in a `style` attribute) at its local
  copy. When you finish, nothing the page shows loads from the original site: search the folder for its host name.
  What may stay is the link in the source line and a `url(…)` in a stylesheet rule this page never uses.
- Fonts the page served come over with their `@font-face`. When the new language needs glyphs the font lacks
  (Chinese, Japanese, Korean, Arabic, …), add fallbacks after the original family in each stack
  (`"Original Sans", "PingFang SC", "Noto Sans CJK SC", sans-serif`); never replace the original family.
- A file over 16 MB (a long video) works here, but a Cloudflare site refuses it: keep it, and say so when you hand the
  page over. `capture` leaves it out (`too_large`): download it yourself when the page needs it.
- Leave out the framework's data blobs (`__NEXT_DATA__`, `self.__next_f.push(…)`, hydration JSON), tracking pixels
  and hidden templates. Move a `<style>` block of more than a few KB into a file beside the page, so that whoever
  changes the page next can read `index.html`. Watch for `<style>` blocks placed inside `<body>` outside `<main>`
  (common in Next.js/RSC pages for chart or component theme tokens — `capture`'s `notes` warns when any exist): keep
  them (or extract them to a `.css` file beside `index.html`) when trimming site chrome around `<main>`.

## 3. Bring the scripts

Before writing widget or animation code, inspect `_agent/capture/capture.json`: `scripts.app` lists the site's own
bundles worth reading (skip `scripts.third_party`), and `motion` names the original's `keyframes`, `hoverSelectors`,
`activeAnimations`, and interactive `figures`.

What moves on the page comes from a few places. Carry each over as itself:

- **CSS animations and transitions** come with the stylesheets. Keep the classes and attributes that start them.
- **A script that runs on its own** (a plain script, or a bundle that needs nothing from the site's server): copy
  the file beside the page and load it the same way.
- **A framework app** (Next.js, Nuxt, React hydration chunks, scripts that call the site's API or check its domain)
  rarely starts from a folder. Do not try to make the whole app run. Keep the rendered markup from `source.html` as
  the static page, then wire each interactive part with a small script of your own that drives that same markup and
  its classes. Take its behaviour from the original's scripts, not from screenshots: download them, search them for
  the widget's labels, class names and `aria-label`s, and copy its constants and code (ranges, steps, durations,
  easing, data arrays, formulas, canvas drawing). On Next.js App Router pages, also inspect `self.__next_f.push(…)`
  payloads in `source.html` before stripping them — they often hold the widgets' exact data arrays, timelines and
  state labels. It then looks the same because its markup and CSS are the original's, and behaves the same because
  its numbers are.
- **On-scroll and on-load animations**: scrolling played them, so `source.html` holds their end state. For each one,
  find the class, attribute or style that starts it (compare with the HTML the server sent, or with a fresh load
  before scrolling), put the part back in its starting state, and have your script start it when the part comes into
  view, as the original does.
- **Leave out** what only the site needs: analytics and tracking, ads, cookie banners, sign-in, chat widgets, A/B
  tests, service workers, the site's own search.

A canvas or WebGL scene keeps its drawing code. Put a picture in its place only when that code cannot run, and say
so.

## 4. Change only what was asked

For a translation:

- Translate the words in place: headings, paragraphs, lists, table cells, captions, buttons and labels, `alt`,
  `title`, `aria-label` and `placeholder`, SVG `<text>`, strings the scripts write into the page or draw on a
  canvas, the `<title>` and the description. Set `<html lang>` to the new language.
- Keep the elements, their classes and their order. Leave code, commands, product names and numbers as they are,
  unless the person's style says otherwise.
- Words inside pictures stay as they are. Say which pictures carry untranslated text; put a translated caption
  beside one only when the person asks.
- Translated text runs longer or shorter: fix only where it breaks (a clipped button, an overflowing label), with the
  smallest rule.

For a rebuild or a copy, the same without the translation. For any other change, change that and nothing else.

Keep the original's content, from its title to its end. The site's own navigation, footer, newsletter forms and
share buttons stay out unless the person asks for the whole page.

## 5. Name the source

Put one line at the top or bottom of the page: what it is (a translation, a copy), the original's title as a link to
its URL, and its author and date when the original shows them. The words, pictures, fonts and code still belong to
their owners: the copy stays marked as one, and never passes for the original site (no claim to be it, no sign-in,
no form of the site's own).

## 6. Compare it with the original

Compare the copy section by section against the original at the same width — never stop at the first screen alone:

- **Screen-by-screen diff against the capture**: call `snapshot` with `{"compare_capture": true}`. It uses the viewport
  width, height, and scroll offsets from `_agent/capture/capture.json` and returns `pairs` (`[{ screen, y, original,
  current }]`) so you can inspect original and copy screen by screen. Without a capture manifest (or with screenshots
  from your own browser), call `snapshot` with `{"screens": true}` (up to 12 screens, spaced evenly from top to bottom
  when a page is longer) or open `view_url` in your browser.
- **Scroll, hover, and click checks**: jump to any section with `{"scroll": 1600}` or `{"scroll": "#demo"}`, test hover
  reveals with `{"hovers": [".card"]}` (real mouse moves), and exercise tabs, carousels, or controls with `{"clicks":
  […]}`.
- **Verify animations actually move**: on any animated section, call `snapshot` with `{"scroll": "#hero", "after_ms":
  1200}` (and optional `wait_ms`). It takes two pictures separated by `after_ms` and reports `motion: { after_ms,
  changed }` so you can confirm motion rather than guessing from code.
- **Check `problems`**: whenever `_agent/capture/capture.json` exists, `snapshot` also flags carry-over defects — files
  still requested from the original site (ignoring intentionally `left_out` embeds) and captured `assets/css/`
  stylesheets your page never loaded.

Confirm all four before handing over:

- every picture of the original is here and loads, none redrawn and none missing;
- every SVG, chart and diagram is the original's own;
- every interactive part, hover state and animation is here and actually works/moves like the original;
- nothing loads from the original site.

Then tell the person in a line or two what came over and what did not (words inside pictures, a part that needed
the site's server, a file too big for a Cloudflare site).
