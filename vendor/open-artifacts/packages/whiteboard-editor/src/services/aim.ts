/**
 * Aiming from the item menu (`lib/aim.ts` has the words and the pure steps):
 * Move…, Connect to…, Move arrow start / end…, Bend arrow… and Select more….
 *
 * While an aim lasts the keyboard drives it: Tab, Shift+Tab, Home and End
 * pick the next item it can go to, the arrow keys move what is aimed (a side
 * of an item, a point, the carried selection, the arrow's leg), Return or
 * Enter places it and Escape cancels (ends selecting). The pointer works too:
 * moving it aims, a click places. Any other key ends the aim. A carried
 * selection or a bent arrow is shown in place while it is aimed and put back
 * on cancel; the whole move is one undo step.
 */

import { uiText } from '../i18n/locale.ts';
import {
  appendElement,
  arrowBow,
  arrowEndIds,
  arrowGeometry,
  arrowOppositeEnd,
  bendsForDraggedSegment,
  applyMoveDrag,
  arrowEndClearances,
  canHostSticker,
  canMoveRouteSegment,
  createElementId,
  elementBounds,
  elementsWithinBox,
  elementTurn,
  findArrowSide,
  isElementLocked,
  isFramedBoxElement,
  layoutBoxResolver,
  orderElementsForReading,
  sameArrowEnd,
  setArrowBends,
  setArrowEnd,
  unionBounds,
  type ArrowElement,
  type BoardElement,
  type Box,
  type ElementId,
  type RoutePoint,
  detouredArrow,
} from '@openartifactsai/whiteboard-core';
import {
  aimHintTexts,
  aimWords,
  endAimWords,
  endMovedMessage,
  fitsInside,
  gatheredMessage,
  grabOffset,
  movedWords,
  nextAimTarget,
  placeBy,
  placedByMessage,
  sideWords,
  smallestStep,
  steppedDrop,
  type AimCommand,
  type AimDrop,
  type AimHintKey,
  type AimWalk,
  type CarryHow,
} from '../lib/aim.ts';
import { newArrowLabel } from '../lib/arrow-bow.ts';
import { bowAimedAt, bowHandleStart, nextBowSpot } from './aim-bow.ts';
import type { Point } from '../lib/camera.ts';
import { itemHintTexts } from '../lib/item-hints.ts';
import { describeElement } from '../elements/describe.ts';
import { ARROW_CANT_BEND_MESSAGE } from '../selection/key-shape.ts';
import { offerNextItem } from '../selection/next-offer.ts';
import { useInteraction } from '../selection/store.ts';
import { useAim, type AimBend, type AimCarry, type AimState } from '../state/aim.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { currentMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';
import { newArrowBow, newArrowWeight, useTool } from '../state/tool.ts';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { useCurrentItemHints } from '../state/item-hints.ts';
import { hintsForCurrentItem } from './item-hints.ts';
import { gestureKey, pastThreshold, sampleOf, type Gesture, type PointerSample } from '../tools/gesture.ts';
import { panGesture } from '../tools/hand.ts';
import { arrowEndAt, arrowEndPoint, hitContext, pressTargetAt } from '../tools/hit.ts';
import { ensureRoom } from '../tools/place.ts';
import { hasModifier, startMove, stepMove } from '../tools/select.ts';
import { ARROW_ROUTE_MOVED_MESSAGE, LOCKED_MESSAGE, addedMessage, announce, announceIfIdle, announceItem, refuse } from './announce.ts';
import { boardElements, canEditBoard, editContent } from './actions.ts';
import { revealElements } from './navigation.ts';

/** The aiming commands that open the Size and rotation fields instead. */
export type SizeCommand = 'resize' | 'turn' | 'size-turn';

/** The aim in progress, if any. */
export function currentAim(): AimState | null {
  return useAim.getState().aim;
}

function elementOf(id: ElementId | undefined): BoardElement | undefined {
  return id === undefined ? undefined : useBoard.getState().byId.get(id);
}

/** An arrow as the board shows it (round what is in its way, when it goes round). */
function shownArrow(arrow: ArrowElement): ArrowElement {
  return detouredArrow(arrow, useBoard.getState().byId, currentMeasures());
}

/** The end an arrow-end aim must not land on (the arrow's other end), or the item a new arrow starts at. */
function fixedEnd(aim: AimState): ElementId | readonly [number, number] {
  const origin = elementOf(aim.origin);
  return aim.end !== undefined && origin?.type === 'arrow' ? arrowOppositeEnd(origin, aim.end)[0] : aim.origin;
}

/** Where the moved arrow end is now: an arrow-end aim starts there. */
function endAsDrop(arrow: BoardElement | undefined, end: 'from' | 'to' | undefined): AimDrop | undefined {
  if (arrow?.type !== 'arrow' || end === undefined) return undefined;
  const value = arrow[end];
  const side = findArrowSide(end === 'from' ? arrow.fromSide : arrow.toSide);
  return typeof value === 'string' ? { end: value, ...(side !== undefined ? { side } : {}) } : { end: value };
}

