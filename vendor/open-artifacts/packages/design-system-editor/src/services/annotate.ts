/**
 * Drawing on the design system in comment mode: its surface of the shared annotation tools
 * (`@openartifactsai/editor-kit`, annotate/surface.ts), and the place every comment records for the agent.
 *
 * - Space: one page of the system in CSS pixels from its top-left corner (`lib/annotate-space.ts`):
 *   `{kind: 'system', unit: 'px', width, at: {section: 'colors'}}`, and in Files the file open there. The pages are
 *   laid out one under the other, so the page marks go on is the one the first press of a comment landed on, and the
 *   comment's later marks stay in it wherever they are drawn ({@link chooseAt}). Posted marks are drawn on their own
 *   page wherever it shows (`cameraIn`).
 * - Camera: the layer the marks are drawn on fills the scrolling column's visible box (`main`), so a page's camera is
 *   where its sheet is in that box, at zoom 1; it follows the scroll.
 * - Marks always hang on an item (`anchorOf`): the smallest token row, swatch row, text style, component card, asset,
 *   brand-book section… whose box holds them, or one whose box they match, else the one their centre is in, else the
 *   page itself (`{kind: 'page'}`). The kit draws posted marks from the item's box then to its box now, so they ride
 *   with it when the column reflows; once its shape changed by more than a quarter, or it is gone, the card shows the
 *   picture.
 * - Targets: the items with the names the system's files give them (`color.ink`, `type.styles.body`, `Button`,
 *   `README.md`), labelled with the value they show, and inside an item its parts when they can be told apart: a
 *   colour's swatch per theme, a text style's sample, and what a component's preview frame draws (its buttons and
 *   labels).
 * - Picture: the region of the page as it shows, drawn from its computed HTML (`@openartifactsai/export-kit`), the
 *   component previews (frames of this page's own origin) drawn from their own documents over it. A video, a frame
 *   that cannot be read, a canvas drawn from another site or a picture that cannot be fetched fails the picture (the
 *   composer offers Try again and Post without picture) rather than leaving a hole.
 */

import type { AnnotateSurface, AnnotationBox, AnnotationSpace, AnnotationTarget, Camera, CommentPlace } from '@openartifactsai/editor-kit';
import { captureHtml, documentFonts, foreignObjectSvg, rasterize } from '@openartifactsai/export-kit';
import { pageName, parseAnchor, serializeAnchor, type SystemAnchor, type SystemItem } from '../lib/comment-anchors.ts';
import { cut, grow, holderOf, itemTarget, meets, pageOfSpace, sameSystemSpace, spaceOfPage, type ItemFacts, type MarksPage } from '../lib/annotate-space.ts';
import { useFiles } from '../state/files.ts';
import { deriveModel } from '../state/model.ts';
import { useView } from '../state/view.ts';

/** The scrolling column the pages are in (App.tsx). */
export const MAIN = 'main[data-system-main]';
const ITEM = '[data-comment-item]';
/** Parts of an item the agent can be pointed at (a text style's sample). */
const PART = '[data-comment-part]';
/** How far past a box (px) items still count as near it. */
const NEAR_REACH = 24;
/** Most parts of a preview frame looked at. */
const MOST_FRAME_PARTS = 60;
/** Web font data one picture carries at most, characters of `data:` URL. */
const PICTURE_FONT_BYTES = 8 * 1024 * 1024;
/** A part of the page taller than this (px) and than three times the picture is cut into its children. */
const TALL_PART = 1200;
/** What the page cannot be drawn with. */
const UNDRAWABLE = 'video, embed, object, audio';

const round = (value: number): number => Math.round(value * 10) / 10 || 0;
const asBounds = (box: AnnotationBox): [number, number, number, number] => [round(box.x), round(box.y), round(box.w), round(box.h)];

/* -------------------------------------------------------------------------- */
/* The page now                                                                */
/* -------------------------------------------------------------------------- */

/** The scrolling column, when the system shows and may be drawn on (not while a past version shows). */
export function mainColumn(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const files = useFiles.getState();
  if (files.status !== 'ready' || files.preview !== null) return null;
  const main = document.querySelector<HTMLElement>(MAIN);
  return main && main.clientWidth > 0 && main.clientHeight > 0 ? main : null;
}

