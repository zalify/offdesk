/**
 * Drawing on the design in comment mode: the Design surface of the shared annotation tools
 * (`@openartifactsai/editor-kit`, annotate/surface.ts), and the place every Design comment records for the agent.
 *
 * Two spaces, picked by where the first mark of a comment starts:
 *
 * - On an artboard: that artboard's own CSS pixels, the units its `.dc.html` is written in,
 *   `{kind: 'artboard', unit: 'px', width, height, at: {artboard: 'Main.dc.html', page}}`. The marks stay with the
 *   artboard: they move with it on the canvas, a moved mark keeps its centre on it, a stamp or a label stays whole on
 *   it, and the picture is cut to it. A stroke or shape dragged past its edge keeps its points as drawn, past the
 *   artboard's edge in the same pixels (negative, or more than its width).
 * - On the empty canvas (between artboards, round several of them): the canvas's own pixels on the page,
 *   `{kind: 'canvas', unit: 'px', at: {page}}`, the coordinates `canvas.json` places artboards and notes at.
 *
 * Every later mark of the same comment is kept in the first one's space, wherever it is drawn. The space is told
 * by {@link chooseSpaceAt}, which the comment layer calls on each press while no marks wait.
 */

import { attributeValue, elementKind, elementLabel, elementPath, elementsFor, formatAddress, type TemplateModel } from '@openartifactsai/dc';
import type { BoardEntry, CanvasNote, Rect } from '@openartifactsai/design-core';
import { blobToDataUrl, foreignObjectSvg, pageImage, rasterize } from '@openartifactsai/export-kit';
import type { AnnotateSurface, AnnotationBox, AnnotationSpace, AnnotationTarget, CommentPlace } from '@openartifactsai/editor-kit';
import { artboardAt, CANVAS_PLACE as CANVAS, placeOfSpace as placeOf, sameDesignSpace, spaceOfPlace, type MarksPlace as Place } from '../lib/annotate-space.ts';
import { boardAnchor, boardName, noteName, type DesignAnchor } from '../lib/comment-anchors.ts';
import { noteHtml } from '../lib/note-html.ts';
import { noteRect } from '../lib/scene.ts';
import { useDocument } from '../state/document.ts';
import { useView, type Camera } from '../state/view.ts';
import { templateOf } from './agent.ts';
import { designComments, draggedArea, elementAnchorAt, highlightOf, liveElementRect, resolveNow } from './comments.ts';
import { liveCamera, measuredNoteSize } from './engine.ts';
import { boardApi, frameOf } from './frames.ts';
import { currentSnapshot } from './live.ts';
import { screenFills, shownBoards, shownNotes } from './prototype.ts';

/** The space a new comment's marks go in, from the last press while none waited. */
let chosen: Place = CANVAS;

/** Element names and labels, as long as a comment label's. */
const LABEL_CHARS = 40;
/** An element holds marks "clearly" when it is no bigger than this share of its artboard (not a backdrop). */
const HOLDER_MOST_SHARE = 0.6;
/** Slack (space px) when a box is checked to hold the marks. */
const HOLD_SLACK = 2;
/** How closely the marks' box must match what something shows (overlap over union) to be about it. */
const AROUND_LEAST_MATCH = 0.4;
/** How far past a box (space px) things still count as near it. */
const NEAR_REACH = 24;
/** Most elements measured for one look at an artboard. */
const MOST_ELEMENTS = 600;
/** Inside the picture's 3 seconds: how long the live artboard may take before its snapshot stands in. */
const LIVE_PICTURE_MS = 2200;
/** Web font data one picture carries at most, characters of `data:` URL (as the canvas's snapshots). */
const PICTURE_FONT_BYTES = 8 * 1024 * 1024;

const round = (value: number): number => Math.round(value * 10) / 10;
const asBounds = (box: AnnotationBox): [number, number, number, number] => [round(box.x), round(box.y), round(box.w), round(box.h)];

