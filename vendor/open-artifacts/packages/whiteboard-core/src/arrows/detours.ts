/**
 * Arrows that keep clear of the board's items, on screen only.
 *
 * An arrow the agent wrote (not one drawn on the page, and not bowed) whose
 * line runs through a card, a shape or some words on the way between the
 * two things it joins is drawn around them instead: the cheapest elbow route
 * with up to two bends along the edges of what is in the way, as long as it
 * is not much longer than the straight one, clears everything near it and
 * crosses as few other arrows as it can. Only arrows that join something,
 * have no bends, jog or sketch part of their own, are not locked, keep the
 * default heads, and join only unturned items take a detour. A label that
 * sits on an item or another line moves to the first clear place along its
 * longest leg: on the line or beside it.
 *
 * Nothing is written: the detours come from the board as it is, and every
 * reader of an arrow's line (drawing, picking, exporting, copying) sees the
 * same. A board where more than {@link MAX_DETOURED_ARROWS} arrows (or
 * items in one arrow's way) would need one keeps its lines as they are.
 */

import { arrowGeometry, bendOrigins, type ArrowGeometry } from './layout.ts';
import { ARROW_LABEL_PAD_Y, arrowEndBoxes, arrowLabelBox, type ArrowLabelBox } from './labels.ts';
import { MIN_ARROW_END_LEG, buildRouteFromBends, sidesForBends, type RoutePoint } from './routing.ts';
import { arrowPartSide, elementTurn, findArrowSide, isElementLocked, type ArrowElement, type BoardElement, type ElementId } from '../schema.ts';
import { containerTitleTextBounds, elementBounds, layoutBoxResolver, unionBounds, type Box, type ElementMeasures, type ElementsById } from '../geometry.ts';
import { isPageMintedElementId } from '../claims.ts';
import { segmentIntersectsBox, shapeTextBox } from '../hit-test.ts';

/** Most arrows a board detours (and most items in one arrow's way). */
export const MAX_DETOURED_ARROWS = 24;

/** Room an arrow's tip keeps from what it points at. */
const TIP_ROOM = 6;
/** How far a detour keeps from the edges it turns around. */
const LEG_ROOM = TIP_ROOM + MIN_ARROW_END_LEG;
/** The tighter fallback, when the roomy one finds no way. */
const TIGHT_LEG_ROOM = TIP_ROOM / 2 + MIN_ARROW_END_LEG;
/** Clearance kept from items a detour passes. */
const CLEARANCE = 4;
/** Items smaller than this either way are not in the way. */
const SMALLEST_OBSTACLE = 20;
/** Items no larger than this either way are badges: labels move off them, lines go over them. */
const BADGE_EDGE = 60;
const LABEL_ROOM = 3;
/** Room a label on the line keeps from each end of its leg. */
const LABEL_END_ROOM = 26;
/** Costs, in board units of length. */
const COST = { leg: 150, tight: 150, newSide: 130, crossing: 300 } as const;
/** Shares along a leg a moved label tries, in order. */
const LABEL_SHARES = [0.5, 0.35, 0.65, 0.2, 0.8] as const;

type Leg = readonly [RoutePoint, RoutePoint];

/** Something on the board a line or label can run into. */
interface Obstacle {
  id: ElementId;
  /** `box`: a card or shape; `badge`: a small one; `words`: a text; `title`: a section's title. */
  kind: 'box' | 'badge' | 'words' | 'title';
  box: Box;
  /** Whether it is a backdrop (a tall bar, or lying under smaller items), which lines may cross. */
  backdrop: () => boolean;
  /** A long thin divider: lines may cut straight across it, though not through its words. */
  divider?: { words: Box | undefined };
}

/** One arrow's line as drawn, with what readers of it need. */
interface Course {
  arrow: ArrowElement;
  line: ArrowGeometry;
  legs: Leg[];
  extent: Box;
  label: ArrowLabelBox | undefined;
  ends: readonly [Box, Box];
}

/** The board with its detoured arrows in place, and every arrow's line. */
export interface BoardDetours {
  board: ElementsById;
  lines: ReadonlyMap<ElementId, ArrowGeometry>;
}

