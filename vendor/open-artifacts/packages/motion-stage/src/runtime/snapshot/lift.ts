/*
 * An export's frame can take a painted backdrop out of its snapshot. Writing a full-size backdrop into the SVG as a PNG
 * costs most of such a frame (the PNG is encoded here, sent, and decoded again by the raster frame), so when the
 * backdrop is what everything else is drawn over, its pixels go along as a picture of their own and the export draws
 * the snapshot on top of it. A backdrop is taken out only when that draws the same frame: it covers the whole frame
 * with an opaque color under its paint, nothing on the stage is drawn beneath it, and nothing around it fades,
 * blends, filters, clips or moves it.
 */

/** A box in the film's own pixels. */
export interface FilmBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A box on screen, as getBoundingClientRect gives it. */
export interface ScreenBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Below a hundredth of a pixel a box is taken to reach the frame's edge. */
const EDGE = 0.01;

/** Whether `box` covers the whole `width` × `height` frame. */
export function coversFrame(box: FilmBox, width: number, height: number): boolean {
  return box.w > 0 && box.h > 0 && box.x <= EDGE && box.y <= EDGE && box.x + box.w >= width - EDGE && box.y + box.h >= height - EDGE;
}

/**
 * `shown` in the film's pixels, given where the stage is on screen (`stage`) and its own width. Null when the stage is
 * not drawn at a size.
 */
export function inFilmPixels(shown: ScreenBox, stage: ScreenBox, width: number): FilmBox | null {
  const k = stage.width / width;
  if (!(k > 0) || !Number.isFinite(k)) return null;
  return { x: (shown.x - stage.x) / k, y: (shown.y - stage.y) / k, w: shown.width / k, h: shown.height / k };
}

/** Whether a CSS color, as getComputedStyle gives it, has no transparency. */
export function opaqueColor(color: string): boolean {
  const parts = /^rgba?\(([^)]*)\)$/.exec(color.trim().toLowerCase());
  if (parts === null) return false;
  const values = (parts[1] ?? '').split(/[\s,/]+/).filter((part) => part !== '');
  if (values.length === 3) return true;
  if (values.length !== 4) return false;
  const alpha = values[3] ?? '';
  return alpha.endsWith('%') ? Number.parseFloat(alpha) >= 100 : Number.parseFloat(alpha) >= 1;
}

/** Whether an element draws what is inside it as it is: no fade, blend, filter, clip or mask. */
function plainGroup(style: CSSStyleDeclaration): boolean {
  const none = (value: string): boolean => value === 'none' || value === '';
  return style.opacity === '1' && none(style.filter) && none(style.backdropFilter) && (style.mixBlendMode === 'normal' || style.mixBlendMode === '') && none(style.clipPath) && none(style.maskImage);
}

const drawsNothing = (element: Element): boolean => element.getClientRects().length === 0;

/** Whether an element draws what is inside it as a layer of its own (a stacking context). */
function ownLayer(style: CSSStyleDeclaration): boolean {
  return style.isolation === 'isolate' || (style.position !== 'static' && style.zIndex !== 'auto');
}

/** Whether a later sibling of a layer drawn at z-index 0 is drawn over that layer, as the page lays layers. */
function drawnOver(element: Element): boolean {
  if (drawsNothing(element)) return true;
  const style = getComputedStyle(element);
  return style.position !== 'static' || style.isolation === 'isolate' || style.opacity !== '1' || style.transform !== 'none';
}

const hasText = (parent: Element): boolean => [...parent.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim() !== '');

/**
 * The backdrop an export's frame can take out of the stage's snapshot, or null. As FX.backdrop sets it up: a canvas
 * below everything else (a negative z-index) in a box that is a layer of its own, drawn at z-index 0. Under it, then,
 * lie only that box's own background and what the page draws before the box: the backgrounds of the boxes around it,
 * and what comes before it or is laid flat beside it. Those must draw nothing, and the boxes around it must not fade,
 * blend, filter, clip or move it.
 */