/** The page the canvas shows, as its id (the first page stands for `null`), or `null` when the canvas has none. */
function pageNow(): string | null {
  const { canvas } = useDocument.getState();
  return useView.getState().page ?? canvas.pages[0]?.id ?? null;
}

/** The canvas surface is up: not the focused view, and not a screen filling the window. */
function canvasUp(): boolean {
  const view = useView.getState();
  return view.mode === 'canvas' && !screenFills(view);
}

/** An artboard is drawn on the canvas now (on this page, and the screen in Prototype view). */
function boardShown(board: string): BoardEntry | null {
  const { canvas } = useDocument.getState();
  const entry = canvas.boards[board];
  if (!entry || !canvasUp()) return null;
  return shownBoards(canvas, useView.getState().page).includes(board) ? entry : null;
}

/** The space of a place. */
export function spaceOf(place: Place): AnnotationSpace {
  return spaceOfPlace(place, pageNow(), place.kind === 'artboard' ? useDocument.getState().canvas.boards[place.board] : undefined);
}

/** The place marks go in now: the waiting marks' own, else the one the last press picked; the canvas when it is not shown. */
function current(): Place | null {
  if (!canvasUp()) return null;
  const tools = designComments.annotate?.store.getState();
  const waiting = tools && tools.history.present.length > 0 && tools.space ? placeOf(tools.space) : null;
  const place = waiting ?? chosen;
  if (place.kind === 'artboard' && !boardShown(place.board)) return CANVAS;
  return place;
}

/**
 * A press on the comment layer at a canvas point: while no marks wait, the artboard under it (the topmost shown) is
 * where the next marks go, else the canvas. That artboard is kept live, so its elements can be named at any zoom.
 */
export function chooseSpaceAt(world: { x: number; y: number }): void {
  const tools = designComments.annotate;
  if (!tools || tools.pending()) return;
  const { canvas } = useDocument.getState();
  const board = artboardAt(canvas.boards, shownBoards(canvas, useView.getState().page), world);
  chosen = board ? { kind: 'artboard', board } : CANVAS;
  if (board) useView.getState().setPeek(board);
}

/** Layer pixels and a place's units now, or `null` while it is not shown. */
function cameraOf(place: Place): Camera | null {
  if (!canvasUp()) return null;
  const cam = liveCamera();
  if (place.kind === 'canvas') return cam;
  const entry = boardShown(place.board);
  return entry ? { x: cam.x + entry.x * cam.zoom, y: cam.y + entry.y * cam.zoom, zoom: cam.zoom } : null;
}

/** A canvas box in a place's units. */
function intoPlace(box: Rect, place: Place): AnnotationBox | null {
  if (place.kind === 'canvas') return { ...box };
  const entry = useDocument.getState().canvas.boards[place.board];
  return entry ? { x: box.x - entry.x, y: box.y - entry.y, w: box.w, h: box.h } : null;
}

/** A box in a place's units on the canvas. */
function outOfPlace(box: AnnotationBox, place: Place): Rect | null {
  if (place.kind === 'canvas') return { ...box };
  const entry = useDocument.getState().canvas.boards[place.board];
  return entry ? { x: box.x + entry.x, y: box.y + entry.y, w: box.w, h: box.h } : null;
}

/** How much two boxes overlap, over the area they take together (0 to 1). */
function match(a: AnnotationBox, b: readonly [number, number, number, number]): number {
  const w = Math.max(0, Math.min(a.x + a.w, b[0] + b[2]) - Math.max(a.x, b[0]));
  const h = Math.max(0, Math.min(a.y + a.h, b[1] + b[3]) - Math.max(a.y, b[1]));
  const both = w * h;
  const union = a.w * a.h + b[2] * b[3] - both;
  return union > 0 ? both / union : 0;
}

const holds = (outer: readonly [number, number, number, number], box: AnnotationBox): boolean =>
  box.x >= outer[0] - HOLD_SLACK && box.y >= outer[1] - HOLD_SLACK && box.x + box.w <= outer[0] + outer[2] + HOLD_SLACK && box.y + box.h <= outer[1] + outer[3] + HOLD_SLACK;