function legsOf(points: readonly RoutePoint[]): Leg[] {
  const legs: Leg[] = [];
  for (let at = 1; at < points.length; at++) legs.push([points[at - 1]!, points[at]!]);
  return legs;
}
function legBox(leg: Leg): Box {
  const [left, right] = leg[0][0] <= leg[1][0] ? [leg[0][0], leg[1][0]] : [leg[1][0], leg[0][0]];
  const [top, bottom] = leg[0][1] <= leg[1][1] ? [leg[0][1], leg[1][1]] : [leg[1][1], leg[0][1]];
  return { x: left, y: top, w: right - left, h: bottom - top };
}
const extentOf = (legs: readonly Leg[]): Box => unionBounds(legs.map(legBox)) ?? { x: 0, y: 0, w: 0, h: 0 };
const lengthOf = (legs: readonly Leg[]): number => legs.reduce((sum, [a, b]) => sum + Math.hypot(b[0] - a[0], b[1] - a[1]), 0);
const grown = (box: Box, by: number): Box => ({ x: box.x - by, y: box.y - by, w: box.w + 2 * by, h: box.h + 2 * by });
/** How much two spans share (negative: the gap between them). */
const shared = (start: number, size: number, otherStart: number, otherSize: number): number =>
  Math.min(start + size, otherStart + otherSize) - Math.max(start, otherStart);
/** How far two boxes overlap on the axis they overlap least (negative: the gap between them). */
const overlap = (a: Box, b: Box): number => Math.min(shared(a.x, a.w, b.x, b.w), shared(a.y, a.h, b.y, b.h));
const crosses = (legs: readonly Leg[], box: Box): boolean => legs.some(([a, b]) => segmentIntersectsBox(a[0], a[1], b[0], b[1], box));
const middle = (box: Box): { x: number; y: number } => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });

/** Arrows drawn on the page or bowed keep their lines. */
const mayDetour = (arrow: ArrowElement): boolean => !isPageMintedElementId(arrow.id) && arrow.bow === undefined;
/** Whose label may move. */
const labelMayMove = (arrow: ArrowElement): boolean => mayDetour(arrow) && !isElementLocked(arrow) && arrow.heads === undefined;

function linePoints(line: ArrowGeometry): RoutePoint[] {
  return line.elbow ?? line.curve?.points ?? [
    [line.x1, line.y1],
    [line.x2, line.y2],
  ];
}

/** Whether an arrow's line is its own to reroute: it joins unturned items and has no route of its own. */
function routeIsFree(arrow: ArrowElement, board: ElementsById): boolean {
  if (!labelMayMove(arrow) || arrow.bends !== undefined || arrow.jog !== undefined) return false;
  if (arrowPartSide(arrow.fromSide) !== undefined || arrowPartSide(arrow.toSide) !== undefined) return false;
  const joined = [arrow.from, arrow.to].filter((end): end is string => typeof end === 'string').map((id) => board.get(id));
  return joined.length > 0 && joined.every((element) => element !== undefined && elementTurn(element) === 0);
}

function coursesOf(board: ElementsById, measures: ElementMeasures | undefined): Course[] {
  const layoutBox = layoutBoxResolver(measures);
  const courses: Course[] = [];
  for (const element of board.values()) {
    if (element.type !== 'arrow') continue;
    const line = arrowGeometry(element, board, layoutBox);
    if (line === undefined) continue;
    const legs = legsOf(linePoints(line));
    const [from, to] = arrowEndBoxes(element, board, layoutBox);
    courses.push({
      arrow: element,
      line,
      legs,
      extent: extentOf(legs),
      label: arrowLabelBox(element, line, board, layoutBox, measures?.get(element.id)?.label),
      ends: [from ?? { x: line.x1, y: line.y1, w: 0, h: 0 }, to ?? { x: line.x2, y: line.y2, w: 0, h: 0 }],
    });
  }
  return courses;
}

/** A shape drawn as a long thin bar across the board. */
const isDivider = (element: BoardElement): boolean => element.type === 'shape' && elementTurn(element) === 0 && element.w > 400 && element.w > 12 * element.h;