/** The box the layer fills: the column's visible box without its scrollbar, in window pixels. */
export function layerBox(main = mainColumn()): { left: number; top: number; width: number; height: number } | null {
  if (!main) return null;
  const rect = main.getBoundingClientRect();
  return { left: rect.left + main.clientLeft, top: rect.top + main.clientTop, width: main.clientWidth, height: main.clientHeight };
}

/** Laid out and not under `[hidden]`. */
function shows(el: Element): boolean {
  if (el.closest('[hidden]') !== null || el.getClientRects().length === 0) return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 || rect.height > 0;
}

/** The element of a page, when it shows now. */
function pageElement(page: MarksPage | null, main = mainColumn()): HTMLElement | null {
  if (!page || !main) return null;
  const view = useView.getState();
  if (page.section === 'files') {
    if (view.section !== 'files' || (view.file ?? '') !== (page.file ?? '')) return null;
    return main.querySelector<HTMLElement>('.ds-files');
  }
  if (view.section === 'files') return null;
  const sheet = main.querySelector<HTMLElement>(`[data-system-section="${CSS.escape(page.section)}"]`);
  return sheet && shows(sheet) ? sheet : null;
}

/** The pages showing now, with their elements. */
function pagesShown(main: HTMLElement): { page: MarksPage; el: HTMLElement }[] {
  const view = useView.getState();
  if (view.section === 'files') {
    const el = main.querySelector<HTMLElement>('.ds-files');
    return el ? [{ page: { section: 'files', ...(view.file ? { file: view.file } : {}) }, el }] : [];
  }
  return [...main.querySelectorAll<HTMLElement>('[data-system-section]')].filter(shows).map((el) => ({ page: { section: el.dataset.systemSection! }, el }));
}

/** The page under a window point (the nearest one by height). */
function pageNear(main: HTMLElement, y: number): MarksPage | null {
  let best: { page: MarksPage; gap: number } | null = null;
  for (const { page, el } of pagesShown(main)) {
    const rect = el.getBoundingClientRect();
    const gap = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
    if (!best || gap < best.gap) best = { page, gap };
  }
  return best?.page ?? null;
}

/** The page the marks of the comment being written go on: chosen by their first press. */
let chosen: MarksPage | null = null;
/** Whether marks wait to be posted (told by the comments module). */
let marksWaiting: () => boolean = () => false;

/** Tells this module how to see whether marks wait to be posted. */
export function watchWaitingMarks(waiting: () => boolean): void {
  marksWaiting = waiting;
}

/** A press at a window point while no marks wait: the comment's marks go on the page there. */
export function chooseAt(y: number): void {
  if (marksWaiting()) return;
  const main = mainColumn();
  chosen = main ? pageNear(main, y) : null;
}

/** The marks were posted or dropped: the next comment's page is chosen again. */
export function forgetChoice(): void {
  chosen = null;
}

/** The page marks are drawn on now: the chosen one (while it shows, or marks wait), else the one mid-column. */
function currentPage(main = mainColumn()): MarksPage | null {
  if (!main) return null;
  // While the chosen page is not shown (Files opened over it), the one in the middle is current: marks waiting on the
  // other page wait there.
  if (chosen && pageElement(chosen, main)) return chosen;
  return middlePage(main);
}

function middlePage(main: HTMLElement): MarksPage | null {
  const box = layerBox(main)!;
  return pageNear(main, box.top + box.height / 2);
}

/** The camera of a page's element: layer pixels from its own. */
function cameraOf(el: HTMLElement, main: HTMLElement): Camera {
  const box = layerBox(main)!;
  const rect = el.getBoundingClientRect();
  return { x: rect.left - box.left, y: rect.top - box.top, zoom: 1 };
}

/** A window rectangle in a page's pixels. */
function inPage(rect: DOMRect | { left: number; top: number; width: number; height: number }, origin: DOMRect): AnnotationBox {
  return { x: rect.left - origin.left, y: rect.top - origin.top, w: rect.width, h: rect.height };
}

/* -------------------------------------------------------------------------- */
/* Items                                                                       */
/* -------------------------------------------------------------------------- */

interface Item {
  el: HTMLElement;
  item: SystemItem;
  box: AnnotationBox;
}