const near = (b: readonly [number, number, number, number], box: AnnotationBox, reach = NEAR_REACH): boolean =>
  b[0] <= box.x + box.w + reach && b[0] + b[2] >= box.x - reach && b[1] <= box.y + box.h + reach && b[1] + b[3] >= box.y - reach;

/* -------------------------------------------------------------------------- */
/* The things marks are about                                                  */
/* -------------------------------------------------------------------------- */

/** A thing the marks can be about, with how to anchor a comment on it. */
type Found = AnnotationTarget & { bounds: [number, number, number, number]; anchor: () => DesignAnchor; whole?: boolean };

/** Words a label keeps. */
function short(text: string): string {
  const words = Array.from(text.replace(/\s+/g, ' ').trim());
  return words.length > LABEL_CHARS ? `${words.slice(0, LABEL_CHARS - 1).join('')}…` : words.join('');
}

/** The box of an element's words as drawn (artboard px), when it shows words; a heading's box is often wider. */
function wordsBox(el: Element, box: Rect): Rect {
  if (!el.textContent?.trim()) return box;
  const range = el.ownerDocument.createRange();
  range.selectNodeContents(el);
  const words = range.getBoundingClientRect();
  if (words.width <= 0 || words.height <= 0) return box;
  const x = Math.max(box.x, words.left);
  const y = Math.max(box.y, words.top);
  const right = Math.min(box.x + box.w, words.right);
  const bottom = Math.min(box.y + box.h, words.bottom);
  return right > x && bottom > y ? { x, y, w: right - x, h: bottom - y } : box;
}

/** The words box of the shown copy of element `tid` whose box is `box` (artboard px), when its artboard is live. */
function shownWords(board: string, tid: number, box: Rect): Rect | null {
  const doc = frameOf(board)?.contentDocument;
  if (!doc) return null;
  let best: Element | null = null;
  let gap = Infinity;
  for (const el of elementsFor<Element>(doc, tid)) {
    const r = el.getBoundingClientRect();
    const d = Math.abs(r.x - box.x) + Math.abs(r.y - box.y) + Math.abs(r.width - box.w) + Math.abs(r.height - box.h);
    if (d < gap) [best, gap] = [el, d];
  }
  return best && gap <= 4 ? wordsBox(best, box) : null;
}

/** A component's name and file: `Card (Card.dc.html)`; a design system's: `Acme.Button`. */
function componentName(model: TemplateModel, tid: number): string | null {
  const element = model.elements[tid];
  if (!element) return null;
  if (element.tag === 'dc-import') {
    const name = attributeValue(element, 'name');
    return name ? `${name} (${name}.dc.html)` : 'dc-import';
  }
  if (element.tag === 'x-import') return attributeValue(element, 'component-from-global-scope') ?? 'x-import';
  return null;
}

/** What an element is called for the agent: its words as written, else as shown, else its kind. */
function elementName(model: TemplateModel, tid: number, shown: Element | undefined): string {
  const element = model.elements[tid]!;
  const component = componentName(model, tid);
  if (component) return short(component);
  const written = elementLabel(element);
  if (written && !written.includes('{{')) return short(written);
  const drawn = shown instanceof HTMLElement ? shown.innerText : shown?.textContent;
  if (drawn?.trim()) return short(drawn);
  return written ? short(written) : element.tag;
}

/** The id the files know an element by: `Main.dc.html#5:1/0`, `@2` for the third copy a repeat drew. */
function addressOf(board: string, model: TemplateModel, tid: number, instance: number): string | null {
  const element = model.elements[tid];
  const address = element ? formatAddress(board, tid, elementPath(model, element)) : null;
  return address && instance > 0 && instance < 1000 ? `${address}@${instance}` : address;
}

