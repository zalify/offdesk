/**
 * The edits on a drawing in a picture of the board: the drawing with what
 * the eraser took away cut out (where one layer was rubbed out, the rest of
 * the drawing shows), then its strokes laid in order, by layer, each
 * rubbed out by the eraser strokes after it (crayon, marker and brush in
 * wet paint, as on the board). Nothing is added while the edits are
 * hidden, or when wet paint cannot be laid.
 */

import {
  brushStrokeDrawing,
  drawingPlacement,
  drawingStrokePen,
  drawingStrokeWidth,
  isWetDrawingStyle,
  BOARD_THEME_COLORS,
  type BrushDrawing,
  type DrawingStroke,
  type HexColor,
  type ImageElement,
} from '@openartifactsai/whiteboard-core';
import { pencilGrainTile } from '../lib/pencil-grain.ts';
import { drawingLayerSeats, drawingStrokePoints, layerUnders, pictureCutStrokes, drawingPaintPasses, strokeSeated, type LayerSeat } from '../lib/drawing-paint.ts';
import type { WetStrokePictures } from './wet-strokes.ts';

/** Largest side of the canvas a drawing's edits are painted on, px. */
const MOST_EDIT_PX = 4096;

/** Whether a picture shows a drawing's edits. */
export function paintsDrawingEdits(element: ImageElement): boolean {
  return element.brushedOff !== true && element.brushed !== undefined && Object.keys(element.brushed).length > 0;
}

function tracePath(ctx: CanvasRenderingContext2D, points: readonly number[]): void {
  ctx.beginPath();
  for (let index = 0; index + 1 < points.length; index += 2) {
    if (index === 0) ctx.moveTo(points[0]!, points[1]!);
    else ctx.lineTo(points[index]!, points[index + 1]!);
  }
}