/** The items of a page that show, with their boxes in its pixels. */
function itemsOf(pageEl: HTMLElement): Item[] {
  const origin = pageEl.getBoundingClientRect();
  const out: Item[] = [];
  const list = pageEl.matches(ITEM) ? [pageEl, ...pageEl.querySelectorAll<HTMLElement>(ITEM)] : [...pageEl.querySelectorAll<HTMLElement>(ITEM)];
  for (const el of list) {
    const item = parseAnchor(el.dataset.commentItem ?? '');
    if (!item || !shows(el)) continue;
    out.push({ el, item, box: inPage(el.getBoundingClientRect(), origin) });
  }
  return out;
}

/** The element an anchor names in a page (the page's own sheet for a page anchor). */
function elementOf(anchor: SystemAnchor, page: MarksPage, pageEl: HTMLElement): HTMLElement | null {
  if (!anchor) return null;
  if (anchor.kind === 'page') return anchor.name === page.section ? pageEl : null;
  const key = serializeAnchor(anchor);
  if (pageEl.dataset.commentItem === key) return pageEl;
  for (const el of pageEl.querySelectorAll<HTMLElement>(ITEM)) if (el.dataset.commentItem === key && shows(el)) return el;
  return null;
}

/** What the model knows of an item: the value it shows. */
function factsOf(item: SystemItem): ItemFacts {
  const model = deriveModel(useFiles.getState());
  const { tokens } = model;
  switch (item.kind) {
    case 'token': {
      const family = item.family ?? 'color';
      const first = tokens.themes[0]?.id ?? '';
      if (family === 'color') return { value: tokens.colors.find((t) => t.name === item.name)?.resolved[first] };
      if (family === 'shadow') return { value: tokens.shadows.find((t) => t.name === item.name)?.resolved[first] };
      if (family === 'type') return { value: tokens.families[item.name] };
      const list = family === 'spacing' ? tokens.spacing : family === 'radius' ? tokens.radius : (tokens.extras.find((extra) => extra.key === family)?.tokens ?? []);
      return { value: list.find((t) => t.name === item.name)?.value };
    }
    case 'style': {
      const style = tokens.groups.flatMap((group) => group.styles).find((s) => s.name === item.name);
      if (!style) return {};
      return { style: `${[style.fontSize, style.lineHeight].filter(Boolean).join(' / ')}${style.fontWeight ? ` · ${style.fontWeight}` : ''}` };
    }
    case 'component': {
      const component = model.components.find((c) => c.name === item.name);
      return { title: component?.marker?.subtitle ?? component?.group };
    }
    case 'section': {
      const section = [model.readme, ...model.sections].find((s) => s?.path === item.name);
      return { title: section?.title };
    }
    case 'page':
      return { title: pageName(item.name) };
    default:
      return {};
  }
}

/** An item as a target, with its box in the page's pixels. */
function targetOf(item: SystemItem, box?: AnnotationBox): AnnotationTarget {
  return { ...itemTarget(item, factsOf(item)), ...(box ? { bounds: asBounds(box) } : {}) };
}

/** The parts of an item near `near` (page px): a colour's swatches, a text style's sample, a preview's elements. */
function partsOf(found: Item, origin: DOMRect, near: AnnotationBox): AnnotationTarget[] {
  const { id } = itemTarget(found.item);
  const out: AnnotationTarget[] = [];
  if (found.item.kind === 'token' && (found.item.family ?? 'color') === 'color') {
    const model = deriveModel(useFiles.getState());
    const token = model.tokens.colors.find((t) => t.name === found.item.name);
    for (const cell of found.el.querySelectorAll<HTMLElement>('[data-token-cell]')) {
      const box = inPage(cell.getBoundingClientRect(), origin);
      if (!meets(box, near)) continue;
      const theme = cell.dataset.tokenCell!;
      const themeName = model.tokens.themes.find((t) => t.id === theme)?.name ?? theme;
      out.push({ id: `${id}[${theme}]`, kind: 'swatch', label: cut(`${id} in ${themeName} ${token?.resolved[theme] ?? ''}`), bounds: asBounds(box) });
    }
  }
  for (const part of found.el.querySelectorAll<HTMLElement>(PART)) {
    if (part.closest(ITEM) !== found.el || !shows(part)) continue;
    const box = inPage(part.getBoundingClientRect(), origin);
    if (!meets(box, near)) continue;
    const name = part.dataset.commentPart!;
    out.push({ id: `${id} ${name}`, kind: name, label: cut(`${id} ${name} “${part.textContent ?? ''}”`), bounds: asBounds(box) });
  }
  for (const frame of found.el.querySelectorAll('iframe')) {
    if (frame.closest(ITEM) !== found.el) continue;
    out.push(...frameParts(frame, found.item.kind === 'cover' ? 'Cover' : found.item.name, origin, near));
  }
  return out;
}