/** Whether `id` is an item the aim can go to: any item when selecting; an item off the carried selection; a framed item for an arrow end. */
export function aimTakes(aim: AimState, id: ElementId): boolean {
  const element = elementOf(id);
  if (element === undefined) return false;
  if (aim.gather) return true;
  if (aim.bend) return false;
  if (aim.carry) return element.type !== 'arrow' && !aim.carry.move.ids.has(id) && id !== aim.origin;
  return isFramedBoxElement(element) && id !== fixedEnd(aim);
}

/** What to do now, said while aiming from the keyboard. */
export function aimAloud(aim: AimState): string {
  const words = aimWords();
  if (aim.gather) return words.gathering;
  if (aim.carry) return words.moving;
  if (aim.bend) return aimHintTexts().spot;
  return endAimWords(aim.end ?? 'to');
}

/** What is being chosen, said when an aim starts from the pointer and shown in the bar. */
export function aimTitle(aim: AimState): string {
  const words = aimWords();
  if (aim.gather) return words.chooseMore;
  if (aim.carry) return words.choosePlace;
  if (aim.bend) return words.chooseBend;
  return aim.end === 'from' ? words.chooseStart : words.chooseEnd;
}

/** The hint of the item the keyboard is on while aiming. */
export function aimHintFor(aim: AimState, id: ElementId): AimHintKey | 'aim' | undefined {
  if (aim.gather) return id === aim.at || id === aim.gather.on ? 'gather' : undefined;
  if (aim.carry) {
    const by = aim.carry.by;
    if (by !== undefined && id === by.id) return by.how === 'carried' ? 'carried' : by.how;
    return id === aim.at ? 'carried' : undefined;
  }
  if (aim.bend) return id === aim.at ? 'spot' : undefined;
  const target = aim.drop !== undefined && typeof aim.drop.end === 'string' ? aim.drop.end : undefined;
  return id === aim.at || id === target ? 'aim' : undefined;
}

function describe(element: BoardElement): string {
  return describeElement(element, useBoard.getState().byId, currentMeasures());
}

/* ------------------------------------------------------------------------ */
/* Starting                                                                 */
/* ------------------------------------------------------------------------ */

/** The board in view (its chrome left out), board units. */
function boardInView(): Box {
  const { camera, width, height, insets } = useCamera.getState();
  return { x: camera.x, y: camera.y + insets.top / camera.zoom, w: width / camera.zoom, h: Math.max(1, height - insets.top - insets.bottom) / camera.zoom };
}

/** A box around the free arrow ends a move carries, for a selection of loose arrows only. */
function freeEndsBox(carry: Pick<AimCarry['move'], 'freeEnds'>): Box | undefined {
  const points = [...carry.freeEnds.values()].flatMap((ends) => [ends.from, ends.to].filter((end): end is readonly [number, number] => end !== undefined && typeof end !== 'string'));
  return unionBounds(points.map(([x, y]) => ({ x, y, w: 0, h: 0 })));
}

function startCarry(id: ElementId): AimCarry | undefined {
  const before = boardElements();
  const move = startMove(id, { x: 0, y: 0 }, { additive: false, duplicate: false });
  const box = move && (unionBounds(move.startBoxes) ?? freeEndsBox(move));
  if (!move || !box) return undefined;
  const grab = grabOffset(box, boardInView());
  return { move: { ...move, key: gestureKey('carry', id), label: uiText('Move'), start: { x: box.x + grab.x, y: box.y + grab.y } }, box, before, grab, offset: { x: 0, y: 0 } };
}

/** The legs of `arrow` that can move, with the middle of each. */
function movableLegs(arrow: ArrowElement): { leg: number; route: readonly RoutePoint[]; middle: Point; across: boolean }[] {
  const byId = useBoard.getState().byId;
  const layoutBox = layoutBoxResolver(currentMeasures());
  const route = arrowGeometry(arrow, byId, layoutBox)?.elbow;
  if (!route) return [];
  const clearances = arrowEndClearances(arrow, route, byId, layoutBox);
  const attached: [boolean, boolean] = [typeof arrow.from === 'string', typeof arrow.to === 'string'];
  const legs: { leg: number; route: readonly RoutePoint[]; middle: Point; across: boolean }[] = [];
  for (let leg = 0; leg + 1 < route.length; leg++) {
    if (!canMoveRouteSegment(route, leg, attached, clearances)) continue;
    const [a, b] = [route[leg]!, route[leg + 1]!];
    legs.push({ leg, route, middle: { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 }, across: Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]) });
  }
  return legs;
}

/** How far `point` is from the leg from `a` to `b`, outside its span on each axis. */
function offLeg(point: Point, a: RoutePoint, b: RoutePoint): number {
  const outside = (value: number, p: number, q: number): number => Math.max(0, Math.min(p, q) - value, value - Math.max(p, q));
  return Math.hypot(outside(point.x, a[0], b[0]), outside(point.y, a[1], b[1]));
}

