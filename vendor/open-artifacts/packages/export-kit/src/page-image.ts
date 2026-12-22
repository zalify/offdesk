/**
 * A rendered document as pictures: {@link pageImage} draws a document's
 * viewport (an artboard, a page of a long document), and {@link captureHtml}
 * rewrites an element as standalone HTML with its computed styles inlined,
 * which is what the browser is asked to paint through a `<foreignObject>`.
 *
 * The browser paints the computed HTML, which keeps what only it can draw:
 * shadows, filters, blending, masks, `::before`. Where the canvas cannot be
 * read back afterwards, and for a slice of a long page, dom-to-svg rebuilds
 * the page as SVG shapes instead. Every picture carries the web fonts its
 * document uses, inlined (`embeddedFontCss`): a picture is drawn apart from
 * the page and cannot load them itself.
 *
 * Needs a DOM. Shared by the Design editor (artboards) and the Data editor
 * (the dashboard's PDF).
 */

import { canvasArea, SAFE_CANVAS_AREA } from './canvas-area.ts';
import { BLANK_GIF, elementSvg, foreignObjectSvg, loadSvgImage, maxCaptureScale, SVG_NS, type CaptureLimits } from './capture.ts';
import { embeddedFontCss, type EmbeddedFonts } from './font-embed.ts';
import { cssUrls } from './fonts.ts';
import { INHERITED, makeTagRules, saysInherited, type ProbeResult } from './inherited-styles.ts';
import { blobToDataUrl } from './pictures.ts';

const PNG_SCALE = 2;
/** How large a capture may be: 12000 px a side, 120 megapixels. */
export const CAPTURE_LIMITS: CaptureLimits = { maxSide: 12000, maxPixels: 120_000_000 };

/** Rounding a capture's sides up adds at most a row and a column of pixels. */
const canvasPixels = canvasArea(CAPTURE_LIMITS.maxPixels, SAFE_CANVAS_AREA - (CAPTURE_LIMITS.maxSide + 1));

/** {@link CAPTURE_LIMITS} with the canvas area this browser is drawing at now (lowered after a canvas it would not make). */
export function captureLimits(): CaptureLimits {
  return { maxSide: CAPTURE_LIMITS.maxSide, maxPixels: canvasPixels.limit };
}

/** Web fonts inlined into one picture unless the caller sets its own limit, characters of `data:` URL. */
const FONT_BYTES = 64 * 1024 * 1024;

/** The web fonts a document's pictures carry; none when they cannot be read (the picture is still drawn, in fallback fonts). */
export const documentFonts = (doc: Document, maxBytes = FONT_BYTES): Promise<EmbeddedFonts> => embeddedFontCss(doc, { maxBytes }).catch(() => ({ css: '', skipped: [] }));

/* ----------------------------------- SVG ---------------------------------- */

/** Removes what the copy should not carry: scripts, handlers, debug data, external links. */
export function cleanSvg(root: Element): void {
  for (const node of [root, ...root.querySelectorAll('*')]) {
    if (/^(script|foreignObject)$/i.test(node.localName)) {
      node.remove();
      continue;
    }
    for (const attr of [...node.attributes]) {
      const name = attr.name.toLowerCase();
      const href = name === 'href' || name === 'xlink:href';
      if (name.startsWith('on') || name.startsWith('data-') || name === 'class' || (href && !(attr.value.startsWith('#') || (node.localName === 'image' && attr.value.startsWith('data:image/'))))) node.removeAttribute(attr.name);
    }
  }
  // Links become plain groups.
  for (const link of [...root.querySelectorAll('a')]) {
    const group = root.ownerDocument.createElementNS(SVG_NS, 'g');
    for (const attr of [...link.attributes]) group.setAttribute(attr.name, attr.value);
    group.append(...link.childNodes);
    link.replaceWith(group);
  }
  // Empty groups and styles (stacking layers with nothing in the captured area).
  for (const node of [...root.querySelectorAll('g, style')].reverse()) {
    if (!node.childNodes.length && !node.id) node.remove();
  }
  root.removeAttribute('aria-owns');
}

