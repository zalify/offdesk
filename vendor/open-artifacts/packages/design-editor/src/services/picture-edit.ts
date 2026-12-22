/**
 * Editing a picture's pixels: the Erase and Restore brush, Remove background
 * and Reset to original. Each saves a new PNG upload and points the `<img>`
 * at it; the picture it was made from stays where it was, and this browser
 * remembers it so Reset to original can go back.
 *
 * Remove background asks the agent to look at the picture and write the
 * outline of its subject on the `<img>` (`data-photo-cutout`); this browser,
 * which asked, then cuts the picture along it and removes the attribute.
 */

import { uiText } from '../i18n/locale.ts';
import { attributeValue, elementPath, resolveElement, styleMap, walkElements, type HtmlElement } from '@openartifactsai/dc';
import { fenceUntrusted } from '@openartifactsai/runtime';
import { sendFailure } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import { create } from 'zustand';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { session } from './session.ts';
import { edit } from './commands.ts';
import { boardApi, frameOf } from './frames.ts';
import { announce } from './announce.ts';
import { currentViewContext, deliveryNotice, templateOf } from './agent.ts';
import { isElementLocked } from '../lib/locks.ts';
import { isLockedObject } from '@openartifactsai/design-core';
import { patchNote } from './video-note.ts';
import {
  BRUSH_DEFAULT,
  CUTOUT_ATTRIBUTE,
  PICTURE_WORDS,
  askedCutouts,
  markCutoutAsked,
  originalOf,
  parseOutline,
  rememberOriginal,
  strokeDabs,
  workingScale,
  type BrushMode,
  type Outline,
} from '../lib/picture-cut.ts';

/** The `<img>` being edited: where it is, and the picture it showed when the edit began. */
export interface PictureTarget {
  board: string;
  tid: number;
  path: number[];
  src: string;
}

/** The picture at working size: the original and what of it is kept. */
interface Working {
  width: number;
  height: number;
  /** The size of the picture shown when the edit began. */
  natural: { width: number; height: number };
  original: HTMLCanvasElement;
  /** Opaque where the picture is kept. */
  mask: HTMLCanvasElement;
  /** What Reset to original goes back to. */
  originalRef: string;
}

interface PictureEditState {
  /** The picture under the brush. */
  brush: PictureTarget | null;
  mode: BrushMode;
  /** The brush's diameter in screen pixels. */
  size: number;
  /** Strokes that can be undone. */
  strokes: number;
  saving: boolean;
  /** Bumped when the brush's pixels change, to redraw. */
  drawn: number;
  /** Pictures waiting for the agent's outline. */
  asked: Record<string, number>;
}

export const usePictureEdit = create<PictureEditState>(() => ({
  brush: null,
  mode: 'erase',
  size: BRUSH_DEFAULT,
  strokes: 0,
  saving: false,
  drawn: 0,
  asked: {},
}));

let working: Working | null = null;
let undoSteps: ImageData[] = [];
const UNDO_LIMIT = 30;

/** The working pictures of the brush (for the overlay to draw). */
export const brushPictures = (): Working | null => working;

const canvasOf = (width: number, height: number): HTMLCanvasElement => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
};
const context = (canvas: HTMLCanvasElement): CanvasRenderingContext2D => canvas.getContext('2d')!;

/** The picture's address, as its artboard's frame resolves it. */
export function pictureUrl(board: string, src: string): string {
  let base = location.href;
  try {
    base = frameOf(board)?.contentDocument?.baseURI ?? base;
  } catch {
    // A frame we can't read: the page's own address.
  }
  return new URL(src, base).href;
}

