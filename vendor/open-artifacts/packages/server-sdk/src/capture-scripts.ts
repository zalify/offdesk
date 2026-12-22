/**
 * The scripts the page type's `capture` action runs in the page it mirrors (capture.ts). Strings, not functions: they
 * run in the page, untouched by a bundler.
 */

/**
 * The collector of `artifact-types/page/reference/from-a-page.md`, character for character (a test
 * checks it): an agent with a browser of its own runs the same lines. It answers a JSON string: the page's address,
 * title and language, its stylesheets, and three lists of absolute addresses, `inPage` (what the page shows or runs),
 * `cssOnly` (named only by rules that match nothing here) and `fetched` (other requests).
 */
export const COLLECTOR = String.raw`(() => {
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
})();`;

/** Where the page held its rendered document for {@link REWRITE}: a name no page uses. */
const HELD = '__openArtifactsCaptureHeld';

/**
 * Read after the collector: what the capture needs besides its lists (where the page ended up, its status and type,
 * the frames and scripts it names, its height), and the rendered document, held in the page for {@link REWRITE}.
 */
export const HOLD = `(() => {
  const nav = performance.getEntriesByType('navigation')[0];
  window.${HELD} = {
    html: document.documentElement.outerHTML,
    doctype: document.doctype ? new XMLSerializer().serializeToString(document.doctype) : '',
    base: document.baseURI,
  };
  const bodyStyleEls = document.body ? [...document.body.querySelectorAll('style')] : [];
  return JSON.stringify({
    url: location.href.split('#')[0],
    base: document.baseURI,
    agent: navigator.userAgent,
    contentType: document.contentType,
    status: nav && typeof nav.responseStatus === 'number' ? nav.responseStatus : 0,
    frames: [...document.querySelectorAll('iframe[src], frame[src]')].map((el) => el.src).filter(Boolean),
    scripts: [...document.querySelectorAll('script[src]')].map((el) => el.src).filter(Boolean),
    height: Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0),
    bodyStyles: { count: bodyStyleEls.length, bytes: bodyStyleEls.reduce((n, el) => n + (el.textContent || '').length, 0) },
  });
})()`;

/**
 * Loads a saved HTML document (from a real browser or "Save Page As") into {@link HELD} inside an inert `about:blank`
 * page using `DOMParser` (nothing runs or fetches), and extracts the page's metadata, asset references (`inPage`,
 * `frames`, `scripts`, `sheets`, relative `localRefs`), and inline `@keyframes`. Used by offline/handoff capture.
 */
