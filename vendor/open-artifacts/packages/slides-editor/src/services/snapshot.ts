/**
 * Thumbnail snapshots: one slide drawn as a small WebP (or JPEG) image, for
 * the thumbnails that are not live (services/live.ts).
 *
 * The slide is rendered with the regular {@link SlideView} in `thumb` mode
 * into a hidden host on this page (a few hosts are reused, one slide at a
 * time each), waited for (pictures, fonts, text fitting), then its markup is
 * copied with pictures and the deck's fonts inlined as `data:` URLs and drawn
 * through an SVG `<foreignObject>` onto a canvas at thumbnail size. Pictures
 * are inlined downscaled, since a thumbnail never needs more.
 *
 * This is the export capture (services/capture.ts) cut down for speed: no
 * fallback renderer (a slide whose picture fails stays live-or-placeholder),
 * a small output, and caches that outlive one capture.
 */

import { uiText } from '../i18n/locale.ts';
import { createElement, createRef } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import {
  blobToDataUrl,
  blockUnicodeRange,
  canvasBlob,
  cssUrls,
  drawScaled,
  edgeScale,
  fontFaceBlocks,
  foreignObjectSvg,
  inlinedCopy,
  loadSvgImage,
  parseUnicodeRange,
  picturesReady,
  rangeCovers,
} from '@openartifactsai/export-kit';
import { isFontHref, nodeAt, parsePathKey, SLIDE_HEIGHT, SLIDE_WIDTH, type DeckFace, type Slide } from '@openartifactsai/slides-core';
import { SlideView, type RenderOptions } from '../render/SlideView.tsx';
import { installSlideStyles, slideStylesheet } from '../render/css.ts';
import { embedStillsReady } from '../render/embed-still.ts';
import { fitElement } from '../render/fit.ts';
import { recoveringFont } from '../render/recover-fonts.ts';
import { fontFaceRule, fontsReady, localFonts, syncDeckFonts } from '../render/fonts.ts';
import { PAGE_RESET } from './capture.ts';
import { snapshotSize } from './live-plan.ts';

/** How long a picture may take to load, ms. */
const IMAGE_TIMEOUT = 5_000;
/** How long web fonts may take to load, ms. */
const FONT_TIMEOUT = 4_000;
/** Longest side of a picture inlined into a snapshot, px. */
const MAX_PICTURE_SIDE = 1024;
/** Pictures (and font files) kept inlined between captures. */
const CACHE_ENTRIES = 160;
/** Inlined font data per snapshot, bytes of `data:` URL. */
const MAX_FONT_BYTES = 3_000_000;

/** What a snapshot needs from the deck. */
export interface SnapshotContext {
  resolveSrc: (src: string) => string;
  faces: Readonly<Record<string, DeckFace>>;
  /** Image pixels per slide px. */
  scale: number;
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/* -------------------------------------------------------------------------- */
/* Caches                                                                      */
/* -------------------------------------------------------------------------- */

/** A small map that forgets its oldest entries. */
class Lru<V> {
  private readonly map = new Map<string, V>();
  constructor(private readonly size: number) {}
  get(key: string, make: () => V): V {
    let value = this.map.get(key);
    if (value !== undefined) {
      this.map.delete(key);
      this.map.set(key, value);
      return value;
    }
    value = make();
    this.map.set(key, value);
    while (this.map.size > this.size) this.map.delete(this.map.keys().next().value!);
    return value;
  }
}

const pictures = new Lru<Promise<string | null>>(CACHE_ENTRIES);
const files = new Lru<Promise<string | null>>(CACHE_ENTRIES);
const sheets = new Lru<Promise<string[]>>(16);

const absolute = (url: string): string => {
  try {
    return new URL(url, document.baseURI).href;
  } catch {
    return url;
  }
};

async function fetchBlob(url: string): Promise<Blob | null> {
  try {
    const response = await fetch(url, { credentials: 'same-origin' });
    return response.ok ? await response.blob() : null;
  } catch {
    return null;
  }
}

/** A file as a `data:` URL, as it is (fonts). */
function fileData(url: string): Promise<string | null> {
  if (url.startsWith('data:')) return Promise.resolve(url);
  const href = absolute(url);
  return files.get(href, async () => {
    const pending = recoveringFont(document, href);
    const blob = await (pending ? pending.catch(() => null) : fetchBlob(href));
    return blob ? blobToDataUrl(blob).catch(() => null) : null;
  });
}

async function picturePreview(source: CanvasImageSource, width: number, height: number): Promise<string | null> {
  const canvas = drawScaled(source, width, height, edgeScale(width, height, MAX_PICTURE_SIDE));
  if (!canvas) return null;
  // Preserve transparency even where the browser cannot write WebP.
  const type = snapshotType() === 'image/webp' ? 'image/webp' : 'image/png';
  const preview = await canvasBlob(canvas, type, 0.85);
  return preview ? blobToDataUrl(preview) : null;
}

/** A picture as a `data:` URL, redrawn smaller when it is larger than a thumbnail can show. */
function pictureData(url: string, image?: HTMLImageElement): Promise<string | null> {
  if (url.startsWith('data:')) return Promise.resolve(url);
  const href = absolute(url);
  return pictures.get(href, async () => {
    // picturesReady has already decoded the slide's images. A fetch here can download the whole file again.
    if (image?.complete && image.naturalWidth && image.naturalHeight) {
      const preview = await picturePreview(image, image.naturalWidth, image.naturalHeight).catch(() => null);
      if (preview) return preview;
    }
    // CSS and SVG references, or an image the canvas could not read.
    const blob = await fetchBlob(href);
    if (!blob) return null;
    if (/svg|gif/.test(blob.type) || typeof createImageBitmap !== 'function') return blobToDataUrl(blob).catch(() => null);
    const bitmap = await createImageBitmap(blob).catch(() => null);
    try {
      if (bitmap && (Math.max(bitmap.width, bitmap.height) > MAX_PICTURE_SIDE || blob.size >= 400_000)) {
        const preview = await picturePreview(bitmap, bitmap.width, bitmap.height).catch(() => null);
        if (preview) return preview;
      }
      return blobToDataUrl(blob).catch(() => null);
    } finally {
      bitmap?.close();
    }
  });
}

let encodeType: 'image/webp' | 'image/jpeg' | null = null;

/** The image type snapshots are written as: WebP where the browser writes it, else JPEG. */
export function snapshotType(): 'image/webp' | 'image/jpeg' {
  if (!encodeType) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    encodeType = canvas.toDataURL('image/webp').startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg';
  }
  return encodeType;
}

