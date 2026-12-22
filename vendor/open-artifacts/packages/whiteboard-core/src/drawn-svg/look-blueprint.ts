/**
 * The blueprint look: a drawing redrawn as a technical drawing in blue ink
 * on the board itself (no paper). Fills become a few pale tones of blue
 * with fine hatching on larger areas; dark fills turn solid blue;
 * strongly colored parts keep their hue at a fixed lightness; section cuts
 * (`class="cut"`) are hatched by material. Lines take one of two weights,
 * heavy lines run a little past their corners, lines over a fill of their
 * own color are cut away, and a large drawing gets corner marks and
 * register crosses.
 */

import { BOARD_THEME_COLORS, mixHexColors, type ColorScheme } from '../theme.ts';
import { hexToLch, nearLookColors, shiftLch } from './look-color.ts';
import { cornerPieces, keptPieces, lookDistance, lookNumberFormat, outlinesBox, pointsPathData, polylineSpan, ringArea, seededLookRandom, ShapeCoverage, type LookBox, type LookOutline, type LookPoint } from './look-geometry.ts';
import { layerBounds, layerGrowth, placeOutlines, readLookLayers, type LayeredLookDrawing } from './look-layers.ts';
import { layerMatrixText } from './layers.ts';
import { IDENTITY_MATRIX, invertMatrix, type SvgMatrix } from './svg-geometry.ts';
import { drawnWithFillsAlone, outlineLoneFills } from './look-fill-outlines.ts';
import { isOpaqueMark, LOOK_INK, readLookMarks, type LookMark, type LookPaint, type LookStroke } from './look-marks.ts';
import { createSvgElement, type XmlElement } from './xml.ts';

/** The blues of a blueprint in one board scheme. */
export interface BlueprintPalette {
  /** Heavy lines, hatching of cuts, and the pen's own color. */
  ink: string;
  /** Light lines and the hatching of fills. */
  fine: string;
  /** Dark fills. */
  solid: string;
  /** Fill tones from darkest to lightest, and the fill lightness (OKLCH) each stands for. */
  tones: { lightness: readonly number[]; colors: readonly string[] };
  /** Lightness and most chroma of a kept color. */
  accent: readonly [number, number];
  /** Opacity of a translucent fill's wash and of its hatching. */
  wash: readonly [number, number];
  /** Color and opacity of the corner marks and the register crosses. */
  corners: readonly [string, number];
  crosses: readonly [string, number];
}

/** Blueprint blues per board scheme. */
export const BLUEPRINT_PALETTES: Readonly<Record<ColorScheme, BlueprintPalette>> = {
  light: {
    ink: '#1f49ad',
    fine: '#4d79d2',
    solid: '#2a57bd',
    tones: { lightness: [0.2, 0.5, 0.72, 0.88, 1], colors: ['#6e93dc', '#9db9ec', '#c3d6f6', '#d8e6fb', '#edf4fe'] },
    accent: [0.6, 0.19],
    wash: [0.16, 0.6],
    corners: ['#1f49ad', 0.8],
    crosses: ['#3f74df', 0.85],
  },
  dark: {
    ink: '#d3e4ff',
    fine: '#8fb6f2',
    solid: '#bcd6fb',
    tones: { lightness: [0.2, 0.5, 0.72, 0.88, 1], colors: ['#0f1a2e', '#122038', '#152744', '#193054', '#1e3a66'] },
    accent: [0.8, 0.15],
    wash: [0.1, 0.5],
    corners: ['#d3e4ff', 0.7],
    crosses: ['#7fa9ea', 0.6],
  },
};

