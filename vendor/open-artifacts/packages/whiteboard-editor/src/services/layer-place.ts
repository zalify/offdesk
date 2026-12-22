/**
 * Moving and resizing the picked layer of a drawing: arrow keys, ⌘/Ctrl
 * arrow keys, a drag on the layer and its corner handles. A gesture shows
 * where the layer is going and writes once at its end (a burst of keys
 * ends when they stop for a moment), as one undo step.
 */

import {
  cornerFactor,
  drawingLayerAlone,
  drawingLayerMatrix,
  drawingPlacement,
  elementTurn,
  findDrawingLayer,
  isElementLocked,
  isLayerEditRefusal,
  layerTextEdit,
  placeLayer,
  sameLayerMatrix,
  setDrawingLayerMatrix,
  svgToBase64DataUrl,
  type ElementId,
  type HeldLayer,
  type ImageElement,
  type LayerCorner,
  type LayerGesture,
  type LayerRef,
  type SvgMatrix,
} from '@openartifactsai/whiteboard-core';
import { LAYER_EDIT_LABELS, layerResizedMessage } from '../lib/layer-picking.ts';
import { partMovedMessage, partWayOf, type PartWay } from '../lib/screen-parts.ts';
import { SIZE_UNCHANGED_MESSAGE } from '../selection/key-shape.ts';
import { useBoard } from '../state/board.ts';
import { useLayerPreview, type LayerPreview } from '../state/layer-preview.ts';
import { drawnImageSrc, type DrawnPen } from '../export/drawn-svg.ts';
import { useSelection } from '../state/selection.ts';
import type { Gesture, PointerSample } from '../tools/gesture.ts';
import { LOCKED_MESSAGE, announce, refuse } from './announce.ts';
import { beginLayerStep, layerEditAllowed, pickedDrawingLayer, refuseLayerEdit, seedDrawingEdit, writeLayeredDrawing, type LayerPress, type PickedDrawingLayer } from './drawing-layers.ts';

/** Arrow keys on a layer that come this close together are one move, written and said once. */
export const LAYER_KEY_SETTLE_MS = 400;
/** How far, in screen pixels, a press on a layer travels before it drags it. */
export const LAYER_DRAG_SLOP_PX = 3;
/** A layer frame smaller than this on screen, under a finger, has one handle, at its bottom right. */
export const LAYER_FOUR_HANDLES_MIN_PX = 80;

type LayerChange = 'move' | 'resize';

interface Held {
  id: ElementId;
  ref: LayerRef;
  name: string;
  layer: HeldLayer;
  element: ImageElement;
}

function heldOf(picked: PickedDrawingLayer): Held | undefined {
  const { drawing, layer, shape } = picked;
  const place = drawingLayerMatrix(drawing.svg, layer);
  if (place === undefined) return undefined;
  return { id: drawing.element.id, ref: { n: layer.n, id: layer.id }, name: layer.name, element: drawing.element, layer: { place, box: shape.box, size: drawing.shapes.size } };
}

/** A board offset as an offset in a drawing's own units, along its turn. */
export function drawingOffset(element: ImageElement, size: readonly [number, number], dx: number, dy: number): [number, number] {
  const scale = drawingPlacement(element.w, element.h, size, element.crop).scale;
  const radians = (-elementTurn(element) * Math.PI) / 180;
  return [(dx * Math.cos(radians) - dy * Math.sin(radians)) / scale, (dx * Math.sin(radians) + dy * Math.cos(radians)) / scale];
}

function show(held: Held, next: SvgMatrix): void {
  const current = useLayerPreview.getState().preview;
  const alone = current?.id === held.id && current.ref.n === held.ref.n ? current.alone : drawingLayerAloneOf(held);
  useLayerPreview.setState({ preview: { id: held.id, ref: held.ref, held: held.layer, next, alone } });
}

function drawingLayerAloneOf(held: Held): string | undefined {
  const element = useBoard.getState().byId.get(held.id);
  const svg = element?.type === 'image' ? pickedDrawingLayer()?.drawing.svg : undefined;
  return svg === undefined ? undefined : drawingLayerAlone(svg, held.ref);
}

function clearPreview(): void {
  if (useLayerPreview.getState().preview !== null) useLayerPreview.setState({ preview: null });
}

