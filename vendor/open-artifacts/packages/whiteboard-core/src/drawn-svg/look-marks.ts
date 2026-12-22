/**
 * A drawing read as marks for the hand-drawn looks: every shape flattened
 * into outlines in the drawing's own coordinates, with the fill and stroke
 * it ends up painted with (inherited paint, opacities and transforms all
 * applied). Parts a look cannot redraw (text, parts the vetting shut, odd
 * transforms or dashes) come through as kept marks: the element itself,
 * wrapped in the paint and position it inherited, to be drawn as it is.
 * Reading leaves the drawing untouched; a kept part moves into its wrapper
 * only when the look draws it.
 */

import { isLetterShape } from './lettering.ts';
import { parseRgbaColor } from '../theme.ts';
import { boxesOverlap, outlineFromPolyline, outlinesBox, polylineSpan, type LookBox, type LookOutline, type LookPoint } from './look-geometry.ts';
import { flattenSvgShape, IDENTITY_MATRIX, isSimilarityMatrix, parseSvgTransform, type SvgMatrix } from './svg-geometry.ts';
import { createSvgElement, XmlElement } from './xml.ts';

/** The pen's own color (`currentColor`) in a {@link LookPaint}. */
export const LOOK_INK = 'ink';

/** Paint as a look reads it: `#rrggbb` or {@link LOOK_INK}, and how opaque it ends up. */
export interface LookPaint {
  color: string;
  alpha: number;
}

/** A stroke as a look reads it, its width and dashes in drawing units. */
export interface LookStroke extends LookPaint {
  width: number;
  dashes: number[];
  round: boolean;
  join: string | undefined;
}

/** One shape of a drawing, ready for a look. */
export interface LookMark {
  /** Details that would disappear if filled with sparse hatching. */
  lettering?: boolean;
  portrait?: boolean;
  outlines: LookOutline[];
  evenOdd: boolean;
  fill: LookPaint | undefined;
  stroke: LookStroke | undefined;
  /** Marked as a section cut (`class="cut"` on it or a group around it). */
  cut: boolean;
  box: LookBox;
  /** Text that differs with the geometry, to seed a look's randomness. */
  seed: string;
  /** A copy of the shape with its own geometry, placed in drawing coordinates (none for round dots). */
  shape: (() => XmlElement) | undefined;
  /** A part drawn as it is: makes it, wrapped in what it inherits (moving the element there). */
  kept: (() => XmlElement) | undefined;
}

/** Alpha from which a fill hides what lies under it. */
export const LOOK_OPAQUE_ALPHA = 0.9;
/** Most marks a look reads from one drawing. */
export const MAX_LOOK_MARKS = 2000;
/** Most dash lengths a stroke may have and still be redrawn. */
const MAX_LOOK_DASHES = 8;

/** True when a mark's fill hides what lies under it. */
export function isOpaqueMark(mark: Pick<LookMark, 'fill'>): boolean {
  return mark.fill !== undefined && mark.fill.alpha >= LOOK_OPAQUE_ALPHA;
}

/** Paint attributes a drawing's parts pass down. */
const INHERITED_PAINT = ['fill', 'stroke', 'stroke-width', 'fill-opacity', 'stroke-opacity', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'fill-rule'] as const;

/** A plain decimal (`12`, `1.5`, `.5`; a leading minus when `signed`), no exponent or spaces. */
function isDecimal(text: string, signed: boolean): boolean {
  const body = signed && text.startsWith('-') ? text.slice(1) : text;
  const [whole = '', fraction, extra] = body.split('.');
  const digits = (part: string): boolean => [...part].every((char) => char >= '0' && char <= '9');
  return extra === undefined && digits(whole) && (fraction === undefined ? whole !== '' : fraction !== '' && digits(fraction));
}

/** `none`, `currentColor` or a hex color with 3, 4, 6 or 8 digits. */
function isPlainPaint(text: string): boolean {
  const lower = text.toLowerCase();
  if (lower === 'none' || lower === 'currentcolor') return true;
  const digits = lower.slice(1);
  return lower.startsWith('#') && [3, 4, 6, 8].includes(digits.length) && [...digits].every((char) => '0123456789abcdef'.includes(char));
}

