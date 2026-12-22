/**
 * Arrows that end at one part of a screen sketch (a side naming the part
 * instead of an edge). Such an end is routed to a band across the screen at
 * the part's row or column, so it lines up with the part, then carried on in
 * to the part itself when nothing else of the screen lies between.
 */

import { arrowPartSide, elementTurn, findArrowSide, type ArrowElement, type ArrowSide, type BoardElement, type ContainerElement, type ElementId } from '../schema.ts';
import { screenPartNamed, screenParts, screenPartShown, type ScreenParts } from '../screen-sketch/parts.ts';
import type { SketchBox } from '../screen-sketch/pen.ts';
import { routeFromBendsOrUndefined, type RouteBox } from './routing.ts';
import {
  NO_ARROW_SPREAD,
  arrowEndAsBox,
  arrowEndCenter,
  bendOrigins,
  boxSideTowardPoint,
  resolveArrowEndGeometry,
  type ArrowEndGeometry,
  type ArrowGeometry,
  type ArrowRouteFields,
  type BoardIndex,
  type ElementLayoutBoxResolver,
} from './layout.ts';

/** How far apart two edges may be and still line up, in the screen's units. */
const LINED_UP = 4;

const OPPOSITE: Record<ArrowSide, ArrowSide> = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };
const isAcross = (side: ArrowSide): boolean => side === 'left' || side === 'right';

/** Where a named part sits in its screen, in the screen's units. */
interface PartSpot {
  box: SketchBox;
  /** The part lined up with it across (its row) and up and down (its column); itself when none comes first. */
  rowMate: SketchBox;
  columnMate: SketchBox;
  /** How many other shown parts lie between it and each edge of the screen. */
  crossed: Record<ArrowSide, number>;
}

/** A named part on the board. */
interface PartReach {
  rect: RouteBox;
  row: { y: number; h: number };
  column: { x: number; w: number };
  crossed: Record<ArrowSide, number>;
}

/** One end of an arrow routed to a part: the band it is routed to, whether that band runs across, and the side it enters. */
export interface PartEnd {
  band: ContainerElement;
  across: boolean;
  side: ArrowSide | undefined;
  reach: PartReach;
}

const spots = new WeakMap<ScreenParts, Map<string, PartSpot | null>>();

function spotOf(screen: ScreenParts, name: string): PartSpot | undefined {
  const known = spots.get(screen) ?? new Map<string, PartSpot | null>();
  spots.set(screen, known);
  let spot = known.get(name);
  if (spot === undefined) {
    spot = findSpot(screen, name) ?? null;
    known.set(name, spot);
  }
  return spot ?? undefined;
}

function findSpot(screen: ScreenParts, name: string): PartSpot | undefined {
  const part = screenPartNamed(screen, name);
  if (part === undefined) return undefined;
  const [left, top, right, bottom] = part.box;
  const [middleX, middleY] = [(left + right) / 2, (top + bottom) / 2];
  const others = screen.every.filter(({ box }, index, every) => {
    if (!screenPartShown(every, every[index]!)) return false;
    const inside = box[0] >= left - 1 && box[2] <= right + 1 && box[1] >= top - 1 && box[3] <= bottom + 1;
    const around = box[0] <= left + 1 && box[2] >= right - 1 && box[1] <= top + 1 && box[3] >= bottom - 1;
    return !inside && !around;
  });
  const inRow = others.filter(({ box }) => box[1] < middleY && box[3] > middleY);
  const inColumn = others.filter(({ box }) => box[0] < middleX && box[2] > middleX);
  const mate = (axis: 0 | 1): SketchBox =>
    screen.every.find(({ box }) => Math.abs(box[axis] + box[axis + 2]! - part.box[axis] - part.box[axis + 2]!) < 2 * LINED_UP && Math.abs(box[axis] - part.box[axis]) < LINED_UP)?.box ??
    part.box;
  return {
    box: part.box,
    rowMate: mate(1),
    columnMate: mate(0),
    crossed: {
      left: inRow.filter(({ box }) => box[2] <= left + 1).length,
      right: inRow.filter(({ box }) => box[0] >= right - 1).length,
      top: inColumn.filter(({ box }) => box[3] <= top + 1).length,
      bottom: inColumn.filter(({ box }) => box[1] >= bottom - 1).length,
    },
  };
}