/** Writes the layer's new matrix as one undo step and says so; `false` when nothing was written. */
function write(held: Held, next: SvgMatrix, change: LayerChange, said: string): boolean {
  clearPreview();
  if (sameLayerMatrix(next, held.layer.place)) return false;
  const element = useBoard.getState().byId.get(held.id);
  if (element === undefined) return refuseLayerEdit('gone');
  if (isElementLocked(element)) return refuse(LOCKED_MESSAGE);
  if (!layerEditAllowed()) return false;
  beginLayerStep();
  let texts: { before: string; after: string } | undefined;
  const written = writeLayeredDrawing(held.id, (svg) => {
    const layer = findDrawingLayer(svg, held.ref);
    if (layer === undefined) return 'gone';
    const changed = setDrawingLayerMatrix(svg, held.ref, next);
    if (isLayerEditRefusal(changed) || changed === svg) return changed;
    const after = findDrawingLayer(changed, held.ref);
    if (after !== undefined) texts = { before: svg.slice(layer.from, layer.to), after: changed.slice(after.from, after.to) };
    return changed;
  });
  if (written === false) return false;
  if (isLayerEditRefusal(written)) return refuseLayerEdit(written);
  if (texts !== undefined) seedDrawingEdit(held.id, LAYER_EDIT_LABELS[change], layerTextEdit(held.ref, texts.before, texts.after));
  announce(said);
  return true;
}

/* ------------------------------------------------------------------------ */
/* Keys                                                                     */
/* ------------------------------------------------------------------------ */

interface KeyBurst {
  held: Held;
  change: LayerChange;
  /** A move's offset so far, in the drawing's units. */
  by: [number, number];
  /** A resize's factor so far. */
  times: number;
  way: PartWay | undefined;
  next: SvgMatrix;
  timer: ReturnType<typeof setTimeout> | undefined;
}

let burst: KeyBurst | undefined;

function sameHeld(one: Held, other: PickedDrawingLayer): boolean {
  return one.id === other.drawing.element.id && one.ref.n === other.layer.n && one.ref.id === other.layer.id;
}

/** Writes the keys pressed so far, if any. */
export function settleLayerKeys(): void {
  const done = burst;
  if (done === undefined) return;
  burst = undefined;
  clearTimeout(done.timer);
  const said = done.change === 'move' ? partMovedMessage(done.held.name, done.way) : layerResizedMessage(done.held.name);
  if (!write(done.held, done.next, done.change, said)) clearPreview();
}

function burstFor(picked: PickedDrawingLayer, change: LayerChange): KeyBurst | undefined {
  if (burst !== undefined && (burst.change !== change || !sameHeld(burst.held, picked))) settleLayerKeys();
  if (burst !== undefined) return burst;
  if (!layerEditAllowed()) return undefined;
  const held = heldOf(picked);
  if (held === undefined) return undefined;
  burst = { held, change, by: [0, 0], times: 1, way: undefined, next: held.layer.place, timer: undefined };
  return burst;
}

function restartTimer(current: KeyBurst): void {
  clearTimeout(current.timer);
  current.timer = setTimeout(() => {
    if (burst === current) settleLayerKeys();
  }, LAYER_KEY_SETTLE_MS);
}

/** Moves the picked layer by a board offset (an arrow key); `false` when no layer is picked. */
export function nudgePickedLayer(dx: number, dy: number): boolean {
  const picked = pickedDrawingLayer();
  if (picked === undefined) return false;
  const current = burstFor(picked, 'move');
  if (current === undefined) return true;
  const way = partWayOf(dx, dy);
  current.way = current.by[0] === 0 && current.by[1] === 0 ? way : current.way === way ? way : undefined;
  const [ox, oy] = drawingOffset(current.held.element, current.held.layer.size, dx, dy);
  current.by = [current.by[0] + ox, current.by[1] + oy];
  current.next = placeLayer(current.held.layer, { by: current.by });
  show(current.held, current.next);
  restartTimer(current);
  return true;
}

/** Resizes the picked layer by a board step (⌘/Ctrl arrow keys, growing right and down); `false` when no layer is picked. */
export function resizePickedLayer(step: number): boolean {
  const picked = pickedDrawingLayer();
  if (picked === undefined) return false;
  const current = burstFor(picked, 'resize');
  if (current === undefined) return true;
  const { layer, element } = current.held;
  const amount = Math.abs(step) / drawingPlacement(element.w, element.h, layer.size, element.crop).scale;
  const [left, top, right, bottom] = layer.box;
  const times = current.times + (Math.sign(step) * amount) / (Math.max(right - left, bottom - top) || 1);
  const next = placeLayer(layer, { times, corner: 'se' });
  if (sameLayerMatrix(next, current.next)) {
    announce(SIZE_UNCHANGED_MESSAGE);
    if (sameLayerMatrix(current.next, layer.place)) burst = undefined;
    return true;
  }
  current.times = times;
  current.next = next;
  show(current.held, next);
  restartTimer(current);
  return true;
}