/** The wash under a translucent fill. */
const WASH = '#8fb3f0';
/** Line weights, in line units: from this a line is heavy; under the second it is faint; the least a line is drawn at, and the least for a kept color. */
const HEAVY_LINE = 1.6;
const FAINT_LINE = 1;
const LEAST_LINE = 1.35;
const LEAST_ACCENT_LINE = 1.7;
/** Lightness (OKLCH) above which a line counts as white and is drawn in a fill tone. */
const WHITE_LINE = 0.9;
/** Lightness under which a color counts as ink. */
const INK_LIGHTNESS = 0.32;
/** Chroma above which a lighter color is kept (in its own hue). */
const ACCENT_CHROMA = 0.045;
/** How close two colors are (OKLab distance) to count as the same color. */
const SAME_COLOR = 0.06;
/**
 * Hatching of cut materials, one pattern per material in the order they
 * first appear: each set of lines as `angle` (degrees) or `angle@spacing`
 * (a factor of the cut's spacing).
 */
const CUT_PATTERNS: ReadonlyArray<ReadonlyArray<{ angle: number; spacing: number }>> = ['45', '-45', '45@.62', '45@1.25 -45@1.25', '90@.8', '-45@.62', '0@.8', '30@1.2 90@1.2'].map((pattern) =>
  pattern.split(' ').map((set) => {
    const [angle, spacing = '1'] = set.split('@');
    return { angle: Number(angle), spacing: Number(spacing) };
  }),
);
/** Most hatch lines, most edge work and most path data a blueprint may have. */
const MAX_BLUEPRINT_LINES = 6000;
const MAX_BLUEPRINT_WORK = 500_000;
const MAX_BLUEPRINT_CHARS = 400_000;
/** A drawing at least this large (its content's larger side) gets corner marks and register crosses. */
const FRAMED_SIZE = 200;

/** The line unit of a blueprint whose larger side is `size`. */
export function blueprintLineUnit(size: number): number {
  return Math.max(size / 800, Math.min(0.65, size / 90));
}

const lightnessOf = (color: string): number => (color === LOOK_INK ? 1 : hexToLch(color).lightness);

/** True for the pen's own color and dark colors, which a blueprint draws in its ink. */
export function isBlueprintInk(color: string): boolean {
  return color === LOOK_INK || hexToLch(color).lightness < INK_LIGHTNESS;
}

/** True for a lighter, strongly colored paint, which a blueprint keeps in its own hue. */
function isAccent(color: string): boolean {
  if (color === LOOK_INK) return false;
  const { lightness, chroma } = hexToLch(color);
  return lightness >= INK_LIGHTNESS && chroma > ACCENT_CHROMA;
}

/** The fill tone of a color: its lightness placed among the palette's tones. */
export function blueprintTone(palette: BlueprintPalette, color: string): string {
  const lightness = lightnessOf(color);
  const { lightness: stops, colors } = palette.tones;
  const above = stops.findIndex((stop) => stop >= lightness);
  if (above === 0) return colors[0]!;
  if (above < 0) return colors.at(-1)!;
  const [low, high] = [stops[above - 1]!, stops[above]!];
  return mixHexColors(colors[above - 1]!, colors[above]!, (lightness - low) / (high - low));
}

/** A kept color at the palette's lightness, its chroma held in a range. */
function accentColor(palette: BlueprintPalette, color: string): string {
  const { lightness, chroma } = hexToLch(color);
  const [targetLightness, mostChroma] = palette.accent;
  return shiftLch(color, targetLightness - lightness, Math.min(mostChroma, Math.max(0.1, 1.1 * chroma)) / chroma);
}

/** True when two paints are the same color to the eye (the pen's own color read as the board's ink). */
function sameColor(a: string, b: string): boolean {
  const solid = (color: string): string => (color === LOOK_INK ? BOARD_THEME_COLORS.light.ink : color);
  return nearLookColors(solid(a), solid(b), SAME_COLOR);
}

/** Direction (degrees) of a mark's longest edge. */
function longestEdgeAngle(mark: LookMark): number {
  let [longest, angle] = [0, 0];
  for (const { points } of mark.outlines)
    points.forEach((point, index) => {
      const next = points[(index + 1) % points.length]!;
      const length = lookDistance(point, next);
      if (length <= longest + 0.5) return;
      longest = length;
      angle = (Math.atan2(next[1] - point[1], next[0] - point[0]) * 180) / Math.PI;
    });
  return angle;
}