/** The elements of a live artboard drawn near a box (artboard px), measured as shown. */
function boardElements(board: string, box: AnnotationBox | null): Found[] {
  const api = boardApi(board);
  const doc = frameOf(board)?.contentDocument;
  const source = useDocument.getState().boards[board]?.source;
  if (!api || !doc || !source) return [];
  let model: TemplateModel;
  try {
    model = templateOf(source);
  } catch {
    return [];
  }
  const tids = model.elements.flatMap((element, tid) => (element && !['style', 'script', 'helmet'].includes(element.tag) ? [tid] : [])).slice(0, MOST_ELEMENTS);
  let rects: Record<number, { x: number; y: number; width: number; height: number }[]>;
  try {
    rects = api.rects(tids);
  } catch {
    return [];
  }
  const page = useView.getState().page;
  const out: Found[] = [];
  for (const tid of tids) {
    const copies = rects[tid] ?? [];
    let shown: Element[] | null = null;
    copies.forEach((rect, instance) => {
      if (rect.width <= 0 || rect.height <= 0) return;
      const raw: [number, number, number, number] = [rect.x, rect.y, rect.width, rect.height];
      if (box && !near(raw, box)) return;
      shown ??= elementsFor<Element>(doc, tid);
      const el = shown[instance];
      const component = componentName(model, tid) !== null;
      const drawn = el && !component ? wordsBox(el, { x: rect.x, y: rect.y, w: rect.width, h: rect.height }) : { x: rect.x, y: rect.y, w: rect.width, h: rect.height };
      const id = addressOf(board, model, tid, instance);
      if (!id) return;
      const element = model.elements[tid]!;
      out.push({
        id,
        kind: component ? 'component' : elementKind(element),
        label: elementName(model, tid, el),
        bounds: asBounds(drawn),
        anchor: () => elementAnchorAt(page, board, tid, instance, model, { x: rect.x, y: rect.y, w: rect.width, h: rect.height }),
      });
    });
  }
  return out;
}

/** An artboard as a target, in the units of `place`. */
function boardFound(board: string, entry: BoardEntry, place: Place): Found | null {
  const box = intoPlace({ x: entry.x, y: entry.y, w: entry.w, h: entry.h }, place);
  if (!box) return null;
  const page = useView.getState().page;
  return { id: board, kind: 'artboard', label: short(boardName(board, entry)), bounds: asBounds(box), anchor: () => boardAnchor(page, board), whole: true };
}

/** What lies near a box (space units) in a place: an artboard's elements and itself, or the canvas's artboards, notes and elements. */
function foundNear(place: Place, box: AnnotationBox | null): Found[] {
  const { canvas } = useDocument.getState();
  if (place.kind === 'artboard') {
    const entry = boardShown(place.board);
    if (!entry) return [];
    const self = boardFound(place.board, entry, place);
    return [...boardElements(place.board, box), ...(self ? [self] : [])];
  }
  const page = useView.getState().page;
  const out: Found[] = [];
  for (const id of shownNotes(canvas, page)) {
    const note = canvas.notes[id]!;
    const rect = noteRect(note, measuredNoteSize(id));
    const bounds = asBounds(rect);
    if (box && !near(bounds, box)) continue;
    out.push({ id, kind: note.kind, label: short(noteName(note)), bounds, anchor: () => ({ kind: 'note', page, note: id }) });
  }
  for (const path of shownBoards(canvas, page)) {
    const entry = canvas.boards[path]!;
    const self = boardFound(path, entry, CANVAS);
    if (!self || (box && !near(self.bounds, box))) continue;
    // The elements of a live artboard, on the canvas.
    const local = box ? { x: box.x - entry.x, y: box.y - entry.y, w: box.w, h: box.h } : null;
    for (const found of boardElements(path, local)) {
      const [x, y, w, h] = found.bounds;
      out.push({ ...found, bounds: [round(x + entry.x), round(y + entry.y), w, h] });
    }
    out.push(self);
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Pictures                                                                    */
/* -------------------------------------------------------------------------- */

const loadImage = (url: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('The picture could not be drawn.'));
    image.src = url;
  });

/** Resolves within `ms`, or `null`. */
function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([promise, new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);
}