/* ------------------------------------------------------------------------ */
/* Pointer                                                                  */
/* ------------------------------------------------------------------------ */

/** A drag of the layer picked when it starts (`begin` picks it, and says whether it may move), or a tap (`tap`). */
function dragGesture(start: PointerSample, change: LayerChange, toGesture: (held: Held, by: [number, number], shift: boolean) => LayerGesture, begin?: () => boolean, tap?: () => void): Gesture {
  let held: Held | undefined;
  let moved = false;
  let next: SvgMatrix | undefined;
  return {
    cursor: change === 'move' ? 'move' : undefined,
    move(sample) {
      if (!moved) {
        if (Math.hypot(sample.screen.x - start.screen.x, sample.screen.y - start.screen.y) < LAYER_DRAG_SLOP_PX) return;
        moved = true;
        const picked = begin?.() === false ? undefined : pickedDrawingLayer();
        held = picked && heldOf(picked);
      }
      if (held === undefined) return;
      const by = drawingOffset(held.element, held.layer.size, sample.board.x - start.board.x, sample.board.y - start.board.y);
      next = placeLayer(held.layer, toGesture(held, by, sample.event.shiftKey));
      show(held, next);
    },
    up() {
      if (!moved) {
        tap?.();
        return;
      }
      if (held === undefined || next === undefined) return clearPreview();
      write(held, next, change, change === 'move' ? partMovedMessage(held.name, undefined) : layerResizedMessage(held.name));
    },
    cancel() {
      clearPreview();
    },
  };
}

/** A press on a drawing while one of its layers is picked: drags a layer, or picks another on a tap. */
export function layerDragGesture(sample: PointerSample, press: LayerPress, canMove: boolean): Gesture {
  settleLayerKeys();
  return dragGesture(
    sample,
    'move',
    (_held, [dx, dy], shift) => ({ by: shift ? (Math.abs(dx) >= Math.abs(dy) ? [dx, 0] : [0, dy]) : [dx, dy] }),
    () => {
      press.choose();
      return canMove;
    },
    () => press.tap(),
  );
}

/** Resizes the picked layer from a press on one of its corner handles. */
export function layerCornerGesture(sample: PointerSample, corner: LayerCorner): Gesture | null {
  settleLayerKeys();
  if (pickedDrawingLayer() === undefined || !layerEditAllowed()) return null;
  return dragGesture(sample, 'resize', (held, by) => ({ times: cornerFactor(held.layer.box, corner, by), corner }));
}

/** The corners the picked layer's frame offers handles on, for a frame `px` wide and high on screen. */
export function layerHandleCorners(px: { w: number; h: number }, coarse: boolean): readonly LayerCorner[] {
  return coarse && Math.min(px.w, px.h) < LAYER_FOUR_HANDLES_MIN_PX ? ['se'] : ['nw', 'ne', 'se', 'sw'];
}

/** Writes pending arrow-key changes when the pick moves on or another key or a press comes, and drops a preview left behind. */
export function startLayerPlace(): () => void {
  const off = useSelection.subscribe((state, previous) => {
    if (state.layer === previous.layer && state.ids === previous.ids) return;
    settleLayerKeys();
    const preview = useLayerPreview.getState().preview;
    if (preview !== null && (state.layer?.el !== preview.id || state.layer.n !== preview.ref.n)) clearPreview();
  });
  const onPointerDown = (): void => settleLayerKeys();
  if (typeof window !== 'undefined') window.addEventListener('pointerdown', onPointerDown, true);
  return () => {
    off();
    if (typeof window !== 'undefined') window.removeEventListener('pointerdown', onPointerDown, true);
    settleLayerKeys();
    clearPreview();
  };
}

/** The picked layer alone, drawn where a gesture is taking it, in its drawing's look. */
export function layerPreviewSrc(preview: LayerPreview, element: ImageElement, pen: DrawnPen): string | undefined {
  if (preview.alone === undefined) return undefined;
  const moved = setDrawingLayerMatrix(preview.alone, { n: 0, id: preview.ref.id }, preview.next);
  if (isLayerEditRefusal(moved)) return undefined;
  return drawnImageSrc({ src: svgToBase64DataUrl(moved), style: element.style }, pen);
}