export const HOLD_SAVED = `((rawHtml, baseUrl) => {
  const doctypeMatch = /^\\s*(<!doctype\\s+[^>]+>)/i.exec(rawHtml);
  const doctype = doctypeMatch ? doctypeMatch[1] : '<!DOCTYPE html>';
  const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
  const baseEl = doc.querySelector('base[href]');
  let effectiveBase = baseUrl;
  if (baseEl) {
    try { effectiveBase = new URL(baseEl.getAttribute('href') || '', baseUrl).href; } catch {}
  }
  window.${HELD} = {
    html: doc.documentElement.outerHTML,
    doctype,
    base: effectiveBase,
  };
  const here = baseUrl.split('#')[0];
  const localRefs = {};
  const inPage = new Set();
  const frames = [];
  const scripts = [];
  const sheets = [];
  const isRelativeRef = (v) => {
    const s = (v || '').trim();
    if (!s || s.startsWith('#') || s.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(s)) return false;
    return !s.startsWith('/');
  };
  const abs = (value) => {
    const v = (value || '').trim();
    if (!v || /^(data|blob|javascript|about|mailto|tel):/i.test(v) || /^(#|%23)/i.test(v)) return null;
    try {
      const url = new URL(v, effectiveBase).href;
      const clean = url.split('#')[0];
      if (clean === here) return null;
      if (isRelativeRef(v) && !Object.prototype.hasOwnProperty.call(localRefs, clean)) localRefs[clean] = v.split('#')[0].split('?')[0];
      return url;
    } catch {
      return null;
    }
  };
  const add = (value) => { const u = abs(value); if (u) inPage.add(u); return u; };
  const candidates = (srcset) => {
    const out = [];
    let rest = srcset;
    while ((rest = rest.replace(/^[\\s,]+/, ''))) {
      let url = rest.match(/^\\S+/)[0];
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
  const query = 'img, picture source, video, audio, track, svg image, svg use, script[src], object, embed, iframe[src], frame[src], '
    + 'link[rel~="stylesheet"], link[rel~="icon"], link[rel~="apple-touch-icon"]';
  for (const el of doc.querySelectorAll(query)) {
    for (const name of ['src', 'href', 'xlink:href', 'poster', 'data', 'data-src']) {
      const u = add(el.getAttribute(name));
      if (!u) continue;
      if (el.localName === 'iframe' || el.localName === 'frame') frames.push(u);
      else if (el.localName === 'script' && name === 'src') scripts.push(u);
      else if (el.localName === 'link' && name === 'href' && /\\bstylesheet\\b/i.test(el.getAttribute('rel') || '')) sheets.push({ href: u });
    }
    for (const name of ['srcset', 'data-srcset']) add(largest(el.getAttribute(name) || ''));
  }
  const urls = (text) => [...text.matchAll(/url\\(\\s*(?:"((?:\\\\.|[^"\\\\])*)"|'((?:\\\\.|[^'\\\\])*)'|([^'")\\s]+))\\s*\\)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
  for (const el of doc.querySelectorAll('[style]')) for (const u of urls(el.getAttribute('style') || '')) add(u);
  const keyframes = new Set();
  for (const el of doc.querySelectorAll('style')) {
    const css = el.textContent || '';
    for (const u of urls(css)) add(u);
    for (const m of css.matchAll(/@import\\s+(?:url\\(\\s*(?:"((?:\\\\.|[^"\\\\])*)"|'((?:\\\\.|[^'\\\\])*)'|([^'")\\s]+))\\s*\\)|"((?:\\\\.|[^"\\\\])*)"|'((?:\\\\.|[^'\\\\])*)')/g)) add(m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5]);
    for (const m of css.matchAll(/@keyframes\\s+([A-Za-z0-9_-]+)/gi)) keyframes.add(m[1]);
  }
  const bodyStyleEls = doc.body ? [...doc.body.querySelectorAll('style')] : [];
  return JSON.stringify({
    url: here,
    base: effectiveBase,
    agent: navigator.userAgent,
    title: doc.title || '',
    lang: doc.documentElement.getAttribute('lang') || '',
    svgs: doc.querySelectorAll('svg').length,
    canvases: doc.querySelectorAll('canvas').length,
    sheets,
    inPage: [...inPage].sort(),
    frames,
    scripts,
    localRefs,
    keyframes: [...keyframes].sort().slice(0, 60),
    bodyStyles: { count: bodyStyleEls.length, bytes: bodyStyleEls.reduce((n, el) => n + (el.textContent || '').length, 0) },
  });
})`;

/**
 * Called with the map of each saved file's address (no `#fragment`) to its path in the artifact's folder: the held
 * document, parsed apart from the page (nothing in it loads or runs), with every `src`, `srcset`, `href`, `poster`,
 * `data` and CSS `url(…)` pointed at the local copy, or at the original's absolute address when there is none; scripts
 * turned off (`type="text/plain"`, the original type kept in `data-captured-type`); `<base>`, a `<meta>` CSP, `integrity`
 * and hints that would load from the original site taken out; the charset set to UTF-8. Answers `{html, left}`, `left`
 * being the addresses the page still loads from the original site.
 */