/** Figma's Chrome capture reads paint from the definition, losing the
 * currentColor inherited through a use. Specialise simple geometry symbols
 * per instance, keeping the original for other uses and referenced IDs. */
function portableSymbolPaints(source: Element, copy: SVGElement): void {
  const originals = source.querySelectorAll('use');
  for (const [i, use] of [...copy.querySelectorAll('use')].entries()) {
    const href = use.getAttribute('href') ?? use.getAttribute('xlink:href');
    if (!href?.startsWith('#')) continue;
    const symbol = copy.querySelector<SVGSymbolElement>('symbol#' + CSS.escape(href.slice(1)));
    if (!symbol || symbol.querySelector('[id], use') || !/currentcolor/i.test(symbol.outerHTML)) continue;
    const instance = symbol.cloneNode(true) as SVGSymbolElement;
    instance.id = 'export-symbol-' + crypto.getRandomValues(new Uint32Array(4)).join('-');
    const paint = source.ownerDocument.defaultView!.getComputedStyle(originals[i]!).color;
    for (const shape of [instance, ...instance.querySelectorAll<SVGElement>('*')]) {
      let color = paint;
      for (let ancestor: SVGElement | null = shape; ancestor; ancestor = ancestor.parentElement as SVGElement | null) {
        const own = ancestor.style.color || ancestor.getAttribute('color');
        if (own && !/^(currentcolor|inherit|unset)$/i.test(own)) { color = own; break; }
      }
      for (const name of ['fill', 'stroke']) {
        if ((shape.style.getPropertyValue(name) || shape.getAttribute(name))?.toLowerCase() === 'currentcolor') {
          shape.style.setProperty(name, color);
          shape.setAttribute(name, color);
        }
      }
    }
    symbol.after(instance);
    use.setAttribute('href', '#' + instance.id);
  }
}

/* ----------------------------------- PNG ---------------------------------- */

export interface RasterOptions {
  scale?: number;
  type?: 'image/png' | 'image/jpeg';
  /** A background drawing can wait for input after the SVG loads, before painting its pixels. */
  yieldToInput?: () => Promise<void>;
  /** Painted under the drawing (JPEG has no transparency). */
  background?: string;
  /** Only rows `[from, to)` (CSS px) keep the drawing; the rest is painted over with `background`. */
  keep?: { from: number; to: number };
  /**
   * Lets the picture come out smaller than `scale` asks when the browser
   * will not make a canvas that large: it is drawn again on a smaller one,
   * and this is called with the scale it was drawn at.
   */
  onSmaller?: (scale: number) => void;
}

/** One drawing of `image` on a canvas; `blob` is null when the browser gave back an empty canvas. */
async function drawOnCanvas(image: HTMLImageElement, width: number, height: number, scale: number, { type = 'image/png', background, keep }: RasterOptions): Promise<{ blob: Blob | null; pixels: number }> {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const pixels = canvas.width * canvas.height;
  const context = canvas.getContext('2d');
  if (!context) return { blob: null, pixels };
  if (background) {
    context.fillStyle = background;
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  if (keep) {
    context.fillStyle = background ?? '#ffffff';
    const k = canvas.height / height;
    const from = Math.max(0, Math.round(keep.from * k));
    const to = Math.min(canvas.height, Math.round(keep.to * k));
    if (from > 0) context.fillRect(0, 0, canvas.width, from);
    if (to < canvas.height) context.fillRect(0, to, canvas.width, canvas.height - to);
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.92));
  if (blob) canvasPixels.drawn(pixels);
  return { blob, pixels };
}

/**
 * An SVG drawing as a picture at `scale` (2 by default), within the capture
 * limits. With `onSmaller`, a canvas the browser will not make lowers the
 * area captures use, and the picture is drawn once more under it.
 */