function obstaclesOf(board: ElementsById, measures: ElementMeasures | undefined): Obstacle[] {
  const cards: Box[] = [];
  const area = (box: Box): number => box.w * box.h;
  const isBackdrop = (box: Box): boolean => {
    if (box.h > 200 && box.h > 3 * box.w) return true;
    // Lying under a smaller card makes it a backdrop.
    return cards.some((card) => area(card) < area(box) && overlap(card, box) > 10);
  };
  const found: Obstacle[] = [];
  for (const element of board.values()) {
    if (element.type === 'arrow' || element.type === 'stroke' || element.type === 'sticker') continue;
    const box = element.type === 'container' ? containerTitleTextBounds(element, measures, 1) : elementBounds(element, measures);
    if (box === undefined) continue;
    if (element.type === 'text') {
      const shown = element.text.trim() === '' ? (element.placeholder ?? '') : element.text;
      if (shown.trim() === '') continue;
      found.push({ id: element.id, kind: 'words', box, backdrop: () => false });
      continue;
    }
    if (element.type === 'container') {
      found.push({ id: element.id, kind: 'title', box, backdrop: () => false });
      continue;
    }
    if (Math.min(box.w, box.h) < SMALLEST_OBSTACLE) continue;
    if (Math.max(box.w, box.h) <= BADGE_EDGE) {
      found.push({ id: element.id, kind: 'badge', box, backdrop: () => false });
      continue;
    }
    cards.push(box);
    let known: boolean | undefined;
    found.push({
      id: element.id,
      kind: 'box',
      box,
      backdrop: () => (known ??= isBackdrop(box)),
      ...(isDivider(element) ? { divider: { words: element.type === 'shape' ? shapeTextBox(element) : undefined } } : {}),
    });
  }
  return found;
}

/** An item is in an arrow's way unless the arrow joins it or one of its ends sits on it. */
const inTheWay = (obstacle: Obstacle, course: Course): boolean =>
  obstacle.id !== course.arrow.from && obstacle.id !== course.arrow.to && course.ends.every((end) => overlap(obstacle.box, end) <= 0);

/** The cards and words a line runs through on its way (none when there are too many, or all are backdrops). */
function blockersOf(course: Course, obstacles: readonly Obstacle[]): Obstacle[] {
  const hit = obstacles.filter((obstacle) => (obstacle.kind === 'box' || obstacle.kind === 'words') && overlap(obstacle.box, course.extent) >= 0 && crosses(course.legs, obstacle.box) && inTheWay(obstacle, course));
  return hit.length > MAX_DETOURED_ARROWS ? [] : hit.filter((obstacle) => !obstacle.backdrop());
}

/** A line that only cuts straight across a divider, clear of its words. */
function cutsAcross(legs: readonly Leg[], obstacle: Obstacle): boolean {
  const { divider, box } = obstacle;
  if (divider === undefined) return false;
  if (divider.words !== undefined && crosses(legs, divider.words)) return false;
  const spansIt = ([a, b]: Leg): boolean => {
    const top = a[1] < b[1] ? a[1] : b[1];
    const bottom = a[1] < b[1] ? b[1] : a[1];
    return top <= box.y && bottom >= box.y + box.h;
  };
  return legs.every((leg) => spansIt(leg) || !crosses([leg], box));
}

