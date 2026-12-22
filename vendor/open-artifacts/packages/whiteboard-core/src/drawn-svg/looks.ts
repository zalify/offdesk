/**
 * Drawing looks: how an agent drawing's `style` is drawn.
 *
 * - {@link drawingLookOf} and {@link drawingLookRenderer} pick the look and
 *   whether it is a rewrite of the SVG (`svg`) or painted pixels (`raster`).
 * - {@link DRAWING_LOOK_TONES} holds each look's paper and ink per color
 *   scheme; {@link drawingLookPaper} is what text over a drawing reads on.
 * - {@link sketchDrawnSvg}, {@link comicDrawnSvg} and
 *   {@link blueprintDrawnSvg} rewrite a parsed drawing in place.
 * - {@link drawingPaintPlan} flattens a drawing into filled and stroked
 *   parts for the raster looks.
 *
 * Everything works on the core's XML tree, so it runs in Node, the page and
 * workers alike.
 */

import { isSvgBase64DataUrl } from '../image-source.ts';
import { SKETCH_PAPER } from '../screen-sketch/pen.ts';
import { DRAWING_STYLES, type DrawingStyle, type ImageElement } from '../schema.ts';
import { BOARD_THEME_COLORS, mixHexColors, parseRgbaColor, type ColorScheme } from '../theme.ts';
import { flattenSvgShape, IDENTITY_MATRIX, matrixAreaScale, parseSvgTransform, type SvgMatrix, type SvgPolyline } from './svg-geometry.ts';
import { BLUEPRINT_PALETTES, blueprintTone, drawBlueprint, isBlueprintInk } from './look-blueprint.ts';
import { hexToLch } from './look-color.ts';
import { COMIC_LOOK, DRAFT_LOOK, drawHandLook } from './look-vector.ts';
import { XmlElement } from './xml.ts';
import { labelBox } from './lettering.ts';

export { seededLookRandom } from './look-geometry.ts';

/** A look a drawing is drawn in (one of the styles). */
export type DrawingLook = DrawingStyle;

/** How a look is made: a rewrite of the SVG, or pixels painted from its shapes. */
export type DrawingLookRenderer = 'svg' | 'raster';

/** True for a known drawing style. */
export function isDrawingStyle(value: unknown): value is DrawingStyle {
  return typeof value === 'string' && (DRAWING_STYLES as readonly string[]).includes(value);
}

/** The look for a drawing's `style`: no style or an unknown word draws plain. */
export function drawingLookOf(style: string | undefined): DrawingLook {
  return style !== undefined && isDrawingStyle(style) ? style : 'plain';
}

/** The look of an image element, or `undefined` when it is not an SVG drawing. */
export function imageDrawingLook(image: Pick<ImageElement, 'src' | 'style'>): DrawingLook | undefined {
  return isSvgBase64DataUrl(image.src) || image.src.startsWith('data:image/svg+xml') ? drawingLookOf(image.style) : undefined;
}

/** Whether a look rewrites the SVG or paints pixels. */
export function drawingLookRenderer(look: DrawingLook): DrawingLookRenderer {
  return look === 'marker' || look === 'watercolor' || look === 'paper' ? 'raster' : 'svg';
}

/** A look's paper (what it lays behind the drawing, if anything) and ink (`currentColor`). */
export interface DrawingLookTone {
  paper: string | undefined;
  ink: string;
}

/** Paper and ink of every style, per board color scheme. */
export const DRAWING_LOOK_TONES: Readonly<Record<DrawingStyle, Readonly<Record<ColorScheme, DrawingLookTone>>>> = {
  plain: { light: { paper: undefined, ink: '#1A1A1A' }, dark: { paper: undefined, ink: '#EFEFEF' } },
  draft: { light: { paper: undefined, ink: '#1d1a18' }, dark: { paper: undefined, ink: '#efe9df' } },
  comic: { light: { paper: undefined, ink: '#111111' }, dark: { paper: undefined, ink: '#ece7de' } },
  blueprint: { light: { paper: undefined, ink: '#1f49ad' }, dark: { paper: undefined, ink: '#d3e4ff' } },
  marker: { light: { paper: undefined, ink: '#202020' }, dark: { paper: undefined, ink: '#EFEFEF' } },
  watercolor: { light: { paper: '#F7F2E7', ink: '#5A4E44' }, dark: { paper: '#26231F', ink: '#D8CFC2' } },
  paper: { light: { paper: undefined, ink: '#2A2A2A' }, dark: { paper: undefined, ink: '#F1ECE2' } },
};

