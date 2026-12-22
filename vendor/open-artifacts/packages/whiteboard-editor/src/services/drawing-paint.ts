/**
 * Drawing on a drawing: opening a drawing for it (the Draw button, the Pen
 * tool or P while the drawing is selected), the strokes the pen lays on it
 * (`paintPress`, run by the Pen tool while a drawing is open), filling a
 * shape with a tap of the fill tool or from the keyboard, clearing,
 * hiding and showing its edits. Strokes are kept on the drawing by key
 * (`brushed`); each stroke, fill, clear and hide is an undo step of its own
 * that undoes only that edit, so edits others made meanwhile stay.
 * Painting ends when another tool is taken up, the drawing can no longer
 * be drawn on, or a press lands off it (which selects it again).
 */

import {
  changeRefills,
  decodeSvgDataUrl,
  drawingEditStyle,
  drawingFillShapes,
  drawingLayersOf,
  drawingLayerName,
  drawingPlacement,
  drawingStrokePen,
  drawingStrokesFit,
  drawingStrokeWidth,
  elementTurn,
  encodeReplaySamples,
  imageDrawingLook,
  isRefillRecord,
  isWetDrawingStyle,
  matchingRefills,
  MAX_RECOLORED_SHAPES,
  nextDrawingStrokeKey,
  pairedDrawingStrokeKey,
  normalizeImageSource,
  refillDrawing,
  refillFor,
  refillsOf,
  refillsOnLayer,
  svgToBase64DataUrl,
  BOARD_THEME_COLORS,
  DRAWING_EDIT_LIMITS,
  type BoardElement,
  type DrawingStroke,
  type DrawingStrokeStyle,
  type DrawingStrokeTool,
  type ElementId,
  type FillShape,
  type ImageElement,
} from '@openartifactsai/whiteboard-core';
import { drawnImagePenFor } from '../export/drawn-svg.ts';
import { drawnNibCursor } from '../lib/nib-cursor.ts';
import { screenToBoard } from '../lib/camera.ts';
import type { DrawingFrame } from '../lib/layer-picking.ts';
import { drawingPointAt } from '../lib/layer-picking.ts';
import {
  PAINT_MESSAGES,
  PAINT_SIZE_NAMES,
  PAINT_STEP_LABELS,
  colorShapeAt,
  drawingLayerSeats,
  drawingSize,
  drawingPalette,
  editsOnLayerMessage,
  eraserAimAt,
  erasedMessage,
  layerIdAt,
  pointOnLayer,
  strokeOnLayer,
  type EraserAim,
  type LayerSeat,
  shapeColorMessage,
  startingColor,
  strokeAddedMessage,
  strokeStepLabel,
  visibleColorShapes,
} from '../lib/drawing-paint.ts';
import type { ToolPick } from '../lib/tools.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { useDrawingPaint, type PaintKit } from '../state/drawing-paint.ts';
import { useSelection } from '../state/selection.ts';
import { useTheme } from '../state/theme.ts';
import { useTool } from '../state/tool.ts';
import type { Gesture, PointerSample } from '../tools/gesture.ts';
import { canEditBoard, patchElements } from './actions.ts';
import { announce, fail } from './announce.ts';
import { beginLayerStep, layerEditAllowed, pickedDrawingLayer, seedLayerStep } from './drawing-layers.ts';
import { useBoardRecovery } from './load-recovery.ts';
import { wetPaintReady } from './wet-strokes.ts';

/* ------------------------------------------------------------------------ */
/* What can be drawn on                                                     */
/* ------------------------------------------------------------------------ */

/** The style a drawing is drawn on in, or `undefined` when it cannot be drawn on now (read-only board, paused pictures, not a drawing). */
export function paintStyleOf(element: BoardElement | undefined): DrawingStrokeStyle | undefined {
  if (element?.type !== 'image' || !canEditBoard() || drawingSize(element.src) === undefined) return undefined;
  return drawingEditStyle(element, imageDrawingLook(element), useBoardRecovery.getState().paused);
}