/** Whether an arrow has a leg (or, bowed, a middle) "Bend arrow…" can move. */
export function arrowBends(element: BoardElement): boolean {
  return element.type === 'arrow' && (bowHandleStart(element) !== undefined || movableLegs(shownArrow(element)).length > 0);
}

function startBend(stored: ArrowElement, near: Point | undefined): AimBend | undefined {
  const handle = bowHandleStart(stored);
  if (handle !== undefined) return { arrow: stored, leg: 0, at: handle, moved: false };
  const arrow = shownArrow(stored);
  const kept = arrow === stored ? {} : { stored };
  const legs = movableLegs(arrow);
  if (legs.length === 0) return undefined;
  const middle = (legs[0]!.route.length - 2) / 2;
  const rank = (entry: (typeof legs)[number]): number => (near ? offLeg(near, entry.route[entry.leg]!, entry.route[entry.leg + 1]!) : Math.abs(entry.leg - middle));
  const chosen = legs.reduce((best, entry) => (rank(entry) < rank(best) ? entry : best));
  return { arrow, ...kept, leg: chosen.leg, at: chosen.middle, moved: false };
}

/**
 * Starts aiming `command` from the selection (`keyboard`: the menu was
 * opened from the keyboard; `at`: where it was right-clicked, for Bend).
 * Returns false when it cannot start.
 */
export function startAim(command: Exclude<AimCommand, SizeCommand>, options: { keyboard: boolean; at?: Point }): boolean {
  const selection = useSelection.getState();
  const hinted = useCurrentItemHints.getState().id;
  const id = (command === 'move' || command === 'more') && hinted !== null && selection.ids.includes(hinted) ? hinted : selection.ids.find((each) => elementOf(each) !== undefined);
  const element = elementOf(id);
  if (id === undefined || element === undefined) return false;
  if (command !== 'more' && !canEditBoard()) return false;
  if (selection.editing !== null || useInteraction.getState().transform !== null || currentAim() !== null) return false;
  if (command === 'connect' && !ensureRoom()) return false;
  const carry = command === 'move' ? startCarry(id) : undefined;
  const bend = command === 'bend' && element.type === 'arrow' ? startBend(element, options.at) : undefined;
  if ((command === 'move' && !carry) || (command === 'bend' && !bend)) return false;
  const end = command === 'move-start' ? 'from' : command === 'move-end' ? 'to' : undefined;
  const tool = useTool.getState();
  if (tool.tool !== 'select' && !(tool.tool === 'arrow' && (command === 'connect' || end !== undefined))) tool.pick({ tool: 'select' });
  if (!useSelection.getState().ids.includes(id)) useSelection.getState().select([id]);
  const drop = endAsDrop(element, end);
  const aim: AimState = {
    origin: id,
    at: id,
    keyboard: options.keyboard,
    tool: useTool.getState().tool,
    ...(end !== undefined ? { end } : {}),
    ...(drop !== undefined ? { drop } : {}),
    ...(carry ? { carry } : {}),
    ...(bend ? { bend } : {}),
    ...(command === 'more' ? { gather: {} } : {}),
  };
  useAim.getState().set(aim);
  announce(options.keyboard ? aimAloud(aim) : aimTitle(aim));
  return true;
}

/* ------------------------------------------------------------------------ */
/* Ending                                                                   */
/* ------------------------------------------------------------------------ */

/** Puts back what an aim showed in place: the carried selection, the bent arrow. */
function putBack(aim: AimState): void {
  const { carry, bend } = aim;
  if (carry && (carry.offset.x !== 0 || carry.offset.y !== 0)) {
    const { move } = carry;
    editContent((content) => applyMoveDrag(content, { dx: 0, dy: 0, origins: move.origins, freeEnds: move.freeEnds }), { label: move.label, coalesce: move.key });
  }
  if (bend?.moved) {
    const before = bend.stored ?? bend.arrow;
    editContent((content) => ({ ...content, elements: content.elements.map((element) => (element.id === before.id ? before : element)) }), { label: uiText('Move arrow route'), coalesce: bendKey(bend) });
  }
}

/** Makes `id` the item the keyboard is on, with its hints, without saying it. */
function rest(id: ElementId | undefined): void {
  if (id !== undefined && elementOf(id)) hintsForCurrentItem(id);
}

/**
 * Ends the aim: puts back what it showed, says Canceled (or how many are
 * selected after selecting). `quietly` (a key the aim passed on) says it a
 * moment later, and only if that key said nothing itself.
 */
export function cancelAim(quietly = false): void {
  const aim = currentAim();
  if (aim === null) return;
  const selection = useSelection.getState().ids;
  const back = aim.gather ? (aim.at !== undefined && selection.includes(aim.at) ? aim.at : selection.find((id) => elementOf(id) !== undefined)) : aim.origin;
  useAim.getState().set(null);
  putBack(aim);
  const said = (): string => (aim.gather ? gatheredMessage('done', useSelection.getState().ids.length) : aimWords().canceled);
  if (quietly) setTimeout(() => announceIfIdle(said()));
  else announce(said());
  rest(back);
}