export async function rasterize(svg: string, width: number, height: number, options: RasterOptions = {}): Promise<Blob> {
  const asked = options.scale ?? PNG_SCALE;
  const scaleNow = (): number => Math.min(asked, maxCaptureScale(width, height, captureLimits()));
  const fullScale = Math.min(asked, maxCaptureScale(width, height, CAPTURE_LIMITS));
  const image = await loadSvgImage(svg, { error: 'The drawing could not be rendered.', decoding: 'sync' });
  if (options.yieldToInput) await options.yieldToInput();
  let scale = scaleNow();
  let drawn = await drawOnCanvas(image, width, height, scale, options);
  if (!drawn.blob && options.onSmaller && canvasPixels.lowerFor(drawn.pixels)) {
    scale = scaleNow();
    drawn = await drawOnCanvas(image, width, height, scale, options);
    if (!drawn.blob) canvasPixels.reset();
  }
  if (!drawn.blob) throw new Error('The image is empty.');
  if (scale < fullScale) options.onSmaller?.(scale);
  return drawn.blob;
}

/** dom-to-svg cannot paint CSS masks or SVG use shadow trees. */
export function needsBrowserPaint(element: Element): boolean {
  const selector = 'svg use, [style*="mask"]';
  return element.matches(selector) || !!element.querySelector(selector) || [...element.ownerDocument.styleSheets].some(sheet => {
    try { return [...sheet.cssRules].some(rule => /mask(?:-image)?\s*:/.test(rule.cssText)); } catch { return false; }
  });
}

/**
 * False once this browser refused to read a canvas a `<foreignObject>` was
 * drawn on (Safari): browser paint is then tried only where nothing else
 * can draw the page.
 */
let paintReadable = true;

/**
 * Paint the computed HTML, with embedded images and the fonts of `fontCss`, so shadows, masks and ::before survive.
 * `margin` (px) is room left around the element on every side, for what it draws outside its box (an outline).
 */
export async function browserDrawing(element: Element, width: number, height: number, top = 0, fontCss = '', html?: string, margin = 0): Promise<string> {
  const holder = document.createElement('div');
  holder.innerHTML = html ?? (await captureHtml(element, 'raster'));
  const root = holder.firstElementChild as HTMLElement | SVGElement | null;
  if (root && element !== element.ownerDocument.body) {
    Object.assign(root.style, { position: 'relative', inset: 'auto', margin: '0' });
  }
  holder.style.marginTop = `-${top}px`;
  if (margin > 0) holder.style.padding = `${margin}px`;
  // Laid out at the device pixels the element was measured at, so its text is as wide in the drawing.
  const zoom = element.ownerDocument.defaultView?.devicePixelRatio ?? 1;
  return foreignObjectSvg(new XMLSerializer().serializeToString(holder), fontCss, { width: width + margin * 2, height: height + margin * 2, zoom });
}

/**
 * A frame's page as an image: its viewport (`width` × `height` CSS pixels
 * from the top left) drawn at `scale`, on white.
 *
 * The browser paints it (the page's computed HTML through a
 * `<foreignObject>`), which keeps what only it can draw: shadows, filters,
 * blending, masks. Where the canvas cannot be read back afterwards, and for
 * a `slice` of a long page, dom-to-svg rebuilds the page as SVG shapes
 * instead. Both carry the page's web fonts; call this once they loaded.
 */