/** What drawing a blueprint shares across a drawing's layers. */
interface BlueprintPass {
  scheme: ColorScheme;
  palette: BlueprintPalette;
  /** The drawing's larger side. */
  side: number;
  /** Section-cut fill colors, each with its own hatching. */
  materials: string[];
  count: { lines: number; work: number; chars: number };
}

/** An opaque fill lines are cut against where they lie on their own color. */
interface BlueprintCover {
  color: string;
  shape: ShapeCoverage;
}

/**
 * Draws marks (a whole drawing, or one layer in its own coordinates) as a
 * blueprint: the parts in order and the boxes of what was drawn.
 * `bounds` is the box hatching may span, `growth` how much larger the
 * layer is shown (lines are drawn that much finer), and `below` the opaque
 * fills of the layers under it. `undefined` when it would run too long.
 */
function blueprintMarks(pass: BlueprintPass, marks: readonly LookMark[], bounds: Readonly<LookBox>, growth: number, below: readonly BlueprintCover[]): { body: Array<XmlElement | (() => XmlElement)>; boxes: LookBox[] } | undefined {
  const { palette, scheme, materials, count } = pass;
  const line = blueprintLineUnit(pass.side);
  const unit = line / growth;
  const thin = Math.min(1, line) / growth;
  const format = lookNumberFormat(unit);
  const opacityText = (value: number): string => String(Math.round(value * 100) / 100);
  const frame: LookPoint[] = [
    [bounds[0], bounds[1]],
    [bounds[2], bounds[1]],
    [bounds[2], bounds[3]],
    [bounds[0], bounds[3]],
  ];
  const covers: Array<{ color: string; shape: ShapeCoverage }> = [...below];
  const spend = (amount: number): boolean => (count.work += amount) <= MAX_BLUEPRINT_WORK;
  const measured = <T>(shapes: readonly ShapeCoverage[], read: () => T): T => {
    const before = shapes.reduce((total, shape) => total + shape.work, 0);
    const result = read();
    spend(shapes.reduce((total, shape) => total + shape.work, 0) - before);
    return result;
  };

  /** A mark's own shape for fills and strokes: the element itself, or a path in drawing coordinates when it was moved or scaled. */
  const shapeOf = (mark: LookMark): XmlElement => {
    const own = mark.shape?.();
    if (own !== undefined && !own.hasAttribute('transform')) return own;
    const path = createSvgElement('path');
    path.setAttribute('d', mark.outlines.map((outline) => pointsPathData(outline.points, outline.closed, format)).join(''));
    return path;
  };
  const flat = (mark: LookMark, color: string, alpha = 1): XmlElement => {
    const shape = shapeOf(mark);
    shape.setAttribute('fill', color);
    if (alpha < 0.995) shape.setAttribute('fill-opacity', opacityText(alpha));
    if (mark.evenOdd) shape.setAttribute('fill-rule', 'evenodd');
    return shape;
  };
  const lined = (d: string, color: string, weight: number, opacity: number): XmlElement[] => {
    if (d === '') return [];
    count.chars += d.length;
    const path = createSvgElement('path');
    path.setAttribute('d', d);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', color);
    path.setAttribute('stroke-width', format(weight * unit));
    path.setAttribute('stroke-opacity', opacityText(opacity));
    return [path];
  };

  /** Parallel lines `gap` apart at `degrees` across a mark, spanning the whole frame along their length. */
  const hatch = (mark: LookMark, degrees: number, gap: number): string => {
    const [cos, sin] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
    const turned = ([x, y]: Readonly<LookPoint>): LookPoint => [cos * x + sin * y, cos * y - sin * x];
    const back = (along: number, across: number): string => `${format(cos * along - sin * across)} ${format(sin * along + cos * across)}`;
    const shape = new ShapeCoverage(
      mark.outlines.map((outline) => ({ points: outline.points.map(turned) })),
      mark.evenOdd,
    );
    spend(mark.outlines.reduce((total, outline) => total + outline.points.length, 0));
    const corners = frame.map(turned);
    const [left, right] = [Math.min(...corners.map(([x]) => x)), Math.max(...corners.map(([x]) => x))];
    const [top, bottom] = [Math.max(shape.box[1], Math.min(...corners.map(([, y]) => y))), Math.min(shape.box[3], Math.max(...corners.map(([, y]) => y)))];
    let d = '';
    for (let level = (Math.ceil(top / gap) - 0.5) * gap; level < bottom && count.lines <= MAX_BLUEPRINT_LINES && count.work <= MAX_BLUEPRINT_WORK; level += gap)
      for (const [from, to] of measured([shape], () => shape.spans(level))) {
        const [start, end] = [Math.max(from, left), Math.min(to, right)];
        if (end - start < unit) continue;
        count.lines++;
        d += `M${back(start, level)}L${back(end, level)}`;
      }
    return d;
  };

  /**
   * The pieces of a mark's outline left once the parts lying on a fill (or
   * the board) of the line's own color are cut away, as path data;
   * `undefined` when nothing would be cut.
   */
  const uncovered = (mark: LookMark, color: string): string | undefined => {
    if (isOpaqueMark(mark) && !sameColor(color, mark.fill!.color)) return undefined;
    const under = covers.filter((cover) => cover.shape.box[0] < mark.box[2] && mark.box[0] < cover.shape.box[2] && cover.shape.box[1] < mark.box[3] && mark.box[1] < cover.shape.box[3]);
    const shapes = under.map((cover) => cover.shape);
    const backdrop = (point: LookPoint): string => {
      if (!spend(under.length)) return BOARD_THEME_COLORS[scheme].paper;
      for (let index = under.length - 1; index >= 0; index--) if (measured([under[index]!.shape], () => under[index]!.shape.contains(point))) return under[index]!.color;
      return BOARD_THEME_COLORS[scheme].paper;
    };
    const whole = mark.outlines.flatMap((outline) => cornerPieces(outline, false));
    const kept = whole.flatMap((piece) => measured(shapes, () => keptPieces(piece, shapes, (point) => !sameColor(color, backdrop(point)))));
    const length = (pieces: LookPoint[][]): number => pieces.reduce((total, piece) => total + polylineSpan(piece), 0);
    if (length(kept) > 0.999 * length(whole)) return undefined;
    return kept.map((piece) => pointsPathData(piece, false, format)).join('');
  };

  /** Short strokes past each sharp corner of a heavy outline, as a drafter's lines run on. */
  const runOns = (mark: LookMark): string => {
    const random = seededLookRandom(mark.seed);
    const reachOf = (): number => 4.6 * unit * (0.55 + 0.6 * random());
    let d = '';
    for (const { points, closed } of mark.outlines) {
      if (points.length < 3 || points.length > 60) continue;
      points.forEach((corner, index) => {
        if (!closed && (index === 0 || index === points.length - 1)) return;
        const [previous, next] = [points[(index - 1 + points.length) % points.length]!, points[(index + 1) % points.length]!];
        const [inLength, outLength] = [lookDistance(previous, corner), lookDistance(corner, next)];
        if (Math.min(inLength, outLength) < 22 * unit) return;
        const incoming: LookPoint = [(corner[0] - previous[0]) / inLength, (corner[1] - previous[1]) / inLength];
        const outgoing: LookPoint = [(next[0] - corner[0]) / outLength, (next[1] - corner[1]) / outLength];
        if (incoming[0] * outgoing[0] + incoming[1] * outgoing[1] > 0.75) return;
        const [past, before] = [reachOf(), reachOf()];
        d += pointsPathData(
          [
            [corner[0] + incoming[0] * past, corner[1] + incoming[1] * past],
            corner,
            [corner[0] - outgoing[0] * before, corner[1] - outgoing[1] * before],
          ],
          false,
          format,
        );
      });
    }
    return d;
  };

  const fillOf = (mark: LookMark, fill: LookPaint): XmlElement[] => {
    if (mark.lettering) return [flat(mark, palette.ink, fill.alpha)];
    if (mark.stroke?.color === fill.color && isAccent(fill.color)) return [flat(mark, accentColor(palette, fill.color), fill.alpha)];
    if (!isOpaqueMark(mark)) {
      if (isBlueprintInk(fill.color) && fill.alpha > 0.6) return [flat(mark, palette.solid, 0.9 * fill.alpha)];
      const spacing = 7 * Math.max(0.6, Math.min(1.6, 0.5 / Math.max(0.2, fill.alpha))) * unit;
      return [flat(mark, WASH, palette.wash[0] * Math.min(1, 0.4 + fill.alpha)), ...lined(hatch(mark, 45, spacing), palette.fine, 0.85, palette.wash[1])];
    }
    if (!mark.cut && isBlueprintInk(fill.color)) return [flat(mark, palette.solid)];
    const area = mark.outlines.reduce((total, outline) => total + Math.abs(ringArea(outline.points)), 0);
    const tone = flat(mark, blueprintTone(palette, fill.color));
    if (mark.cut) {
      // A thin wall (area over length) is hatched more tightly than a thick one.
      const across = Math.hypot(mark.box[2] - mark.box[0], mark.box[3] - mark.box[1]);
      const wall = area / Math.max(0.8 * across, 4 * unit) / (20 * unit);
      const gap = unit * 8.5 * (wall < 0.5 ? 0.5 : wall > 1.15 ? 1.15 : wall);
      const sets = CUT_PATTERNS[materials.indexOf(fill.color) % CUT_PATTERNS.length]!;
      const hatching = sets.map((set) => hatch(mark, set.angle, set.spacing * gap)).join('');
      return [tone, ...lined(hatching, palette.ink, 1.15, 0.95)];
    }
    const depth = Math.max(0, Math.min(1, (0.93 - hexToLch(fill.color).lightness) / (0.93 - 0.6)));
    const shading = depth > 0.02 && area > 120 * unit * unit ? hatch(mark, longestEdgeAngle(mark), 5 * (1.7 - 0.9 * depth) * unit) : '';
    return [tone, ...lined(shading, palette.fine, 0.8, 0.7 * (0.55 + 0.45 * depth))];
  };

  const strokeOf = (mark: LookMark, stroke: LookStroke): XmlElement[] => {
    const cutAway = stroke.color === LOOK_INK ? undefined : uncovered(mark, stroke.color);
    if (cutAway === '') return [];
    const accent = isAccent(stroke.color);
    const weight = stroke.width / thin;
    const heavy = weight >= HEAVY_LINE;
    const color = stroke.color !== LOOK_INK && hexToLch(stroke.color).lightness > WHITE_LINE ? blueprintTone(palette, stroke.color) : accent ? accentColor(palette, stroke.color) : heavy ? palette.ink : palette.fine;
    const width = thin * Math.max(accent ? LEAST_ACCENT_LINE : LEAST_LINE, 1.02 * weight);
    const opacity = stroke.alpha * (accent || heavy ? 1 : weight < FAINT_LINE ? 0.72 : 0.85);
    const dressed = (element: XmlElement): XmlElement => {
      element.setAttribute('fill', 'none');
      element.setAttribute('stroke', color);
      element.setAttribute('stroke-width', format(width));
      element.setAttribute('stroke-linejoin', 'round');
      if (stroke.dashes.length === 0) element.setAttribute('stroke-linecap', 'round');
      else element.setAttribute('stroke-dasharray', stroke.dashes.map(format).join(' '));
      if (opacity < 0.995) element.setAttribute('stroke-opacity', opacityText(opacity));
      return element;
    };
    if (cutAway !== undefined) {
      count.chars += cutAway.length;
      const path = createSvgElement('path');
      path.setAttribute('d', cutAway);
      return [dressed(path)];
    }
    const ticks = stroke.dashes.length === 0 && heavy ? lined(runOns(mark), color, Math.min(width / unit, 1.5), 0.8) : [];
    return [...ticks, dressed(shapeOf(mark))];
  };

  const body: Array<XmlElement | (() => XmlElement)> = [];
  const drawnBoxes: LookBox[] = [];
  for (const mark of marks) {
    if (mark.kept !== undefined) {
      body.push(mark.kept);
      continue;
    }
    drawnBoxes.push(mark.box);
    if (mark.fill !== undefined) body.push(...fillOf(mark, mark.fill));
    if (mark.stroke !== undefined) body.push(...strokeOf(mark, mark.stroke));
    if (isOpaqueMark(mark)) covers.push({ color: mark.fill!.color, shape: new ShapeCoverage(mark.outlines, mark.evenOdd) });
    if (count.lines > MAX_BLUEPRINT_LINES || count.work > MAX_BLUEPRINT_WORK || count.chars > MAX_BLUEPRINT_CHARS) return undefined;
  }
  return { body, boxes: drawnBoxes };
}

