/**
 * The wet paint of strokes being drawn. A crayon, marker or brush stroke in
 * hand is painted on a canvas of its own over the view (and a margin
 * round it) at the drawing looks' paint scale, with the seed of the stroke
 * it becomes; each frame only the part that changed is laid again. Once
 * the stroke is down its canvas stays until the stroke's wet painting
 * shows on the board (or {@link DRYING_MS} passes), and goes at once when
 * the stroke was cancelled, undone or draws vector paint.
 */

import { layWetPaint, sameWetContact, wetLayout, wetLayoutBox, wetStrokeSeed, isWetBrush, type ColorScheme, type StrokeBrush, type WetBrush, type WetGrid, type WetLayout, type StrokeElement } from '@openartifactsai/whiteboard-core';
import { drawingLookScale } from '../lib/drawing-looks.ts';
import { startsNearWash, washArea, watercolorBloom, type Wash } from '../lib/watercolor-bloom.ts';
import { inFrameCapture, paintsWet, wetPointsKey } from '../lib/wet-strokes.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { useTheme } from '../state/theme.ts';
import { useWetStrokes } from '../state/wet-strokes.ts';
import { useInteraction, type InkLook } from '../selection/store.ts';
import { useBoardRecovery } from './load-recovery.ts';
import { setWetDrying, wetPaintReady } from './wet-strokes.ts';

/** Margin round the view the drawing layer covers, as a share of the view. */
const VIEW_MARGIN = 0.25;
/** Longest side of a drawing layer canvas, pixels. */
const MOST_CANVAS_PX = 4096;
/** Longest a stroke's paint stays on the drawing layer once it is down, ms. */
const DRYING_MS = 2500;
/** Run points two frames' runs may differ by and still count as the same, pixels. */
const SAME_POINT_PX = 0.01;
const BLOOM_MS = 720;

/** True when a stroke being drawn with `brush` is painted wet (else the selection layer draws its vector paint). */
export function inkPaintsWet(brush: StrokeBrush | undefined): boolean {
  return paintsWet({ brush, place: 'drawing', paused: useBoardRecovery.getState().paused, capture: inFrameCapture(), engine: wetPaintReady() });
}

/** One stroke's paint on the drawing layer. */
interface WetCanvas {
  id: string;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  grid: WetGrid;
  seed: number;
  scheme: ColorScheme;
  /** The layout painted last. */
  painted: WetLayout | undefined;
  timer?: ReturnType<typeof setTimeout>;
  /** Its stroke shows on the board: it goes in two frames. */
  leaving?: boolean;
  /** Watercolor still wet when this stroke started. */
  touching?: DampStroke;
}

interface DampStroke {
  stroke: StrokeElement;
  wash: Wash;
}

/** Undo, a move or a repaint must take the wet fringe away with its stroke. */
function stillThere(stroke: StrokeElement): boolean {
  const now = useBoard.getState().byId.get(stroke.id);
  return now === stroke || (now?.type === 'stroke' && now.brush === stroke.brush && now.x === stroke.x && now.y === stroke.y && now.turn === stroke.turn && now.width === stroke.width && now.color === stroke.color && wetPointsKey(now.points) === wetPointsKey(stroke.points));
}