/** The scale a frame is drawn at (a preview designed wider than its card is scaled down). */
function frameScale(frame: HTMLIFrameElement): number {
  const rect = frame.getBoundingClientRect();
  return frame.offsetWidth > 0 ? rect.width / frame.offsetWidth : 1;
}

/** What a preview frame draws near `near` (page px): its buttons, links, fields, pictures and labelled elements. */
function frameParts(frame: HTMLIFrameElement, component: string, origin: DOMRect, near: AnnotationBox): AnnotationTarget[] {
  let doc: Document | null = null;
  try {
    doc = frame.contentDocument;
  } catch {
    doc = null;
  }
  if (!doc?.body) return [];
  const frameRect = frame.getBoundingClientRect();
  const scale = frameScale(frame);
  const out: AnnotationTarget[] = [];
  const seen = new Set<string>();
  const wanted = 'button, a, input, select, textarea, img, svg, label, h1, h2, h3, h4, h5, h6, p, li, [role], [aria-label], [data-variant], [data-state]';
  for (const el of doc.body.querySelectorAll(wanted)) {
    if (out.length >= MOST_FRAME_PARTS) break;
    if (el.parentElement?.closest('svg') || el.parentElement?.closest('button, a, label')) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    const box = { x: frameRect.left + r.left * scale - origin.left, y: frameRect.top + r.top * scale - origin.top, w: r.width * scale, h: r.height * scale };
    if (!meets(box, near)) continue;
    const words = cut(el.getAttribute('aria-label') || el.getAttribute('data-variant') || el.textContent || el.getAttribute('alt') || '', 40);
    const tag = el.localName;
    let id = `${component} preview: ${tag}${words ? ` “${words}”` : ''}`;
    for (let n = 2; seen.has(id); n++) id = `${component} preview: ${tag}${words ? ` “${words}”` : ''} #${n}`;
    seen.add(id);
    out.push({ id, kind: tag, label: cut(`${component} · ${tag}${words ? ` ${words}` : ''}`), bounds: asBounds(box) });
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* The picture                                                                 */
/* -------------------------------------------------------------------------- */

/** The colour behind an element: the first one set on it or round it, else white. */
function backgroundOf(el: Element): string {
  for (let at: Element | null = el; at !== null; at = at.parentElement) {
    const color = getComputedStyle(at).backgroundColor;
    if (color && color !== 'transparent' && !/^rgba\(.*,\s*0\)$/.test(color)) return color;
  }
  return '#ffffff';
}

interface Region {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const crosses = (rect: DOMRect, region: Region): boolean => rect.right > region.left && rect.left < region.right && rect.bottom > region.top && rect.top < region.bottom && (rect.width > 0 || rect.height > 0);

/** Refuses a region showing what cannot be drawn: a video, a plug-in, a frame that cannot be read, a canvas from another site. */
function checkDrawable(pageEl: HTMLElement, region: Region): HTMLIFrameElement[] {
  for (const el of pageEl.querySelectorAll(UNDRAWABLE)) {
    if (shows(el) && crosses(el.getBoundingClientRect(), region)) throw new Error(`The ${el.localName} here cannot be drawn in a picture.`);
  }
  for (const canvas of pageEl.querySelectorAll('canvas')) {
    if (!shows(canvas) || !crosses(canvas.getBoundingClientRect(), region)) continue;
    try {
      canvas.toDataURL('image/png');
    } catch {
      throw new Error('A picture here is drawn from another site and cannot be drawn in a picture.');
    }
  }
  const frames: HTMLIFrameElement[] = [];
  for (const frame of pageEl.querySelectorAll('iframe')) {
    if (!shows(frame) || !crosses(frame.getBoundingClientRect(), region)) continue;
    let doc: Document | null = null;
    try {
      doc = frame.contentDocument;
    } catch {
      doc = null;
    }
    if (!doc?.body || doc.readyState !== 'complete') throw new Error('A preview here cannot be drawn in a picture.');
    if (doc.querySelector(UNDRAWABLE)) throw new Error('A preview here shows what cannot be drawn in a picture.');
    for (const canvas of doc.querySelectorAll('canvas')) {
      try {
        canvas.toDataURL('image/png');
      } catch {
        throw new Error('A preview here draws from another site and cannot be drawn in a picture.');
      }
    }
    frames.push(frame);
  }
  return frames;
}

/** The parts of the page a region crosses, as few and as small as the picture needs: tall ones are cut into their children. */
function partsIn(el: Element, region: Region, out: Element[] = [], depth = 0): Element[] {
  const tall = Math.max(TALL_PART, 3 * (region.bottom - region.top));
  for (const child of el.children) {
    const rect = child.getBoundingClientRect();
    if (!crosses(rect, region)) continue;
    if (rect.height > tall && child.children.length > 0 && depth < 8) partsIn(child, region, out, depth + 1);
    else out.push(child);
  }
  return out;
}

let mainFonts: { key: number; css: Promise<string> } | null = null;
/** The page's web fonts as CSS, read again when more of them load. */
function fontCss(): Promise<string> {
  const key = document.fonts?.size ?? 0;
  if (!mainFonts || mainFonts.key !== key) mainFonts = { key, css: documentFonts(document, PICTURE_FONT_BYTES).then((found) => found.css) };
  return mainFonts.css;
}

/** Holds a copy of parts of a page set where they show in a region (window px). */
function holderFor(htmls: readonly string[], rects: readonly DOMRect[], region: Region): HTMLDivElement {
  const holder = document.createElement('div');
  holder.style.cssText = `position:relative;width:${region.right - region.left}px;height:${region.bottom - region.top}px;overflow:hidden`;
  htmls.forEach((html, index) => {
    const rect = rects[index]!;
    const slot = document.createElement('div');
    slot.innerHTML = html;
    const root = slot.firstElementChild as HTMLElement | null;
    if (!root) return;
    Object.assign(root.style, { position: 'absolute', margin: '0', inset: 'auto', left: `${rect.left - region.left}px`, top: `${rect.top - region.top}px`, width: `${rect.width}px` });
    holder.append(root);
  });
  return holder;
}

/**
 * Takes away, for as long as the page is read, what is not the system's own: comment mode's outline round the item
 * under the pointer, and the focused item's highlight. Returns the undo.
 */
function quiet(main: HTMLElement): () => void {
  const commenting = main.getAttribute('data-commenting');
  const focused = [...main.querySelectorAll('[data-focused]')];
  main.removeAttribute('data-commenting');
  for (const el of focused) el.removeAttribute('data-focused');
  return () => {
    if (commenting !== null) main.setAttribute('data-commenting', commenting);
    for (const el of focused) el.setAttribute('data-focused', '');
  };
}

/** A preview frame's page as a picture of its box, `scale` pixels per CSS pixel of the frame's own layout. */
async function framePicture(frame: HTMLIFrameElement, html: string, scale: number): Promise<Blob> {
  const doc = frame.contentDocument!;
  const width = Math.max(1, frame.offsetWidth);
  const height = Math.max(1, frame.offsetHeight);
  const fonts = await documentFonts(doc, PICTURE_FONT_BYTES).catch(() => ({ css: '' }));
  const holder = document.createElement('div');
  holder.innerHTML = html;
  const root = holder.firstElementChild as HTMLElement | null;
  if (root) Object.assign(root.style, { position: 'relative', inset: 'auto', margin: '0', minHeight: `${height}px` });
  holder.style.marginTop = `${-(doc.scrollingElement?.scrollTop ?? 0)}px`;
  const svg = foreignObjectSvg(new XMLSerializer().serializeToString(holder), fonts.css, { width, height, zoom: window.devicePixelRatio || 1 });
  return rasterize(svg, width, height, { scale, background: backgroundOf(doc.body) });
}

/** Decodes a picture to draw on a canvas. */
async function decoded(blob: Blob): Promise<ImageBitmap> {
  return createImageBitmap(blob);
}

/** A box of a page (its px) as a PNG at `scale` pixels per px: the page's computed HTML, and its previews' own pages. */
async function systemPicture(main: HTMLElement, pageEl: HTMLElement, box: AnnotationBox, scale: number): Promise<Blob> {
  const origin = pageEl.getBoundingClientRect();
  const region: Region = { left: origin.left + box.x, top: origin.top + box.y, right: origin.left + box.x + box.w, bottom: origin.top + box.y + box.h };
  const frames = checkDrawable(pageEl, region);
  const parts = partsIn(pageEl, region);
  const rects = parts.map((part) => part.getBoundingClientRect());
  const frameRects = frames.map((frame) => ({ rect: frame.getBoundingClientRect(), clip: (frame.parentElement ?? frame).getBoundingClientRect(), scale: frameScale(frame) }));
  let missing = 0;
  const count = (n: number): void => {
    missing += n;
  };
  // Every copy reads the computed styles before its first wait: the page is quiet only for that moment.
  const undo = quiet(main);
  let copies: Promise<string>[];
  let frameCopies: Promise<string>[];
  try {
    copies = parts.map((part) => captureHtml(part, 'raster', count));
    frameCopies = frames.map((frame) => captureHtml(frame.contentDocument!.body, 'raster', count));
  } finally {
    undo();
  }
  const [htmls, frameHtmls, css] = await Promise.all([Promise.all(copies), Promise.all(frameCopies), fontCss()]);
  if (missing > 0) throw new Error('A picture here could not be read.');
  const width = Math.max(1, box.w);
  const height = Math.max(1, box.h);
  const holder = holderFor(htmls, rects, region);
  const svg = foreignObjectSvg(new XMLSerializer().serializeToString(holder), css, { width, height, zoom: window.devicePixelRatio || 1 });
  const page = await rasterize(svg, width, height, { scale, background: backgroundOf(pageEl) });
  if (frames.length === 0) return page;
  // The previews, each drawn from its own page, over the holes their frames leave in the copy.
  const base = await decoded(page);
  const canvas = document.createElement('canvas');
  canvas.width = base.width;
  canvas.height = base.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('The picture could not be drawn.');
  ctx.drawImage(base, 0, 0);
  const k = canvas.width / width;
  for (const [index, frame] of frames.entries()) {
    const { rect, clip, scale: shrink } = frameRects[index]!;
    const image = await decoded(await framePicture(frame, frameHtmls[index]!, k * shrink));
    const left = Math.max(clip.left, region.left);
    const top = Math.max(clip.top, region.top);
    const right = Math.min(clip.right, region.right);
    const bottom = Math.min(clip.bottom, region.bottom);
    if (right <= left || bottom <= top) continue;
    ctx.save();
    ctx.beginPath();
    ctx.rect((left - region.left) * k, (top - region.top) * k, (right - left) * k, (bottom - top) * k);
    ctx.clip();
    ctx.drawImage(image, (rect.left - region.left) * k, (rect.top - region.top) * k, rect.width * k, rect.height * k);
    ctx.restore();
  }
  const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!out) throw new Error('The picture could not be drawn.');
  return out;
}

/* -------------------------------------------------------------------------- */
/* The surface                                                                 */
/* -------------------------------------------------------------------------- */

/** The design system's surface of the annotation tools. */
export const systemAnnotate: AnnotateSurface<SystemAnchor> = {
  space() {
    const main = mainColumn();
    const page = currentPage(main);
    const el = pageElement(page, main);
    return page && el ? spaceOfPage(page, el.getBoundingClientRect().width) : null;
  },
  sameSpace: sameSystemSpace,
  camera() {
    const main = mainColumn();
    const el = main ? pageElement(currentPage(main), main) : null;
    return main && el ? cameraOf(el, main) : { x: 0, y: 0, zoom: 1 };
  },
  cameraIn(space) {
    const main = mainColumn();
    const el = main ? pageElement(pageOfSpace(space), main) : null;
    return main && el ? cameraOf(el, main) : null;
  },
  anchorOf(box) {
    const main = mainColumn();
    const page = currentPage(main);
    const el = pageElement(page, main);
    if (!page || !el) return page ? { kind: 'page', name: page.section } : null;
    const found = holderOf(itemsOf(el), box);
    return found ? found.item : { kind: 'page', name: page.section };
  },
  boxOf(anchor, space) {
    const main = mainColumn();
    const page = space ? pageOfSpace(space) : currentPage(main);
    const pageEl = pageElement(page, main);
    if (!page || !pageEl) return null;
    const el = elementOf(anchor, page, pageEl);
    return el ? inPage(el.getBoundingClientRect(), pageEl.getBoundingClientRect()) : null;
  },
  targets(box) {
    const main = mainColumn();
    const el = pageElement(currentPage(main), main);
    if (!el) return [];
    const near = grow(box, NEAR_REACH);
    const origin = el.getBoundingClientRect();
    const list = itemsOf(el).filter((found) => meets(found.box, near));
    return [...list.map((found) => targetOf(found.item, found.box)), ...list.flatMap((found) => partsOf(found, origin, near))];
  },
  async picture(box, scale) {
    const main = mainColumn();
    const el = pageElement(currentPage(main), main);
    if (!main || !el) throw new Error('The design system is not shown.');
    return systemPicture(main, el, box, scale);
  },
};

/** The page an item is on (the one that shows it now), as the space of a place. */
function pageHolding(anchor: SystemAnchor, main: HTMLElement): { page: MarksPage; el: HTMLElement; item: HTMLElement } | null {
  for (const { page, el } of pagesShown(main)) {
    const item = elementOf(anchor, page, el);
    if (item) return { page, el, item };
  }
  return null;
}

/** Where a comment on `anchor` is, for the agent: the item (its name in the files, its value, its box) and the page. */
export function systemPlace(anchor: SystemAnchor): CommentPlace {
  if (!anchor) {
    const title = deriveModel(useFiles.getState()).index.title;
    return { target: { id: 'design-system.json', kind: 'design system', ...(title ? { label: cut(title) } : {}) } };
  }
  const main = mainColumn();
  const held = main ? pageHolding(anchor, main) : null;
  if (!held) return { target: targetOf(anchor) };
  const origin = held.el.getBoundingClientRect();
  return { target: targetOf(anchor, inPage(held.item.getBoundingClientRect(), origin)), space: spaceOfPage(held.page, origin.width) };
}

/** The room a row's comment button takes after its name (its width and the gap before it), shown or not. */
const BADGE_ROOM = 30;

/**
 * The box of the words in an element (its text, not the boxes that hold it), and where its first words (the name) end;
 * null when it has none.
 */
function wordsBox(el: HTMLElement): { left: number; top: number; right: number; bottom: number; first: number } | null {
  const walk = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = el.ownerDocument.createRange();
  const rects: DOMRect[] = [];
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    if (!node.textContent?.trim()) continue;
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) if (r.width && r.height) rects.push(r);
  }
  if (!rects.length) return null;
  return {
    left: Math.min(...rects.map((r) => r.left)),
    top: Math.min(...rects.map((r) => r.top)),
    right: Math.max(...rects.map((r) => r.right)),
    bottom: Math.max(...rects.map((r) => r.bottom)),
    first: rects[0]!.right,
  };
}