/** A fresh pass over a drawing's marks. */
function blueprintPass(scheme: ColorScheme, size: readonly [number, number], marks: readonly LookMark[]): BlueprintPass {
  return {
    scheme,
    palette: BLUEPRINT_PALETTES[scheme],
    side: Math.max(...size),
    materials: [...new Set(marks.flatMap((mark) => (mark.cut && mark.fill !== undefined ? [mark.fill.color] : [])))],
    count: { lines: 0, work: 0, chars: 0 },
  };
}

/** Writes a blueprint into the drawing's root in place of what it held: the frame marks, then each layer where it is placed. */
function writeBlueprint(root: XmlElement, pass: BlueprintPass, frame: XmlElement[], layers: ReadonlyArray<{ place: SvgMatrix; body: Array<XmlElement | (() => XmlElement)> }>): void {
  for (const attribute of [...root.attributes]) if (!/^(?:xmlns(?::.*)?|viewBox|width|height|preserveAspectRatio)$/.test(attribute.name)) root.removeAttribute(attribute.name);
  for (const child of [...root.childNodes]) child.remove();
  root.setAttribute('color', pass.palette.ink);
  root.append(...frame);
  for (const { place, body } of layers) {
    const parts = body.map((part) => (typeof part === 'function' ? part() : part));
    const transform = layerMatrixText(place);
    if (transform === '') root.append(...parts);
    else {
      const group = createSvgElement('g');
      group.setAttribute('transform', transform);
      group.append(...parts);
      root.appendChild(group);
    }
  }
}