const oneOf =
  (...words: string[]) =>
  (text: string): boolean =>
    words.includes(text);
const unsigned = (text: string): boolean => isDecimal(text, false);

/** What each paint attribute may say for a look to redraw the part; anything else keeps it as drawn. */
const READABLE_PAINT: Readonly<Record<string, (text: string) => boolean>> = {
  fill: isPlainPaint,
  stroke: isPlainPaint,
  'fill-rule': oneOf('nonzero', 'evenodd'),
  'stroke-linecap': oneOf('butt', 'round', 'square'),
  'stroke-linejoin': oneOf('miter', 'round', 'bevel'),
  'stroke-dasharray': (text) => text === 'none' || text.split(/ *, *| +/).every(unsigned),
  'stroke-dashoffset': (text) => isDecimal(text, true),
  'stroke-width': unsigned,
  'stroke-miterlimit': unsigned,
  'fill-opacity': unsigned,
  'stroke-opacity': unsigned,
  opacity: unsigned,
};

/** True when every paint attribute an element sets is one a look can read. */
function hasReadablePaint(element: XmlElement): boolean {
  return Object.entries(READABLE_PAINT).every(([name, readable]) => {
    const value = element.getAttribute(name);
    return value === null || readable(value);
  });
}

/** Geometry attributes of each shape tag. */
const SHAPE_GEOMETRY: Readonly<Record<string, readonly string[]>> = {
  path: ['d'],
  polyline: ['points'],
  polygon: ['points'],
  line: ['x1', 'y1', 'x2', 'y2'],
  rect: ['x', 'y', 'width', 'height', 'rx', 'ry'],
  circle: ['cx', 'cy', 'r'],
  ellipse: ['cx', 'cy', 'rx', 'ry'],
};

/** What a part inherits from the groups around it. */
interface Inheritance {
  figure?: boolean;
  said: Readonly<Record<string, string>>;
  opacity: number;
  cut: boolean;
  at: SvgMatrix;
}

const roundMatrix = (matrix: SvgMatrix): string => matrix.map((value) => String(Math.round(value * 10000) / 10000)).join(' ');
const isIdentity = (matrix: SvgMatrix): boolean => matrix.every((value, index) => value === IDENTITY_MATRIX[index]);

/** A paint value as a look reads it, `undefined` for none or anything unknown. */
function readPaint(value: string, opacity: number): LookPaint | undefined {
  if (value.toLowerCase() === 'currentcolor') return opacity >= 0.01 ? { color: LOOK_INK, alpha: opacity } : undefined;
  if (!value.startsWith('#')) return undefined;
  const rgba = parseRgbaColor(value);
  if (rgba === undefined) return undefined;
  const byte = (channel: number): string =>
    Math.round(channel * 255)
      .toString(16)
      .padStart(2, '0');
  const alpha = rgba.a * opacity;
  return alpha >= 0.01 ? { color: `#${byte(rgba.r)}${byte(rgba.g)}${byte(rgba.b)}`, alpha } : undefined;
}

const fraction = (value: string | undefined): number => {
  const number = Number(value ?? 1);
  return Number.isFinite(number) ? Math.min(1, Math.max(0, number)) : 1;
};

/** A part wrapped so it draws where and how it did: the paint it inherited, its parents' transform and opacity. */
function keptPart(element: XmlElement, inherited: Inheritance): XmlElement {
  const wrap = createSvgElement('g');
  for (const [name, value] of Object.entries(inherited.said)) wrap.setAttribute(name, value);
  if (!isIdentity(inherited.at)) wrap.setAttribute('transform', `matrix(${roundMatrix(inherited.at)})`);
  if (inherited.opacity < 1) wrap.setAttribute('opacity', String(inherited.opacity));
  wrap.appendChild(element);
  return wrap;
}