/** Set while the key that ended a move by passing through is handled. */
let moveCanceledByKey = false;

/** `said` (what a key that ended a move did), prefixed with the move's end while that key is handled. */
export function afterMoveCanceled(said: string): string {
  return moveCanceledByKey ? aimWords().moveCanceled(said) : said;
}

/* ------------------------------------------------------------------------ */
/* Carrying ("Move…")                                                       */
/* ------------------------------------------------------------------------ */

/** Moves the carried selection so its held point is at `point`. */
function carryTo(aim: AimState, carry: AimCarry, point: Point, options: { free: boolean; straight?: boolean; by?: AimCarry['by'] }): void {
  const offset = stepMove(carry.move, point, options.free, options.straight ?? false);
  const { by: _by, ...kept } = carry;
  useAim.getState().set({ ...aim, carry: { ...kept, offset, ...(options.by !== undefined ? { by: options.by } : {}) } });
}

/** The section (smallest first) holding `id` among `elements`. */
function sectionHolding(elements: readonly BoardElement[], id: ElementId): BoardElement | undefined {
  const measures = currentMeasures();
  const item = elements.filter((element) => element.id === id);
  const holding = elements.flatMap((element) => {
    const box = element.type === 'container' ? elementBounds(element, measures) : undefined;
    return box !== undefined && elementsWithinBox(box, item, measures, element.id).length > 0 ? [{ element, area: box.w * box.h }] : [];
  });
  return holding.sort((a, b) => a.area - b.area)[0]?.element;
}

/** Takes the carried selection to `id`: into it (a section it fits in), onto it (stickers on their host) or next to it. */
function carryBy(aim: AimState, carry: AimCarry, id: ElementId): void {
  const host = elementOf(id);
  const box = host && elementBounds(host, currentMeasures());
  if (!host || !box) return;
  const elements = boardElements();
  const above = elements.slice(elements.indexOf(host));
  const stickersOn = above.filter((element) => element.type === 'sticker' && carry.move.ids.has(element.id)).length === carry.move.ids.size;
  const how: CarryHow = host.type === 'container' && fitsInside(box, carry.box) ? 'inside' : canHostSticker(host) && stickersOn ? 'on' : 'beside';
  const near = how === 'on' && elementTurn(host) !== 0 ? { x: box.x + box.w / 2, y: box.y + box.h / 2, w: 0, h: 0 } : box;
  const spot = placeBy(near, how, carry.box, carry.move.still);
  carryTo(aim, carry, { x: spot.x + carry.grab.x, y: spot.y + carry.grab.y }, { free: true, by: { id, how } });
}

/** Places the carried selection where it is (or at `pointer`) and says where it went. */
function placeCarry(aim: AimState, carry: AimCarry, pointer?: { point: Point; free: boolean; straight: boolean }): void {
  const offset = pointer ? stepMove(carry.move, pointer.point, pointer.free, pointer.straight) : carry.offset;
  if (offset.x === 0 && offset.y === 0) {
    announce(aimAloud(aim));
    return;
  }
  useAim.getState().set(null);
  rest(aim.origin);
  if (!pointer) revealElements(boardElements().filter((element) => element.id === aim.origin));
  const before = sectionHolding(carry.before, aim.origin);
  const after = sectionHolding(boardElements(), aim.origin);
  if (before?.id !== after?.id) {
    const section = boardElements().find((element) => element.id === (after ?? before)?.id);
    if (section) return announce(placedByMessage(after ? 'inside' : 'out', describe(section)));
  }
  const by = pointer || carry.by?.how === 'carried' ? undefined : carry.by;
  const item = by && elementOf(by.id);
  announce(by && item && by.how !== 'carried' ? placedByMessage(by.how, describe(item)) : aimWords().placed);
}

/* ------------------------------------------------------------------------ */
/* Arrow ends ("Connect to…", "Move arrow start / end…")                    */
/* ------------------------------------------------------------------------ */

/** Draws the arrow or end being aimed, and marks the item it would attach to. */
function showDrop(aim: AimState | null): void {
  const interaction = useInteraction.getState();
  if (aim === null && interaction.guides.length > 0) interaction.setGuides([]);
  if (aim === null || aim.carry || aim.bend || aim.gather) {
    if (interaction.arrowDraft !== null || interaction.connect !== null) {
      interaction.setArrowDraft(null);
      interaction.setConnect(null);
    }
    return;
  }
  const context = hitContext();
  const fixed = fixedEnd(aim);
  const from = arrowEndPoint(context, { end: fixed });
  const to = aim.drop ? arrowEndPoint(context, aim.drop) : aim.pointer;
  const arrow = elementOf(aim.origin);
  const look = arrow?.type === 'arrow' ? { color: arrow.color } : { color: useTool.getState().arrowInk, ...newArrowBow(), ...newArrowWeight() };
  interaction.setArrowDraft(from && to ? { from, to, ...look } : null);
  interaction.setConnect(aim.drop && typeof aim.drop.end === 'string' ? { id: aim.drop.end, ...(aim.drop.side !== undefined ? { side: aim.drop.side } : {}) } : null);
}