/** A drawing's layers drawn as a blueprint one by one; `undefined` when any could not be. */
function blueprintLayers(pass: BlueprintPass, drawing: LayeredLookDrawing): Array<{ place: SvgMatrix; body: Array<XmlElement | (() => XmlElement)> }> | undefined {
  const below: Array<{ color: string; outlines: LookOutline[]; evenOdd: boolean }> = [];
  const drawn: Array<{ place: SvgMatrix; body: Array<XmlElement | (() => XmlElement)> }> = [];
  for (const layer of drawing.layers) {
    const back = invertMatrix(layer.place);
    const covers = below.map(({ color, outlines, evenOdd }) => ({ color, shape: new ShapeCoverage(placeOutlines(outlines, back), evenOdd) }));
    const done = blueprintMarks(pass, layer.marks, layerBounds(layer, pass.side), layerGrowth(layer.place), covers);
    if (done === undefined) return undefined;
    drawn.push({ place: layer.place, body: done.body });
    for (const mark of layer.marks) if (isOpaqueMark(mark)) below.push({ color: mark.fill!.color, outlines: placeOutlines(mark.outlines, layer.place), evenOdd: mark.evenOdd });
  }
  return drawn;
}

/**
 * Rewrites a drawing (in place) as a blueprint for a board color scheme.
 * Parts in `skip` and parts it cannot redraw stay as drawn; `cuts` are the
 * parts marked as section cuts. A drawing with layers (`layers`, its named
 * layer groups) is drawn layer by layer when it can be. Returns false,
 * leaving the drawing untouched, when it is too big to redraw.
 */