/** The part of a sketch `element` that `name` points at, placed on the board over `bounds`. */
function reachOf(element: BoardElement, name: string, bounds: RouteBox): PartReach | undefined {
  if (element.type !== 'image' || element.sketch === undefined || element.sketchAt === undefined || elementTurn(element) !== 0) return undefined;
  const screen = screenParts(element.sketch, element.sketchAt.w);
  const spot = screen && spotOf(screen, name);
  if (spot === undefined) return undefined;
  const scale = bounds.w / element.sketchAt.w;
  const [left, top, right, bottom] = spot.box;
  return {
    rect: { x: bounds.x + left * scale, y: bounds.y + top * scale, w: (right - left) * scale, h: (bottom - top) * scale },
    row: { y: bounds.y + spot.rowMate[1] * scale, h: (spot.rowMate[3] - spot.rowMate[1]) * scale },
    column: { x: bounds.x + spot.columnMate[0] * scale, w: (spot.columnMate[2] - spot.columnMate[0]) * scale },
    crossed: spot.crossed,
  };
}

/** The side to enter a part by: the one facing the other end unless more of the screen is in the way there. */
function partSide({ rect, crossed }: PartReach, facing: ArrowSide, toward: { x: number; y: number }): ArrowSide {
  const aside: ArrowSide = isAcross(facing) ? (toward.y < rect.y + rect.h / 2 ? 'top' : 'bottom') : toward.x < rect.x + rect.w / 2 ? 'left' : 'right';
  const choices: Array<[ArrowSide, number]> = [
    [facing, 0],
    [aside, 0.5],
    [OPPOSITE[aside], 0.5],
    [OPPOSITE[facing], 2],
  ];
  let best = choices[0]!;
  for (const [side, cost] of choices) if (crossed[side] + cost < crossed[best[0]] + best[1]) best = [side, cost];
  return best[0];
}

/** The band across the whole screen at the part's row (`across`), or up and down it at its column. */
function bandFor(sketch: ElementId, across: boolean, reach: PartReach, bounds: RouteBox): ContainerElement {
  const box = across ? { x: bounds.x, y: reach.row.y, w: bounds.w, h: reach.row.h } : { x: reach.column.x, y: bounds.y, w: reach.column.w, h: bounds.h };
  const at = across ? `across ${String(reach.row.y)} ${String(reach.row.h)}` : `down ${String(reach.column.x)} ${String(reach.column.w)}`;
  return { type: 'container', id: `${sketch}\u0000${at}`, ...box, color: 'white', text: '' };
}

function partEnd(arrow: ArrowRouteFields, end: 0 | 1, board: BoardIndex, layoutBox: ElementLayoutBoxResolver): PartEnd | undefined {
  const [ref, named, other] = end === 0 ? [arrow.from, arrow.fromSide, arrow.to] : [arrow.to, arrow.toSide, arrow.from];
  const name = arrowPartSide(named);
  const element = name !== undefined && typeof ref === 'string' ? board.get(ref) : undefined;
  const bounds = element && layoutBox(element);
  const reach = element && bounds && reachOf(element, name!, bounds);
  const far = resolveArrowEndGeometry(other, board, layoutBox);
  if (element === undefined || bounds === undefined || reach === undefined || far === undefined) return undefined;
  const toward = arrowEndCenter(far);
  const side = arrow.bends === undefined ? partSide(reach, boxSideTowardPoint(bounds, toward.x, toward.y), toward) : undefined;
  const across = side !== undefined ? isAcross(side) : (arrow.bends?.[0] === 'h') === (end === 0 || (arrow.bends?.length ?? 0) % 2 === 0);
  return { band: bandFor(element.id, across, reach, bounds), across, side, reach };
}