/** Connects or re-attaches the arrow end at `drop`; with nothing to do, says what to do (`fromKey`) or ends the aim. */
function placeDrop(aim: AimState, drop: AimDrop | undefined, fromKey: boolean): void {
  const origin = elementOf(aim.origin);
  const valid = drop !== undefined && (typeof drop.end !== 'string' || elementOf(drop.end) !== undefined) ? drop : undefined;
  let arrow: ArrowElement | undefined;
  const adding = aim.end === undefined;
  if (valid && adding && !sameArrowEnd(aim.origin, valid.end)) {
    arrow = { type: 'arrow', id: createElementId(), from: aim.origin, to: valid.end, ...(valid.side !== undefined ? { toSide: valid.side } : {}), ...newArrowBow(), head: 'end', dash: false, ...newArrowWeight(), color: useTool.getState().arrowInk };
  } else if (valid && !adding && origin?.type === 'arrow' && aim.end !== undefined) arrow = setArrowEnd(origin, aim.end, valid);
  if (!arrow) {
    if (fromKey) announce(endAimWords(aim.end ?? 'to'));
    else cancelAim();
    return;
  }
  if (adding && !ensureRoom()) return cancelAim();
  const made = arrow;
  const written = adding
    ? editContent((content) => appendElement(content, made), { label: newArrowLabel(arrowEndIds(made).length === 2, useTool.getState().arrowRoute) })
    : editContent((content) => ({ ...content, elements: content.elements.map((element) => (element.id === made.id ? made : element)) }), { label: uiText('Move arrow end') });
  if (!written) return cancelAim();
  useAim.getState().set(null);
  if (useTool.getState().tool !== 'select') useTool.getState().pick({ tool: 'select' });
  useSelection.getState().select([made.id]);
  rest(made.id);
  const said = adding ? addedMessage('arrow') : endMovedMessage(aim.end ?? 'to');
  if (!offerNextItem(made, said)) announce(said);
}

/* ------------------------------------------------------------------------ */
/* Bending ("Bend arrow…")                                                  */
/* ------------------------------------------------------------------------ */

const bendKeys = new WeakMap<AimBend['arrow'], string>();

/** The undo key of a bend aim: every step of one aim is one undo step. */
function bendKey(bend: AimBend): string {
  let key = bendKeys.get(bend.arrow);
  if (key === undefined) bendKeys.set(bend.arrow, (key = gestureKey('bend', bend.arrow.id)));
  return key;
}

/** Shows the arrow bent with `bends` and remembers where the leg is aimed. */
function showBend(aim: AimState, bend: AimBend, at: Point, bends: ArrowElement['bends'] | null): void {
  const next = setArrowBends(bend.arrow, bends ?? undefined);
  editContent((content) => ({ ...content, elements: content.elements.map((element) => (element.id === next.id ? next : element)) }), { label: uiText('Move arrow route'), coalesce: bendKey(bend) });
  useAim.getState().set({ ...aim, bend: { ...bend, at, bends, moved: true } });
}

/** Shows the bowed arrow curved by its handle aimed at `at`. */
function showBow(aim: AimState, bend: AimBend, at: Point, keyboard: boolean): void {
  const next = bowAimedAt(bend.arrow, at, keyboard);
  editContent((content) => ({ ...content, elements: content.elements.map((element) => (element.id === next.id ? next : element)) }), { label: uiText('Move arrow route'), coalesce: bendKey(bend) });
  useAim.getState().set({ ...aim, bend: { ...bend, at, moved: true } });
}

/** The route shape of `arrow` (its bow, when bowed), to tell whether a bend changed it. */
function routeShape(arrow: ArrowElement): string {
  const route = arrowGeometry(arrow, useBoard.getState().byId, layoutBoxResolver(currentMeasures()))?.elbow;
  return route ? route.map(([x, y]) => `${Math.round(x)},${Math.round(y)}`).join(' ') : `${arrowBow(arrow) ?? ''}/${arrow.bowAt ?? 0.5}`;
}

/** The bends `arrow` takes with its leg `leg` dragged to (`x`, `y`); `undefined` when it cannot go there. */
function bendAt(arrow: ArrowElement, route: readonly RoutePoint[], leg: number, x: number, y: number): ArrowElement['bends'] | null | undefined {
  const bends = bendsForDraggedSegment(arrow, route, leg, x, y, 0.5, useBoard.getState().byId, layoutBoxResolver(currentMeasures()));
  return bends === 'same' ? undefined : bends;
}