/**
 * Where an item's pin goes (layer px); the pin stands above and to the right of the point. A token or text style row:
 * just past the words of its name and usage (and the comment button after the name), its top level with the name, so
 * its pins sit in the free space after those words, inside the sheet at any width, and cover neither the words, the
 * row's values nor its options button. Another item: by its top-right corner. `null` when it does not show.
 */
export function pinPointOf(anchor: SystemAnchor): { x: number; y: number } | null {
  const main = mainColumn();
  const box = layerBox(main);
  if (!main || !box || !anchor) return null;
  const held = pageHolding(anchor, main);
  if (!held) return null;
  const block = held.item.matches('[data-token-row]') ? held.item.querySelector<HTMLElement>('[data-row-words]') : null;
  const words = block ? wordsBox(block) : null;
  if (words) {
    const badge = block!.querySelector<HTMLElement>('[data-comment-badge]')?.getBoundingClientRect();
    // Words cut short (a long name) end at their block: the pins never go past it into the values.
    const right = Math.min(block!.getBoundingClientRect().right, Math.max(words.right + 4, badge && badge.width > 0 ? badge.right : words.first + BADGE_ROOM));
    // The pin's top (40 px over the point: its height and its gap) level with the top of the words.
    return { x: right + 4 - box.left, y: words.top + 40 - box.top };
  }
  const rect = held.item.getBoundingClientRect();
  return { x: rect.right + 4 - box.left, y: rect.top - box.top };
}
