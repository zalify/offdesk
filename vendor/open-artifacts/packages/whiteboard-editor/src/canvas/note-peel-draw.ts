/**
 * Paints a held note ({@link PeelPose}) on a canvas: its shadows on the
 * board, the bent face shaded along the bend, and the turned-over back.
 * The canvas's origin is the grip, the middle of the note's top edge.
 */

import { NOTE_SHADOWS, type ColorScheme } from '@openartifactsai/whiteboard-core';
import { bendLight, bendSheet, clamp, seen, shadeColor, type PeelPose, type SheetPoint } from '../lib/note-peel.ts';

/** A canvas that draws one held note of a size. */
export interface PeelCanvas {
  canvas: HTMLCanvasElement;
  draw(pose: Omit<PeelPose, 'x' | 'y'>, fill: string, scheme: ColorScheme): void;
}

/** Room around the note for its shadow, against its larger side. */
const SHADOW_ROOM = 0.55;
/** The largest backing store side, in device pixels. */
const MAX_TEXTURE = 1600;

/** A canvas for a `w` × `h` note; `density` scales its backing store (the board's zoom when drawn inside a note). */
export function createPeelCanvas(w: number, h: number, density = 1): PeelCanvas | undefined {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (context === null) return undefined;
  canvas.className = 'wb-peel';
  canvas.setAttribute('aria-hidden', 'true');
  let sizedFor = -1;
  let ratio = 1;

  /** Fits the backing store to a drawn scale (in quarter steps, so it is not rebuilt every frame) and clears it. */
  const prepare = (scale: number): void => {
    const step = Math.ceil(scale * 4) / 4;
    const room = SHADOW_ROOM * Math.max(w, h);
    const [boxW, boxH] = [(w + 2 * room) * step, (h + 2 * room) * step];
    if (step !== sizedFor) {
      sizedFor = step;
      ratio = Math.min(density * (globalThis.devicePixelRatio || 1), MAX_TEXTURE / Math.max(boxW, boxH));
      canvas.width = Math.ceil(boxW * ratio);
      canvas.height = Math.ceil(boxH * ratio);
      const [left, top] = [Math.round(boxW / 2), Math.round(room * step)];
      canvas.style.left = `${-left}px`;
      canvas.style.top = `${-top}px`;
      canvas.style.width = `${canvas.width / ratio}px`;
      canvas.style.height = `${canvas.height / ratio}px`;
      context.setTransform(ratio, 0, 0, ratio, left * ratio, top * ratio);
    }
    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.restore();
  };

  const trace = (points: readonly (readonly [number, number])[]): void => {
    context.beginPath();
    points.forEach(([x, y], i) => (i === 0 ? context.moveTo(x, y) : context.lineTo(x, y)));
    context.closePath();
  };

  /** Only the shadow of a shape: the shape is drawn far off the canvas and its shadow is thrown back on. */
  const shadowOf = (points: readonly (readonly [number, number])[], drop: number, blur: number, color: string): void => {
    const away = canvas.width / ratio + 4 * Math.max(w, h);
    context.save();
    context.shadowColor = color;
    context.shadowBlur = blur * ratio;
    context.shadowOffsetX = away * ratio;
    context.shadowOffsetY = drop * ratio;
    context.fillStyle = '#000';
    trace(points.map(([x, y]) => [x - away, y]));
    context.fill();
    context.restore();
  };

  return {
    canvas,
    draw(pose, fill, scheme) {
      prepare(pose.scale);
      const sheet = bendSheet(pose.curl, pose.twist, pose.stuck);
      const [cos, sin] = [Math.cos(pose.lean), Math.sin(pose.lean)];
      // Sheet units to canvas pixels, turned by the lean.
      const toCanvas = ([u, v]: readonly [number, number]): [number, number] => {
        const [x, y] = [u * w, v * h];
        return [(x * cos - y * sin) * pose.scale, (x * sin + y * cos) * pose.scale];
      };
      const shown = (point: SheetPoint): [number, number] => toCanvas(seen(point));
      const face = sheet.face.map(shown);
      const dark = scheme === 'dark' ? 3 : 1;
      const tallest = Math.max(0, ...sheet.face.map((point) => point[2]));
      const rise = clamp(tallest * 5);
      NOTE_SHADOWS[scheme].forEach((shadow, i) => {
        const lift = i === 0 ? 0 : pose.lift;
        shadowOf(face, (shadow.y + 8 * lift) * pose.scale, (shadow.blur + 15 * lift) * pose.scale, `color-mix(in srgb, ${shadow.ink}, #000 ${(2 * lift * dark).toFixed(1)}%)`);
      });
      // The soft shadow the raised part throws on the board, a little in from the sides.
      const footprint = sheet.face.map(([u, v, height]) => toCanvas([0.93 * u, 0.1 + 0.87 * v + 0.2 * height]));
      shadowOf(footprint, 5 * pose.lift * pose.scale, (7 + 11 * rise + 5 * pose.lift) * pose.scale, `rgba(0,0,0,${((0.19 - 0.08 * pose.lift) * rise * dark).toFixed(3)})`);

      // Shade the face along the bend.
      const [ax, ay] = sheet.axis;
      const first = toCanvas(seen([ax * sheet.start, ay * sheet.start, 0]));
      const steps = sheet.steps;
      const last = steps[steps.length - 1]!;
      const end = toCanvas(seen([ax * last.along, ay * last.along, 0]));
      const gradient = context.createLinearGradient(first[0], first[1], end[0], end[1]);
      const span = Math.max(1e-6, last.along - sheet.start);
      for (const step of steps) gradient.addColorStop(clamp((step.along - sheet.start) / span), shadeColor(fill, bendLight(step.slope)));
      if (steps.length < 2) gradient.addColorStop(1, fill);
      context.fillStyle = gradient;
      trace(face);
      context.fill();

      if (sheet.over === undefined) return;
      const over = sheet.over.map(shown);
      shadowOf(over, 0, 3 * pose.scale, 'rgba(0,0,0,0.16)');
      context.fillStyle = shadeColor(fill, 0.42);
      trace(over);
      context.fill();
    },
  };
}