/** Whether an arrow's manual bends still route between these ends. */
function bendsFit(arrow: ArrowRouteFields, from: ArrowEndGeometry, to: ArrowEndGeometry): boolean {
  if (arrow.bends === undefined) return true;
  const [first, ...values] = arrow.bends;
  const origins = bendOrigins(first, values.length, arrowEndCenter(from), arrowEndCenter(to));
  return (
    routeFromBendsOrUndefined(
      arrowEndAsBox(from),
      'w' in from ? findArrowSide(arrow.fromSide) : undefined,
      arrowEndAsBox(to),
      'w' in to ? findArrowSide(arrow.toSide) : undefined,
      first,
      values.map((value, index) => value + origins[index]!),
      0,
      NO_ARROW_SPREAD.exits,
    ) !== undefined
  );
}

/** The ends of an arrow that go to parts, dropping its bends when they no longer fit. */
function partEnds(arrow: ArrowRouteFields, board: BoardIndex, layoutBox: ElementLayoutBoxResolver): { bends: ArrowRouteFields['bends']; ends: [PartEnd | undefined, PartEnd | undefined] } | undefined {
  const ends: [PartEnd | undefined, PartEnd | undefined] = [partEnd(arrow, 0, board, layoutBox), partEnd(arrow, 1, board, layoutBox)];
  if (ends[0] === undefined && ends[1] === undefined) return undefined;
  const from = ends[0]?.band ?? resolveArrowEndGeometry(arrow.from, board, layoutBox);
  const to = ends[1]?.band ?? resolveArrowEndGeometry(arrow.to, board, layoutBox);
  if (arrow.bends === undefined || from === undefined || to === undefined || bendsFit(arrow, from, to)) return { bends: arrow.bends, ends };
  const { bends: _bends, ...unbent } = arrow;
  return partEnds(unbent, board, layoutBox);
}

/** The arrow as routed: to the bands, entering by the chosen sides. */
function routedArrow<T extends ArrowRouteFields>(arrow: T, bends: ArrowRouteFields['bends'], [from, to]: [PartEnd | undefined, PartEnd | undefined]): T {
  const { fromSide, toSide, bends: _bends, ...rest } = arrow;
  const sides = [from ? from.side : findArrowSide(fromSide), to ? to.side : findArrowSide(toSide)];
  return {
    ...rest,
    from: from?.band.id ?? arrow.from,
    to: to?.band.id ?? arrow.to,
    ...(sides[0] !== undefined ? { fromSide: sides[0] } : {}),
    ...(sides[1] !== undefined ? { toSide: sides[1] } : {}),
    ...(bends !== undefined ? { bends } : {}),
  } as T;
}

/** Moves a routed end from the band's edge in to the part, when no other part of the screen is in the way. */
function inToPart([x, y]: [number, number], end: PartEnd | undefined): [number, number] {
  if (end === undefined) return [x, y];
  const { reach, band } = end;
  const edge: ArrowSide = end.across ? (x < band.x + band.w / 2 ? 'left' : 'right') : y < band.y + band.h / 2 ? 'top' : 'bottom';
  if (reach.crossed[edge] !== 0) return [x, y];
  const { rect } = reach;
  const gap = edge === 'left' ? rect.x - band.x : edge === 'right' ? band.x + band.w - rect.x - rect.w : edge === 'top' ? rect.y - band.y : band.y + band.h - rect.y - rect.h;
  return edge === 'left' ? [x + gap, y] : edge === 'right' ? [x - gap, y] : edge === 'top' ? [x, y + gap] : [x, y - gap];
}

/** An arrow and the board it routes on, and how to carry its routed ends in to the parts. */
export interface PartRouting<T extends ArrowRouteFields> {
  arrow: T;
  board: BoardIndex;
  finish: (geometry: ArrowGeometry | undefined) => ArrowGeometry | undefined;
}