/** Moves the aimed leg the smallest step that changes the route, along the key's way. */
function stepBend(aim: AimState, bend: AimBend, dx: number, dy: number): void {
  const found = elementOf(bend.arrow.id);
  if (found?.type !== 'arrow') return;
  const live = shownArrow(found);
  if (arrowBow(bend.arrow) !== undefined) {
    const spot = nextBowSpot(bend.arrow, live.bow, bend.at, dx, dy, live.bowAt);
    if (spot === undefined) return announce(ARROW_CANT_BEND_MESSAGE);
    showBow(aim, bend, spot, true);
    return announce(movedWords(dx, dy));
  }
  const legs = movableLegs(live)
    .filter((entry) => entry.across === (dx === 0))
    .sort((a, b) => offLeg(bend.at, a.route[a.leg]!, a.route[a.leg + 1]!) - offLeg(bend.at, b.route[b.leg]!, b.route[b.leg + 1]!));
  const nearest = legs[0];
  const tried = nearest && offLeg(bend.at, nearest.route[nearest.leg]!, nearest.route[nearest.leg + 1]!) <= 12 ? [nearest] : legs;
  const shape = routeShape(live);
  for (const entry of tried) {
    const start = entry.route[entry.leg]!;
    const target = (step: number): Point => (dx === 0 ? { x: bend.at.x, y: start[1] + dy * step } : { x: start[0] + dx * step, y: bend.at.y });
    const bendsFor = (step: number): ArrowElement['bends'] | null | undefined => {
      const at = target(step);
      return bendAt(live, entry.route, entry.leg, at.x, at.y);
    };
    const step = smallestStep((n) => {
      const bends = bendsFor(n);
      return bends !== undefined && routeShape(setArrowBends(live, bends ?? undefined)) !== shape;
    });
    const bends = step === undefined ? undefined : bendsFor(step);
    if (step === undefined || bends === undefined) continue;
    showBend(aim, { ...bend, leg: entry.leg }, target(step), bends);
    announce(movedWords(dx, dy));
    return;
  }
  announce(ARROW_CANT_BEND_MESSAGE);
}

/** Aims the leg at the pointer. */
function bendTo(aim: AimState, bend: AimBend, point: Point): void {
  if (arrowBow(bend.arrow) !== undefined) return showBow(aim, bend, point, false);
  const legs = movableLegs(bend.arrow);
  const entry = legs.find((each) => each.leg === bend.leg) ?? legs[0];
  if (!entry) return;
  const bends = bendAt(bend.arrow, entry.route, entry.leg, point.x, point.y);
  if (bends === undefined) return;
  showBend(aim, { ...bend, leg: entry.leg }, point, bends);
}

/** Keeps the bent arrow; from the keyboard, with nothing moved yet, says what to do instead. */
function placeBend(aim: AimState, bend: AimBend, fromKey: boolean): void {
  const live = elementOf(bend.arrow.id);
  const changed = live?.type === 'arrow' && routeShape(live) !== routeShape(bend.arrow);
  if (fromKey && (!bend.moved || !changed)) {
    announce(aimAloud(aim));
    return;
  }
  useAim.getState().set(null);
  rest(aim.origin);
  if (changed) announce(ARROW_ROUTE_MOVED_MESSAGE);
}

/* ------------------------------------------------------------------------ */
/* Selecting more                                                           */
/* ------------------------------------------------------------------------ */

/** Adds `id` to the selection or takes it out, and says how many are selected. */
function toggleGathered(aim: AimState, id: ElementId | undefined, pointed: boolean): void {
  const element = elementOf(id);
  if (id === undefined || element === undefined) return;
  const ids = useSelection.getState().ids;
  const has = ids.includes(id);
  if (!has && isElementLocked(element) && canEditBoard()) {
    refuse(LOCKED_MESSAGE);
    return;
  }
  const next = has ? ids.filter((each) => each !== id) : [...ids, id];
  useSelection.getState().select(next);
  useAim.getState().set({ ...aim, at: id, ...(pointed || aim.pointer ? { gather: { on: id } } : {}) });
  rest(id);
  announce(gatheredMessage(has ? 'removed' : 'added', next.length));
}

/* ------------------------------------------------------------------------ */
/* Keys                                                                     */
/* ------------------------------------------------------------------------ */

/** Goes to `id` (Tab, or the pointer over it): the drop lands on it, the carried selection goes by it, selecting points at it. */
export function aimAt(id: ElementId): void {
  const aim = currentAim();
  if (aim === null || aim.bend) return;
  if (aim.gather) {
    useAim.getState().set({ ...aim, gather: { on: id } });
    return;
  }
  if (aim.carry) {
    if (aim.carry.by?.id !== id && aimTakes(aim, id)) carryBy(aim, aim.carry, id);
    return;
  }
  const { pointer: _pointer, ...kept } = aim;
  if (aimTakes(aim, id)) useAim.getState().set({ ...kept, drop: { end: id } });
}