export function drawBlueprint(root: XmlElement, scheme: ColorScheme, size: [number, number], skip: ReadonlySet<XmlElement>, cuts: ReadonlySet<XmlElement>, layers: readonly XmlElement[] = []): boolean {
  const side = Math.max(...size);
  const layered = readLookLayers(root, size, skip, cuts, layers, side);
  if (layered !== undefined) {
    const pass = blueprintPass(scheme, size, layered.layers.flatMap((layer) => layer.marks));
    const drawn = blueprintLayers(pass, layered);
    if (drawn !== undefined) {
      const unit = blueprintLineUnit(side);
      writeBlueprint(root, pass, frameMarks([[0, 0, size[0], size[1]]], size, unit, lookNumberFormat(unit), pass.palette), drawn);
      return true;
    }
  }
  const read = readLookMarks(root, size, skip, cuts);
  if (read === undefined) return false;
  const marks = drawnWithFillsAlone(root) ? outlineLoneFills(read.marks, side) : read.marks;
  const pass = blueprintPass(scheme, size, marks);
  const done = blueprintMarks(pass, marks, [0, 0, size[0], size[1]], 1, []);
  if (done === undefined) return false;
  const unit = blueprintLineUnit(side);
  writeBlueprint(root, pass, frameMarks(done.boxes, size, unit, lookNumberFormat(unit), pass.palette), [{ place: IDENTITY_MATRIX, body: done.body }]);
  return true;
}