/**
 * Part of an artboard (artboard px) drawn on `ctx` at `at` (canvas px), `scale` pixels per artboard px: from its
 * live frame as it shows now (a playing screen in the state it was left in), else its snapshot, the image the canvas
 * draws it with. Resolves whether it was drawn.
 */
async function drawBoard(ctx: CanvasRenderingContext2D, board: string, part: Rect, at: { x: number; y: number }, scale: number, prefer: 'live' | 'snapshot'): Promise<boolean> {
  const entry = useDocument.getState().canvas.boards[board];
  if (!entry || part.w <= 0 || part.h <= 0) return false;
  const snapshot = async (): Promise<boolean> => {
    const url = currentSnapshot(board);
    if (!url) return false;
    const image = await loadImage(url);
    const k = image.naturalWidth / entry.w;
    ctx.drawImage(image, part.x * k, part.y * k, part.w * k, part.h * k, at.x, at.y, part.w * scale, part.h * scale);
    return true;
  };
  const live = async (): Promise<boolean> => {
    const doc = frameOf(board)?.contentDocument;
    const api = boardApi(board);
    if (!doc?.body || !api || !useView.getState().frames[board]?.booted || api.importsPending?.()) return false;
    // The rows of the part, as wide as the part's right edge (the page is drawn from its left).
    const width = Math.ceil(Math.min(entry.w, part.x + part.w));
    const blob = await within(pageImage(doc, width, Math.ceil(part.h), { scale, top: Math.max(0, Math.floor(part.y)), fontBytes: PICTURE_FONT_BYTES }), LIVE_PICTURE_MS);
    if (!blob) return false;
    const image = await createImageBitmap(blob);
    const k = image.width / width;
    ctx.drawImage(image, part.x * k, (part.y - Math.floor(part.y)) * k, part.w * k, part.h * k, at.x, at.y, part.w * scale, part.h * scale);
    image.close();
    return true;
  };
  const order = prefer === 'live' ? [live, snapshot] : [snapshot, live];
  for (const draw of order) {
    try {
      if (await draw()) return true;
    } catch {
      // The other way may still draw it.
    }
  }
  return false;
}

/** The colour behind the artboards. */
function paper(): string {
  const surface = document.querySelector('[data-canvas-surface]') ?? document.querySelector('main');
  const color = surface ? getComputedStyle(surface).backgroundColor : '';
  return color && color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent' ? color : '#f5f5f4';
}

/** The image notes' pictures as `data:` URLs, so a drawing of their HTML carries them. */
async function inlinePictures(html: string): Promise<string> {
  const sources = [...html.matchAll(/\s(src|poster)="([^"]+)"/g)].map((m) => m[2]!).filter((src) => !src.startsWith('data:'));
  let out = html;
  for (const src of new Set(sources)) {
    try {
      const url = new URL(src.replace(/&amp;/g, '&'), location.href).href;
      const data = await blobToDataUrl(await (await fetch(url)).blob());
      out = out.split(`"${src}"`).join(`"${data}"`);
    } catch {
      // Left as it is: drawn empty.
    }
  }
  return out;
}

/** The notes of the page in a canvas box, drawn as their HTML form at `scale` (sections as their fill). */
async function drawNotes(ctx: CanvasRenderingContext2D, box: Rect, scale: number, ids: readonly string[]): Promise<void> {
  const { canvas } = useDocument.getState();
  let fresh = 0;
  const layers: string[] = [];
  for (const id of ids) {
    const note: CanvasNote = canvas.notes[id]!;
    const measured = measuredNoteSize(id);
    const rect = noteRect(note, measured);
    if (rect.x > box.x + box.w || rect.x + rect.w < box.x || rect.y > box.y + box.h || rect.y + rect.h < box.y) continue;
    const layer = noteHtml(note, { freshId: () => `annotate-note-${fresh++}`, ...(measured ? { measured } : {}) });
    if (!layer) continue;
    layers.push(`<div style="position:absolute;left:${layer.box.x - box.x}px;top:${layer.box.y - box.y}px">${layer.html}</div>`);
  }
  if (!layers.length) return;
  const html = await inlinePictures(`<div style="position:relative;width:${box.w}px;height:${box.h}px;font-family:system-ui,sans-serif">${layers.join('')}</div>`);
  const blob = await rasterize(foreignObjectSvg(html, '', { width: box.w, height: box.h }), box.w, box.h, { scale, background: 'transparent' });
  const image = await createImageBitmap(blob);
  ctx.drawImage(image, 0, 0, box.w * scale, box.h * scale);
  image.close();
}