/** The single selected drawing that can be drawn on now, if any. */
export function paintableSelection(): ImageElement | undefined {
  const { ids } = useSelection.getState();
  const element = ids.length === 1 ? useBoard.getState().byId.get(ids[0]!) : undefined;
  return element?.type === 'image' && paintStyleOf(element) !== undefined ? element : undefined;
}

/** A drawing's frame for placing its viewBox on the board. */
export function paintFrame(element: ImageElement): DrawingFrame {
  return { x: element.x, y: element.y, w: element.w, h: element.h, turn: elementTurn(element), ...(element.crop !== undefined ? { crop: element.crop } : {}) };
}

/** Whether the drawing's ink is light (a chalk pen on a dark board, but for watercolor). */
export function paintsDark(element: ImageElement, style: DrawingStrokeStyle): boolean {
  const pen = drawnImagePenFor(element, useBoard.getState().board.content.elements, useTheme.getState().scheme);
  return pen === 'chalk' && style !== 'watercolor';
}

/** The color a stroke shows in: `ink` is the drawing's ink. */
export function paintColor(color: string, dark: boolean): string {
  return color === 'ink' ? BOARD_THEME_COLORS[dark ? 'dark' : 'light'].ink : color;
}

/** The colors the tray offers on a drawing. */
export function paletteOf(element: ImageElement, style: DrawingStrokeStyle, dark: boolean): string[] {
  const svg = decodeSvgDataUrl(element.src);
  const fills = (svg === undefined ? [] : drawingFillShapes(svg)).map((shape) => {
    const xs = shape.contours.flatMap((contour) => contour.filter((_, index) => index % 2 === 0));
    const ys = shape.contours.flatMap((contour) => contour.filter((_, index) => index % 2 === 1));
    return { color: shape.color, area: (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys)) };
  });
  return drawingPalette(fills, style, dark);
}

/** The color a tool draws with on the open drawing: the one picked on it, else where the tool starts. */
export function toolColor(element: ImageElement, tool: DrawingStrokeTool, palette: readonly string[], style: DrawingStrokeStyle): string {
  const { colors } = useDrawingPaint.getState();
  return (colors.in === element.id ? colors.picked[tool] : undefined) ?? startingColor(tool, style, palette);
}

/** The layer ids of a drawing that a stroke may be kept to. */
function layerIdsOf(element: ImageElement): string[] {
  const svg = decodeSvgDataUrl(element.src);
  return (svg === undefined ? undefined : drawingLayersOf(svg))?.map((layer) => layer.id) ?? [];
}

/** A layer's name for people, from its id. */
export function layerNameOf(id: string): string {
  return drawingLayerName(id) || id;
}

/* ------------------------------------------------------------------------ */
/* Opening and closing                                                      */
/* ------------------------------------------------------------------------ */

/** The open drawing, while it can still be drawn on. */
export function paintingElement(): ImageElement | undefined {
  const on = useDrawingPaint.getState().on;
  const element = on === null ? undefined : useBoard.getState().byId.get(on.id);
  return element?.type === 'image' && paintStyleOf(element) !== undefined ? element : undefined;
}

/**
 * Opens a drawing for drawing on (kept to one of its layers when `layer`
 * names one): takes up the Pen tool and clears the selection. A drawing
 * whose edits are hidden shows them first. `false` when it cannot be.
 */
export function openPainting(id: ElementId, layer?: string): boolean {
  const element = useBoard.getState().byId.get(id);
  const style = paintStyleOf(element);
  if (element?.type !== 'image' || style === undefined) return false;
  if (element.brushedOff === true && !showDrawingEdits(id, true)) return false;
  const kept = layer !== undefined && layerIdsOf(element).includes(layer) ? layer : undefined;
  useDrawingPaint.getState().open({ id, ...(kept !== undefined ? { layer: kept } : {}) });
  useTool.getState().pick({ tool: 'pen' });
  useSelection.getState().clear();
  announce(kept === undefined ? PAINT_MESSAGES.tray : editsOnLayerMessage(layerNameOf(kept)));
  if (isWetDrawingStyle(style) && !wetPaintReady()) fail(PAINT_MESSAGES.notLoaded);
  return true;
}