/** A round dot where a round-capped stroke has no length. */
function dotMark([x, y]: LookPoint, radius: number, paint: LookPaint, cut: boolean): LookMark {
  const points = Array.from({ length: 16 }, (_point, index): LookPoint => [x + radius * Math.cos((index * Math.PI) / 8), y + radius * Math.sin((index * Math.PI) / 8)]);
  return {
    outlines: [{ points, closed: true, corners: [] }],
    evenOdd: false,
    fill: paint,
    stroke: undefined,
    cut,
    box: [x - radius, y - radius, x + radius, y + radius],
    seed: `dot ${String(Math.round(x * 100))} ${String(Math.round(y * 100))} ${String(Math.round(radius * 100))}`,
    shape: undefined,
    kept: undefined,
  };
}

/**
 * The marks of one shape, or `undefined` when a look cannot redraw it (it
 * is then kept as drawn). `unit` is the drawing's larger side; `detail`
 * makes curves finer, for a part that will be shown enlarged.
 */
function shapeMarks(element: XmlElement, inherited: Inheritance, unit: number, detail: number): LookMark[] | undefined {
  const said = inherited.said;
  const polylines = flattenSvgShape(element, inherited.at, detail);
  if (polylines === undefined) return undefined;
  const scale = Math.sqrt(Math.abs(inherited.at[0] * inherited.at[3] - inherited.at[1] * inherited.at[2]));
  const fill = element.localName === 'line' ? undefined : readPaint(said.fill ?? '#000000', fraction(said['fill-opacity']) * inherited.opacity);
  const strokePaint = readPaint(said.stroke ?? 'none', fraction(said['stroke-opacity']) * inherited.opacity);
  const ownWidth = Number(said['stroke-width'] ?? 1);
  const width = (Number.isFinite(ownWidth) ? ownWidth : 1) * scale;
  const round = strokePaint !== undefined && said['stroke-linecap'] === 'round';
  const outlines = polylines.map(outlineFromPolyline);
  const isDot = (outline: LookOutline): boolean => outline.points.length < 2 || (round && (fill === undefined || outline.points.length < 3) && !outline.closed && polylineSpan(outline.points) < width / 2);
  const dots = outlines.filter(isDot);
  const drawn = outlines.filter((outline) => !isDot(outline));
  let stroke: LookStroke | undefined;
  if (strokePaint !== undefined && ownWidth > 0) {
    const dashText = said['stroke-dasharray'] ?? 'none';
    const dashes = dashText === 'none' ? [] : dashText.split(/[ ,]+/).map(Number);
    if (
      // A figure's yaw foreshortens the face and torso. The projected
      // width is already scaled by the geometric mean of the two axes.
      (!inherited.figure && !isSimilarityMatrix(inherited.at)) ||
      !(width >= unit / 8000) ||
      dashes.length > MAX_LOOK_DASHES ||
      dashes.some((dash) => !Number.isFinite(dash) || !(dash * scale >= unit / 8000)) ||
      Number(said['stroke-dashoffset'] ?? 0) !== 0 ||
      (dots.length > 0 && said['stroke-linecap'] === 'square')
    )
      return undefined;
    stroke = { ...strokePaint, width, dashes: dashes.map((dash) => dash * scale), round, join: said['stroke-linejoin'] };
  }
  const geometry = SHAPE_GEOMETRY[element.localName] ?? [];
  const placed = !isIdentity(inherited.at);
  const marks: LookMark[] = [];
  if (drawn.length > 0 && (fill !== undefined || stroke !== undefined))
    marks.push({
      outlines: drawn,
      lettering: isLetterShape(element),
      portrait: inherited.figure,
      evenOdd: said['fill-rule'] === 'evenodd',
      fill,
      stroke,
      cut: inherited.cut,
      box: outlinesBox(drawn),
      seed: polylines.map((polyline) => polyline.map((value) => Math.round(value * 100) / 100).join(' ')).join(','),
      shape: () => {
        const copy = createSvgElement(element.localName);
        for (const name of geometry) {
          const value = element.getAttribute(name);
          if (value !== null) copy.setAttribute(name, value);
        }
        if (placed) copy.setAttribute('transform', `matrix(${roundMatrix(inherited.at)})`);
        return copy;
      },
      kept: undefined,
    });
  if (round && strokePaint !== undefined && width > 0) for (const dot of dots) if (dot.points.length > 0) marks.push(dotMark(dot.points[dot.points.length >> 1]!, width / 2, strokePaint, inherited.cut));
  return marks;
}