/** A box of a place drawn as a PNG: the artboard's content, or the canvas with its artboards and notes. */
async function placePicture(place: Place, box: AnnotationBox, scale: number): Promise<Blob> {
  const canvasEl = document.createElement('canvas');
  canvasEl.width = Math.max(1, Math.round(box.w * scale));
  canvasEl.height = Math.max(1, Math.round(box.h * scale));
  const ctx = canvasEl.getContext('2d');
  if (!ctx) throw new Error('The picture could not be drawn.');
  if (place.kind === 'artboard') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvasEl.width, canvasEl.height);
    if (!(await drawBoard(ctx, place.board, box, { x: 0, y: 0 }, scale, 'live'))) throw new Error('This artboard cannot be drawn yet.');
  } else {
    const { canvas } = useDocument.getState();
    const page = useView.getState().page;
    ctx.fillStyle = paper();
    ctx.fillRect(0, 0, canvasEl.width, canvasEl.height);
    const notes = shownNotes(canvas, page);
    const sections = notes.filter((id) => canvas.notes[id]!.kind === 'section');
    for (const id of sections) {
      const r = noteRect(canvas.notes[id]!, measuredNoteSize(id));
      ctx.fillStyle = 'rgba(0, 0, 0, 0.04)';
      ctx.fillRect((r.x - box.x) * scale, (r.y - box.y) * scale, r.w * scale, r.h * scale);
    }
    let drawn = 0;
    let missed = 0;
    for (const path of shownBoards(canvas, page)) {
      const e = canvas.boards[path]!;
      const x = Math.max(box.x, e.x);
      const y = Math.max(box.y, e.y);
      const right = Math.min(box.x + box.w, e.x + e.w);
      const bottom = Math.min(box.y + box.h, e.y + e.h);
      if (right <= x || bottom <= y) continue;
      const ok = await drawBoard(ctx, path, { x: x - e.x, y: y - e.y, w: right - x, h: bottom - y }, { x: (x - box.x) * scale, y: (y - box.y) * scale }, scale, 'snapshot');
      if (ok) drawn++;
      else missed++;
    }
    // An artboard that cannot be drawn would leave a hole where the person saw content: no picture instead.
    if (missed > 0 && drawn === 0) throw new Error('This artboard cannot be drawn yet.');
    try {
      await drawNotes(ctx, box, scale, notes.filter((id) => !sections.includes(id)));
    } catch {
      // Notes that cannot be drawn leave the canvas behind them; the artboards are the content.
    }
  }
  return new Promise<Blob>((resolve, reject) => canvasEl.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be drawn.'))), 'image/png'));
}

/* -------------------------------------------------------------------------- */
/* The surface                                                                 */
/* -------------------------------------------------------------------------- */

/** The world box an anchor takes now, or `null` when it resolves to nothing there. */
function anchorWorld(anchor: DesignAnchor): Rect | null {
  if (anchor.kind === 'canvas') return null;
  if (anchor.kind === 'point') return { x: anchor.x, y: anchor.y, w: 0, h: 0 };
  // An element that is gone has no box (its pin falls back to its artboard).
  const lit = highlightOf(anchor);
  return lit ? { x: lit.x, y: lit.y, w: lit.w, h: lit.h } : null;
}

/** The anchor's page is the one showing. */
function onThisPage(anchor: DesignAnchor): boolean {
  if (anchor.kind === 'canvas') return false;
  return (anchor.page ?? pageNow()) === pageNow();
}