/** Ends drawing on the open drawing; `reselect` puts the Select tool in hand and selects it again. */
export function closePainting(reselect: boolean): void {
  const on = useDrawingPaint.getState().on;
  if (on === null) return;
  useDrawingPaint.getState().close();
  const tool = useTool.getState().tool;
  if (reselect && (tool === 'pen' || tool === 'select') && useBoard.getState().byId.has(on.id)) {
    useTool.getState().pick({ tool: 'select' });
    useSelection.getState().select([on.id]);
  }
}

/**
 * A tool picked while a drawing is selected or open: the pen opens the
 * selected drawing (`whole` ignores a picked layer; from the keys only the
 * Pen itself does), the eraser while painting is the tray's eraser, and
 * another pen ends painting. `true` when the pick was taken here.
 */
export function pickWhilePainting(next: ToolPick, from: 'button' | 'keys'): boolean {
  if (next.tool !== 'pen') return false;
  const painting = paintingElement();
  if (painting === undefined) {
    const selected = paintableSelection();
    if (selected === undefined || (from === 'keys' && next.pen !== 'pen')) return false;
    const picked = pickedDrawingLayer();
    return openPainting(selected.id, picked?.drawing.element.id === selected.id ? picked.layer.id : undefined);
  }
  if (from === 'button') return false;
  if (next.pen === 'eraser') {
    const { kit, setKit } = useDrawingPaint.getState();
    setKit({ ...kit, tool: 'away' });
    focusTraySlot('away');
    return true;
  }
  if (document.activeElement?.closest('.wb-brush-tray') !== null && document.activeElement !== null) document.getElementById(`wb-${painting.id}`)?.focus({ preventScroll: true });
  closePainting(false);
  return false;
}

/** Moves focus to a tool of the tray, when the focus is in the tray. */
export function focusTraySlot(tool: DrawingStrokeTool): void {
  const tray = document.activeElement?.closest<HTMLElement>('.wb-brush-tray');
  tray?.querySelector<HTMLElement>(`[data-slot="${tool}"]`)?.focus();
}

/** Steps the size of the tool in hand (`1`: thicker), saying the size; `false` when not painting. */
export function stepPaintSize(direction: 1 | -1): boolean {
  if (paintingElement() === undefined) return false;
  const { kit, setKit } = useDrawingPaint.getState();
  const next = kit.size[kit.tool] + direction;
  if (next !== 0 && next !== 1 && next !== 2) return true;
  setKit({ ...kit, size: { ...kit.size, [kit.tool]: next } });
  announce(PAINT_SIZE_NAMES[next]);
  return true;
}