function canvasOf(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | undefined {
  const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const ctx = canvas.getContext('2d');
  return ctx === null ? undefined : { canvas, ctx };
}

/** Lays a brush stroke's vector layers on `ctx` (in the stroke's own units), the crayon's with its grain. */
export function layBrushLayers(ctx: CanvasRenderingContext2D, drawing: BrushDrawing): void {
  ctx.scale(drawing.scale, drawing.scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const layer of drawing.layers) {
    ctx.globalAlpha = layer.opacity;
    const path = new Path2D(layer.d);
    if (layer.kind === 'fill') {
      ctx.fillStyle = layer.color;
      ctx.fill(path, 'nonzero');
      continue;
    }
    const grain = layer.grain === true ? pencilGrainTile(layer.color) : undefined;
    ctx.strokeStyle = (grain !== undefined ? ctx.createPattern(grain, 'repeat') : null) ?? layer.color;
    ctx.lineWidth = layer.width;
    ctx.stroke(path);
  }
}

/** Draws a picture on a context laid out in the element's own units. */
export type DrawPicture = (ctx: CanvasRenderingContext2D) => void;

/** Pictures a drawing's edits draw with besides the drawing, when they are loaded: the drawing without a layer, and the layers above one. */
export interface EditPictures {
  under(layer: string): DrawPicture | undefined;
  cover(layer: string): DrawPicture | undefined;
}

/** Strokes a line on `ctx` as it stands, in `color` (or rubbing out with `#000` when the context cuts). */
function strokeLine(ctx: CanvasRenderingContext2D, stroke: DrawingStroke, wider = 0): void {
  ctx.lineWidth = drawingStrokeWidth(stroke.style, stroke.tool, stroke.size, stroke.unit) + wider;
  ctx.strokeStyle = '#000';
  tracePath(ctx, drawingStrokePoints(stroke));
  ctx.stroke();
}

/**
 * Paints a drawing with its edits at `scale` px per board unit: `draw`
 * puts the drawing on a context laid out in the element's own units. Each
 * layer's strokes stand where the layer does, under the layers above it.
 * `dark`: the drawing's ink is light.
 */
export function paintEditedDrawing(element: ImageElement, size: readonly [number, number], scale: number, dark: boolean, wet: WetStrokePictures, draw: DrawPicture, pictures: EditPictures): HTMLCanvasElement | undefined {
  const fit = Math.min(scale, MOST_EDIT_PX / Math.max(element.w, element.h, 1));
  const [w, h] = [Math.max(1, Math.ceil(element.w * fit)), Math.max(1, Math.ceil(element.h * fit))];
  const picture = canvasOf(w, h);
  if (picture === undefined) return undefined;
  const place = drawingPlacement(element.w, element.h, size, element.crop);
  const seats = drawingLayerSeats(element.src);
  const layout = (ctx: CanvasRenderingContext2D, seat?: LayerSeat): void => {
    ctx.setTransform(fit, 0, 0, fit, 0, 0);
    ctx.translate(place.x, place.y);
    ctx.scale(place.scale, place.scale);
    if (seat !== undefined) ctx.transform(...seat.place);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  };
  const drawFlat = (ctx: CanvasRenderingContext2D, picture: DrawPicture): void => {
    ctx.setTransform(fit, 0, 0, fit, 0, 0);
    picture(ctx);
  };
  drawFlat(picture.ctx, draw);
  picture.ctx.globalCompositeOperation = 'destination-out';
  for (const stroke of pictureCutStrokes(element.brushed)) {
    if (!strokeSeated(stroke, seats)) continue;
    layout(picture.ctx, stroke.layer === undefined ? undefined : seats.get(stroke.layer));
    strokeLine(picture.ctx, stroke);
  }
  picture.ctx.globalCompositeOperation = 'source-over';
  const pieces = layerUnders(element);
  const shows = pieces.length > 0 ? canvasOf(w, h) : undefined;
  const where = pieces.length > 0 ? canvasOf(w, h) : undefined;
  // Each pass goes behind the last. Reuse the same scratch canvases.
  for (const under of pieces.reverse()) {
    const drawn = pictures.under(under.layer);
    if (drawn === undefined || shows === undefined || where === undefined) continue;
    for (const { ctx } of [shows, where]) {
      ctx.resetTransform();
      ctx.globalCompositeOperation = 'source-over';
      ctx.clearRect(0, 0, w, h);
    }
    for (const stroke of under.reveal) {
      layout(where.ctx, stroke.layer === undefined ? undefined : seats.get(stroke.layer));
      strokeLine(where.ctx, stroke, 1);
    }
    where.ctx.globalCompositeOperation = 'destination-out';
    for (const stroke of under.remove) {
      layout(where.ctx, stroke.layer === undefined ? undefined : seats.get(stroke.layer));
      strokeLine(where.ctx, stroke);
    }
    drawFlat(shows.ctx, drawn);
    shows.ctx.setTransform(1, 0, 0, 1, 0, 0);
    shows.ctx.globalCompositeOperation = 'destination-in';
    shows.ctx.drawImage(where.canvas, 0, 0);
    picture.ctx.setTransform(1, 0, 0, 1, 0, 0);
    picture.ctx.globalCompositeOperation = 'destination-over';
    picture.ctx.drawImage(shows.canvas, 0, 0);
    picture.ctx.globalCompositeOperation = 'source-over';
  }
  if (shows) shows.canvas.width = 0;
  if (where) where.canvas.width = 0;
  const entries = Object.entries(element.brushed ?? {}).sort(([a], [b]) => (a < b ? -1 : 1));
  for (const group of drawingPaintPasses(entries, seats)) {
    const laid = canvasOf(w, h);
    if (laid === undefined) return undefined;
    const ctx = laid.ctx;
    for (const [key, stroke] of group.entries) {
      layout(ctx, stroke.layer === undefined ? undefined : group.seat);
      const points = drawingStrokePoints(stroke);
      const width = drawingStrokeWidth(stroke.style, stroke.tool, stroke.size, stroke.unit);
      if (stroke.tool === 'away') {
        ctx.save();
        ctx.globalCompositeOperation = 'destination-out';
        strokeLine(ctx, stroke);
        ctx.restore();
        continue;
      }
      const shown = stroke.color === 'ink' ? BOARD_THEME_COLORS[dark && stroke.style !== 'watercolor' ? 'dark' : 'light'].ink : stroke.color;
      const color: HexColor = `#${shown.slice(1)}`;
      const pen = drawingStrokePen(stroke.style, stroke.tool);
      ctx.save();
      if (pen === 'pen' || pen === 'eraser') {
        ctx.lineWidth = width;
        ctx.strokeStyle = color;
        tracePath(ctx, points);
        ctx.stroke();
      } else if (isWetDrawingStyle(stroke.style)) {
        const painted = wet.paint({ type: 'stroke', id: `${element.id}~${key}`, x: 0, y: 0, points, width, color, brush: pen, edit: stroke }, 'light', fit * place.scale, stroke.seed);
        if (painted === undefined) return undefined;
        ctx.drawImage(painted.image, painted.left, painted.top, painted.w, painted.h);
      } else layBrushLayers(ctx, brushStrokeDrawing({ points, width, color, brush: pen }, 'light'));
      ctx.restore();
    }
    const cover = group.layer === undefined ? undefined : pictures.cover(group.layer);
    if (cover !== undefined) {
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      drawFlat(ctx, cover);
      ctx.restore();
    }
    picture.ctx.resetTransform();
    picture.ctx.globalCompositeOperation = group.multiply ? 'multiply' : 'source-over';
    picture.ctx.drawImage(laid.canvas, 0, 0);
    laid.canvas.width = 0;
  }
  return picture.canvas;
}