/** The paper a look lays behind a drawing in a scheme (`undefined`: the board shows through). */
export function drawingLookPaper(look: DrawingLook, scheme: ColorScheme): string | undefined {
  return DRAWING_LOOK_TONES[look][scheme].paper;
}

/* -------------------------------------------------------------------------- */
/* Colors                                                                     */
/* -------------------------------------------------------------------------- */

/** A `#rgb[a]` / `#rrggbb[aa]` color as `#rrggbb` and its alpha; `undefined` for anything else. */
export function solidHex(color: string): { hex: string; alpha: number } | undefined {
  if (!color.startsWith('#')) return undefined;
  const rgba = parseRgbaColor(color);
  if (rgba === undefined) return undefined;
  const channel = (value: number): string => Math.round(value * 255).toString(16).padStart(2, '0');
  return { hex: `#${channel(rgba.r)}${channel(rgba.g)}${channel(rgba.b)}`, alpha: rgba.a };
}

/** The average color of each gradient (`id` → `#rrggbb`), so painted looks can use it as a flat color. */
export function gradientColors(root: XmlElement): Map<string, string> {
  const colors = new Map<string, string>();
  for (const node of root.descendants()) {
    const id = node.getAttribute('id');
    if (id === null || !/Gradient$/.test(node.localName)) continue;
    const stops = node.children.flatMap((stop) => {
      const color = stop.localName === 'stop' ? solidHex(stop.getAttribute('stop-color') ?? '') : undefined;
      return color === undefined ? [] : [color.hex];
    });
    if (stops.length > 0) colors.set(id, stops.reduce((mixed, stop, index) => mixHexColors(mixed, stop, 1 / (index + 1))));
  }
  return colors;
}

/** A paint as `#rrggbb` (gradients averaged), `currentColor`, or `undefined` for none or unknown. */
function paintColor(value: string, gradients: ReadonlyMap<string, string>): { color: string; alpha: number } | undefined {
  if (/^currentcolor$/i.test(value)) return { color: 'currentColor', alpha: 1 };
  const reference = /^url\(\s*#([^)\s]+)\s*\)$/.exec(value)?.[1];
  if (reference !== undefined) {
    const color = gradients.get(reference);
    return color === undefined ? undefined : { color, alpha: 1 };
  }
  const solid = solidHex(value);
  return solid === undefined ? undefined : { color: solid.hex, alpha: solid.alpha };
}

/* -------------------------------------------------------------------------- */
/* Tree helpers                                                               */
/* -------------------------------------------------------------------------- */

/** Tags that draw a shape. */
const SHAPE_TAGS: ReadonlySet<string> = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);
/** A `0 0 W H` viewBox, or `undefined`. */
export function drawingViewBox(root: XmlElement): [number, number] | undefined {
  const match = /^\s*0[\s,]+0[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)\s*$/.exec(root.getAttribute('viewBox') ?? '');
  const size: [number, number] | undefined = match === null ? undefined : [Number(match[1]), Number(match[2])];
  return size !== undefined && size[0] > 0 && size[1] > 0 ? size : undefined;
}

/** Inherited paint while walking a drawing. */
interface PaintState {
  fill: string;
  stroke: string;
  width: number;
  fillOpacity: number;
  strokeOpacity: number;
  opacity: number;
  dashed: boolean;
  cap: string;
  /** Transform to the root's coordinates; `undefined` once one could not be read. */
  at: SvgMatrix | undefined;
}

const ROOT_PAINT: PaintState = { fill: '#000', stroke: 'none', width: 1, fillOpacity: 1, strokeOpacity: 1, opacity: 1, dashed: false, cap: 'butt', at: IDENTITY_MATRIX };

/** The paint state of `element` under `inherited`. */
function paintStateOf(element: XmlElement, inherited: PaintState): PaintState {
  const fraction = (name: string, fallback: number): number => {
    const value = Number(element.getAttribute(name) ?? fallback);
    return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : fallback;
  };
  const width = Number(element.getAttribute('stroke-width') ?? inherited.width);
  return {
    fill: element.getAttribute('fill') ?? inherited.fill,
    stroke: element.getAttribute('stroke') ?? inherited.stroke,
    width: Number.isFinite(width) ? width : inherited.width,
    fillOpacity: fraction('fill-opacity', inherited.fillOpacity),
    strokeOpacity: fraction('stroke-opacity', inherited.strokeOpacity),
    opacity: inherited.opacity * fraction('opacity', 1),
    dashed: inherited.dashed || (element.hasAttribute('stroke-dasharray') && element.getAttribute('stroke-dasharray') !== 'none'),
    cap: element.getAttribute('stroke-linecap') ?? inherited.cap,
    at: inherited.at === undefined ? undefined : parseSvgTransform(inherited.at, element.getAttribute('transform') ?? ''),
  };
}