/**
 * The Design surface of the annotation tools. A function (made once, when the comments are created) so the comments
 * can take it while this module is still loading.
 */
export function designAnnotate(): AnnotateSurface<DesignAnchor> {
  return {
  space() {
    const place = current();
    return place ? spaceOf(place) : null;
  },
  sameSpace: sameDesignSpace,
  camera() {
    const place = current();
    return (place && cameraOf(place)) ?? liveCamera();
  },
  cameraIn(space) {
    const place = placeOf(space);
    if (!place) return null;
    if (place.kind === 'canvas' && (space.at?.page ?? null) !== pageNow()) return null;
    return cameraOf(place);
  },
  bounds() {
    const place = current();
    const entry = place?.kind === 'artboard' ? useDocument.getState().canvas.boards[place.board] : undefined;
    return entry ? { x: 0, y: 0, w: entry.w, h: entry.h } : null;
  },
  anchorOf(box) {
    const place = current() ?? CANVAS;
    const found = foundNear(place, box);
    // The smallest thing that holds every mark, unless it is a backdrop (most of its artboard) or a whole artboard.
    const room = place.kind === 'artboard' ? (useDocument.getState().canvas.boards[place.board]?.w ?? 0) * (useDocument.getState().canvas.boards[place.board]?.h ?? 0) : Infinity;
    let holder: { found: Found; area: number } | null = null;
    for (const each of found) {
      const area = each.bounds[2] * each.bounds[3];
      if (each.whole || area <= 0 || area > HOLDER_MOST_SHARE * room || !holds(each.bounds, box)) continue;
      if (!holder || area < holder.area) holder = { found: each, area };
    }
    if (holder) return holder.found.anchor();
    // Else what the marks are drawn round, when they match what it shows (an artboard too, rather than its backdrop).
    let around: { found: Found; match: number } | null = null;
    for (const each of found) {
      if (!each.whole && each.bounds[2] * each.bounds[3] > HOLDER_MOST_SHARE * room) continue;
      const m = match(box, each.bounds);
      if (m >= AROUND_LEAST_MATCH && (!around || m > around.match)) around = { found: each, match: m };
    }
    if (around) return around.found.anchor();
    // Else the area the marks take, on the canvas (cut to the artboard they are kept with).
    let world = outOfPlace(box, place) ?? box;
    if (place.kind === 'artboard') {
      const e = useDocument.getState().canvas.boards[place.board];
      if (e) {
        const x = Math.max(e.x, world.x);
        const y = Math.max(e.y, world.y);
        world = { x, y, w: Math.max(1, Math.min(e.x + e.w, world.x + world.w) - x), h: Math.max(1, Math.min(e.y + e.h, world.y + world.h) - y) };
      }
    }
    return draggedArea({ x: world.x, y: world.y }, { x: world.x + world.w, y: world.y + world.h });
  },
  boxOf(anchor, space) {
    const place = space ? placeOf(space) : current();
    if (!place || !onThisPage(anchor)) return null;
    if (place.kind === 'artboard' && !boardShown(place.board)) return null;
    const world = anchorWorld(anchor);
    return world ? intoPlace(world, place) : null;
  },
  targets(box) {
    const place = current();
    if (!place) return [];
    return foundNear(place, box).map(({ anchor: _anchor, whole: _whole, ...target }) => target);
  },
  async picture(box, scale) {
    const place = current();
    if (!place) throw new Error('The canvas is not showing.');
    return placePicture(place, box, scale);
  },
  };
}

/* -------------------------------------------------------------------------- */
/* Where a comment is, for the agent                                           */
/* -------------------------------------------------------------------------- */

/** The artboard a canvas box lies on whole, if one does (the topmost shown). */
function boardHolding(world: Rect, page: string | null): string | null {
  const { canvas } = useDocument.getState();
  const paths = shownBoards(canvas, page);
  for (const path of [...paths].reverse()) {
    const e = canvas.boards[path]!;
    if (world.x >= e.x - HOLD_SLACK && world.y >= e.y - HOLD_SLACK && world.x + world.w <= e.x + e.w + HOLD_SLACK && world.y + world.h <= e.y + e.h + HOLD_SLACK) return path;
  }
  return null;
}