/** Register crosses over the drawing and corner marks around it, for a drawing large enough. */
function frameMarks(boxes: readonly LookBox[], size: readonly [number, number], unit: number, format: (value: number) => string, palette: BlueprintPalette): XmlElement[] {
  const [left, top, right, bottom] = outlinesBox(boxes.flatMap((box) => [{ points: [[box[0], box[1]] as LookPoint, [box[2], box[3]] as LookPoint] }]));
  if (!(Math.max(right - left, bottom - top) >= FRAMED_SIZE)) return [];
  const inside = (value: number, side: number): number => Math.min(side - 3 * unit, Math.max(3 * unit, value));
  const [x0, y0, x1, y1] = [inside(left - 18 * unit, size[0]), inside(top - 18 * unit, size[1]), inside(right + 18 * unit, size[0]), inside(bottom + 18 * unit, size[1])];
  const arm = 22 * unit;
  const corner = (x: number, y: number, dx: number, dy: number): string => pointsPathData([[x + dx * arm, y], [x, y], [x, y + dy * arm]], false, format);
  const [pitch, reach] = [80 * unit, 4.5 * unit];
  const first = (low: number): number => Math.max(1, Math.ceil((low - 20 * unit) / pitch)) * pitch;
  let crosses = '';
  for (let x = first(left); x <= Math.min(size[0] - reach, right + 20 * unit); x += pitch)
    for (let y = first(top); y <= Math.min(size[1] - reach, bottom + 20 * unit); y += pitch) crosses += `M${format(x - reach)} ${format(y)}H${format(x + reach)}M${format(x)} ${format(y - reach)}V${format(y + reach)}`;
  const path = (d: string, [color, opacity]: readonly [string, number], weight: number): XmlElement[] => {
    if (d === '') return [];
    const element = createSvgElement('path');
    element.setAttribute('d', d);
    element.setAttribute('fill', 'none');
    element.setAttribute('stroke', color);
    element.setAttribute('stroke-width', format(weight * unit));
    element.setAttribute('stroke-opacity', String(Math.round(opacity * 100) / 100));
    return [element];
  };
  return [...path(crosses, palette.crosses, 1), ...path(corner(x0, y0, 1, 1) + corner(x1, y0, -1, 1) + corner(x1, y1, -1, -1) + corner(x0, y1, 1, -1), palette.corners, 1.8)];
}
