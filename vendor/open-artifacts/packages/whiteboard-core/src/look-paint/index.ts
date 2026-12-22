/**
 * The painted looks (draft, marker, watercolor, cut paper): a drawing read as
 * marks and painted pixel by pixel. Runs anywhere (page, worker, Node): it
 * needs no canvas.
 */

import { drawnWithFillsAlone, outlineLoneFills } from '../drawn-svg/look-fill-outlines.ts';
import { readLookLayers } from '../drawn-svg/look-layers.ts';
import { readLookMarks, type LookMark } from '../drawn-svg/look-marks.ts';
import { drawingViewBox } from '../drawn-svg/looks.ts';
import type { XmlElement } from '../drawn-svg/xml.ts';
import { BOARD_THEME_COLORS } from '../theme.ts';
import { SKETCH_PAPER } from '../screen-sketch/pen.ts';
import { layersPaintFlat, paintLayers, placedLayerMarks, type PaintLayer } from './layers.ts';
import { paintDrawing, type PaintedLook, type Painting } from './paint.ts';
import { paintSpan, prepareMarks, type PaintMark } from './prepare.ts';

export type { PaintedLook, Painting } from './paint.ts';

/** True for a look painted pixel by pixel. */
export function isPaintedLook(look: string): look is PaintedLook {
  return look === 'draft' || look === 'marker' || look === 'watercolor' || look === 'paper';
}

/** Marks of a screen sketch: its own paper and its dark board, as the painting treats them. */
function sketchMarks(marks: readonly LookMark[], clean: boolean): Array<LookMark & Pick<PaintMark, 'bare' | 'board'>> {
  if (!clean) return [...marks];
  return marks.map((mark) => ({ ...mark, bare: mark.fill?.color === SKETCH_PAPER, board: mark.fill?.color === BOARD_THEME_COLORS.dark.paper.toLowerCase() }));
}

/**
 * Paints a parsed drawing in a look, about `px` pixels across its width,
 * on a dark board or a light one. Parts in `skip` are ones the drawing's
 * vetting shut; `layers` are its named layer groups, painted one by one
 * where they are placed when they can be. `undefined` when the drawing is
 * not one to paint: no `0 0 W H` viewBox, nothing to paint, a part that
 * must be drawn as it is, or more work than a painting may take (it is
 * then drawn plain).
 */
export function paintDrawingLook(root: XmlElement, skip: ReadonlySet<XmlElement>, look: PaintedLook, px: number, dark: boolean, layers: readonly XmlElement[] = []): Painting | undefined {
  const size = drawingViewBox(root);
  if (size === undefined) return undefined;
  const clean = root.getAttribute('data-look') === 'clean';
  if (clean && look === 'draft') return undefined;
  const across = (px * Math.min(size[0], paintSpan(size))) / size[0];
  const outline = look === 'draft' ? Math.max(...size) : look === 'marker' ? paintSpan(size) : undefined;
  const layered = readLookLayers(root, size, skip, new Set(), layers, outline);
  if (layered !== undefined) {
    if (layered.layers.some((layer) => layer.marks.some((mark) => mark.kept !== undefined))) return undefined;
    const parts: PaintLayer[] = layered.layers.map((layer) => ({ marks: sketchMarks(layer.marks, clean), place: layer.place }));
    const painted = paintLayers(parts, size, look, across, dark);
    if (painted !== undefined || !layersPaintFlat(parts)) return painted;
    const marks = prepareMarks(placedLayerMarks(parts), size);
    return marks === undefined ? undefined : paintDrawing(marks, size, look, across, dark);
  }
  const read = readLookMarks(root, size, skip, new Set());
  if (read === undefined || read.marks.length === 0) return undefined;
  const shapes = outline !== undefined && drawnWithFillsAlone(root) ? outlineLoneFills(read.marks, outline) : read.marks;
  const marks = prepareMarks(sketchMarks(shapes, clean), size);
  if (marks === undefined || marks.length === 0) return undefined;
  return paintDrawing(marks, size, look, across, dark);
}