export async function pageImage(
  doc: Document,
  width: number,
  height: number,
  options: {
    scale: number;
    type?: 'image/png' | 'image/jpeg';
    /** Top of the captured area, CSS px from the document's top (the frame is never scrolled). */
    top?: number;
    /** Paper under the drawing (default white). */
    background?: string;
    /** Rows of the image that keep the drawing; the rest shows `background` (a PDF page's break margins). */
    keep?: { from: number; to: number };
    /**
     * One of many images of the same long page (a PDF's paper pages).
     * Browser paint lays the whole page out again for each one, pictures
     * and all, so a slice is rebuilt by dom-to-svg (which only visits what
     * the slice shows) unless the page has something only the browser draws.
     */
    slice?: boolean;
    /** Most web font data to inline, characters of `data:` URL (default 64 MB). */
    fontBytes?: number;
    /** Let input run between stages and short batches of style reads for a background preview. */
    yieldToInput?: () => Promise<void>;
    /** A preview can reference the same picture many times while embedding its bytes only once. */
    previewImages?: { image: (src: string) => string; css: () => Promise<string> };
    /** Called with the font families left out: over `fontBytes`, or their files could not be read. */
    onSkippedFonts?: (families: string[]) => void;
    /**
     * Shared by the images of one unchanging document (the pages of a PDF): the document's standalone HTML is made
     * for the first image and kept here for the next ones, instead of reading every computed style again.
     */
    reuse?: { html?: string };
    /** Lets the image come out smaller than `scale` where the browser cannot draw it that large (see {@link RasterOptions}). */
    onSmaller?: (scale: number) => void;
  },
): Promise<Blob> {
  const rasterOptions = { ...options, background: options.background ?? '#ffffff' };
  const fonts = await documentFonts(doc, options.fontBytes);
  if (options.yieldToInput) await options.yieldToInput();
  if (fonts.skipped.length) options.onSkippedFonts?.(fonts.skipped);
  if (needsBrowserPaint(doc.body) || (paintReadable && !options.slice)) {
    try {
      const html = options.reuse?.html ?? (await captureHtml(doc.body, 'raster', undefined, options.yieldToInput, options.previewImages?.image));
      if (options.reuse) options.reuse.html = html;
      const css = options.previewImages ? fonts.css + await options.previewImages.css() : fonts.css;
      if (options.yieldToInput) await options.yieldToInput();
      const svg = await browserDrawing(doc.body, width, height, options.top ?? 0, css, html);
      if (options.yieldToInput) await options.yieldToInput();
      return await rasterize(svg, width, height, rasterOptions);
    } catch (error) {
      if (options.yieldToInput && error instanceof DOMException && error.name === 'AbortError') throw error;
      // Some browsers disallow reading a foreignObject canvas; a drawing that will not load is rebuilt as shapes too.
      if (error instanceof DOMException && error.name === 'SecurityError') paintReadable = false;
    }
  }
  if (options.yieldToInput) await options.yieldToInput();
  const svgDoc = await elementSvg(doc.documentElement, { x: 0, y: options.top ?? 0, width, height }, { fontCss: fonts.css });
  const root = svgDoc.documentElement;
  cleanSvg(root);
  root.setAttribute('width', String(width));
  root.setAttribute('height', String(height));
  for (const node of [...root.childNodes]) if (node.nodeType === Node.COMMENT_NODE) node.remove();
  return rasterize(new XMLSerializer().serializeToString(svgDoc), width, height, rasterOptions);
}

/* ---------------------------------- HTML ---------------------------------- */

/** Shorthand-free duplicates (logical properties mirror physical ones). */
const SKIPPED = /^(inline-size|block-size|min-inline-size|min-block-size|max-inline-size|max-block-size|margin-(block|inline)|padding-(block|inline)|border-(block|inline)|inset-(block|inline)|border-(start|end)-|overflow-(block|inline)|contain-intrinsic|-webkit-(?!text-fill|text-stroke|font-smoothing)|transition|animation|will-change|view-transition|anchor|position-(try|anchor|visibility)|user-select|pointer-events|cursor|perspective-origin|transform-origin)/;

/**
 * What a stylesheet says about a shape or a label inside an `<svg>`, written on its copy (which has no stylesheet):
 * the paints, and the type a `<text>` is set in (a label a class makes smaller would be drawn at its parent's size,
 * wider than the room the chart left for it).
 */