interface PartBoard {
  layoutBox: ElementLayoutBoxResolver;
  board: BoardIndex;
  placed: Map<ElementId, { bends: ArrowRouteFields['bends']; ends: [PartEnd | undefined, PartEnd | undefined] }>;
}

const partBoards = new WeakMap<BoardIndex, PartBoard>();

/** The board with every arrow to a part routed to its band, and the bands in it (cached per board map and resolver). */
function partBoardOf(board: BoardIndex, layoutBox: ElementLayoutBoxResolver): PartBoard {
  const known = partBoards.get(board);
  if (known !== undefined && known.layoutBox === layoutBox) return known;
  const placed: PartBoard['placed'] = new Map();
  let routed: Map<ElementId, BoardElement> | undefined;
  for (const element of board.values()) {
    if (element.type !== 'arrow' || (arrowPartSide(element.fromSide) === undefined && arrowPartSide(element.toSide) === undefined)) continue;
    const plan = partEnds(element, board, layoutBox);
    if (plan === undefined) continue;
    placed.set(element.id, plan);
    routed ??= new Map(board);
    routed.set(element.id, routedArrow(element, plan.bends, plan.ends));
    for (const end of plan.ends) if (end !== undefined) routed.set(end.band.id, end.band);
  }
  const value = { layoutBox, board: routed ?? board, placed };
  partBoards.set(board, value);
  return value;
}

const sameRoute = (a: ArrowRouteFields, b: ArrowRouteFields): boolean =>
  JSON.stringify([a.from, a.to, a.fromSide, a.toSide, a.bends]) === JSON.stringify([b.from, b.to, b.fromSide, b.toSide, b.bends]);

/**
 * How to route an arrow on a board with arrows to parts of screen sketches:
 * on a board where each of those goes to its part's band, then carried in to
 * the part. `undefined` when the board has none and this arrow names no part
 * (or its parts are gone).
 */
export function partRouting<T extends ArrowRouteFields>(arrow: T, board: BoardIndex, layoutBox: ElementLayoutBoxResolver): PartRouting<T> | undefined {
  const parts = partBoardOf(board, layoutBox);
  if (arrowPartSide(arrow.fromSide) === undefined && arrowPartSide(arrow.toSide) === undefined) {
    return parts.board === board ? undefined : { arrow, board: parts.board, finish: (geometry) => geometry };
  }
  const stored = arrow.id !== undefined ? board.get(arrow.id) : undefined;
  const fields: ArrowRouteFields = arrow;
  const isStored = stored !== undefined && stored === fields;
  const plan = stored?.type === 'arrow' && (isStored || sameRoute(stored, arrow)) ? parts.placed.get(stored.id) : partEnds(arrow, board, layoutBox);
  if (plan === undefined) return undefined;
  // The stored arrow is routed as the one in the routed board, so its cached route is used.
  const kept = isStored ? parts.board.get(stored.id) : undefined;
  const routed = kept?.type === 'arrow' ? (kept as ArrowElement & T) : routedArrow(arrow, plan.bends, plan.ends);
  const missing = plan.ends.filter((end): end is PartEnd => end !== undefined && !parts.board.has(end.band.id));
  const routedBoard = missing.length === 0 ? parts.board : new Map([...parts.board, ...missing.map((end) => [end.band.id, end.band] as const)]);
  return {
    arrow: routed,
    board: routedBoard,
    finish: (geometry) => {
      if (geometry === undefined) return undefined;
      const start = inToPart([geometry.x1, geometry.y1], plan.ends[0]);
      const end = inToPart([geometry.x2, geometry.y2], plan.ends[1]);
      return { ...geometry, x1: start[0], y1: start[1], x2: end[0], y2: end[1], ...(geometry.elbow !== undefined ? { elbow: [start, ...geometry.elbow.slice(1, -1), end] } : {}) };
    },
  };
}