export function liftableBackdrop(stage: HTMLElement, width: number, height: number): HTMLCanvasElement | null {
  const canvas = [...stage.querySelectorAll('canvas[data-film-backdrop]')].find((found) => !drawsNothing(found));
  if (!(canvas instanceof HTMLCanvasElement)) return null;
  const own = getComputedStyle(canvas);
  if (own.visibility !== 'visible' || own.transform !== 'none' || !own.zIndex.startsWith('-') || !plainGroup(own) || !opaqueColor(own.backgroundColor)) return null;
  const box = inFilmPixels(canvas.getBoundingClientRect(), stage.getBoundingClientRect(), width);
  if (box === null || !coversFrame(box, width, height)) return null;
  const into = canvas.parentElement;
  if (into === null || !stage.contains(into)) return null;
  for (let at: Element = into; ; ) {
    const style = getComputedStyle(at);
    if (!plainGroup(style)) return null;
    if (at === stage) break;
    if (style.transform !== 'none' || !(style.zIndex === 'auto' || style.zIndex === '0')) return null;
    if (at === into && !ownLayer(style)) return null;
    for (let before = at.previousElementSibling; before !== null; before = before.previousElementSibling) if (!drawsNothing(before)) return null;
    for (let after = at.nextElementSibling; after !== null; after = after.nextElementSibling) if (!drawnOver(after)) return null;
    const parent = at.parentElement;
    if (parent === null || hasText(parent)) return null;
    at = parent;
  }
  // Nothing else is put below by a negative z-index, but other backdrops, each below the box it is in.
  for (const element of stage.querySelectorAll('*')) {
    if (element === canvas || !getComputedStyle(element).zIndex.startsWith('-')) continue;
    const parent = element.parentElement;
    if (!element.matches('canvas[data-film-backdrop]') || parent === null || !ownLayer(getComputedStyle(parent))) return null;
  }
  return canvas;
}

/**
 * The backdrop as the export draws it under the snapshot: `pw` × `ph` pixels, its color under its paint, where it is
 * on the stage. Null when this browser cannot make the picture at once.
 */
export function liftedPicture(canvas: HTMLCanvasElement, stage: HTMLElement, width: number, pw: number, ph: number): ImageBitmap | null {
  if (typeof OffscreenCanvas !== 'function') return null;
  const box = inFilmPixels(canvas.getBoundingClientRect(), stage.getBoundingClientRect(), width);
  if (box === null) return null;
  const k = pw / width;
  try {
    const picture = new OffscreenCanvas(pw, ph);
    const context = picture.getContext('2d');
    if (context === null) return null;
    context.fillStyle = getComputedStyle(canvas).backgroundColor;
    context.fillRect(box.x * k, box.y * k, box.w * k, box.h * k);
    context.drawImage(canvas, box.x * k, box.y * k, box.w * k, box.h * k);
    return picture.transferToImageBitmap();
  } catch {
    return null;
  }
}

/**
 * In a snapshot's copy of the stage (`clone`, which mirrors `stage`), the boxes around a taken-out backdrop draw no
 * background: the backdrop hid them, and the picture drawn under the snapshot must show through.
 */
export function clearUnder(stage: HTMLElement, clone: HTMLElement, canvas: HTMLCanvasElement): void {
  const path: number[] = [];
  for (let at: Element = canvas; at !== stage; ) {
    const parent = at.parentElement;
    if (parent === null) return;
    path.unshift([...parent.children].indexOf(at));
    at = parent;
  }
  const chain: Element[] = [clone];
  let copy: Element = clone;
  for (const index of path.slice(0, -1)) {
    const next = copy.children[index];
    if (next === undefined) return;
    chain.push(next);
    copy = next;
  }
  for (const element of chain) {
    if (!(element instanceof HTMLElement)) continue;
    element.style.setProperty('background', 'none', 'important');
    element.style.setProperty('border-color', 'transparent', 'important');
    element.style.setProperty('box-shadow', 'none', 'important');
  }
}