/**
 * Where a comment on `anchor` is, for the agent: an element by the address its artboard's file knows it by, an
 * artboard, a note, an area or a point, measured in its artboard's pixels when it is on one, else the canvas's.
 */
export function designPlace(anchor: DesignAnchor): CommentPlace {
  if (anchor.kind === 'canvas') return {};
  const { canvas, boards } = useDocument.getState();
  const page = anchor.page ?? canvas.pages[0]?.id ?? null;
  const canvasSpace: AnnotationSpace = { kind: 'canvas', unit: 'px', ...(page ? { at: { page } } : {}) };
  const boardSpace = (board: string): AnnotationSpace => {
    const e = canvas.boards[board];
    return { kind: 'artboard', unit: 'px', ...(e ? { width: Math.round(e.w), height: Math.round(e.h) } : {}), at: { artboard: board, ...(page ? { page } : {}) } };
  };
  switch (anchor.kind) {
    case 'element': {
      const source = boards[anchor.board]?.source;
      let model: TemplateModel | null = null;
      try {
        model = source ? templateOf(source) : null;
      } catch {
        model = null;
      }
      const resolved = resolveNow(anchor);
      const tid = resolved.element?.tid ?? anchor.tid;
      const element = model?.elements[tid];
      const id = formatAddress(anchor.board, anchor.tid, anchor.path) ?? `${anchor.board}#${anchor.tid}`;
      const box = resolved.element ? (resolved.element.rowRect ?? liveElementRect(anchor.board, tid) ?? anchor.rect) : anchor.rect;
      const component = model ? componentName(model, tid) : null;
      const shown = box && !component ? shownWords(anchor.board, tid, box) : null;
      return {
        target: {
          id,
          kind: component ? 'component' : element ? elementKind(element) : (anchor.tag ?? 'element'),
          label: short(component ?? anchor.text ?? anchor.tag ?? ''),
          ...(box ? { bounds: asBounds(shown ?? box) } : {}),
        },
        space: boardSpace(anchor.board),
      };
    }
    case 'board': {
      const e = canvas.boards[anchor.board];
      return { target: { id: anchor.board, kind: 'artboard', label: short(boardName(anchor.board, e)), ...(e ? { bounds: [0, 0, round(e.w), round(e.h)] as [number, number, number, number] } : {}) }, space: boardSpace(anchor.board) };
    }
    case 'note': {
      const note = canvas.notes[anchor.note];
      const r = note ? noteRect(note, measuredNoteSize(anchor.note)) : null;
      return { target: { id: anchor.note, kind: note?.kind ?? 'note', label: short(noteName(note)), ...(r ? { bounds: asBounds(r) } : {}) }, space: canvasSpace };
    }
    case 'point': {
      const board = boardHolding({ x: anchor.x, y: anchor.y, w: 0, h: 0 }, anchor.page);
      const e = board ? canvas.boards[board] : undefined;
      if (board && e) return { target: { id: board, kind: 'point', bounds: [round(anchor.x - e.x), round(anchor.y - e.y), 0, 0] }, space: boardSpace(board) };
      return { target: { id: page ?? 'canvas', kind: 'point', bounds: [anchor.x, anchor.y, 0, 0] }, space: canvasSpace };
    }
    case 'area': {
      const world = highlightOf(anchor) ?? { x: anchor.x, y: anchor.y, w: anchor.w, h: anchor.h };
      const board = boardHolding(world, anchor.page);
      const e = board ? canvas.boards[board] : undefined;
      if (board && e) return { target: { id: board, kind: 'area', bounds: asBounds({ x: world.x - e.x, y: world.y - e.y, w: world.w, h: world.h }) }, space: boardSpace(board) };
      return { target: { id: page ?? 'canvas', kind: 'area', bounds: asBounds(world) }, space: canvasSpace };
    }
  }
}