/** A short-lived wash over the final painting. Only its opacity and softness animate. */
function bloom(host: HTMLElement, wet: WetCanvas, layout: WetLayout, previous?: Wash): { wash: Wash; remove: () => void } | undefined {
  const { grid } = wet;
  const area = washArea(wetLayoutBox(layout), grid, wet.canvas, layout.brush.half);
  if (!area) return;
  const { x, y, w, h, wide, tall } = area;
  const canvas = Object.assign(document.createElement('canvas'), { width: wide, height: tall, className: 'wb-wet-ink-paint wb-watercolor-bloom' });
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || !canvas.animate) return;
  let image: ImageData;
  try {
    ctx.drawImage(wet.canvas, (x - grid.x) * grid.scale, (y - grid.y) * grid.scale, w * grid.scale, h * grid.scale, 0, 0, wide, tall);
    image = ctx.getImageData(0, 0, wide, tall);
  } catch {
    return;
  }
  const half = layout.brush.half / grid.scale;
  const wash = watercolorBloom(image.data, area, layout.rgb, half, previous);
  ctx.putImageData(image, 0, 0);
  Object.assign(canvas.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px`, opacity: '0' });
  host.append(canvas);
  const radius = Math.min(half * 0.24, 5 / grid.scale);
  const effect = canvas.animate([
    { opacity: 0, filter: 'blur(0)' },
    { opacity: 0.65, filter: `blur(${radius * 0.4}px)`, offset: 0.23 },
    { opacity: 0, filter: `blur(${radius}px)` },
  ], { duration: BLOOM_MS });
  return {
    wash,
    remove() {
      effect.cancel();
      canvas.remove();
      canvas.width = 0;
    },
  };
}

/** Length along a run to each of its points. */
function travel(run: WetLayout['run']): number[] {
  const along = [0];
  for (let index = 1; index < run.length; index++) along.push(along[index - 1]! + Math.hypot(run[index]![0] - run[index - 1]![0], run[index]![1] - run[index - 1]![1]));
  return along;
}

/** The first run point from which a new layout's paint can differ from the one painted before. */
function changedFrom(before: WetLayout, after: WetLayout): number {
  if (before.brush.taper !== after.brush.taper || before.brush.half !== after.brush.half) return 0;
  const shared = Math.min(before.run.length, after.run.length);
  let same = 0;
  while (same < shared && sameWetContact(before, after, same) && Math.abs(before.run[same]![0] - after.run[same]![0]) < SAME_POINT_PX && Math.abs(before.run[same]![1] - after.run[same]![1]) < SAME_POINT_PX) same++;
  const along = travel(before.run);
  const total = along[along.length - 1] ?? 0;
  const thinning = along.findIndex((reached) => total - reached < before.brush.taper);
  return Math.max(0, Math.min(same, thinning === -1 ? same : thinning) - 2);
}

/** Lays a stroke's paint on its canvas again where it changed. */
function paint(wet: WetCanvas, ink: InkLook & { brush: WetBrush; points: readonly number[] }): void {
  const layout = wetLayout({ wet: ink.wet, points: ink.points, width: ink.width, color: ink.color, brush: ink.brush }, wet.grid, wet.seed, wet.scheme);
  const from = wet.painted === undefined ? 0 : changedFrom(wet.painted, layout);
  const box = wetLayoutBox(layout, from);
  if (wet.painted !== undefined) {
    const before = wetLayoutBox(wet.painted, from);
    box[0] = Math.min(box[0], before[0]);
    box[1] = Math.min(box[1], before[1]);
    box[2] = Math.max(box[2], before[2]);
    box[3] = Math.max(box[3], before[3]);
  }
  wet.painted = layout;
  const [x0, y0] = [Math.max(0, box[0]), Math.max(0, box[1])];
  const [x1, y1] = [Math.min(wet.canvas.width, box[2]), Math.min(wet.canvas.height, box[3])];
  if (x1 <= x0 || y1 <= y0 || layout.run.length === 0) return;
  const patch = { x: x0, y: y0, wide: x1 - x0, tall: y1 - y0 };
  wet.ctx.putImageData(new ImageData(layWetPaint(layout, patch), patch.wide, patch.tall), x0, y0);
}

/**
 * Starts the drawing layer in `host` (a layer in board units, above the
 * elements). Returns a stop function.
 */
export function startWetInk(host: HTMLElement): () => void {
  let current: WetCanvas | undefined;
  const drying = new Map<string, WetCanvas>();
  const blooms = new Map<DampStroke, () => void>();
  const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  const clearBlooms = (): void => {
    for (const remove of blooms.values()) remove();
    if (current) current.touching = undefined;
  };
  reduced?.addEventListener('change', clearBlooms);
  const offTheme = useTheme.subscribe(clearBlooms);
  let stopped = false;

  const drop = (wet: WetCanvas): void => {
    clearTimeout(wet.timer);
    wet.canvas.remove();
    wet.canvas.width = 0;
    if (drying.get(wet.id) === wet) {
      drying.delete(wet.id);
      setWetDrying(wet.id, false);
    }
  };

  const begin = (id: string): WetCanvas | undefined => {
    const { camera, width, height } = useCamera.getState();
    const pixelRatio = typeof devicePixelRatio === 'number' ? devicePixelRatio : 1;
    const [w, h] = [(width / camera.zoom) * (1 + 2 * VIEW_MARGIN), (height / camera.zoom) * (1 + 2 * VIEW_MARGIN)];
    let scale = drawingLookScale(camera.zoom, pixelRatio);
    while (Math.max(w, h) * scale > MOST_CANVAS_PX && scale > 1 / 16) scale /= 2;
    const canvas = document.createElement('canvas');
    canvas.className = 'wb-wet-ink-paint';
    canvas.width = Math.max(1, Math.ceil(w * scale));
    canvas.height = Math.max(1, Math.ceil(h * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    const grid: WetGrid = { x: camera.x - (width / camera.zoom) * VIEW_MARGIN, y: camera.y - (height / camera.zoom) * VIEW_MARGIN, scale };
    Object.assign(canvas.style, { left: `${grid.x}px`, top: `${grid.y}px`, width: `${canvas.width / scale}px`, height: `${canvas.height / scale}px` });
    host.append(canvas);
    return { id, canvas, ctx, grid, seed: wetStrokeSeed(id), scheme: useTheme.getState().scheme, painted: undefined };
  };

  /** The stroke in hand is down or cancelled: its paint dries until the board shows the stroke's own. */
  const settle = (wet: WetCanvas): void => {
    const element = useBoard.getState().byId.get(wet.id);
    const stays = element?.type === 'stroke' && paintsWet({ brush: element.brush, place: 'board', paused: useBoardRecovery.getState().paused, capture: inFrameCapture(), engine: wetPaintReady() });
    if (!stays || stopped) {
      drop(wet);
      return;
    }
    drying.set(wet.id, wet);
    setWetDrying(wet.id, true);
    wet.timer = setTimeout(() => drop(wet), DRYING_MS);
    if (wet.painted?.look === 'watercolor' && element.brush === 'watercolor' && !reduced?.matches && wet.scheme === useTheme.getState().scheme) {
      const film = bloom(host, wet, wet.painted, wet.touching?.wash);
      if (film === undefined) return;
      if (blooms.size >= 2) blooms.values().next().value?.();
      const next = { stroke: element, wash: film.wash };
      const remove = (): void => {
        clearTimeout(timer);
        blooms.delete(next);
        film.remove();
      };
      const timer = setTimeout(remove, BLOOM_MS);
      blooms.set(next, remove);
    }
  };

  const follow = (ink: InkLook | null): void => {
    const wet = ink !== null && ink.id !== undefined && ink.points !== undefined && isWetBrush(ink.brush) && inkPaintsWet(ink.brush) ? { ...ink, id: ink.id, points: ink.points, brush: ink.brush } : undefined;
    if (wet === undefined) {
      if (current === undefined) return;
      const done = current;
      current = undefined;
      queueMicrotask(() => settle(done));
      return;
    }
    if (current !== undefined && current.id !== wet.id) {
      const done = current;
      current = undefined;
      settle(done);
    }
    if (current === undefined) {
      current = begin(wet.id);
      if (current && wet.brush === 'watercolor') {
        const last = [...blooms.keys()].at(-1);
        if (last && startsNearWash(last.wash.area, wet.points, useCamera.getState().camera.zoom)) current.touching = last;
      }
    }
    if (current !== undefined) paint(current, wet);
  };

  const offInk = useInteraction.subscribe((state, previous) => {
    if (state.ink !== previous.ink) follow(state.ink);
  });
  // A stroke whose wet painting is on the board, or that cannot be painted, lets its drying paint go (two frames on, once the board has drawn it).
  const offPainted = useWetStrokes.subscribe((state) => {
    for (const wet of drying.values()) {
      if (wet.leaving === true || (!state.latest.has(wet.id) && ![...state.failed].some((key) => key.startsWith(`${wet.id}|`)))) continue;
      wet.leaving = true;
      requestAnimationFrame(() => requestAnimationFrame(() => drop(wet)));
    }
  });
  const offBoard = useBoard.subscribe((state, previous) => {
    if (state.board === previous.board) return;
    for (const wet of drying.values()) if (!state.byId.has(wet.id)) drop(wet);
    for (const [damp, remove] of blooms) if (!stillThere(damp.stroke)) remove();
    if (current?.touching && !stillThere(current.touching.stroke)) current.touching = undefined;
  });
  return () => {
    stopped = true;
    clearBlooms();
    reduced?.removeEventListener('change', clearBlooms);
    offTheme();
    offInk();
    offPainted();
    offBoard();
    if (current !== undefined) drop(current);
    for (const wet of [...drying.values()]) drop(wet);
  };
}