/** Each shape element of a drawing (outside `skip`) with its paint, in drawing order. */
function paintedShapes(root: XmlElement, skip: ReadonlySet<XmlElement>): Array<{ element: XmlElement; state: PaintState }> {
  const found: Array<{ element: XmlElement; state: PaintState }> = [];
  const visit = (element: XmlElement, inherited: PaintState): void => {
    if (skip.has(element)) return;
    const state = element === root ? paintStateOf(element, ROOT_PAINT) : paintStateOf(element, inherited);
    if (element === root || element.localName === 'g') {
      for (const child of element.children) visit(child, state);
      return;
    }
    if (element.localName === 'text') {
      const box = labelBox(element);
      if (box) found.push({ element: box, state });
    } else if (SHAPE_TAGS.has(element.localName)) found.push({ element, state });
  };
  visit(root, ROOT_PAINT);
  return found;
}

/** A shape of a drawing filled with one plain color: the element, its fill as drawn, and its outline in viewBox units. */
export interface FilledDrawingShape {
  element: XmlElement;
  fill: { color: string; alpha: number };
  contours: SvgPolyline[];
}

/** Each shape of a drawing filled with a plain color (no gradient), in drawing order. */
export function filledDrawingShapes(root: XmlElement): FilledDrawingShape[] {
  return paintedShapes(root, new Set()).flatMap(({ element, state }): FilledDrawingShape[] => {
    if (element.localName === 'line' || state.at === undefined) return [];
    const fill = paintColor(state.fill, new Map());
    const contours = fill === undefined ? undefined : flattenSvgShape(element, state.at);
    return fill === undefined || contours === undefined || contours.length === 0 ? [] : [{ element, fill, contours }];
  });
}

/* -------------------------------------------------------------------------- */
/* Draft and comic                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Rewrites a drawing as a pencil drawing (in place): soft graphite lines
 * that taper, drift and overshoot, and fills laid in broad strokes over
 * paper. Elements in `skip` are left as drawn; `layers` (the drawing's
 * named layer groups) are drawn one by one where they can be. Returns
 * whether it was rewritten (it needs a `0 0 W H` viewBox).
 */
export function sketchDrawnSvg(root: XmlElement, scheme: ColorScheme, skip: ReadonlySet<XmlElement> = new Set(), layers: readonly XmlElement[] = []): boolean {
  const size = drawingViewBox(root);
  return size !== undefined && drawHandLook(root, DRAFT_LOOK, scheme, size, skip, new Set(), layers);
}

/**
 * Rewrites a drawing as a comic panel (in place): bold flat color with
 * halftone shading and heavy brush ink, dark parts rimmed on a dark board.
 * Elements in `skip` are left as drawn; `layers` as for
 * {@link sketchDrawnSvg}. Returns whether it was rewritten.
 */
export function comicDrawnSvg(root: XmlElement, scheme: ColorScheme, skip: ReadonlySet<XmlElement> = new Set(), layers: readonly XmlElement[] = []): boolean {
  const size = drawingViewBox(root);
  return size !== undefined && drawHandLook(root, COMIC_LOOK, scheme, size, skip, new Set(), layers);
}

/* -------------------------------------------------------------------------- */
/* Blueprint                                                                  */
/* -------------------------------------------------------------------------- */

/** True when an element's `class` names the `cut` marker. */
function hasCutClass(element: XmlElement): boolean {
  return /(?:^|\s)cut(?:\s|$)/.test(element.getAttribute('class') ?? '');
}

/**
 * The parts of a drawing marked as section cuts (`class="cut"` on them or
 * on a group around them). `class` is only a marker here: no CSS applies.
 */
export function drawingCutParts(root: XmlElement): Set<XmlElement> {
  const cuts = new Set<XmlElement>();
  for (const node of [root, ...root.descendants()]) if (hasCutClass(node) || (node.parent instanceof XmlElement && cuts.has(node.parent))) cuts.add(node);
  return cuts;
}

/**
 * Rewrites a drawing as a blueprint (in place): blue ink on the board, fills
 * as pale blue tones with fine hatching, dark fills solid, strongly colored
 * parts kept in their hue, section cuts (`cuts`, by default the parts marked
 * `class="cut"`) hatched by material, heavy lines running past their
 * corners, and corner marks and register crosses round a large drawing.
 * Elements in `skip` are left as drawn; `layers` as for
 * {@link sketchDrawnSvg}. Returns whether it was rewritten.
 */