async function loadImage(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

/** Whether a picture's file is one the editor can rewrite and the agent can read (not from another site). */
export function isEditablePicture(src: string | undefined): src is string {
  if (!src) return false;
  const value = src.trim().toLowerCase();
  return !(value.startsWith('data:') || value.startsWith('http:') || value.startsWith('https:') || value.startsWith('//') || value.startsWith('blob:'));
}

/** Reads the picture (and the original it was made from, when known) into working canvases. */
async function prepare(locate: (src: string) => string, src: string): Promise<Working> {
  const shown = await loadImage(locate(src));
  const remembered = originalOf(src);
  const first = remembered ? await loadImage(locate(remembered)).catch(() => null) : null;
  const base = first ?? shown;
  const scale = workingScale(base.naturalWidth, base.naturalHeight);
  const width = Math.max(1, Math.round(base.naturalWidth * scale));
  const height = Math.max(1, Math.round(base.naturalHeight * scale));
  const original = canvasOf(width, height);
  context(original).drawImage(base, 0, 0, width, height);
  const mask = canvasOf(width, height);
  // An edit of an original: what it kept is its own transparency.
  if (first) context(mask).drawImage(shown, 0, 0, width, height);
  else context(mask).fillRect(0, 0, width, height);
  return { width, height, natural: { width: shown.naturalWidth, height: shown.naturalHeight }, original, mask, originalRef: first && remembered ? remembered : src };
}

/** Draws the kept picture into `canvas`; with `ghost`, what is erased shows faintly beneath. */
export function drawKept(canvas: HTMLCanvasElement, pictures: Working, ghost = 0): void {
  const ctx = context(canvas);
  ctx.save();
  ctx.globalCompositeOperation = 'copy';
  ctx.drawImage(pictures.original, 0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(pictures.mask, 0, 0, canvas.width, canvas.height);
  if (ghost > 0) {
    ctx.globalCompositeOperation = 'destination-over';
    ctx.globalAlpha = ghost;
    ctx.drawImage(pictures.original, 0, 0, canvas.width, canvas.height);
  }
  ctx.restore();
}

/** The `<img>` of a target as the artboard now has it, and whether it can be edited. */
function currentImage(target: Pick<PictureTarget, 'board' | 'tid' | 'path'>): HtmlElement | null {
  const source = useDocument.getState().boards[target.board]?.source;
  const element = source ? resolveElement(templateOf(source), target.tid, target.path) : null;
  return element?.tag === 'img' ? element : null;
}

function refuse(): void {
  toast.add({ title: PICTURE_WORDS.notEditable });
}

/** Starts the Erase or Restore brush on a picture. */
export async function startBrush(target: Omit<PictureTarget, 'src'>, mode: BrushMode): Promise<void> {
  const state = usePictureEdit.getState();
  if (state.saving) return;
  if (state.brush && state.brush.board === target.board && state.brush.tid === target.tid) {
    usePictureEdit.setState({ mode });
    return;
  }
  const element = currentImage(target);
  const src = element ? attributeValue(element, 'src') : undefined;
  if (!element || isElementLocked(element) || !isEditablePicture(src)) {
    refuse();
    return;
  }
  try {
    working = await prepare((s) => pictureUrl(target.board, s), src);
  } catch {
    refuse();
    return;
  }
  undoSteps = [];
  useView.getState().setCrop(null);
  usePictureEdit.setState({ brush: { ...target, src }, mode, strokes: 0, drawn: usePictureEdit.getState().drawn + 1 });
  announce(uiText('Brush on. Drag on the image. Press Enter when done.'));
}

export const setBrushMode = (mode: BrushMode): void => usePictureEdit.setState({ mode });
export const setBrushSize = (size: number): void => usePictureEdit.setState({ size });

/** Begins a stroke: what the mask was is kept for Undo stroke. */
export function beginStroke(): void {
  if (!working) return;
  undoSteps.push(context(working.mask).getImageData(0, 0, working.width, working.height));
  if (undoSteps.length > UNDO_LIMIT) undoSteps.shift();
  usePictureEdit.setState({ strokes: undoSteps.length });
}

/** Paints from `from` to `to` (working pixels) with a soft round brush of `radius`. */
export function paintStroke(from: readonly [number, number] | null, to: readonly [number, number], radius: number): void {
  if (!working) return;
  const ctx = context(working.mask);
  const restore = usePictureEdit.getState().mode === 'restore';
  ctx.save();
  ctx.globalCompositeOperation = restore ? 'source-over' : 'destination-out';
  for (const [x, y] of strokeDabs(from, to, radius)) {
    const soft = ctx.createRadialGradient(x, y, radius * 0.8, x, y, radius);
    soft.addColorStop(0, 'rgba(0,0,0,1)');
    soft.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = soft;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  usePictureEdit.setState((s) => ({ drawn: s.drawn + 1 }));
}

/** Takes back the last stroke. */
export function undoStroke(): void {
  const last = undoSteps.pop();
  if (!working || !last) return;
  context(working.mask).putImageData(last, 0, 0);
  usePictureEdit.setState((s) => ({ strokes: undoSteps.length, drawn: s.drawn + 1 }));
}

/** Encodes the kept picture as a PNG and uploads it; resolves to its address. */
async function uploadKept(pictures: Working, name: string): Promise<string> {
  const { assets } = session();
  if (!assets) throw new Error(uiText('This host does not accept uploads.'));
  const canvas = canvasOf(pictures.width, pictures.height);
  drawKept(canvas, pictures);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error(uiText('The picture could not be encoded.'));
  const record = await assets.upload(new File([blob], name, { type: 'image/png' }), { name });
  return record.url;
}

/** A file name for an edited picture, from the one it showed. */
const editedName = (src: string): string => {
  const base = (src.split(/[?#]/)[0] ?? '').split('/').pop() || 'picture';
  return `${base.replace(/\.[a-z0-9]+$/i, '') || 'picture'}-edited.png`;
};

/** Points the picture at `url`, if it still shows `from`; with `extra`, the same undo step changes more. */
function swapSource(target: PictureTarget, url: string, extra?: (key: string) => void): boolean {
  const element = currentImage(target);
  if (!element || attributeValue(element, 'src') !== target.src) return false;
  const key = `picture-edit-${Date.now()}`;
  if (!edit(target.board, { kind: 'attr', target: { tid: target.tid, path: target.path }, name: 'src', value: url }, { coalesce: key })) return false;
  extra?.(key);
  return true;
}

/** Ends the brush: with `save`, the painted picture is saved as a new upload. */
export async function finishBrush(save: boolean): Promise<void> {
  const { brush, strokes, saving } = usePictureEdit.getState();
  if (!brush || saving) return;
  const pictures = working;
  if (!save || !pictures || strokes === 0) {
    working = null;
    undoSteps = [];
    usePictureEdit.setState({ brush: null, strokes: 0 });
    announce(save ? uiText('Image unchanged.') : uiText('Image editing cancelled.'));
    return;
  }
  usePictureEdit.setState({ saving: true });
  try {
    const url = await uploadKept(pictures, editedName(brush.src));
    if (!swapSource(brush, url)) throw new Error('moved');
    rememberOriginal(url, pictures.originalRef);
    working = null;
    undoSteps = [];
    usePictureEdit.setState({ brush: null, strokes: 0, saving: false });
    announce(uiText('Image saved.'));
  } catch {
    usePictureEdit.setState({ saving: false });
    toast.add({ title: PICTURE_WORDS.notSaved });
  }
}

/** Points the picture back at the original it was made from. */
export function resetToOriginal(target: Omit<PictureTarget, 'src'>): void {
  const element = currentImage(target);
  const src = element ? attributeValue(element, 'src') : undefined;
  const original = src ? originalOf(src) : null;
  if (!element || !src || !original) return;
  if (isElementLocked(element)) {
    refuse();
    return;
  }
  if (edit(target.board, { kind: 'attr', target: { tid: target.tid, path: target.path }, name: 'src', value: original })) announce(uiText('Picture reset to its original.'));
}

/** The request that asks the agent for the outline of a picture's subject. */
export function cutoutRequest(board: string, src: string): string {
  return [
    'Remove the background of one picture on this design canvas.',
    `The picture is an <img> in the artboard ${board}; its src is below. Open that file and look at it (scaled to about 1024 px on its longer side is enough). An upload at /_blob/<id> is the file _blobs/<id>.<ext> in the artifact folder; any other src is relative to the artboard's file.`,
    fenceUntrusted(src, { label: 'picture src' }),
    'Find the main subject and what belongs with it (what it holds, wears or stands on). On that <img>, and nowhere else, add ' +
      `${CUTOUT_ATTRIBUTE}="W H; x,y x,y …; x,y …": W and H are the size of the picture as you looked at it, then 40 to 60 points around the subject's outer edge in that size, then one ring of points for each hole through the subject. ` +
      'Change nothing else and save. The open editor cuts the picture out along that outline, saves it as a new picture and removes the attribute. If the picture has no clear subject, say so instead.',
  ].join('\n\n');
}

/** Asks the agent for the outline of the picture's subject; the open editor cuts it out when it arrives. */
export async function removeBackground(target: Omit<PictureTarget, 'src'>): Promise<void> {
  const { agent } = session();
  const element = currentImage(target);
  const src = element ? attributeValue(element, 'src') : undefined;
  if (!element || isElementLocked(element) || !isEditablePicture(src)) {
    refuse();
    return;
  }
  if (!agent) return;
  let result;
  try {
    result = await agent.send({ title: PICTURE_WORDS.removeBackground, text: cutoutRequest(target.board, src), context: { view: currentViewContext() } });
  } catch (error) {
    result = sendFailure(error);
  }
  if (result.status === 'failed') {
    toast.add(deliveryNotice(result));
    return;
  }
  markCutoutAsked(src, true);
  usePictureEdit.setState({ asked: askedCutouts() });
  announce(PICTURE_WORDS.removingBackground);
}

/** Keeps only what is inside the outline in the mask. */
function keepInside(pictures: Working, outline: Outline): void {
  const ctx = context(pictures.mask);
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  ctx.beginPath();
  for (const ring of outline.rings) {
    ring.forEach(([x, y], index) => (index === 0 ? ctx.moveTo(x * pictures.width, y * pictures.height) : ctx.lineTo(x * pictures.width, y * pictures.height)));
    ctx.closePath();
  }
  ctx.fillStyle = '#000';
  ctx.fill('evenodd');
  ctx.restore();
}

/** Outlines being cut, by picture, so each is cut once. */
const cutting = new Set<string>();

/** Cuts a picture out along the outline the agent wrote, then removes the outline. */
async function applyCutout(target: PictureTarget, text: string | undefined): Promise<void> {
  const key = `${target.board}\u0000${target.src}`;
  if (cutting.has(key)) return;
  cutting.add(key);
  markCutoutAsked(target.src, false);
  usePictureEdit.setState({ asked: askedCutouts() });
  const removeMark = (coalesce?: string): boolean =>
    edit(target.board, { kind: 'attr', target: { tid: target.tid, path: target.path }, name: CUTOUT_ATTRIBUTE, value: null }, coalesce ? { coalesce } : {});
  try {
    const outline = parseOutline(text);
    if (!outline) throw new Error('outline');
    const pictures = await prepare((s) => pictureUrl(target.board, s), target.src);
    keepInside(pictures, outline);
    const url = await uploadKept(pictures, editedName(target.src));
    if (!swapSource(target, url, (coalesce) => removeMark(coalesce))) throw new Error('moved');
    rememberOriginal(url, pictures.originalRef);
    announce(uiText('Background removed.'));
  } catch {
    removeMark();
    toast.add({ title: PICTURE_WORDS.cutoutFailed });
  } finally {
    cutting.delete(key);
  }
}

/* ---------------------- pictures placed on the canvas --------------------- */

/** A picture placed on the canvas, outside any artboard, shows at the editor's own address. */
const noteUrl = (src: string): string => new URL(src, location.href).href;

/** The picture of a note that Remove background and Reset to original can change; `null` for anything else. */
function notePicture(id: string): { src: string } | null {
  const note = useDocument.getState().canvas.notes[id];
  if (!note || note.kind !== 'image' || note.video || !isEditablePicture(note.src)) return null;
  return { src: note.src };
}

/** The request that asks the agent for the outline of a canvas picture's subject. */
export function noteCutoutRequest(id: string, src: string): string {
  return [
    'Remove the background of one picture on this design canvas.',
    `The picture is placed on the canvas itself, outside any artboard: it is the entry "${id}" of \`notes\` in project/canvas.json, and its src is below. Open that file and look at it (scaled to about 1024 px on its longer side is enough). An upload at /_blob/<id> is the file _blobs/<id>.<ext> in the artifact folder.`,
    fenceUntrusted(src, { label: 'picture src' }),
    'Find the main subject and what belongs with it (what it holds, wears or stands on). On that entry, and nowhere else, add ' +
      `"cutout": "W H; x,y x,y …; x,y …", keeping its other keys: W and H are the size of the picture as you looked at it, then 40 to 60 points around the subject's outer edge in that size, then one ring of points for each hole through the subject. ` +
      'Change nothing else and save. The open editor cuts the picture out along that outline, saves it as a new picture and removes the key. If the picture has no clear subject, say so instead.',
  ].join('\n\n');
}

/** Asks the agent for the outline of a canvas picture's subject; the open editor cuts it out when it arrives. */
export async function removeNoteBackground(id: string): Promise<void> {
  const { agent } = session();
  const picture = notePicture(id);
  // A locked picture keeps its picture, as one in an artboard does.
  if (!picture || isLockedObject(useDocument.getState().canvas.notes[id])) {
    refuse();
    return;
  }
  if (!agent) return;
  let result;
  try {
    result = await agent.send({ title: PICTURE_WORDS.removeBackground, text: noteCutoutRequest(id, picture.src), context: { view: currentViewContext() } });
  } catch (error) {
    result = sendFailure(error);
  }
  if (result.status === 'failed') {
    toast.add(deliveryNotice(result));
    return;
  }
  markCutoutAsked(picture.src, true);
  usePictureEdit.setState({ asked: askedCutouts() });
  announce(PICTURE_WORDS.removingBackground);
}

/** Points a canvas picture back at the original it was made from. */
export function resetNoteToOriginal(id: string): void {
  const picture = notePicture(id);
  const original = picture ? originalOf(picture.src) : null;
  if (!picture || !original) return;
  if (isLockedObject(useDocument.getState().canvas.notes[id])) {
    refuse();
    return;
  }
  patchNote(id, { src: original, cutout: undefined }, 'Reset picture');
  announce(uiText('Picture reset to its original.'));
}

/** Cuts a canvas picture out along the outline the agent wrote: the new picture and the outline gone are one step. */
async function applyNoteCutout(id: string, src: string, text: string): Promise<void> {
  const key = `note\u0000${id}\u0000${src}`;
  if (cutting.has(key)) return;
  cutting.add(key);
  markCutoutAsked(src, false);
  usePictureEdit.setState({ asked: askedCutouts() });
  try {
    const outline = parseOutline(text);
    if (!outline) throw new Error('outline');
    const pictures = await prepare(noteUrl, src);
    keepInside(pictures, outline);
    const url = await uploadKept(pictures, editedName(src));
    if (useDocument.getState().canvas.notes[id]?.src !== src) throw new Error('moved');
    patchNote(id, { src: url, cutout: undefined }, PICTURE_WORDS.removeBackground);
    rememberOriginal(url, pictures.originalRef);
    announce(uiText('Background removed.'));
  } catch {
    if (useDocument.getState().canvas.notes[id]?.cutout !== undefined) patchNote(id, { cutout: undefined });
    toast.add({ title: PICTURE_WORDS.cutoutFailed });
  } finally {
    cutting.delete(key);
  }
}

/** Looks for outlines on pictures this browser asked about. */
function scanForCutouts(): void {
  const asked = askedCutouts();
  if (Object.keys(asked).length === 0) return;
  const { boards, canvas } = useDocument.getState();
  for (const [id, note] of Object.entries(canvas.notes)) {
    if (note.kind !== 'image' || note.video || typeof note.cutout !== 'string' || !note.src || !(note.src in asked)) continue;
    void applyNoteCutout(id, note.src, note.cutout);
  }
  for (const [board, entry] of Object.entries(boards)) {
    if (!entry?.source) continue;
    const model = templateOf(entry.source);
    walkElements(model.nodes, (element) => {
      if (element.tag !== 'img') return;
      const mark = attributeValue(element, CUTOUT_ATTRIBUTE);
      const src = attributeValue(element, 'src');
      if (mark === undefined || !src || !(src in asked)) return;
      const tid = model.tidOf.get(element);
      if (tid === undefined) return;
      void applyCutout({ board, tid, path: elementPath(model, element), src }, mark);
    });
  }
}

let stopWatching: (() => void) | null = null;

/** Watches for the outlines the agent writes, while any picture waits for one. */
export function startPictureCutouts(): void {
  if (stopWatching) return;
  usePictureEdit.setState({ asked: askedCutouts() });
  stopWatching = useDocument.subscribe((state, before) => {
    if (state.boards !== before.boards || state.canvas !== before.canvas) scanForCutouts();
  });
  // A picture whose wait ran out stops showing as waiting.
  setInterval(() => {
    const asked = askedCutouts();
    if (Object.keys(asked).length !== Object.keys(usePictureEdit.getState().asked).length) usePictureEdit.setState({ asked });
  }, 60_000);
  scanForCutouts();
}

/** The fit of a picture as written (`fill` when not set). */
export const pictureFit = (element: HtmlElement): string => styleMap(attributeValue(element, 'style') ?? '')['object-fit'] ?? 'fill';

/** Hides the real picture while the brush shows its own; `null` shows it again. */
export function hideRealPicture(target: PictureTarget | null, hidden: boolean): void {
  if (!target) return;
  boardApi(target.board)?.preview(target.tid, hidden ? { opacity: '0' } : null);
}