/** The best detour around `blockers`, as the arrow it makes and its legs, or `undefined` when none will do. */
function findDetour(course: Course, blockers: readonly Obstacle[], obstacles: readonly Obstacle[], courses: readonly Course[]): { arrow: ArrowElement; legs: Leg[] } | undefined {
  const { arrow, ends } = course;
  const edges = [...blockers.map((blocker) => blocker.box), ...ends.filter((end) => end.w > 0)];
  const area = grown(unionBounds([...edges, ...ends]) ?? course.extent, LEG_ROOM + CLEARANCE);
  const near = obstacles.filter((obstacle) => overlap(obstacle.box, area) >= 0 && inTheWay(obstacle, course));
  const others = courses.filter((other) => other !== course && overlap(other.extent, area) >= 0);
  const longest = blockers.every((blocker) => cutsAcross(course.legs, blocker)) ? 1.5 * lengthOf(course.legs) : 2 * lengthOf(course.legs) + 200;
  const [fromCenter, toCenter] = [middle(ends[0]), middle(ends[1])];
  let best: { arrow: ArrowElement; legs: Leg[]; cost: number } | undefined;

  const consider = (axis: 'h' | 'v', bends: readonly number[], room: number): void => {
    const route = buildRouteFromBends(ends[0], undefined, ends[1], undefined, axis, bends);
    if (typeof route === 'string') return;
    const legs = legsOf(route);
    const length = lengthOf(legs);
    if (length > longest) return;
    const [fromSide, toSide] = sidesForBends(ends[0], ends[1], axis, bends);
    const turned = [
      [arrow.fromSide, fromSide],
      [arrow.toSide, toSide],
    ].filter(([was, now]) => (findArrowSide(was) ?? now) !== now).length;
    let cost = length + COST.leg * legs.length + COST.newSide * turned + (room === TIGHT_LEG_ROOM ? COST.tight : 0);
    if (best !== undefined && cost >= best.cost) return;
    cost += COST.crossing * others.filter((other) => legs.some((leg) => crosses(other.legs, grown(legBox(leg), CLEARANCE)))).length;
    if (best !== undefined && cost >= best.cost) return;
    if (near.some((obstacle) => !obstacle.backdrop() && crosses(legs, grown(obstacle.box, CLEARANCE)))) return;
    const origins = bendOrigins(axis, bends.length, fromCenter, toCenter);
    const sides = { ...(typeof arrow.from === 'string' ? { fromSide } : {}), ...(typeof arrow.to === 'string' ? { toSide } : {}) };
    best = { arrow: { ...arrow, ...sides, bends: [axis, ...bends.map((at, i) => at - origins[i]!)] }, legs, cost };
  };

  for (const room of [LEG_ROOM, TIGHT_LEG_ROOM]) {
    const xs = [...new Set(edges.flatMap((box) => [box.x - room, box.x + box.w + room]))];
    const ys = [...new Set(edges.flatMap((box) => [box.y - room, box.y + box.h + room]))];
    for (const [axis, first, second] of [
      ['h', xs, ys],
      ['v', ys, xs],
    ] as const) {
      consider(axis, [], room);
      for (const a of first) consider(axis, [a], room);
      for (const a of first) for (const b of second) consider(axis, [a, b], room);
    }
  }
  return best && { arrow: best.arrow, legs: best.legs };
}

/** Whether a label box would sit on an item, on its own line (but the leg it rides), or on another arrow or its label. */
function labelBlocked(course: Course, label: ArrowLabelBox, obstacles: readonly Obstacle[], courses: readonly Course[], sparingEnds = false): boolean {
  const room = grown(label, LABEL_ROOM);
  const center = { ...middle(label), w: 0, h: 0 };
  const ownLegs = course.legs.filter((leg) => !label.onLine || !crosses([leg], center));
  return (
    obstacles.some((obstacle) => overlap(obstacle.box, room) > LABEL_ROOM && !(sparingEnds && (obstacle.id === course.arrow.from || obstacle.id === course.arrow.to)) && !obstacle.backdrop()) ||
    crosses(ownLegs, room) ||
    courses.some((other) => other.arrow !== course.arrow && other.label !== undefined && overlap(other.label, room) > 0) ||
    courses.some((other) => other.arrow !== course.arrow && overlap(other.extent, room) >= 0 && crosses(other.legs, room))
  );
}

/** Places a label may move to: along the longest legs first, the middle first, on the line where it fits, else beside it. */
export function labelSpots(legs: readonly Leg[], label: ArrowLabelBox): ArrowLabelBox[] {
  const byLength = [...legs].sort((a, b) => lengthOf([b]) - lengthOf([a]));
  return byLength.flatMap(([a, b]) => {
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const level = Math.abs(dx) >= Math.abs(dy);
    const along = level ? label.w / 2 : label.h / 2;
    const aside = (level ? label.h / 2 : label.w / 2) + 2 * LABEL_ROOM;
    const span = Math.hypot(dx, dy);
    return LABEL_SHARES.flatMap((share) => {
      const [left, top] = [a[0] + dx * share - label.w / 2, a[1] + dy * share - label.h / 2];
      const at = (offset: number): ArrowLabelBox => ({ ...label, x: level ? left : left + offset, y: level ? top + offset : top, onLine: offset === 0 });
      const onLine = Math.min(share, 1 - share) * span >= along + LABEL_END_ROOM ? [at(0)] : [];
      return [...onLine, at(aside), at(-aside)];
    });
  });
}

/** Keeps the first `MAX_DETOURED_ARROWS` that `needs`; none at all when more need it. */
function fewEnough(courses: readonly Course[], needs: (course: Course) => boolean): Course[] {
  const picked: Course[] = [];
  for (const course of courses) {
    if (!needs(course)) continue;
    picked.push(course);
    if (picked.length > MAX_DETOURED_ARROWS) return [];
  }
  return picked;
}