export function blueprintDrawnSvg(root: XmlElement, scheme: ColorScheme, skip: ReadonlySet<XmlElement> = new Set(), cuts: ReadonlySet<XmlElement> = drawingCutParts(root), layers: readonly XmlElement[] = []): boolean {
  const size = drawingViewBox(root);
  return size !== undefined && drawBlueprint(root, scheme, size, skip, cuts, layers);
}

/**
 * The board ink of a word set on a box of color `box` over a blueprint:
 * the dark board's (light) ink where the blueprint fills the box with a
 * dark blue, the light board's ink otherwise. `undefined` for a box the
 * blueprint does not fill (not a nearly opaque hex color).
 */
export function blueprintWordInk(box: string, scheme: ColorScheme): string | undefined {
  const solid = solidHex(box);
  if (solid === undefined || solid.alpha < 0.9) return undefined;
  const palette = BLUEPRINT_PALETTES[scheme];
  const fill = isBlueprintInk(solid.hex) ? palette.solid : blueprintTone(palette, solid.hex);
  return hexToLch(fill).lightness < 0.6 ? BOARD_THEME_COLORS.dark.ink : BOARD_THEME_COLORS.light.ink;
}

/* -------------------------------------------------------------------------- */
/* Paint plan (raster looks)                                                  */
/* -------------------------------------------------------------------------- */

/** One drawn shape as the raster looks paint it, in viewBox coordinates. */
export interface DrawingPaintPart {
  /** Fill color (`#rrggbb` or `currentColor`) and alpha. */
  fill: { color: string; alpha: number } | undefined;
  /** Stroke color, alpha and width (viewBox units). */
  stroke: { color: string; alpha: number; width: number; dashed: boolean; round: boolean } | undefined;
  /** Outlines (flat `x y x y …`). */
  contours: SvgPolyline[];
  /** The outline closes on itself (a stroke runs back to its start). */
  closed: boolean;
  /** A screen sketch's paper: painted as plain paper under the marks, never washed. */
  bare?: true;
}

/** A drawing flattened for painting. */
export interface DrawingPaintPlan {
  width: number;
  height: number;
  parts: DrawingPaintPart[];
}

/** Most parts a painted drawing may have. */
export const MAX_PAINT_PARTS = 1500;
/** Most outline points a painted drawing may have. */
export const MAX_PAINT_POINTS = 80000;

/**
 * The shapes of a drawing with their resolved paint, back to front, for the
 * raster looks. `undefined` when the drawing has no `0 0 W H` viewBox or is
 * too big to paint. Shapes in `skip` or that cannot be flattened are left out.
 */
export function drawingPaintPlan(root: XmlElement, skip: ReadonlySet<XmlElement> = new Set()): DrawingPaintPlan | undefined {
  const size = drawingViewBox(root);
  if (size === undefined) return undefined;
  const gradients = gradientColors(root);
  const clean = root.getAttribute('data-look') === 'clean';
  const parts: DrawingPaintPart[] = [];
  let points = 0;
  for (const { element, state } of paintedShapes(root, skip)) {
    if (state.at === undefined) continue;
    const contours = flattenSvgShape(element, state.at);
    if (contours === undefined || contours.length === 0) continue;
    const fillPaint = element.localName === 'line' ? undefined : paintColor(state.fill, gradients);
    const strokePaint = paintColor(state.stroke, gradients);
    const width = state.width * Math.sqrt(matrixAreaScale(state.at));
    const fillAlpha = (fillPaint?.alpha ?? 0) * state.fillOpacity * state.opacity;
    const strokeAlpha = (strokePaint?.alpha ?? 0) * state.strokeOpacity * state.opacity;
    const part: DrawingPaintPart = {
      fill: fillPaint !== undefined && fillAlpha > 0.01 ? { color: fillPaint.color, alpha: fillAlpha } : undefined,
      stroke:
        strokePaint !== undefined && strokeAlpha > 0.01 && width > 0
          ? { color: strokePaint.color, alpha: strokeAlpha, width, dashed: state.dashed, round: state.cap === 'round' || state.cap === 'square' }
          : undefined,
      contours,
      closed: /^(?:rect|circle|ellipse|polygon)$/.test(element.localName) || (element.localName === 'path' && /z\s*$/i.test(element.getAttribute('d') ?? '')),
    };
    if (part.fill === undefined && part.stroke === undefined) continue;
    if (clean && part.fill?.color.toLowerCase() === SKETCH_PAPER) part.bare = true;
    points += contours.reduce((total, contour) => total + contour.length / 2, 0);
    parts.push(part);
    if (parts.length > MAX_PAINT_PARTS || points > MAX_PAINT_POINTS) return undefined;
  }
  return { width: size[0], height: size[1], parts };
}