const SVG_STYLED = [
  'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'fill-rule', 'fill-opacity',
  'stroke-opacity', 'opacity', 'color', 'stop-color', 'stop-opacity', 'font-family', 'font-size', 'font-weight',
  'font-style', 'font-stretch', 'font-variant-numeric', 'letter-spacing', 'word-spacing', 'text-anchor',
  'dominant-baseline', 'visibility',
];

const KEPT_ATTRIBUTES = new Set(['alt', 'title', 'width', 'height', 'colspan', 'rowspan', 'dir', 'lang', 'start', 'reversed', 'value', 'span']);
const DROPPED_TAGS = new Set(['script', 'style', 'link', 'meta', 'template', 'noscript', 'iframe', 'object', 'embed', 'audio', 'source', 'track']);

let defaultsFrame: HTMLIFrameElement | null = null;
const defaultsCache = new Map<string, Map<string, string>>();

/** The blank frame tags are measured in, made once. */
function blankFrame(): HTMLIFrameElement {
  if (!defaultsFrame) {
    defaultsFrame = document.createElement('iframe');
    defaultsFrame.setAttribute('aria-hidden', 'true');
    defaultsFrame.style.cssText = 'position:fixed;left:-10000px;top:0;width:100px;height:100px;visibility:hidden;border:0';
    document.body.append(defaultsFrame);
  }
  return defaultsFrame;
}

/**
 * A bare element for a tag as the copy has it: `a:link` is a link (an `a` with an `href`, which the browser's
 * stylesheet colours and underlines), any other key the tag itself.
 */
function bareElement(doc: Document, key: string): Element {
  if (key !== 'a:link') return doc.createElement(key);
  const link = doc.createElement('a');
  link.setAttribute('href', '#');
  return link;
}

/** Browser-default computed styles of a tag (see {@link bareElement}), from a blank frame. */
function defaultsOf(tag: string): Map<string, string> {
  const cached = defaultsCache.get(tag);
  if (cached) return cached;
  const frame = blankFrame();
  const doc = frame.contentDocument!;
  const probe = bareElement(doc, tag);
  doc.body.append(probe);
  const style = frame.contentWindow!.getComputedStyle(probe);
  const map = new Map<string, string>();
  for (const name of style) map.set(name, style.getPropertyValue(name));
  probe.remove();
  defaultsCache.set(tag, map);
  return map;
}

/** The inherited values of one computed style. */
function inheritedOf(style: CSSStyleDeclaration): Map<string, string> {
  const map = new Map<string, string>();
  for (const name of INHERITED) map.set(name, style.getPropertyValue(name));
  return map;
}

/**
 * The inherited properties the browser's own stylesheet sets on a tag in a parent of a tag (`inherited-styles.ts`):
 * measured in the blank frame, in a parent whose inherited properties are set to probe values.
 */
const tagRules = makeTagRules((parentTag, tag, css): ProbeResult => {
  const frame = blankFrame();
  const doc = frame.contentDocument!;
  const view = frame.contentWindow!;
  const parent = bareElement(doc, parentTag);
  parent.setAttribute('style', css);
  const child = bareElement(doc, tag);
  parent.append(child);
  doc.body.append(parent);
  try {
    return { parent: inheritedOf(view.getComputedStyle(parent)), child: inheritedOf(view.getComputedStyle(child)) };
  } finally {
    parent.remove();
  }
});

