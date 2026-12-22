/**
 * Drawing marks on a canvas (2D): one implementation for the live layer and for the picture posted with a comment, so
 * the picture shows what was on screen. Marks come in the canvas's own pixels ({@link markToScreen} on the layer, a
 * picture's camera for the picture). Selection chrome is drawn here too, only on the layer.
 */

import { arrowShape, controlPoint, cornersBox, handlesOf, paddedTextBox, TEXT_PAD } from './geometry.ts';
import { LINE_HEIGHT, roughMeasure, type MeasureText } from './model.ts';
import type { AnnotationMark } from './types.ts';

/** The font family of text labels and stamp numbers. */
export const MARK_FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
/** Near-black of stamp numbers and rims on light fills. */
export const INK_DARK = '#1f1e1d';
/** Selection chrome: outline and handle fill, handle rim, the bend handle's fill. */
export const CHROME = { accent: '#2370cd', onAccent: '#ffffff', bend: '#2f9e44' } as const;

/** The parts of a canvas 2D context this module uses (a real one, or a stand-in in tests). */
export type Paint = Pick<
  CanvasRenderingContext2D,
  | 'beginPath'
  | 'moveTo'
  | 'lineTo'
  | 'quadraticCurveTo'
  | 'closePath'
  | 'stroke'
  | 'fill'
  | 'arc'
  | 'ellipse'
  | 'rect'
  | 'fillText'
  | 'strokeText'
  | 'measureText'
  | 'save'
  | 'restore'
  | 'setLineDash'
  | 'strokeRect'
> & {
  lineWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  fillStyle: string | CanvasGradient | CanvasPattern;
  font: string;
  textBaseline: CanvasTextBaseline;
  textAlign: CanvasTextAlign;
};