/** Follows the tools and the board: painting ends when another tool is taken up or the drawing can no longer be drawn on. Returns a stop function. */
export function startDrawingPaint(): () => void {
  const check = (): void => {
    const { on } = useDrawingPaint.getState();
    if (on === null) return;
    const { tool, commentMode } = useTool.getState();
    if (tool !== 'pen' || commentMode) closePainting(true);
    else if (paintingElement() === undefined) closePainting(true);
  };
  const hover = (): void => {
    const element = paintingElement();
    const { on, kit, outline, pointed, point } = useDrawingPaint.getState();
    if (element === undefined || on?.layer !== undefined || outline !== null) return;
    const { pointer, camera } = useCamera.getState();
    const name = kit.tool === 'away' && pointer !== null ? layerUnder(element, screenToBoard(camera, pointer)) : undefined;
    if ((name ?? null) !== pointed) point(name ?? null);
  };
  const stops = [
    useTool.subscribe(check),
    useBoard.subscribe((state, previous) => state.byId !== previous.byId && check()),
    useBoardRecovery.subscribe(check),
    useCamera.subscribe((state, previous) => state.pointer !== previous.pointer && hover()),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}

/* ------------------------------------------------------------------------ */
/* Edits                                                                    */
/* ------------------------------------------------------------------------ */

type StrokePatch = Readonly<Record<string, DrawingStroke | undefined>>;

/** Writes strokes by key (`undefined` takes one away) without a step of the board's own. */
function writeStrokes(id: ElementId, patch: StrokePatch): boolean {
  return patchElements(
    [id],
    (element) => {
      if (element.type !== 'image') return element;
      const brushed: Record<string, DrawingStroke> = { ...element.brushed };
      for (const [key, stroke] of Object.entries(patch)) {
        if (stroke === undefined) delete brushed[key];
        else brushed[key] = stroke;
      }
      const { brushed: _brushed, brushedOff, ...rest } = element;
      const keeps = Object.keys(brushed).length > 0;
      const hides = brushedOff === true && (keeps || element.recolored !== undefined);
      return { ...rest, ...(keeps ? { brushed } : {}), ...(hides ? { brushedOff: true as const } : {}) };
    },
    { history: false },
  );
}

/** The patch that undoes `patch` on `before`. */
function undoPatch(patch: StrokePatch, before: Readonly<Record<string, DrawingStroke>> | undefined): StrokePatch {
  return Object.fromEntries(Object.keys(patch).map((key) => [key, before?.[key]]));
}

/** Adds strokes and records their step. */
function addStrokes(element: ImageElement, strokes: Record<string, DrawingStroke>, label: string): boolean {
  beginLayerStep();
  if (!writeStrokes(element.id, strokes)) return false;
  const back = undoPatch(strokes, element.brushed);
  seedLayerStep({ label, do: () => void writeStrokes(element.id, strokes), undo: () => void writeStrokes(element.id, back) });
  return true;
}

/** Says the drawing is full, and how to make room. */
function sayFull(): void {
  fail(useDrawingPaint.getState().on?.layer === undefined ? PAINT_MESSAGES.full : PAINT_MESSAGES.fullOnLayer);
}

type DrawingChange = (element: ImageElement) => ImageElement | undefined;

/** Puts `next`'s source and edits on the drawing `id` as it is now, without a step of the board's own. */
function applyChange(id: ElementId, change: DrawingChange): boolean {
  return patchElements(
    [id],
    (element) => {
      if (element.type !== 'image') return element;
      const next = change(element);
      if (next === undefined) return element;
      const { brushed: _brushed, recolored: _recolored, brushedOff: _off, ...rest } = next;
      return { ...rest, ...editFields(next) };
    },
    { history: false },
  );
}

/** Makes a change of a drawing's SVG and edits as one step; undoing runs `back` on the drawing as it is then. `false` when refused or unchanged. */
function stepOnDrawing(id: ElementId, label: string, forth: DrawingChange, back: DrawingChange): boolean {
  if (!layerEditAllowed()) return false;
  beginLayerStep();
  if (!applyChange(id, forth)) return false;
  seedLayerStep({ label, do: () => void applyChange(id, forth), undo: () => void applyChange(id, back), canDo: layerEditAllowed, canUndo: layerEditAllowed });
  return true;
}

function editFields(element: ImageElement): Pick<ImageElement, 'brushed' | 'recolored' | 'brushedOff'> {
  const recolored = element.recolored !== undefined && Object.keys(element.recolored).length > 0 ? element.recolored : undefined;
  const brushed = element.brushed !== undefined && Object.keys(element.brushed).length > 0 ? element.brushed : undefined;
  return { ...(brushed !== undefined ? { brushed } : {}), ...(recolored !== undefined ? { recolored } : {}), ...(element.brushedOff === true && (brushed ?? recolored) !== undefined ? { brushedOff: true as const } : {}) };
}

/** Saves refills together with their SVG so neither can get ahead of the other. */
function refilled(element: ImageElement, change: (svg: string) => { svg: string; recolored: Record<string, string> }): ImageElement | undefined {
  const svg = decodeSvgDataUrl(element.src);
  if (svg === undefined) return undefined;
  const next = change(svg);
  const src = next.svg === svg ? element.src : normalizeImageSource(svgToBase64DataUrl(next.svg));
  return src === undefined ? undefined : { ...element, src, recolored: next.recolored };
}

function setRefills(element: ImageElement, from: Record<string, string>, to: Record<string, string>): ImageElement | undefined {
  return refilled(element, (svg) => changeRefills(svg, element.recolored ?? {}, element.brushedOff === true, from, to));
}

/** Hides (`show` false) or shows a drawing's edits: its refilled shapes go back to their first fills while hidden. */
export function showDrawingEdits(id: ElementId, show: boolean): boolean {
  const flip =
    (on: boolean): DrawingChange =>
    (element) => {
      if ((element.brushedOff !== true) === on) return undefined;
      const next = refilled(element, (svg) => {
        const recolored = matchingRefills(svg, element.recolored ?? {}, element.brushedOff === true);
        return { svg: refillDrawing(svg, refillsOf(recolored, on ? 'now' : 'before')), recolored };
      });
      if (next === undefined) return undefined;
      const { brushedOff: _off, ...rest } = next;
      return on ? rest : { ...rest, brushedOff: true };
    };
  const done = stepOnDrawing(id, PAINT_STEP_LABELS.restyle, flip(show), flip(!show));
  if (done) announce(show ? PAINT_MESSAGES.shown : PAINT_MESSAGES.hidden);
  return done;
}

/** Clears the open drawing's edits (on its layer, when kept to one): strokes go, refilled shapes get their first fills back. */
export function clearDrawingEdits(): boolean {
  const element = paintingElement();
  const layer = useDrawingPaint.getState().on?.layer;
  if (element === undefined || !hasEditsToClear(element, layer)) return false;
  const strokes = Object.fromEntries(Object.entries(element.brushed ?? {}).filter(([, stroke]) => layer === undefined || stroke.layer === layer));
  const fills = matchingRefills(decodeSvgDataUrl(element.src) ?? '', refillsOnLayer(element.recolored, layer), element.brushedOff === true);
  const forth: DrawingChange = (current) => {
    const kept = Object.fromEntries(Object.entries(current.brushed ?? {}).filter(([key]) => !(key in strokes)));
    const next = setRefills(current, fills, {});
    return next === undefined ? undefined : { ...next, brushed: kept };
  };
  const back: DrawingChange = (current) => {
    const next = setRefills(current, {}, fills);
    return next === undefined ? undefined : { ...next, brushed: { ...current.brushed, ...strokes } };
  };
  const done = stepOnDrawing(element.id, PAINT_STEP_LABELS.clear, forth, back);
  if (done) announce(PAINT_MESSAGES.erased);
  return done;
}

/** Whether the open drawing has edits to clear (on its layer, when kept to one). */
export function hasEditsToClear(element: ImageElement, layer: string | undefined): boolean {
  return Object.values(element.brushed ?? {}).some((stroke) => layer === undefined || stroke.layer === layer) || Object.keys(refillsOnLayer(element.recolored, layer)).length > 0;
}

/** Gives `shape` of the open drawing the fill `color`; says the color either way. `false` when it could not. */
export function recolorShape(element: ImageElement, shape: FillShape, color: string, palette: readonly string[]): boolean {
  const fill = color === 'ink' ? 'currentColor' : color;
  if (shape.color.toLowerCase() === fill.toLowerCase()) {
    announce(shapeColorMessage(color, palette));
    return true;
  }
  const active = matchingRefills(decodeSvgDataUrl(element.src) ?? '', element.recolored ?? {}, false);
  const previous = active[shape.key];
  const record = refillFor(shape, previous, fill);
  if (record !== undefined && (!isRefillRecord(record) || (previous === undefined && Object.keys(active).length >= MAX_RECOLORED_SHAPES))) {
    sayFull();
    return false;
  }
  const before = previous === undefined ? {} : { [shape.key]: previous };
  const after = record === undefined ? {} : { [shape.key]: record };
  const done = stepOnDrawing(
    element.id,
    PAINT_STEP_LABELS.recolor,
    (current) => setRefills(current, before, after),
    (current) => setRefills(current, after, before),
  );
  if (done) announce(shapeColorMessage(color, palette));
  return done;
}

function fillCandidates(element: ImageElement, layer: string | undefined, style: DrawingStrokeStyle): FillShape[] {
  if (style === 'blueprint') return [];
  const svg = decodeSvgDataUrl(element.src);
  return (svg === undefined ? [] : drawingFillShapes(svg)).filter((shape) => shape.layer?.hidden !== true && (layer === undefined || shape.layer?.id === layer));
}

/** The keyboard list offers only shapes reachable inside the picture frame. */
export function shapesToColor(element: ImageElement, layer: string | undefined, style: DrawingStrokeStyle): FillShape[] {
  const size = drawingSize(element.src);
  return size === undefined ? [] : visibleColorShapes(element, size, fillCandidates(element, layer, style));
}

/* ------------------------------------------------------------------------ */
/* The pen on a drawing                                                     */
/* ------------------------------------------------------------------------ */

/** A tap of the fill tool colors a shape: no farther than this, px, and no longer than this, ms. */
export const FILL_TAP = { px: 5, ms: 350 } as const;
/** Samples closer than this on screen, px, are left out. */
const SAMPLE_GAP_PX = 1.6;
/** Characters a stroke is assumed to take before it is drawn. */
const STROKE_ROOM = 400;

/** Screen pixels per viewBox unit of a drawing at the camera's zoom, and how much it outgrows the view. */
function screenScale(element: ImageElement, size: readonly [number, number]): { zoom: number; outgrows: number } {
  const place = drawingPlacement(element.w, element.h, size, element.crop);
  const camera = useCamera.getState().camera.zoom;
  const view = typeof window === 'undefined' ? { w: Infinity, h: Infinity } : { w: window.innerWidth || Infinity, h: window.innerHeight || Infinity };
  return { zoom: place.scale * camera, outgrows: Math.max(1, (element.w * camera) / view.w, (element.h * camera) / view.h) };
}

/** Whether a board point is on the element (its turned box). */
function onElement(element: ImageElement, point: { x: number; y: number }): boolean {
  const radians = (-elementTurn(element) * Math.PI) / 180;
  const [cx, cy] = [element.x + element.w / 2, element.y + element.h / 2];
  const [dx, dy] = [point.x - cx, point.y - cy];
  const [lx, ly] = [dx * Math.cos(radians) - dy * Math.sin(radians), dx * Math.sin(radians) + dy * Math.cos(radians)];
  return Math.abs(lx) <= element.w / 2 && Math.abs(ly) <= element.h / 2;
}

/** The stroke the open drawing's tray makes now, before its samples. */
function strokeMade(element: ImageElement, style: DrawingStrokeStyle, kit: PaintKit, tool: DrawingStrokeTool, size: readonly [number, number], pen: boolean): Omit<DrawingStroke, 'points'> {
  const { zoom, outgrows } = screenScale(element, size);
  const palette = paletteOf(element, style, paintsDark(element, style));
  const layer = useDrawingPaint.getState().on?.layer;
  return {
    tool,
    style,
    size: kit.size[tool],
    color: toolColor(element, tool, palette, style),
    unit: Math.max(0.001, Math.round((Math.max(size[0], size[1]) / 800 / outgrows) * 1000) / 1000),
    zoom: Math.max(0.02, Math.min(64, Math.round(zoom * 1000) / 1000)),
    seed: Math.floor(Math.random() * 2 ** 30),
    ...(pen ? { pen: true as const } : {}),
    ...(layer !== undefined && layerIdsOf(element).includes(layer) ? { layer } : {}),
  };
}

/**
 * The Pen tool's press while a drawing is open: a stroke on the drawing,
 * or a tap of the fill tool that colors the shape under it; a press off the
 * drawing ends painting and selects it again.
 */
export function paintPress(sample: PointerSample): Gesture | null {
  const element = paintingElement();
  const style = paintStyleOf(element);
  const size = element === undefined ? undefined : drawingSize(element.src);
  if (element === undefined || style === undefined || size === undefined) {
    closePainting(false);
    return null;
  }
  if (!onElement(element, sample.board)) {
    closePainting(true);
    return null;
  }
  const { kit } = useDrawingPaint.getState();
  const eraserEnd = sample.event.pointerType === 'pen' && (sample.event.button === 5 || (sample.event.buttons & 32) !== 0);
  const tool: DrawingStrokeTool = eraserEnd ? 'away' : kit.tool;
  const made = strokeMade(element, style, kit, tool, size, sample.event.pointerType === 'pen');
  if (!drawingStrokesFit(element.brushed, { ...made, points: ' '.repeat(STROKE_ROOM) })) {
    sayFull();
    return null;
  }
  const frame = paintFrame(element);
  const seats = drawingLayerSeats(element.src);
  const seat = made.layer === undefined ? undefined : seats.get(made.layer);
  let aim: EraserAim | undefined = made.tool === 'away' ? undefined : { layer: undefined, spares: false };
  const started = { x: sample.screen.x, y: sample.screen.y, at: sample.event.timeStamp };
  const key = nextDrawingStrokeKey(element.brushed);
  const opened = useDrawingPaint.getState().on;
  let frameId: number | undefined;
  const clearPreview = (): void => {
    if (frameId !== undefined) cancelAnimationFrame(frameId);
    if (useDrawingPaint.getState().on === opened) useDrawingPaint.setState({ preview: undefined });
  };
  const samples: number[][] = [];
  const layerSamples: number[][] = [];
  let far = false;
  const { zoom } = screenScale(element, size);
  const add = (point: PointerSample): void => {
    const at = drawingPointAt(frame, size, point.board);
    const [x, y] = seat === undefined ? at : pointOnLayer(at, seat.place);
    const last = samples.at(-1);
    if (samples.length >= DRAWING_EDIT_LIMITS.samples || (last !== undefined && Math.hypot(x - last[0]!, y - last[1]!) * zoom < SAMPLE_GAP_PX)) return;
    const time = point.event.timeStamp - started.at;
    const pressure = point.event.pointerType === 'pen' ? point.event.pressure : 0.5;
    const detail = [pressure, time, point.event.tiltX, point.event.tiltY];
    samples.push([x, y, ...detail]);
    aim ??= eraserAimAt(element, seats, at, made.layer);
    const aimed = aim?.layer === undefined ? undefined : seats.get(aim.layer);
    if (aimed !== undefined) layerSamples.push([...pointOnLayer(at, aimed.place), ...detail]);
    if (frameId === undefined && aim !== undefined) {
      frameId = requestAnimationFrame(() => {
        frameId = undefined;
        if (aim === undefined || useDrawingPaint.getState().on !== opened) return;
        // Draw in the layer's coordinate system, with the same masks as the finished stroke.
        useDrawingPaint.setState({ preview: madeStrokes(element, made, seat, aim, key, samples, layerSamples, seats) });
      });
    }
  };
  add(sample);
  return {
    move(next) {
      far ||= Math.hypot(next.screen.x - started.x, next.screen.y - started.y) > FILL_TAP.px;
      add(next);
    },
    up(last) {
      clearPreview();
      const current = paintingElement();
      if (current === undefined || current.id !== element.id) return;
      if (made.tool === 'fill' && !far && last.event.timeStamp - started.at < FILL_TAP.ms) {
        const at = drawingPointAt(frame, size, sample.board);
        const shape = colorShapeAt(current, fillCandidates(current, made.layer, style), at);
        if (shape !== undefined) {
          recolorShape(current, shape, made.color, paletteOf(current, style, paintsDark(current, style)));
          return;
        }
      }
      if (aim === undefined) return;
      const savedKey = current.brushed === element.brushed ? key : nextDrawingStrokeKey(current.brushed);
      const strokes = madeStrokes(current, made, seat, aim, savedKey, samples, layerSamples, seats);
      if (!drawingStrokesFit(current.brushed, ...Object.values(strokes))) {
        sayFull();
        return;
      }
      if (!addStrokes(current, strokes, strokeStepLabel(made.tool, style))) return;
      const on = made.layer ?? aim.layer;
      const layer = on === undefined ? undefined : layerNameOf(on);
      announce(made.tool === 'away' ? erasedMessage(layer) : strokeAddedMessage(layer));
    },
    cancel() {
      clearPreview();
    },
  };
}

/**
 * The strokes a finished stroke keeps, by key: one, kept in its layer's
 * units when it is on a layer; an eraser stroke aimed at a layer from the
 * whole drawing is kept on that layer, with one more on the whole drawing
 * (sparing the picture) when the drawing has paint to rub out.
 */
function madeStrokes(
  element: ImageElement,
  made: Omit<DrawingStroke, 'points'>,
  seat: LayerSeat | undefined,
  aim: EraserAim,
  key: string,
  samples: readonly (readonly number[])[],
  layerSamples: readonly (readonly number[])[],
  seats: ReadonlyMap<string, LayerSeat>,
): Record<string, DrawingStroke> {
  const stroke: DrawingStroke = { ...(seat === undefined ? made : strokeOnLayer(made, seat.place)), points: encodeReplaySamples(samples) };
  const aimed = aim.layer === undefined ? undefined : seats.get(aim.layer);
  if (aim.layer === undefined || aimed === undefined) return { [key]: aim.spares ? { ...stroke, spares: true } : stroke };
  const onLayer: DrawingStroke = { ...strokeOnLayer(made, aimed.place), layer: aim.layer, ...(aim.spares ? { spares: true as const } : {}), points: encodeReplaySamples(layerSamples) };
  const painted = Object.values(element.brushed ?? {}).some((each) => each.tool !== 'away' && each.layer === undefined);
  return painted ? { [key]: { ...stroke, spares: true }, [pairedDrawingStrokeKey(key)]: onLayer } : { [key]: onLayer };
}

/** The pointer while a drawing is open: the nib of the tool in hand, as wide as it draws on screen; `undefined` when none is open. */
export function paintCursor(): string | undefined {
  const element = paintingElement();
  const style = paintStyleOf(element);
  const size = element === undefined ? undefined : drawingSize(element.src);
  if (element === undefined || style === undefined || size === undefined) return undefined;
  const { kit } = useDrawingPaint.getState();
  const made = strokeMade(element, style, kit, kit.tool, size, false);
  const place = drawingPlacement(element.w, element.h, size, element.crop);
  const width = drawingStrokeWidth(style, kit.tool, kit.size[kit.tool], made.unit) * place.scale * useCamera.getState().camera.zoom;
  const kind = kit.tool === 'line' ? 'pen' : drawingStrokePen(style, kit.tool);
  return drawnNibCursor(kind, width, paintColor(made.color, paintsDark(element, style)));
}

/** The layer under a board point on the open drawing, by name (for the eraser on a whole layered drawing). */
export function layerUnder(element: ImageElement, point: { x: number; y: number }): string | undefined {
  const size = drawingSize(element.src);
  const svg = decodeSvgDataUrl(element.src);
  if (size === undefined || svg === undefined) return undefined;
  const id = layerIdAt(element, drawingPointAt(paintFrame(element), size, point));
  return id === undefined ? undefined : layerNameOf(id);
}