/* -------------------------------------------------------------------------- */
/* Fonts                                                                       */
/* -------------------------------------------------------------------------- */

/** The `@font-face` blocks of a Google Fonts stylesheet. */
function sheetBlocks(href: string): Promise<string[]> {
  return sheets.get(href, async () => {
    try {
      const response = await fetch(href);
      if (!response.ok) return [];
      return fontFaceBlocks(await response.text());
    } catch {
      return [];
    }
  });
}

/** A block with its `url(…)` sources inlined (null when one cannot be read). */
async function inlineBlock(block: string, budget: { bytes: number }): Promise<string | null> {
  let out = block;
  for (const { match, url } of cssUrls(block)) {
    const data = await fileData(url);
    if (!data || data.length > budget.bytes) return null;
    budget.bytes -= data.length;
    out = out.replace(match, `url("${data}")`);
  }
  return out;
}

/** Self-contained `@font-face` rules for the deck's faces, limited to the blocks `text` needs. */
async function fontCss(faces: Readonly<Record<string, DeckFace>>, resolveSrc: (src: string) => string, text: string): Promise<string> {
  const points = new Set<number>();
  for (const char of text) points.add(char.codePointAt(0)!);
  const rules: string[] = [];
  const budget = { bytes: MAX_FONT_BYTES };
  for (const face of Object.values(faces)) {
    if (face.href && isFontHref(face.href)) {
      for (const block of await sheetBlocks(face.href)) {
        if (!rangeCovers(parseUnicodeRange(blockUnicodeRange(block)), points)) continue;
        const inlined = await inlineBlock(block, budget);
        if (inlined) rules.push(inlined);
      }
    } else {
      for (const file of localFonts(face)) {
        const data = await fileData(resolveSrc(file.src));
        if (data && data.length <= budget.bytes) {
          budget.bytes -= data.length;
          rules.push(fontFaceRule(face, data, file));
        }
      }
    }
  }
  return rules.join('\n');
}

/* -------------------------------------------------------------------------- */
/* Rendering                                                                   */
/* -------------------------------------------------------------------------- */

interface Host {
  el: HTMLDivElement;
  root: Root;
}

const idle: Host[] = [];

function takeHost(): Host {
  const reused = idle.pop();
  if (reused) return reused;
  const el = document.createElement('div');
  el.setAttribute('aria-hidden', 'true');
  el.setAttribute('data-open-artifacts-snapshot-host', '');
  Object.assign(el.style, {
    position: 'fixed',
    left: '-100000px',
    top: '0',
    width: `${SLIDE_WIDTH}px`,
    height: `${SLIDE_HEIGHT}px`,
    overflow: 'hidden',
    pointerEvents: 'none',
    contain: 'strict',
    zIndex: '-1',
  });
  document.body.appendChild(el);
  return { el, root: createRoot(el) };
}

function giveHost(host: Host): void {
  flushSync(() => host.root.render(null));
  idle.push(host);
}

function refit(root: HTMLElement, slide: Slide): void {
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('[data-open-artifacts-kind="text"],[data-open-artifacts-kind="list"],[data-open-artifacts-kind="textbox"],[data-open-artifacts-kind="table"]'))) {
    const node = nodeAt(slide, parsePathKey(el.getAttribute('data-open-artifacts-path') ?? ''));
    if (!node || node.fit === 'none') continue;
    fitElement(el);
  }
}

