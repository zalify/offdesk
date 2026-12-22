/**
 * The Pen tool: whatever the drawing tools have in hand. A pen, crayon,
 * marker or brush draws freehand strokes; the eraser rubs out or takes whole
 * lines (`eraser.ts`). Samples are collected in board units and previewed
 * straight into the overlay (the pen's outline path without a React render
 * per sample, a brush's paint as it grows); Shift straightens the stroke's
 * tail onto the nearest 45-degree line. The stroke is written once, on release,
 * with its brush. The pen stays armed. Zoomed in, ink is thinned so it
 * looks as wide on screen.
 *
 * The plain pen records a width factor per point (`widths`, see core
 * `stroke-widths.ts`): from a stylus's pressure and tilt, else from how the
 * mouse or finger moves (`pen-swell.ts`); the stroke is then drawn as a
 * filled outline. Predicted samples only lengthen a stylus's preview.
 */

import {
  MAX_STROKE_POINTS,
  appendPenPoint,
  brushKeepsReplay,
  createElementId,
  encodeStrokeWidths,
  encodeWidthFactor,
  normalizeStrokePoints,
  pressureStrokeOutline,
  recordStrokeReplay,
  straightenPenTail,
  wetStrokeSeed,
  type StrokeElement,
} from '@openartifactsai/whiteboard-core';
import { SIZE_NAMES, SLOT_ACTIONS, nibAtZoom, penNib, steppedSize, stepsSize } from '../lib/pen-kit.ts';
import { SWELL, startSwell, steadySwell, swellTo, taperedEnd, type Swell } from '../lib/pen-swell.ts';
import { smoothedHighlightPoint } from '../lib/highlight-snap.ts';
import { addElements } from '../services/actions.ts';
import { announce } from '../services/announce.ts';
import { useCamera } from '../state/camera.ts';
import { settleHighlight } from '../state/highlight-settle.ts';
import { useTool } from '../state/tool.ts';
import { drawInkPreview, reportInkTrail, useInteraction } from '../selection/store.ts';
import { rubOutPress, wholeLinePress } from './eraser.ts';
import type { Gesture, PointerSample } from './gesture.ts';
import { highlightOnLine } from './highlight.ts';
import { snapEndToFortyFiveDegrees } from './hit.ts';
import { notePenStroke } from './pen-input.ts';
import { ensureRoom } from './place.ts';
import { forgetTap } from './select.ts';
import { useDrawingPaint } from '../state/drawing-paint.ts';
import { paintPress, stepPaintSize } from '../services/drawing-paint.ts';

/** Samples closer than this (screen pixels) to the last one are skipped as jitter on touch. */
export const POINTER_JITTER_PX = 4;

/** With pressure, a sample closer than this (screen pixels) to the last one is kept only when the width changed. */
export const PRESSURE_SAMPLE_MIN_PX = 0.2;

/**
 * The width factor a stylus asks for: pressure widens the line from 0.4×
 * (no pressure) to 1.6× (full), and tilting it (towards lying flat) widens
 * it up to 1.7× more, as a pencil's side does.
 */
export function penWidthShare(pressure: number, tiltX: number, tiltY: number): number {
  const tilt = Math.min(1, Math.hypot(tiltX, tiltY) / 90);
  return (0.4 + 1.2 * Math.min(1, Math.max(0, pressure))) * (1 + 0.7 * tilt * tilt);
}

/** The width factor after smoothing: mostly the previous one, so the outline does not shimmer. */
export function smoothPenShare(previous: number | undefined, share: number): number {
  return previous === undefined ? share : 0.6 * previous + 0.4 * share;
}

/**
 * Appends a pressure sample (board units) and its width factor. Returns
 * `false` when the stroke is full, or the sample is within
 * {@link PRESSURE_SAMPLE_MIN_PX} on screen of the last one and its width
 * did not change.
 */
export function appendPressureSample(samples: number[], factors: number[], x: number, y: number, factor: number, zoom: number): boolean {
  if (samples.length >= MAX_STROKE_POINTS * 2) return false;
  if (samples.length >= 2) {
    const distance = Math.hypot(x - samples[samples.length - 2]!, y - samples[samples.length - 1]!) * zoom;
    if (distance < PRESSURE_SAMPLE_MIN_PX && encodeWidthFactor(factor) === encodeWidthFactor(factors.at(-1) ?? 1)) return false;
  }
  samples.push(x, y);
  factors.push(factor);
  return true;
}

