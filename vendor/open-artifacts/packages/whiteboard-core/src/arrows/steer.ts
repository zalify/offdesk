/**
 * Other sides for an arrow between two items whose usual route runs through
 * a solid block: among the side pairs that face each other, the shortest
 * route of one to three legs that keeps clear of every solid block nearby,
 * preferring one that also misses texts and small items.
 */

import { ARROW_SIDES, type ArrowSide, type BoardElement } from '../schema.ts';
import { textOrPlaceholder } from '../text/placeholder.ts';
import { planElbowRoute, type RouteBox, type RoutePoint } from './routing.ts';

/** Shortest side, board units, of an item an arrow should go around. */
export const SOLID_BLOCK_MIN_SIZE = 40;

/** Room, board units, a rerouted arrow keeps from the items it passes. */
export const BLOCK_CLEARANCE = 6;

/** Most legs a rerouted arrow may have. */
const MAX_REROUTED_LEGS = 3;

/** Something on the board an arrow can run through. */
export interface RouteObstacle {
  box: RouteBox;
  /** Big enough, and not a text, so an arrow through it reads as broken. */
  solid: boolean;
}

/** What arrows can run through: everything with bounds but sections, pen strokes, stickers and blank texts. */
export function routeObstacles(elements: Iterable<BoardElement>, boundsOf: (element: BoardElement) => RouteBox | undefined): RouteObstacle[] {
  const obstacles: RouteObstacle[] = [];
  for (const element of elements) {
    if (element.type === 'container' || element.type === 'stroke' || element.type === 'sticker') continue;
    if (element.type === 'text' && textOrPlaceholder(element).trim() === '') continue;
    const box = boundsOf(element);
    if (box !== undefined) obstacles.push({ box, solid: element.type !== 'text' && Math.min(box.w, box.h) >= SOLID_BLOCK_MIN_SIZE });
  }
  return obstacles;
}

function boxesMeet(a: RouteBox, b: RouteBox, margin = 0): boolean {
  return a.x < b.x + b.w + margin && b.x - margin < a.x + a.w && a.y < b.y + b.h + margin && b.y - margin < a.y + a.h;
}

/** Each leg of a route as the thin box it covers. */
function routeLegs(points: readonly RoutePoint[]): RouteBox[] {
  return points.slice(1).map(([x, y], index) => {
    const [px, py] = points[index]!;
    return { x: Math.min(x, px), y: Math.min(y, py), w: Math.abs(x - px), h: Math.abs(y - py) };
  });
}

function legsLength(legs: readonly RouteBox[]): number {
  return legs.reduce((sum, leg) => sum + leg.w + leg.h, 0);
}

/** True when `point` lies beyond the `side` edge of `box`. */
function sideFaces(box: RouteBox, side: ArrowSide, point: { x: number; y: number }): boolean {
  switch (side) {
    case 'left':
      return point.x < box.x;
    case 'right':
      return point.x > box.x + box.w;
    case 'top':
      return point.y < box.y;
    case 'bottom':
      return point.y > box.y + box.h;
  }
}

const centerOf = (box: RouteBox) => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });

/**
 * The sides to route an arrow between boxes `from` and `to` on, when its
 * usual sides take it through a solid block and another pair goes around;
 * `undefined` to keep the usual sides. `fixed` holds the sides the arrow
 * pins (either may be left open). Obstacles are read only when needed.
 */
export function sidesAroundBlocks(
  from: RouteBox,
  to: RouteBox,
  usual: readonly [ArrowSide, ArrowSide],
  fixed: readonly [ArrowSide | undefined, ArrowSide | undefined],
  obstacles: () => readonly RouteObstacle[],
): [ArrowSide, ArrowSide] | undefined {
  const legsFor = (fromSide: ArrowSide, toSide: ArrowSide): RouteBox[] => routeLegs(planElbowRoute(from, fromSide, to, toSide)?.pts ?? []);
  const apartFromEnds = (obstacle: RouteObstacle): boolean => !boxesMeet(obstacle.box, from) && !boxesMeet(obstacle.box, to);
  const usualLegs = legsFor(usual[0], usual[1]);
  const blocked = obstacles().some((obstacle) => obstacle.solid && apartFromEnds(obstacle) && usualLegs.some((leg) => boxesMeet(leg, obstacle.box)));
  if (!blocked) return undefined;

  const span: RouteBox = {
    x: Math.min(from.x, to.x),
    y: Math.min(from.y, to.y),
    w: Math.max(from.x + from.w, to.x + to.w) - Math.min(from.x, to.x),
    h: Math.max(from.y + from.h, to.y + to.h) - Math.min(from.y, to.y),
  };
  const nearby = obstacles().filter((obstacle) => apartFromEnds(obstacle) && boxesMeet(span, obstacle.box, BLOCK_CLEARANCE));
  const clearOf = (legs: readonly RouteBox[], solid: boolean): boolean =>
    legs.every((leg) => nearby.every((obstacle) => obstacle.solid !== solid || !boxesMeet(leg, obstacle.box, BLOCK_CLEARANCE)));

  const [toCenter, fromCenter] = [centerOf(to), centerOf(from)];
  const options: { sides: [ArrowSide, ArrowSide]; legs: RouteBox[] }[] = [];
  for (const fromSide of fixed[0] !== undefined ? [fixed[0]] : ARROW_SIDES) {
    if (!sideFaces(from, fromSide, toCenter)) continue;
    for (const toSide of fixed[1] !== undefined ? [fixed[1]] : ARROW_SIDES) {
      if (!sideFaces(to, toSide, fromCenter)) continue;
      const legs = legsFor(fromSide, toSide);
      if (legs.length > 0 && legs.length <= MAX_REROUTED_LEGS && clearOf(legs, true)) options.push({ sides: [fromSide, toSide], legs });
    }
  }
  options.sort((a, b) => a.legs.length - b.legs.length || legsLength(a.legs) - legsLength(b.legs));
  return (options.find((option) => clearOf(option.legs, false)) ?? options[0])?.sides;
}