/** WCAG relative luminance of `#rgb` or `#rrggbb`, or `null` for anything else. */
function luminance(color: string): number | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color)?.[1];
  if (!hex) return null;
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(full.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const contrast = (a: number, b: number): number => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** The number and rim colour on a stamp: near-black where it contrasts more than white, else white. */
export function stepInk(fill: string): string {
  const l = luminance(fill);
  if (l === null) return '#ffffff';
  const dark = luminance(INK_DARK)!;
  return contrast(l, dark) > contrast(l, 1) ? INK_DARK : '#ffffff';
}

/**
 * A measurer of text on this context, in {@link MARK_FONT}: measured at 100px and scaled, so any unit (space or
 * screen) measures alike. Widths are kept per line.
 */
export function canvasMeasure(ctx: Pick<CanvasRenderingContext2D, 'measureText' | 'font'>): MeasureText {
  const widths = new Map<string, number>();
  const line = (text: string): number => {
    let width = widths.get(text);
    if (width === undefined) {
      ctx.font = `100px ${MARK_FONT}`;
      width = ctx.measureText(text).width;
      if (widths.size > 500) widths.clear();
      widths.set(text, width);
    }
    return width;
  };
  return (text, size) => (Math.max(0, ...text.split('\n').map(line)) * size) / 100;
}

/** The faint line drawn under a light mark so it shows on a light ground. */
export const LIGHT_MARK_OUTLINE = 'rgba(0,0,0,0.35)';
/** How light (WCAG relative luminance) a mark's colour must be to get {@link LIGHT_MARK_OUTLINE} under it. */
const OUTLINE_LEAST_LUMINANCE = 0.85;

/**
 * The outline drawn under a mark of this colour, or null: white (and near-white) marks get a faint dark line, one
 * pixel each side, so they show on a light slide. Other colours get none; a dark mark on a dark ground reads as a hole.
 */
export function markOutline(color: string): string | null {
  const l = luminance(color);
  return l !== null && l >= OUTLINE_LEAST_LUMINANCE ? LIGHT_MARK_OUTLINE : null;
}

function strokeStyle(ctx: Paint, color: string, width: number): void {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
}

/** One mark, in the canvas's pixels: a light one over its outline (a stamp has its own rim). */
export function drawMark(ctx: Paint, mark: AnnotationMark): void {
  const outline = mark.kind === 'step' ? null : markOutline(mark.color);
  if (outline) paintMark(ctx, mark, outline, 2);
  paintMark(ctx, mark, mark.color, 0);
}

/** A mark in `color`, its lines `grow` wider (the outline pass: text is stroked, not filled). */
function paintMark(ctx: Paint, mark: AnnotationMark, color: string, grow: number): void {
  ctx.save();
  switch (mark.kind) {
    case 'freehand': {
      strokeStyle(ctx, color, mark.width + grow);
      const [first, ...rest] = mark.points;
      if (!first) break;
      if (rest.length === 0) {
        ctx.beginPath();
        ctx.arc(first.x, first.y, (mark.width + grow) / 2, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      ctx.beginPath();
      ctx.moveTo(first.x, first.y);
      for (const p of rest) ctx.lineTo(p.x, p.y);
      ctx.stroke();
      break;
    }
    case 'line': {
      strokeStyle(ctx, color, mark.width + grow);
      ctx.beginPath();
      ctx.moveTo(mark.x1, mark.y1);
      if (mark.bend) {
        const c = controlPoint(mark);
        ctx.quadraticCurveTo(c.x, c.y, mark.x2, mark.y2);
      } else ctx.lineTo(mark.x2, mark.y2);
      ctx.stroke();
      break;
    }
    case 'arrow': {
      strokeStyle(ctx, color, mark.width + grow);
      const shape = arrowShape(mark);
      ctx.beginPath();
      ctx.moveTo(mark.x1, mark.y1);
      if (shape.shaftControl) ctx.quadraticCurveTo(shape.shaftControl.x, shape.shaftControl.y, shape.shaftEnd.x, shape.shaftEnd.y);
      else ctx.lineTo(shape.shaftEnd.x, shape.shaftEnd.y);
      ctx.stroke();
      const [tip, a, b] = shape.head;
      ctx.beginPath();
      ctx.moveTo(tip.x, tip.y);
      ctx.lineTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.closePath();
      ctx.fill();
      if (grow > 0) {
        ctx.lineWidth = grow;
        ctx.stroke();
      }
      break;
    }
    case 'rect': {
      strokeStyle(ctx, color, mark.width + grow);
      const b = cornersBox(mark);
      ctx.beginPath();
      ctx.rect(b.x, b.y, b.w, b.h);
      ctx.stroke();
      break;
    }
    case 'ellipse': {
      strokeStyle(ctx, color, mark.width + grow);
      const b = cornersBox(mark);
      ctx.beginPath();
      ctx.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2, 0, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
    case 'step': {
      const ink = stepInk(mark.color);
      ctx.beginPath();
      ctx.arc(mark.x, mark.y, mark.size / 2, 0, Math.PI * 2);
      ctx.fillStyle = mark.color;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = ink;
      ctx.stroke();
      let size = 0.55 * mark.size;
      ctx.font = `600 ${size}px ${MARK_FONT}`;
      let metrics = ctx.measureText(mark.value);
      if (metrics.width > 0.72 * mark.size) {
        size *= (0.72 * mark.size) / metrics.width;
        ctx.font = `600 ${size}px ${MARK_FONT}`;
        metrics = ctx.measureText(mark.value);
      }
      ctx.fillStyle = ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      // Centred on the digits' ink, not the em box.
      const ascent = metrics.actualBoundingBoxAscent ?? size * 0.72;
      const descent = metrics.actualBoundingBoxDescent ?? 0;
      ctx.fillText(mark.value, mark.x, mark.y + (ascent - descent) / 2);
      break;
    }
    case 'text': {
      ctx.fillStyle = color;
      ctx.font = `${mark.size}px ${MARK_FONT}`;
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      if (grow > 0) {
        strokeStyle(ctx, color, grow);
        mark.text.split('\n').forEach((line, i) => ctx.strokeText(line, mark.x, mark.y + i * LINE_HEIGHT * mark.size));
      } else mark.text.split('\n').forEach((line, i) => ctx.fillText(line, mark.x, mark.y + i * LINE_HEIGHT * mark.size));
      break;
    }
  }
  ctx.restore();
}

/** The marks in order (later on top). */
export function drawMarks(ctx: Paint, marks: readonly AnnotationMark[]): void {
  for (const mark of marks) drawMark(ctx, mark);
}

/** A selected mark's chrome: a dashed outline round a text or a stamp, and the handles. */
export function drawSelection(ctx: Paint, mark: AnnotationMark, measure: MeasureText = roughMeasure, colors: { accent: string; onAccent: string; bend: string } = CHROME): void {
  ctx.save();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = colors.accent;
  ctx.setLineDash([5, 4]);
  if (mark.kind === 'text') {
    const b = paddedTextBox(mark, measure);
    ctx.strokeRect(b.x, b.y, b.w, b.h);
  } else if (mark.kind === 'step') {
    ctx.beginPath();
    ctx.arc(mark.x, mark.y, mark.size / 2 + TEXT_PAD, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  for (const h of handlesOf(mark, measure)) {
    ctx.beginPath();
    ctx.arc(h.x, h.y, h.handle === 'bend' ? 3 : 3.5, 0, Math.PI * 2);
    ctx.fillStyle = h.handle === 'bend' ? colors.bend : colors.accent;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = colors.onAccent;
    ctx.stroke();
  }
  ctx.restore();
}