const escapeText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (text: string) => escapeText(text).replace(/"/g, '&quot;');

/** A style value the copy can carry. */
const portable = (value: string) => !/var\(|env\(|attr\(/.test(value) && !/url\((?!\s*["']?data:image\/)/.test(value);

/** Fetches an image as a data URL (so the copy does not point at this server). */
export async function imageDataUrl(url: string): Promise<string | null> {
  if (url.startsWith('data:')) return url;
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const blob = await response.blob();
    if (!blob.type.startsWith('image/')) return null;
    return await blobToDataUrl(blob).catch(() => null);
  } catch {
    return null;
  }
}

export type CaptureHtmlMode = 'clipboard' | 'raster' | 'figma';

const IMAGE_TOKEN = /\u0000img:(\d+)\u0000/g;
/** Leave time for input and rendering in a frame while making a background preview. */
const PREVIEW_SLICE_MS = 6;

/**
 * The element as standalone HTML with inline computed styles (trimmed
 * against browser defaults). Image sources come back as tokens, with the
 * list of sources they stand for. Use short indices even for large data URLs.
 */
function* standalone(element: Element, mode: CaptureHtmlMode, background = false, cssImages = false): Generator<undefined, { html: string; images: string[] }> {
  let deadline = background ? performance.now() + PREVIEW_SLICE_MS : Infinity;
  const keepPosition = mode !== 'clipboard';
  const view = element.ownerDocument.defaultView!;
  const images = new Map<string, number>();
  const imageToken = (src: string) => {
    if (!images.has(src)) images.set(src, images.size);
    return `\u0000img:${images.get(src)}\u0000`;
  };

  /**
   * The declarations the copy of `node` (a `tag` in a `parentTag` in the copy) needs to compute as `node` does. An
   * inherited value is left out where the copy inherits it anyway: equal to the parent's, and not set on the tag by
   * the browser's own stylesheet (`inherited-styles.ts`).
   */
  const styleOf = (node: Element, tag: string, parent: CSSStyleDeclaration | null, parentTag: string, root: boolean, pseudo?: string): string => {
    const computed = view.getComputedStyle(node, pseudo);
    const defaults = defaultsOf(tag);
    const setByBrowser = parent ? tagRules(parentTag, tag) : null;
    const out: string[] = [];
    for (const name of computed) {
      if (name.startsWith('--') || SKIPPED.test(name)) continue;
      let value = computed.getPropertyValue(name);
      if (!value) continue;
      if (keepPosition && value.includes('url(')) {
        for (const { match, url } of cssUrls(value)) {
          if (url.startsWith('#')) continue;
          if (cssImages && url.startsWith('data:image/')) {
            value = value.replace(match, () => imageToken(url));
            continue;
          }
          if (url.startsWith('data:')) continue;
          const resolved = new URL(url, node.baseURI);
          if (resolved.origin === location.origin || resolved.protocol === 'blob:') {
            const token = imageToken(resolved.href);
            value = value.replace(match, () => cssImages ? token : `url('${token}')`);
          }
        }
      }
      if (!portable(value.replace(IMAGE_TOKEN, 'data:image/embedded'))) continue;
      // A drawn side's width is always said: a side that is `solid` but 0 px wide (a reset's `border: 0 solid`)
      // computes to the default's 0 px, and left unsaid the copy would draw it `medium` wide.
      const drawnSide = /^(border-(?:top|right|bottom|left)|outline)-width$/.exec(name);
      const drawnWidth = drawnSide !== null && computed.getPropertyValue(`${drawnSide[1]}-style`) !== 'none';
      if (INHERITED.has(name) && parent) {
        if (!saysInherited(name, value, parent.getPropertyValue(name), setByBrowser!)) continue;
      } else if (!drawnWidth && defaults.get(name) === value) continue;
      if (root && !keepPosition && /^(margin-|top$|left$|right$|bottom$|transform$|rotate$|scale$|translate$)/.test(name)) continue;
      // A side or outline that is not drawn needs no color or width.
      const side = /^(border-(?:top|right|bottom|left)|outline)-(?:color|width)$/.exec(name);
      if (side && computed.getPropertyValue(`${side[1]}-style`) === 'none') continue;
      out.push(`${name}: ${value}`);
    }
    if (root && !keepPosition) {
      if (computed.position === 'static' || computed.position === 'absolute' || computed.position === 'fixed') out.push('position: relative');
      out.push('margin: 0');
    }
    // Keep the rendered size of replaced and sized boxes.
    return out.filter((decl) => !(root && decl === 'position: static')).join('; ');
  };

  /** `parentTag`: the tag of the element's parent in the copy. */
  function* walk(node: Node, parent: CSSStyleDeclaration | null, parentTag: string, root: boolean): Generator<undefined, string> {
    if (background && performance.now() >= deadline) {
      yield;
      deadline = performance.now() + PREVIEW_SLICE_MS;
    }
    if (node.nodeType === Node.TEXT_NODE) return escapeText(node.textContent ?? '');
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const el = node as Element;
    const computed = view.getComputedStyle(el);
    if (computed.display === 'none') return '';
    if (el.namespaceURI === SVG_NS) {
      const copy = el.cloneNode(true) as SVGElement;
      // A symbol is styled in the shadow tree of each <use>. Keep inherited
      // paints as currentColor so the same definition can serve different colours.
      const originals = [el, ...el.querySelectorAll('*')];
      const twins = [copy, ...copy.querySelectorAll<SVGElement>('*')];
      for (const [i, original] of originals.entries()) {
        const source = original as SVGElement;
        const styles = view.getComputedStyle(source);
        const inherited = source.parentElement && view.getComputedStyle(source.parentElement);
        for (const name of SVG_STYLED) {
          let value = styles.getPropertyValue(name);
          if (!value || (name !== 'opacity' && inherited?.getPropertyValue(name) === value)) continue;
          if ((name === 'fill' || name === 'stroke') && value === styles.color) {
            const color = source.style.getPropertyValue('color'), priority = source.style.getPropertyPriority('color');
            const probe = value === 'rgb(1, 2, 3)' ? 'rgb(3, 2, 1)' : 'rgb(1, 2, 3)';
            try {
              source.style.setProperty('color', probe, 'important');
              if (styles.getPropertyValue(name) === probe) value = 'currentColor';
            } finally {
              if (color) source.style.setProperty('color', color, priority);
              else source.style.removeProperty('color');
            }
          }
          twins[i]!.style.setProperty(name, value);
        }
      }
      if (mode === 'figma') portableSymbolPaints(el, copy);
      cleanSvg(copy);
      if (el.localName === 'svg') {
        copy.setAttribute('xmlns', SVG_NS);
        if (!root || keepPosition) copy.setAttribute('style', styleOf(el, 'svg', parent, parentTag, false));
      }
      return new XMLSerializer().serializeToString(copy).replace(/ xmlns="http:\/\/www\.w3\.org\/1999\/xhtml"/g, '');
    }
    let tag = keepPosition && el.localName === 'body' ? 'div' : el.localName;
    /** The tag as its defaults are looked up: a kept link is `a:link` (see {@link bareElement}). */
    let key: string = tag;
    if (DROPPED_TAGS.has(tag)) return '';
    if (computed.display === 'contents') {
      let html = '';
      for (const child of [...el.childNodes]) html += yield* walk(child, parent, parentTag, root);
      return html;
    }
    const pseudo = (name: string): string => {
      if (!keepPosition) return '';
      const css = view.getComputedStyle(el, name);
      const content = css.content;
      if (!content || content === 'none' || content === 'normal' || css.display === 'none') return '';
      const text = /^["'].*["']$/.test(content) ? content.slice(1, -1) : '';
      return `<span aria-hidden="true" style="${escapeAttr(styleOf(el, 'span', computed, key, false, name))}">${escapeText(text)}</span>`;
    };
    let inner: string | null = null;
    let attrs = keepPosition && el.id ? ` id="${escapeAttr(el.id)}"` : '';
    let picture = '';
    switch (tag) {
      case 'input': {
        const input = el as HTMLInputElement;
        if (input.type === 'checkbox' || input.type === 'radio') {
          tag = 'span';
          inner = input.checked ? '☑' : '☐';
        } else {
          tag = 'span';
          inner = escapeText(input.value || input.placeholder);
        }
        break;
      }
      case 'textarea':
        tag = 'div';
        inner = escapeText((el as HTMLTextAreaElement).value || (el as HTMLTextAreaElement).placeholder);
        break;
      case 'select':
        tag = 'span';
        inner = escapeText((el as HTMLSelectElement).selectedOptions[0]?.text ?? '');
        break;
      case 'canvas':
        tag = 'img';
        try {
          attrs += ` src="${(el as HTMLCanvasElement).toDataURL('image/png')}"`;
        } catch {
          // Tainted canvas: an empty box of the same size.
          tag = 'div';
        }
        break;
      case 'video':
        tag = 'div';
        inner = '';
        break;
      case 'img': {
        const src = (el as HTMLImageElement).currentSrc || (el as HTMLImageElement).src;
        if (src && cssImages) picture = `;content:${imageToken(src)}`;
        else if (src) attrs += ` src="${imageToken(src)}"`;
        break;
      }
      case 'a': {
        const href = el.getAttribute('href') ?? '';
        if (/^(https?:|mailto:|#)/i.test(href)) {
          attrs += ` href="${escapeAttr(href)}"`;
          key = 'a:link';
        }
        break;
      }
    }
    for (const attr of el.attributes) if (KEPT_ATTRIBUTES.has(attr.name) && !(tag !== el.localName && attr.name === 'value')) attrs += ` ${attr.name}="${escapeAttr(attr.value)}"`;
    // The language picks the fonts of Han text (and so how wide it is): the copy's root says the one it had from
    // an element above it (`<html lang>`), which the copy leaves behind.
    if (root && !el.hasAttribute('lang')) {
      const lang = el.parentElement?.closest('[lang]')?.getAttribute('lang');
      if (lang) attrs += ` lang="${escapeAttr(lang)}"`;
    }
    const style = styleOf(el, el.localName === tag ? key : 'div', parent, parentTag, root) + picture;
    if (style) attrs += ` style="${escapeAttr(style)}"`;
    if (tag === 'img' || tag === 'br' || tag === 'hr' || tag === 'wbr') return `<${tag}${attrs}>`;
    if (inner === null) {
      inner = pseudo('::before');
      for (const child of [...el.childNodes]) inner += yield* walk(child, computed, key, false);
      inner += pseudo('::after');
    }
    return `<${tag}${attrs}>${inner}</${tag}>`;
  }

  // The root inherits from its real parent, so its own inherited values are kept unless default.
  return { html: yield* walk(element, null, 'div', true), images: [...images.keys()] };
}

/** The element as standalone HTML, images by URL (for a synchronous clipboard write). */
export function standaloneHtml(element: Element): string {
  const { html, images } = standalone(element, 'clipboard').next().value!;
  return html.replace(IMAGE_TOKEN, (_m, index: string) => escapeAttr(images[Number(index)]!));
}

/** Standalone HTML with embedded pictures. Supply onMissing to blank unreadable images instead of retaining their addresses. */
export async function captureHtml(
  element: Element,
  mode: CaptureHtmlMode = 'clipboard',
  onMissing?: (count: number) => void,
  yieldToInput?: () => Promise<void>,
  previewImage?: (src: string) => string,
): Promise<string> {
  const traversal = standalone(element, mode, Boolean(yieldToInput), Boolean(previewImage));
  let step = traversal.next();
  while (!step.done) {
    await yieldToInput?.();
    step = traversal.next();
  }
  const { html, images } = step.value;
  if (previewImage) {
    const references = images.map(previewImage);
    return html.replace(IMAGE_TOKEN, (_m, index: string) => escapeAttr(references[Number(index)]!));
  }
  const urls = await Promise.all(images.map(src => imageDataUrl(src)));
  let missing = 0;
  const output = html.replace(IMAGE_TOKEN, (_m, index: string) => {
    const data = urls[Number(index)];
    if (!data && onMissing) {
      missing++;
      return BLANK_GIF;
    }
    return escapeAttr(data ?? images[Number(index)]!);
  });
  if (missing) onMissing?.(missing);
  return output;
}