/** Keeps one factor per point after the points were rewritten (a straightened tail takes `fill`). */
export function matchFactors(factors: number[], pointCount: number, fill: number): void {
  if (factors.length > pointCount) factors.length = pointCount;
  while (factors.length < pointCount) factors.push(fill);
}

/**
 * A finished stroke from samples (`[x0, y0, x1, y1, …]`, board units); a
 * lone sample becomes a dot. `factors` (one per sample) are the widths a
 * stylus drew with.
 */
export function strokeFromSamples(samples: readonly number[], color: StrokeElement['color'], width: number, factors?: readonly number[]): StrokeElement | undefined {
  if (samples.length < 2) return undefined;
  const lone = samples.length === 2;
  const points = lone ? [samples[0]!, samples[1]!, samples[0]! + 0.5, samples[1]! + 0.5] : [...samples];
  const normalized = normalizeStrokePoints(points);
  const widths = factors && factors.length === samples.length / 2 ? encodeStrokeWidths(lone ? [factors[0]!, factors[0]!] : factors) : undefined;
  const fits = widths !== undefined && widths.length === normalized.points.length / 2;
  return { type: 'stroke', id: createElementId(), x: normalized.x, y: normalized.y, points: normalized.points, color, width, ...(fits ? { widths } : {}) };
}

/** Steps the pen in hand's size (`1`: thicker), saying the size it is at; `false` when it has none (the eraser taking whole lines). */
export function stepPenSize(direction: 1 | -1): boolean {
  if (stepPaintSize(direction)) return true;
  const { kit } = useTool.getState();
  if (!stepsSize(kit)) return false;
  const next = steppedSize(kit, direction);
  useTool.getState().setKit(next);
  announce(SIZE_NAMES[next.size[next.pen]]);
  return true;
}