/** Works out every detour and moved label of a board. */
export function detourBoardArrows(board: ElementsById, measures?: ElementMeasures): BoardDetours {
  const arrows = [...board.values()].filter((element): element is ArrowElement => element.type === 'arrow');
  if (!arrows.some(mayDetour)) return { board, lines: new Map() };
  const obstacles = obstaclesOf(board, measures);
  let courses = coursesOf(board, measures);
  const detoured = new Map<ElementId, ArrowElement>();
  for (const course of fewEnough(courses, (each) => routeIsFree(each.arrow, board) && blockersOf(each, obstacles).length > 0)) {
    const detour = findDetour(course, blockersOf(course, obstacles), obstacles, courses);
    if (detour === undefined) continue;
    detoured.set(course.arrow.id, detour.arrow);
    course.legs = detour.legs;
    course.extent = extentOf(detour.legs);
  }
  const shown = detoured.size === 0 ? board : new Map([...board].map(([id, element]) => [id, detoured.get(id) ?? element]));
  if (detoured.size > 0) courses = coursesOf(shown, measures);
  for (const course of fewEnough(courses, (each) => labelMayMove(each.arrow) && each.label !== undefined && labelBlocked(each, each.label, obstacles, courses, true))) {
    const spot = labelSpots(course.legs, course.label!).find((place) => !labelBlocked(course, place, obstacles, courses));
    if (spot === undefined) continue;
    course.label = spot;
    course.line = { ...course.line, labelAt: { x: spot.x, y: spot.y + ARROW_LABEL_PAD_Y, onLine: spot.onLine } };
  }
  return { board: shown, lines: new Map(courses.map((course) => [course.arrow.id, course.line])) };
}

const remembered = new WeakMap<ElementsById, { measures: ElementMeasures | undefined; detours: BoardDetours }>();

/** {@link detourBoardArrows}, worked out once for a board and its measures. */
export function boardDetours(board: ElementsById, measures?: ElementMeasures): BoardDetours {
  const measured = measures !== undefined && measures.size > 0 ? measures : undefined;
  const known = remembered.get(board);
  if (known !== undefined && known.measures === measured) return known.detours;
  const detours = detourBoardArrows(board, measured);
  const entry = { measures: measured, detours };
  remembered.set(board, entry);
  if (detours.board !== board) remembered.set(detours.board, entry);
  return detours;
}

/** An arrow as the board shows it: with its detour's bends and sides, when it takes one. */
export function detouredArrow(arrow: ArrowElement, board: ElementsById, measures?: ElementMeasures): ArrowElement {
  if (board.get(arrow.id) !== arrow) return arrow;
  const shown = boardDetours(board, measures).board.get(arrow.id);
  return shown?.type === 'arrow' ? shown : arrow;
}

/** An arrow's line as the board shows it, when it is the board's own copy of the arrow. */
export function detouredLine(arrow: ArrowElement, board: ElementsById, measures?: ElementMeasures): ArrowGeometry | undefined {
  return board.get(arrow.id) === arrow ? boardDetours(board, measures).lines.get(arrow.id) : undefined;
}

/** Where a label being typed shows when its arrow's label was moved: at the moved place, growing from the side nearest its line. */
export function movedLabelEditBox(moved: ArrowLabelBox, line: ArrowGeometry, width: number): ArrowLabelBox {
  const anchor = movedLabelAnchor(moved, line);
  return { ...moved, x: moved.x + (moved.w - width) * anchor, w: width };
}

/** Which side of a moved label stays put as it is typed into: 0 its left (the line is there), 1 its right, 0.5 its middle. */
export function movedLabelAnchor(moved: Pick<ArrowLabelBox, 'x' | 'y' | 'w' | 'h' | 'onLine'>, line: ArrowGeometry): 0 | 0.5 | 1 {
  if (moved.onLine) return 0.5;
  const { x: cx, y: cy } = middle(moved);
  const near = moved.w / 2 + 3 * LABEL_ROOM;
  for (const [a, b] of legsOf(linePoints(line))) {
    const run = b[0] - a[0];
    const rise = b[1] - a[1];
    // Only a leg that runs mostly up and down passes beside the label's middle.
    if (Math.abs(rise) <= Math.abs(run)) continue;
    const along = (cy - a[1]) / rise;
    if (along < 0 || along > 1) continue;
    const x = a[0] + run * along;
    if (Math.abs(x - cx) <= near) return x < cx ? 0 : 1;
  }
  return 0.5;
}

