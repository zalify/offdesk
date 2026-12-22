/**
 * Drawings made of fills alone (the root says `stroke="none"`): in a look
 * that draws lines, a shape with no stroke of its own would lose its edge,
 * so each well-covered fill is made solid and given a thin ink outline.
 * A fill that lies wholly on an earlier fill of about its own color keeps
 * no outline (it is a patch of the same paint, not a new shape).
 */

import { nearLookColors } from './look-color.ts';
import { LookBudget, lookDistance, ShapeCoverage, boxesOverlap, type LookPoint } from './look-geometry.ts';
import { LOOK_INK, LOOK_OPAQUE_ALPHA, type LookMark } from './look-marks.ts';
import type { XmlElement } from './xml.ts';
import { BOARD_THEME_COLORS } from '../theme.ts';

/** Fill alpha from which a fill counts as a shape to outline. */
const OUTLINED_FILL_ALPHA = 0.55;
/** Edge tests the outlining may make in all. */
const OUTLINE_WORK = 400_000;
/** OKLab distance under which two fills read as the same paint. */
const SAME_PAINT = 0.06;
/** Outline points tested against the fills below (about this many). */
const TESTED_POINTS = 12;

/** The work the outlining of one drawing may do. */
export function outlineBudget(): LookBudget {
  return new LookBudget(OUTLINE_WORK);
}

/** True when a drawing says its shapes have no strokes (the root's `stroke="none"`). */
export function drawnWithFillsAlone(root: XmlElement): boolean {
  return root.getAttribute('stroke') === 'none';
}

/** Whether two colors (`#rrggbb` or ink) are close enough to read as one paint. */
function samePaint(a: string, b: string): boolean {
  const hex = (color: string): string => (color === LOOK_INK ? BOARD_THEME_COLORS.light.ink : color);
  return nearLookColors(hex(a), hex(b), SAME_PAINT);
}

/**
 * Length of a shape's outline that does not separate inside from outside
 * (an edge run back over itself, a sliver), tested `step` to either side.
 */
function idleEdgeLength(mark: LookMark, shape: ShapeCoverage, step: number, budget: LookBudget): number {
  let idle = 0;
  for (const { points, closed } of mark.outlines) {
    for (let index = 0; index < points.length; index += 1) {
      const from = points[index]!;
      const to = points[index + 1] ?? (closed ? points[0] : undefined);
      if (to === undefined) continue;
      const length = lookDistance(from, to);
      if (length === 0) continue;
      const middle: LookPoint = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
      const side: LookPoint = [((to[1] - from[1]) * step) / length, ((from[0] - to[0]) * step) / length];
      const before = shape.work;
      const left = shape.contains([middle[0] - side[0], middle[1] - side[1]]);
      const right = shape.contains([middle[0] + side[0], middle[1] + side[1]]);
      if (!budget.spend(1 + shape.work - before)) return Infinity;
      if (left === right) idle += length;
    }
  }
  return idle;
}

/**
 * The marks of a fills-only drawing with each fill of alpha 0.55 or more
 * made solid and, unless it lies on an earlier fill of its own paint,
 * outlined in ink. `span` is the drawing's measure for line widths. Marks
 * with a stroke, slivers and anything past the work budget stay as read.
 * The layers of one drawing share a `budget` ({@link outlineBudget}).
 */
export function outlineLoneFills(marks: readonly LookMark[], span: number, budget = outlineBudget()): LookMark[] {
  const below: Array<{ mark: LookMark; shape: ShapeCoverage }> = [];
  return marks.map((mark) => {
    const fill = mark.fill;
    if (fill === undefined || fill.alpha < OUTLINED_FILL_ALPHA || !budget.open) return mark;
    const under = below.filter((other) => boxesOverlap(other.mark.box, mark.box));
    const shape = new ShapeCoverage(mark.outlines, mark.evenOdd);
    const points = mark.outlines.flatMap((outline) => outline.points);
    budget.spend(below.length + points.length);
    below.push({ mark, shape });
    if (mark.stroke !== undefined || idleEdgeLength(mark, shape, span / 8000, budget) > span / 200) return mark;
    const onOwnPaint = (point: LookPoint): boolean => {
      for (let index = under.length - 1; index >= 0; index -= 1) {
        const other = under[index]!;
        const before = other.shape.work;
        const inside = other.shape.contains(point);
        budget.spend(1 + other.shape.work - before);
        if (inside) return other.mark.fill !== undefined && other.mark.fill.alpha >= LOOK_OPAQUE_ALPHA && samePaint(other.mark.fill.color, fill.color);
      }
      return false;
    };
    const every = Math.ceil(points.length / TESTED_POINTS);
    const patched = points.every((point, index) => index % every !== 0 || onOwnPaint(point));
    if (!budget.open) return mark;
    const [width, height] = [mark.box[2] - mark.box[0], mark.box[3] - mark.box[1]];
    const lineWidth = Math.min(span / 400, Math.max(span / 800, Math.min(width, height) / 12));
    return {
      ...mark,
      fill: { ...fill, alpha: 1 },
      ...(!patched && { stroke: { color: LOOK_INK, alpha: 1, width: lineWidth, dashes: [], round: true, join: undefined } }),
    };
  });
}