/** Which part of a drawing to read, for reading one layer of it on its own. */
export interface LookMarksPart {
  /** The root's children to read (all of them when not given). */
  children?: readonly XmlElement[];
  /** A layer group read in its own coordinates: its transform is left out. */
  still?: XmlElement;
  /** How much larger the part is shown than drawn: lines and curves are measured against the drawing's larger side over it. */
  grown?: number;
}

/** A drawing read as marks, with its viewBox size. */
export interface LookDrawing {
  size: [number, number];
  marks: LookMark[];
}

/**
 * Reads a drawing (a `0 0 W H` viewBox) as marks, back to front. Parts in
 * `skip` and parts that cannot be redrawn come through kept as drawn; so
 * does a translucent group whose parts overlap in different colors (drawn
 * one by one they would show through each other). `cuts` are the parts
 * marked as section cuts. `undefined` for a drawing with too many marks or
 * whose own paint cannot be read.
 */
export function readLookMarks(root: XmlElement, size: [number, number], skip: ReadonlySet<XmlElement>, cuts: ReadonlySet<XmlElement>, part: LookMarksPart = {}): LookDrawing | undefined {
  if (skip.has(root) || !hasReadablePaint(root)) return undefined;
  const marks: LookMark[] = [];
  const grown = part.grown ?? 1;
  const unit = Math.max(size[0], size[1]) / grown;
  const detail = grown > 3 ? 8 : 1;
  const keep = (element: XmlElement, inherited: Inheritance): void => {
    const kept = (): XmlElement => {
      if (element === part.still) element.removeAttribute('transform');
      return keptPart(element, inherited);
    };
    marks.push({ outlines: [], evenOdd: false, fill: undefined, stroke: undefined, cut: false, box: outlinesBox([]), seed: '', shape: undefined, kept });
  };
  const visit = (element: XmlElement, inherited: Inheritance): void => {
    const own: Record<string, string> = {};
    for (const name of INHERITED_PAINT) {
      const value = element.getAttribute(name);
      if (value !== null) own[name] = value;
    }
    const at = element === root || element === part.still ? inherited.at : parseSvgTransform(inherited.at, element.getAttribute('transform') ?? '');
    if (skip.has(element) || at === undefined || !hasReadablePaint(element)) return keep(element, inherited);
    const opacity = fraction(element.getAttribute('opacity') ?? undefined);
    const state: Inheritance = { figure: inherited.figure || element.hasAttribute('data-drawn'), said: { ...inherited.said, ...own }, opacity: inherited.opacity * opacity, cut: inherited.cut || cuts.has(element), at };
    if (element !== root && element.localName !== 'g') {
      const found = SHAPE_GEOMETRY[element.localName] === undefined ? undefined : shapeMarks(element, state, unit, detail);
      if (found === undefined) keep(element, inherited);
      else marks.push(...found);
      return;
    }
    const start = marks.length;
    for (const child of element === root ? (part.children ?? element.children) : element.children) visit(child, state);
    if (opacity >= 1 || element === root) return;
    const inside = marks.slice(start);
    const paints = (mark: LookMark): LookPaint[] => [mark.fill, mark.stroke].filter((paint): paint is LookPaint => paint !== undefined);
    const grown = (mark: LookMark): LookBox => {
      const pad = (mark.stroke?.width ?? 0) / 2 + 0.001;
      return [mark.box[0] - pad, mark.box[1] - pad, mark.box[2] + pad, mark.box[3] + pad];
    };
    const clash = (a: LookMark, b: LookMark): boolean =>
      a.kept !== undefined ||
      b.kept !== undefined ||
      (boxesOverlap(grown(a), grown(b)) && paints(a).some((paint) => paint.alpha >= LOOK_OPAQUE_ALPHA * state.opacity && paints(b).some((other) => other.color !== paint.color)));
    if (inside.length <= 100 && !inside.some((mark, index) => inside.slice(0, index).some((earlier) => clash(mark, earlier)))) return;
    marks.length = start;
    keep(element, inherited);
  };
  visit(root, { said: {}, opacity: 1, cut: false, at: IDENTITY_MATRIX });
  return marks.length > MAX_LOOK_MARKS ? undefined : { size, marks };
}