/** The Pen tool's press. */
export function penPress(sample: PointerSample): Gesture | null {
  forgetTap();
  if (useDrawingPaint.getState().on !== null) return paintPress(sample);
  const { kit } = useTool.getState();
  const startZoom = useCamera.getState().camera.zoom;
  const nib = nibAtZoom(penNib(kit), startZoom);
  if (nib.kind === 'rub') return rubOutPress(sample, nib.px);
  if (nib.kind === 'erase') return wholeLinePress(sample, nib.px);
  if (!ensureRoom()) return null;
  const { color, width, brush } = nib;
  const label = SLOT_ACTIONS[kit.pen];
  const pressure = brush === undefined && sample.event.pointerType === 'pen';
  /** The plain pen with a mouse or a finger: the line swells with how it moves. */
  const swell: Swell | undefined = brush === undefined && !pressure ? startSwell(sample.event.clientX, sample.event.clientY, sample.event.timeStamp, width) : undefined;
  const samples: number[] = [sample.board.x, sample.board.y];
  /** One width factor per sample, for the plain pen. */
  const factors: number[] = [];
  let share: number | undefined;
  const shareOf = (event: PointerEvent): number => (share = smoothPenShare(share, penWidthShare(event.pressure, event.tiltX ?? 0, event.tiltY ?? 0)));
  if (pressure) factors.push(shareOf(sample.event));
  if (swell) factors.push(1);
  /** Predicted samples past the last one: drawn, never kept. */
  let ahead: number[] = [];
  /** Where the straightened tail starts while Shift is held. */
  let lock: number | null = null;
  let frame = 0;
  const interaction = useInteraction.getState();
  const id = createElementId();
  const contact: number[] = [];
  const recording = brushKeepsReplay(brush)
    ? { size: width, seed: wetStrokeSeed(id), zoom: startZoom, ...(sample.event.pointerType === 'pen' ? { pen: true as const } : {}) }
    : undefined;
  function remember(event: PointerEvent): void {
    if (!recording) return;
    // A snapped tail replaces all its old points, including any old pressure values.
    if (lock !== null) contact.length = lock * 2;
    while (contact.length < samples.length * 2) contact.push(event.pressure ?? 0.5, event.timeStamp ?? 0, event.tiltX ?? 0, event.tiltY ?? 0);
  }
  function recipe(points: readonly number[]) {
    if (!recording) return {};
    const input = contact.length === 4 && points.length === 4 ? [...contact, ...contact] : contact;
    const wet = recordStrokeReplay(points, input, recording);
    return wet ? { wet } : {};
  }
  remember(sample.event);
  interaction.setInk({ color, width, filled: brush === undefined, ...(brush !== undefined ? { brush, points: [...samples], id, ...recipe(samples) } : {}) });
  interaction.setTransform('draw');
  const paint = (): void => {
    frame = 0;
    if (brush !== undefined) {
      useInteraction.getState().setInk({ color, width, brush, points: [...samples], id, ...recipe(samples) });
      reportInkTrail(samples);
      return;
    }
    const tip = factors.at(-1) ?? 1;
    drawInkPreview(pressureStrokeOutline([...samples, ...ahead], [...factors, ...ahead.filter((_, index) => index % 2 === 0).map(() => tip)], width));
    reportInkTrail(samples, encodeStrokeWidths(factors));
  };
  const schedule = (): void => {
    if (frame !== 0) return;
    if (typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(paint);
    else paint();
  };
  const finish = (): void => {
    if (frame !== 0 && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
    frame = 0;
    drawInkPreview('');
    reportInkTrail(null);
    useInteraction.getState().reset();
  };
  paint();
  return {
    cursor: 'crosshair',
    move(next) {
      const { x, y } = next.board;
      ahead = [];
      if (next.event.shiftKey) {
        lock ??= samples.length;
        const from = { x: samples[lock - 2] ?? x, y: samples[lock - 1] ?? y };
        const to = snapEndToFortyFiveDegrees(from, { x, y });
        straightenPenTail(samples, lock, to.x, to.y);
        if (swell) steadySwell(swell);
        if (pressure) matchFactors(factors, samples.length / 2, factors[lock / 2 - 1] ?? shareOf(next.event));
        else if (swell) matchFactors(factors, samples.length / 2, 1);
      } else {
        lock = null;
        const zoom = useCamera.getState().camera.zoom;
        if (pressure) {
          if (!appendPressureSample(samples, factors, x, y, shareOf(next.event), zoom)) return;
        } else {
          if (next.event.pointerType === 'touch' && samples.length >= 2) {
            const lastX = samples[samples.length - 2]!;
            const lastY = samples[samples.length - 1]!;
            if (Math.hypot(x - lastX, y - lastY) * zoom < POINTER_JITTER_PX) return;
          }
          const factor = swell ? swellTo(swell, next.event.clientX, next.event.clientY, next.event.timeStamp, zoom) : undefined;
          if (swell && factors.length === 1 && swell.gone > 0) factors[0] = SWELL.tip;
          const at = brush === 'highlighter' ? smoothedHighlightPoint(samples, { x, y }) : { x, y };
          if (!appendPenPoint(samples, at.x, at.y)) return;
          if (factor !== undefined) factors.push(factor);
        }
      }
      remember(next.event);
      schedule();
    },
    predict(predicted) {
      if (lock !== null || !pressure) return;
      ahead = predicted.flatMap((each) => [each.board.x, each.board.y]);
      schedule();
    },
    up(end) {
      finish();
      if (pressure) notePenStroke();
      // A highlight ends where it was let go, and is laid onto the line of text it ran along.
      if (brush === 'highlighter' && lock === null) appendPenPoint(samples, end.board.x, end.board.y);
      const full = penNib(kit);
      const laid = brush === 'highlighter' ? highlightOnLine(samples, width, full.kind === 'ink' ? full.width : width) : undefined;
      const stroke = strokeFromSamples(laid?.points ?? samples, color, laid?.width ?? width, pressure ? factors : swell ? taperedEnd(factors, samples, swell) : undefined);
      if (stroke) {
        const placed = brush !== undefined ? { ...stroke, id, brush, ...recipe(stroke.points) } : stroke;
        if (addElements([placed], label, { select: false }) && laid !== undefined)
          settleHighlight(placed.id, samples.map((value, index) => value - (index % 2 === 0 ? stroke.x : stroke.y)));
      }
    },
    cancel() {
      finish();
    },
  };
}