/** Tab and friends: the next item the aim can go to, said with its hint. */
function walk(aim: AimState, way: AimWalk): void {
  const order = orderElementsForReading(boardElements(), currentMeasures()).map((element) => element.id);
  const here = aim.at !== undefined && aim.at !== aim.origin ? aim.at : aim.drop !== undefined && typeof aim.drop.end === 'string' ? aim.drop.end : aim.origin;
  const next = nextAimTarget(order, here, way, (id) => aimTakes(aim, id));
  const element = elementOf(next);
  if (next === undefined || element === undefined) {
    announce(aimAloud(aim));
    return;
  }
  aimAt(next);
  const now = currentAim();
  if (now === null) return;
  useAim.getState().set({ ...now, at: next });
  rest(next);
  revealElements([element]);
  const hint = aimHintFor({ ...now, at: next }, next);
  announceItem(describe(element), hint === undefined ? '' : hint === 'aim' ? itemHintTexts().aim : aimHintTexts()[hint]);
}

const ARROW_STEPS: Readonly<Record<string, readonly [number, number]>> = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };

/** An arrow key: moves the leg, the carried selection, or the arrow end (to a side, off the item, or along the board). */
function arrowKey(aim: AimState, event: KeyboardEvent): void {
  const way = ARROW_STEPS[event.key];
  if (way === undefined) return;
  const unit = event.shiftKey ? 10 : 1;
  const [dx, dy] = [way[0] * unit, way[1] * unit];
  if (aim.bend) return stepBend(aim, aim.bend, way[0], way[1]);
  if (aim.carry) {
    const { carry } = aim;
    const by = carry.by && { id: carry.by.id, how: 'carried' as const };
    carryTo(aim, carry, { x: carry.move.start.x + carry.offset.x + dx, y: carry.move.start.y + carry.offset.y + dy }, { free: true, ...(by ? { by } : {}) });
    announce(movedWords(dx, dy));
    return;
  }
  const bounds = (id: ElementId): Box | undefined => {
    const element = elementOf(id);
    return element && elementBounds(element, currentMeasures());
  };
  const drop = steppedDrop(aim.drop, event.key, event.shiftKey, bounds, aim.origin);
  if (drop === undefined || (event.repeat && typeof aim.drop?.end !== 'object')) return;
  const { pointer: _pointer, ...kept } = aim;
  useAim.getState().set({ ...kept, drop });
  if (typeof drop.end === 'string') {
    if (drop.side !== undefined) announce(sideWords(drop.side));
    return;
  }
  const before = aim.drop?.end;
  announce(typeof before === 'object' && before !== undefined ? movedWords(drop.end[0] - before[0], drop.end[1] - before[1]) : aimWords().free);
}

/** Return or Enter: places what is aimed. */
export function placeAim(): void {
  const aim = currentAim();
  if (aim === null) return;
  const on = aim.at !== undefined && aim.at !== aim.origin ? aim.at : undefined;
  if (aim.gather) return toggleGathered(aim, aim.gather.on ?? aim.at, false);
  if (aim.carry) {
    if (on !== undefined && !aim.carry.move.ids.has(on) && !aimTakes(aim, on)) return announce(aimAloud(aim));
    return placeCarry(aim, aim.carry);
  }
  if (aim.bend) return placeBend(aim, aim.bend, true);
  placeDrop(aim, on !== undefined && !aimTakes(aim, on) ? undefined : aim.drop, true);
}

/** Keys that stay the board's while aiming: Space (pans), function keys, zooming. */
function passesThrough(event: KeyboardEvent): boolean {
  const mod = event.metaKey || event.ctrlKey || event.altKey;
  return event.code === 'Space' || /^F\d+$/.test(event.key) || (mod && /^[-+=_0]$/.test(event.key));
}