export const REWRITE = `((map) => {
  const held = window.${HELD};
  const doc = new DOMParser().parseFromString(held.html, 'text/html');
  const base = held.base;
  const left = new Set();
  const resolve = (value) => {
    const v = (value || '').trim();
    if (!v || v.startsWith('#') || /^(data|blob|javascript|about|mailto|tel):/i.test(v)) return null;
    let url;
    try { url = new URL(v, base); } catch { return null; }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const hash = url.hash;
    url.hash = '';
    const local = Object.prototype.hasOwnProperty.call(map, url.href) ? map[url.href] : null;
    return { abs: url.href + hash, local: local === null ? null : local + hash };
  };
  /** The local copy, else the original's absolute address (a relative one would point into the copy's folder). */
  const point = (value, load = true) => {
    const r = resolve(value);
    if (!r) return value;
    if (r.local) return r.local;
    if (load) left.add(r.abs);
    return r.abs;
  };
  // Single quotes, so a style attribute stays readable (double ones come out as &quot;).
  const quoted = (value) => (value.includes("'") ? '"' + value + '"' : "'" + value + "'");
  const css = (text) => text
    .replace(/url\\(\\s*(?:"((?:\\\\.|[^"\\\\])*)"|'((?:\\\\.|[^'\\\\])*)'|([^'")\\s]+))\\s*\\)/g, (m, d, s, u) => {
      const value = d ?? s ?? u;
      return !value || /^\\s*(data:|#|%23)/i.test(value) ? m : 'url(' + quoted(point(value)) + ')';
    })
    .replace(/@import\\s+(?:"((?:\\\\.|[^"\\\\])*)"|'((?:\\\\.|[^'\\\\])*)')/g, (m, d, s) => '@import "' + point(d ?? s) + '"');
  const candidates = (srcset) => {
    const out = [];
    let rest = srcset;
    while ((rest = rest.replace(/^[\\s,]+/, ''))) {
      let url = rest.match(/^\\S+/)[0];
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
  for (const el of doc.querySelectorAll('img, source, video, audio, track, input[type="image" i], svg image, svg use, object, embed, iframe, frame, script[src]')) {
    for (const name of ['src', 'poster', 'data', 'data-src', 'href', 'xlink:href']) {
      const value = el.getAttribute(name);
      if (value !== null && value.trim()) el.setAttribute(name, point(value, !/^i?frame$/.test(el.localName)));
    }
    let best = null;
    let size = -1;
    for (const name of ['srcset', 'data-srcset']) {
      const value = el.getAttribute(name);
      if (value === null) continue;
      const kept = [];
      for (const [url, descriptor] of candidates(value)) {
        const r = resolve(url);
        if (!r || !r.local) continue;
        kept.push(descriptor ? r.local + ' ' + descriptor : r.local);
        const n = parseFloat(descriptor) || 1;
        if (n > size) [best, size] = [r.local, n];
      }
      if (kept.length) el.setAttribute(name, kept.join(', '));
      else {
        for (const [url] of candidates(value)) {
          const r = resolve(url);
          if (r) left.add(r.abs);
        }
        el.removeAttribute(name);
      }
    }
    // An image whose own src was not saved shows the srcset's largest saved copy.
    if (best && el.localName === 'img') {
      const src = el.getAttribute('src');
      if (!src || /^https?:/i.test(src)) {
        if (src) left.delete(src);
        el.setAttribute('src', best);
      }
    }
  }
  const hints = ['preload', 'modulepreload', 'prefetch', 'preconnect', 'dns-prefetch', 'prerender', 'manifest'];
  const shown = ['stylesheet', 'icon', 'shortcut', 'apple-touch-icon', 'apple-touch-icon-precomposed', 'mask-icon'];
  for (const el of doc.querySelectorAll('link[href]')) {
    const rel = (el.getAttribute('rel') || '').toLowerCase().split(/\\s+/);
    el.removeAttribute('integrity');
    const r = resolve(el.getAttribute('href'));
    if (!r) continue;
    if (r.local) {
      el.setAttribute('href', r.local);
      el.removeAttribute('imagesrcset');
    } else if (rel.some((x) => shown.includes(x))) {
      el.setAttribute('href', r.abs);
      left.add(r.abs);
    } else if (rel.some((x) => hints.includes(x))) {
      el.remove();
    } else {
      el.setAttribute('href', r.abs);
    }
  }
  for (const el of doc.querySelectorAll('a[href], area[href]')) el.setAttribute('href', point(el.getAttribute('href'), false));
  for (const el of doc.querySelectorAll('[style]')) el.setAttribute('style', css(el.getAttribute('style')));
  for (const el of doc.querySelectorAll('style')) el.textContent = css(el.textContent);
  const js = /^(module|.*(java|ecma|j|live)script.*)$/i;
  for (const el of doc.querySelectorAll('script')) {
    el.removeAttribute('integrity');
    const type = (el.getAttribute('type') || '').trim();
    if (type && !js.test(type)) continue;
    el.setAttribute('data-captured-type', type);
    el.setAttribute('type', 'text/plain');
  }
  for (const el of doc.querySelectorAll('base')) el.remove();
  for (const el of doc.querySelectorAll('meta[http-equiv]')) {
    const name = (el.getAttribute('http-equiv') || '').toLowerCase();
    if (name === 'content-security-policy') el.remove();
    else if (name === 'content-type') el.setAttribute('content', 'text/html; charset=utf-8');
  }
  const charset = doc.querySelector('meta[charset]');
  if (charset) charset.setAttribute('charset', 'utf-8');
  else if (!doc.querySelector('meta[http-equiv="content-type" i]')) {
    const meta = doc.createElement('meta');
    meta.setAttribute('charset', 'utf-8');
    doc.head.prepend(meta);
  }
  return JSON.stringify({ html: (held.doctype ? held.doctype + '\\n' : '') + doc.documentElement.outerHTML, left: [...left] });
})`;