const optionsCache = new WeakMap<(src: string) => string, RenderOptions>();
const thumbOptions = (resolveSrc: (src: string) => string): RenderOptions => {
  let options = optionsCache.get(resolveSrc);
  if (!options) {
    options = { mode: 'thumb', resolveSrc };
    optionsCache.set(resolveSrc, options);
  }
  return options;
};

/** A part of a slide (slide px) drawn as an image this many pixels per slide px, for {@link slideImage}. */
interface Drawn {
  /** The part of the slide the image shows (default: all of it). */
  area?: { x: number; y: number; w: number; h: number };
  /** Image pixels. */
  width: number;
  height: number;
}

/**
 * Renders one slide in a hidden host, waits for it, and draws it (or a part of it) through an SVG `<foreignObject>` as
 * an image of `drawn.width` × `drawn.height`. Rejects when the browser will not draw it.
 */
async function slideImage(slide: Slide, context: Omit<SnapshotContext, 'scale'>, drawn: Drawn): Promise<HTMLImageElement> {
  installSlideStyles();
  syncDeckFonts(context.faces, context.resolveSrc);
  const host = takeHost();
  host.el.style.width = `${SLIDE_WIDTH}px`;
  let released = false;
  const release = (): void => {
    if (released) return;
    released = true;
    giveHost(host);
  };
  try {
    const ref = createRef<HTMLDivElement>();
    flushSync(() => host.root.render(createElement(SlideView, { slide, options: thumbOptions(context.resolveSrc), rootRef: ref })));
    const root = ref.current;
    if (!root) throw new Error(uiText('The slide could not be drawn.'));
    await embedStillsReady(root);
    await picturesReady(root, IMAGE_TIMEOUT);
    await fontsReady(document, FONT_TIMEOUT);
    await wait(0);
    refit(root, slide);
    const [copy, fonts] = await Promise.all([inlinedCopy(root, { dataUrl: pictureData, unreadable: 'blank' }), fontCss(context.faces, context.resolveSrc, root.textContent ?? '')]);
    const markup = new XMLSerializer().serializeToString(copy);
    // The live tree is no longer needed: free the host for the next slide before the slow part.
    release();
    const css = `${fonts}\n${PAGE_RESET}\n${slideStylesheet()}`;
    let svg = foreignObjectSvg(markup, css, { width: SLIDE_WIDTH, height: SLIDE_HEIGHT, outerWidth: drawn.width, outerHeight: drawn.height });
    // A part of the slide: the view box shows only it, so the browser draws just that part at the size asked for.
    const area = drawn.area;
    if (area) svg = svg.replace(`viewBox="0 0 ${SLIDE_WIDTH} ${SLIDE_HEIGHT}"`, `viewBox="${area.x} ${area.y} ${area.w} ${area.h}" preserveAspectRatio="none"`);
    return await loadSvgImage(svg, { error: uiText('The slide could not be drawn.') });
  } finally {
    release();
  }
}

/** Fills what the slide left transparent with white (JPEG has no transparency; a slide shows on white). */
function onWhite(canvas: HTMLCanvasElement): void {
  const brush = canvas.getContext('2d');
  if (!brush) throw new Error(uiText('No canvas.'));
  brush.globalCompositeOperation = 'destination-over';
  brush.fillStyle = '#fff';
  brush.fillRect(0, 0, canvas.width, canvas.height);
  brush.globalCompositeOperation = 'source-over';
}

/** Draws one slide as a small image. Rejects when the browser will not draw it. */
export async function snapshotSlide(slide: Slide, context: SnapshotContext): Promise<Blob> {
  const { w, h } = snapshotSize(SLIDE_WIDTH, SLIDE_HEIGHT, context.scale);
  const image = await slideImage(slide, context, { width: w, height: h });
  const canvas = drawScaled(image, w, h, 1);
  if (!canvas) throw new Error(uiText('No canvas.'));
  // Fill transparent pixels behind the rendered image, including on JPEG-only browsers.
  onWhite(canvas);
  const blob = await canvasBlob(canvas, snapshotType(), 0.82);
  if (!blob) throw new Error(uiText('The browser would not draw this slide.'));
  return blob;
}

/**
 * A part of a slide (`area`, slide px) as a PNG at `scale` pixels per slide px: what a comment's marks are drawn on.
 * The slide only, as the deck shows it (no selection, guides or comment pins). Rejects when the browser will not draw it.
 */
export async function slideAreaPicture(slide: Slide, context: Omit<SnapshotContext, 'scale'>, area: { x: number; y: number; w: number; h: number }, scale: number): Promise<Blob> {
  const width = Math.max(1, Math.round(area.w * scale));
  const height = Math.max(1, Math.round(area.h * scale));
  const image = await slideImage(slide, context, { area, width, height });
  const canvas = drawScaled(image, width, height, 1);
  if (!canvas) throw new Error(uiText('No canvas.'));
  onWhite(canvas);
  const blob = await canvasBlob(canvas, 'image/png');
  if (!blob) throw new Error(uiText('The browser would not draw this slide.'));
  return blob;
}