/** The keys while aiming; returns whether the key was taken. */
export function aimKeyDown(event: KeyboardEvent): boolean {
  const aim = currentAim();
  if (aim === null || event.defaultPrevented || isComposingKey(event)) return false;
  if (['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'Fn'].includes(event.key)) return false;
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest('input, textarea, [contenteditable="true"]')) return false;
  const inBar = target?.closest('[data-wb-aim-bar]') != null;
  if ((inBar && (event.key === 'Tab' || event.key === 'Enter')) || passesThrough(event)) return false;
  const mod = event.metaKey || event.ctrlKey || event.altKey;
  if (event.key === 'Escape') {
    if (!event.repeat) cancelAim();
    return true;
  }
  const way: AimWalk | undefined = mod ? undefined : event.key === 'Tab' ? (event.shiftKey ? 'previous' : 'next') : event.key === 'Home' ? 'first' : event.key === 'End' ? 'last' : undefined;
  if (way !== undefined) {
    walk(aim, way);
    return true;
  }
  if (!mod && !aim.gather && event.key.startsWith('Arrow')) {
    arrowKey(aim, event);
    return true;
  }
  if (!mod && event.key === 'Enter') {
    if (!event.repeat) placeAim();
    return true;
  }
  const undoKey = (event.metaKey || event.ctrlKey) && /^[zy]$/i.test(event.key);
  const taken = aim.carry ? undoKey : !aim.gather && ((undoKey && aim.bend !== undefined) || !mod || event.key.startsWith('Arrow'));
  if (aim.carry && !taken) {
    moveCanceledByKey = true;
    setTimeout(() => (moveCanceledByKey = false));
  }
  cancelAim(!taken);
  return taken;
}

/* ------------------------------------------------------------------------ */
/* Pointer                                                                  */
/* ------------------------------------------------------------------------ */

/** The pointer moved over the board (no button held) while aiming. */
export function aimPointerMove(point: Point, pointerType: string, free: boolean, straight: boolean): void {
  const aim = currentAim();
  if (aim === null) return;
  const context = hitContext();
  if (aim.gather) {
    const over = pressTargetAt(context, point, pointerType, true)?.id;
    if (over !== aim.gather.on) useAim.getState().set({ ...aim, pointer: point, gather: over === undefined ? {} : { on: over } });
    return;
  }
  if (aim.bend) return bendTo(aim, aim.bend, point);
  if (aim.carry) {
    const { by: _by, ...carry } = aim.carry;
    carryTo({ ...aim, pointer: point }, { ...carry }, point, { free, straight });
    return;
  }
  const drop = arrowEndAt(context, point, pointerType, fixedEnd(aim));
  useAim.getState().set({ ...aim, pointer: point, drop: typeof drop.end === 'string' && !aimTakes(aim, drop.end) ? { end: [point.x, point.y] } : drop });
}

/** A click on the board while aiming: places there (by the item clicked, for a carried selection). */
export function aimClick(point: Point, pointerType: string, free: boolean, straight: boolean): void {
  const aim = currentAim();
  if (aim === null) return;
  const context = hitContext();
  const hit = pressTargetAt(context, point, pointerType, true)?.id;
  if (aim.gather) return toggleGathered(aim, hit, true);
  if (aim.carry) {
    if (hit !== undefined && aimTakes(aim, hit)) {
      aimAt(hit);
      const now = currentAim();
      if (now?.carry) placeCarry(now, now.carry);
      return;
    }
    return placeCarry(aim, aim.carry, { point, free, straight });
  }
  if (aim.bend) {
    bendTo(aim, aim.bend, point);
    const now = currentAim();
    if (now?.bend) placeBend(now, now.bend, false);
    return;
  }
  const drop = arrowEndAt(context, point, pointerType, fixedEnd(aim));
  placeDrop(aim, typeof drop.end === 'string' && !aimTakes(aim, drop.end) ? undefined : drop, false);
}

/* ------------------------------------------------------------------------ */
/* Upkeep                                                                   */
/* ------------------------------------------------------------------------ */

/** Whether the aim can go on: nothing is being typed, the tool is the same, and (unless selecting) its item is still there, selected and unlocked. */
function stillAiming(aim: AimState): boolean {
  if (useSelection.getState().editing !== null || useTool.getState().tool !== aim.tool) return false;
  if (aim.gather) return true;
  const origin = elementOf(aim.origin);
  if (!canEditBoard() || origin === undefined || !useSelection.getState().ids.includes(aim.origin)) return false;
  return !((aim.end !== undefined || aim.carry !== undefined || aim.bend !== undefined) && isElementLocked(origin));
}

/** Keeps the preview in step with the aim and ends an aim that can no longer go on. Returns a function that stops it. */
export function installAim(): () => void {
  const check = (): void => {
    const aim = currentAim();
    if (aim !== null && !stillAiming(aim)) cancelAim();
  };
  const stops = [
    useAim.subscribe((state) => showDrop(state.aim)),
    useSelection.subscribe(check),
    useTool.subscribe(check),
    useBoard.subscribe((state, previous) => {
      if (state.page !== previous.page && currentAim() !== null) cancelAim();
      else check();
    }),
  ];
  const onKey = (event: KeyboardEvent): void => {
    if (!aimKeyDown(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  window.addEventListener('keydown', onKey, true);
  return () => {
    window.removeEventListener('keydown', onKey, true);
    for (const stop of stops) stop();
  };
}

/** A press on the board while aiming: a click places, a drag pans the view. */
export function aimPress(sample: PointerSample): Gesture | null {
  if (currentAim() === null) return null;
  let pan: Gesture | undefined;
  return {
    move(next) {
      if (pan === undefined && pastThreshold(sample.screen, next.screen, next.event)) pan = panGesture(sample);
      pan?.move?.(next);
    },
    up(end) {
      if (pan !== undefined) return pan.up?.(end);
      aimClick(end.board, end.event.pointerType, hasModifier(end.event), end.event.shiftKey);
    },
    cancel() {
      pan?.cancel?.();
    },
  };
}

/** Aims with the pointer moving over `surface` (no button held). Returns a function that stops it. */
export function installAimPointer(surface: HTMLElement): () => void {
  const onMove = (event: PointerEvent): void => {
    if (currentAim() === null || event.buttons !== 0) return;
    if (event.target instanceof Element && event.target.closest('[data-wb-chrome]')) return;
    aimPointerMove(sampleOf(event, surface).board, event.pointerType, hasModifier(event), event.shiftKey);
  };
  surface.addEventListener('pointermove', onMove, { passive: true });
  return () => surface.removeEventListener('pointermove', onMove);
}
