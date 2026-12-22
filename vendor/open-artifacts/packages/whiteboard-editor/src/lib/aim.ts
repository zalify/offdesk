/**
 * Aiming: doing from the item menu, with the keyboard or a single click,
 * what otherwise takes a drag. "Move…" carries the selection to a new place,
 * "Connect to…" draws an arrow to another item, "Move arrow start / end…"
 * re-attaches an arrow end, "Bend arrow…" moves a leg of an elbow arrow and
 * "Select more…" adds items to the selection one at a time. A bar at the top
 * names what is being chosen, with Cancel (Done when selecting).
 *
 * This module holds the words, which of these a selection offers, and the
 * pure steps: walking items with Tab, stepping an arrow end with the arrow
 * keys, and where a carried selection lands by an item.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import {
  ELEMENT_KIND_AFFORDANCES,
  arrowEndIds,
  boxesNearlyTouch,
  isCenteredInside,
  isFramedBoxElement,
  isRotatableElement,
  type ArrowEndChoice,
  type ArrowSide,
  type BoardElement,
  type Box,
  type ElementId,
} from '@openartifactsai/whiteboard-core';
import { hintKeyNames } from './item-hints.ts';

/** What the item menu offers to aim. */
export type AimCommand = 'move' | 'turn' | 'size-turn' | 'resize' | 'connect' | 'move-start' | 'move-end' | 'bend' | 'more';

/** The arrow end being moved. */
export type ArrowEndName = 'from' | 'to';

/** Where an arrow end is aimed: an item (and a side of it) or a point on the board. */
export type AimDrop = ArrowEndChoice;

/** How a carried selection sits by the item it was taken to. */
export type CarryHow = 'beside' | 'inside' | 'on';

/** The words of aiming that name the place key. */
function placeKeyWords(key: string) {
  return {
    how: uiFormat`Click an item, or use Tab and ${key}.`,
    howToPlace: uiFormat`Click a place, or use Tab, arrow keys, and ${key}.`,
    howToSpot: uiFormat`Click a place, or use arrow keys and ${key}.`,
    moving: uiFormat`Moving: arrow keys to move, Tab to go next to an item or into a section, ${key} to place, Escape to cancel.`,
    gathering: uiFormat`Selecting: Tab for the next item, ${key} to add or remove it, Escape when done.`,
  };
}

/** The words of aiming. */
export function aimWords(key: string = hintKeyNames().enter) {
  return {
    ...placeKeyWords(key),
    resize: uiText('Resize\u2026'),
    connect: uiText('Connect to\u2026'),
    moveStart: uiText('Move arrow start\u2026'),
    moveEnd: uiText('Move arrow end\u2026'),
    chooseStart: uiText('Choose where the arrow starts'),
    chooseEnd: uiText('Choose where the arrow ends'),
    cancel: uiText('Cancel'),
    canceled: uiText('Canceled'),
    moveCanceled: (then: string): string => uiFormat`Move canceled. ${then}`,
    free: uiText('On the board, not attached to an item'),
    move: uiText('Move\u2026'),
    choosePlace: uiText('Choose a new place'),
    reshape: uiText('Reshape arrow'),
    bend: uiText('Bend arrow\u2026'),
    chooseBend: uiText('Choose where the arrow bends'),
    tapToPlace: uiText('Tap a place.'),
    placed: uiText('Placed'),
    sizeAndTurn: uiText('Resize and rotate\u2026'),
    turn: uiText('Rotate\u2026'),
    more: uiText('Select more\u2026'),
    chooseMore: uiText('Select or deselect items'),
    done: uiText('Done'),
    withinPage: uiText('Within this page\u2026'),
  };
}

/** The menu label of an aiming command. */
export function aimCommandLabel(command: AimCommand): string {
  const words = aimWords();
  switch (command) {
    case 'connect':
      return words.connect;
    case 'move-start':
      return words.moveStart;
    case 'move-end':
      return words.moveEnd;
    case 'bend':
      return words.bend;
    case 'resize':
      return words.resize;
    case 'turn':
      return words.turn;
    case 'size-turn':
      return words.sizeAndTurn;
    case 'more':
      return words.more;
    default:
      return words.move;
  }
}

/** Said when a carried selection is placed by an item, or left or entered a section. */
export function placedByMessage(how: CarryHow | 'out', name: string): string {
  if (how === 'inside') return uiFormat`Placed in ${name}`;
  if (how === 'out') return uiFormat`Placed outside ${name}`;
  return how === 'on' ? uiFormat`Placed on ${name}` : uiFormat`Placed next to ${name}`;
}

/** Said as items are added to or taken out of the selection, and when selecting ends. */
export function gatheredMessage(how: 'added' | 'removed' | 'done', count: number): string {
  const lead = how === 'added' ? uiText('Added') : how === 'removed' ? uiText('Removed') : uiText('Done selecting');
  return (count === 1 ? uiFormat`${lead}, ${count.toLocaleString()} item selected` : uiFormat`${lead}, ${count.toLocaleString()} items selected`);
}

/** The name of an item's side. */
export function sideWords(side: ArrowSide): string {
  return uiFormat`${side[0]!.toUpperCase()}${side.slice(1)} side`;
}

/** Said once an arrow end was moved. */
export function endMovedMessage(end: ArrowEndName): string {
  return (end === 'from' ? uiFormat`Arrow start moved` : uiFormat`Arrow end moved`);
}

/** What to do while an arrow end is aimed. */
export function endAimWords(end: ArrowEndName, key: string = hintKeyNames().enter): string {
  return (end === 'from' ? uiFormat`Arrow start: Tab to pick an item, arrow keys to pick a side or move off it, ${key} to place, Escape to cancel.` : uiFormat`Arrow end: Tab to pick an item, arrow keys to pick a side or move off it, ${key} to place, Escape to cancel.`);
}

/** Said when an arrow key moved what is aimed, by the way it moved. */
export function movedWords(dx: number, dy: number): string {
  if (dx !== 0) return dx < 0 ? uiText('Moved left') : uiText('Moved right');
  return dy < 0 ? uiText('Moved up') : uiText('Moved down');
}

/** The hints said for the item the keyboard is on while aiming. */
export type AimHintKey = 'carried' | 'beside' | 'inside' | 'on' | 'spot' | 'gather';

/** The words of each aiming hint. */
export function aimHintTexts(key: string = hintKeyNames().enter): Readonly<Record<AimHintKey, string>> {
  const rest = uiText('arrow keys to move, Tab for the next item, Escape to cancel.');
  return {
    carried: uiFormat`Arrow keys to move, Tab to go next to an item or into a section, ${key} to place, Escape to cancel.`,
    beside: uiFormat`${key} to place next to this item, ${rest}`,
    inside: uiFormat`${key} to place in this section, ${rest}`,
    on: uiFormat`${key} to place on this item, ${rest}`,
    spot: uiFormat`Arrow keys to move, ${key} to place, Escape to cancel.`,
    gather: uiFormat`${key} to add or remove this item, Tab for the next item, Escape when done.`,
  };
}

/** The DOM id of an aiming hint's hidden text. */
export function aimHintId(key: AimHintKey): string {
  return `wb-aim-hint-${key}`;
}

/**
 * The aiming commands the item menu offers for `selected` (`bends` says
 * whether an arrow has a leg that can move). One arrow: its ends, its bend
 * and Select more. Anything else: resize and rotate as they apply, Connect
 * to for a single framed item, and Select more. Move comes first unless the
 * selection is only arrows attached at both ends (they follow their items).
 */
export function aimCommandsFor(selected: readonly BoardElement[], bends: (arrow: BoardElement) => boolean): AimCommand[] {
  const loose = (element: BoardElement): boolean => element.type !== 'arrow' || arrowEndIds(element).length < 2;
  const commands: AimCommand[] = selected.some(loose) ? ['move'] : [];
  const sole = selected.length === 1 ? selected[0] : undefined;
  if (sole?.type === 'arrow') {
    commands.push('move-start', 'move-end');
    if (bends(sole)) commands.push('bend');
  } else {
    const sized = selected.some((element) => ((element.type === 'link' && element.preview !== undefined) || ELEMENT_KIND_AFFORDANCES[element.type].resizes) && (sole !== undefined || element.type !== 'text'));
    const turned = selected.some(isRotatableElement) && selected.every((element) => element.type === 'arrow' || isRotatableElement(element));
    if (sized) commands.push(turned ? 'size-turn' : 'resize');
    else if (turned) commands.push('turn');
    if (sole !== undefined && isFramedBoxElement(sole)) commands.push('connect');
  }
  commands.push('more');
  return commands;
}

/** Which way Tab, Shift+Tab, Home and End walk. */
export type AimWalk = 'next' | 'previous' | 'first' | 'last';

/**
 * The item Tab (and friends) goes to from `from` in `order`, wrapping
 * around, among those `takes` accepts; `undefined` when there is none.
 */
export function nextAimTarget(order: readonly ElementId[], from: ElementId | undefined, walk: AimWalk, takes: (id: ElementId) => boolean): ElementId | undefined {
  const count = order.length;
  if (count === 0) return undefined;
  const step = walk === 'previous' || walk === 'last' ? -1 : 1;
  const here = walk === 'next' || walk === 'previous' ? order.indexOf(from ?? '') : -1;
  const start = here >= 0 ? here + step : step > 0 ? 0 : count - 1;
  for (let i = 0; i < count; i++) {
    const id = order[(((start + i * step) % count) + count) % count]!;
    if (takes(id)) return id;
  }
  return undefined;
}

const SIDE_OF_KEY: Readonly<Record<string, ArrowSide>> = { ArrowUp: 'top', ArrowRight: 'right', ArrowDown: 'bottom', ArrowLeft: 'left' };

/** The unit step each side points along. */
export function sideStep(side: ArrowSide): readonly [number, number] {
  if (side === 'top' || side === 'bottom') return [0, side === 'top' ? -1 : 1];
  return [side === 'left' ? -1 : 1, 0];
}

/** How far off an item an arrow end lands when an arrow key takes it off. */
export const OFF_ITEM_DISTANCE = 80;

/**
 * Where an arrow key takes an aimed arrow end (`origin` stands in when
 * nothing is aimed yet). On a point it moves one unit, ten with Shift. On an
 * item it first picks the side the key points at; pressed again toward that
 * side, it leaves the item for the board just past that side. Other keys
 * leave the drop as it is.
 */
export function steppedDrop(drop: AimDrop | undefined, key: string, shift: boolean, boundsOf: (id: ElementId) => Box | undefined, origin: ElementId): AimDrop | undefined {
  const side = SIDE_OF_KEY[key];
  if (side === undefined) return drop;
  const [sx, sy] = sideStep(side);
  const end = drop?.end ?? origin;
  if (typeof end !== 'string') {
    const unit = shift ? 10 : 1;
    return { end: [end[0] + sx * unit, end[1] + sy * unit] };
  }
  const current = drop !== undefined && 'side' in drop ? drop.side : undefined;
  if (drop !== undefined && current !== side) return { end, side };
  const box = boundsOf(end);
  if (box === undefined) return drop;
  const edgeX = box.x + (box.w * (1 + sx)) / 2;
  const edgeY = box.y + (box.h * (1 + sy)) / 2;
  return { end: [edgeX + sx * OFF_ITEM_DISTANCE, edgeY + sy * OFF_ITEM_DISTANCE] };
}

/** Room kept between a placed selection and what is around it. */
export const PLACE_GAP = 24;

/** How many rows a section is tried in, at most, when filling it from the top. */
const ROWS_TRIED = 100;

/** Whether a selection of `moving`'s size fits in `section` with room on every side. */
export function fitsInside(section: Box, moving: Box): boolean {
  return section.w >= moving.w + 2 * PLACE_GAP && section.h >= moving.h + 2 * PLACE_GAP;
}

/** A box on the board, and whether it is a section. */
export interface PlacedBox extends Box {
  section?: boolean;
}

/** A sticker sits on its host's top right, or centred along an axis where it is bigger than the host. */
function placeOn(host: Box, moving: Box): { x: number; y: number } {
  return {
    x: moving.w <= host.w ? host.x + host.w - moving.w : host.x + (host.w - moving.w) / 2,
    y: moving.h <= host.h ? host.y : host.y + (host.h - moving.h) / 2,
  };
}

/** The first free spot in `section`, row by row from its top left; its middle when it is full. */
function placeInside(section: Box, moving: Box, around: readonly PlacedBox[]): { x: number; y: number } {
  const neighbours = around.filter((box) => (box.section === true ? isCenteredInside(box, section) : boxesNearlyTouch(box, section)));
  const rowStep = Math.max(PLACE_GAP, section.h / ROWS_TRIED);
  const right = section.x + section.w - PLACE_GAP;
  const bottom = section.y + section.h - PLACE_GAP;
  for (let y = section.y + PLACE_GAP; y + moving.h <= bottom; y += rowStep) {
    let x = section.x + PLACE_GAP;
    while (x + moving.w <= right) {
      const spot = { x, y, w: moving.w, h: moving.h };
      const blocker = neighbours.find((box) => boxesNearlyTouch(spot, box));
      if (blocker === undefined) return { x, y };
      x = blocker.x + blocker.w + PLACE_GAP;
    }
  }
  return { x: section.x + (section.w - moving.w) / 2, y: section.y + (section.h - moving.h) / 2 };
}

/**
 * Next to `host`: to its right, below, to its left or above, the first of
 * those that comes near nothing else; among the free ones, one that stays in
 * the sections `host` sits in.
 */
function placeBeside(host: Box, moving: Box, around: readonly PlacedBox[]): { x: number; y: number } {
  const holdsHost = (box: PlacedBox): boolean => box.section === true && isCenteredInside(host, box);
  const homes = around.filter(holdsHost);
  const others = around.filter((box) => !holdsHost(box));
  const candidates = [
    { x: host.x + host.w + PLACE_GAP, y: host.y },
    { x: host.x, y: host.y + host.h + PLACE_GAP },
    { x: host.x - moving.w - PLACE_GAP, y: host.y },
    { x: host.x, y: host.y - moving.h - PLACE_GAP },
  ];
  const free = candidates.filter((at) => !others.some((box) => boxesNearlyTouch({ ...at, w: moving.w, h: moving.h }, box)));
  const atHome = (at: { x: number; y: number }): boolean =>
    homes.every((home) => at.x >= home.x && at.y >= home.y && at.x + moving.w <= home.x + home.w && at.y + moving.h <= home.y + home.h);
  return free.find(atHome) ?? free[0] ?? candidates[0]!;
}

/** Where a carried selection of `moving`'s size lands by `host`, sitting `how`, given the boxes `around` it. */
export function placeBy(host: Box, how: CarryHow, moving: Box, around: readonly PlacedBox[]): { x: number; y: number } {
  if (how === 'on') return placeOn(host, moving);
  return how === 'inside' ? placeInside(host, moving, around) : placeBeside(host, moving, around);
}

/**
 * Where a carried selection is held: the middle of the part of `box` that is
 * in `view`, per axis (the box's own middle on an axis where none of it is).
 * Returned as an offset from the box's top left.
 */
export function grabOffset(box: Box, view: Box): { x: number; y: number } {
  const along = (start: number, size: number, viewStart: number, viewSize: number): number => {
    const from = Math.max(start, viewStart);
    const to = Math.min(start + size, viewStart + viewSize);
    return from <= to ? (from + to) / 2 - start : size / 2;
  };
  return { x: along(box.x, box.w, view.x, view.w), y: along(box.y, box.h, view.y, view.h) };
}

/** The smallest step, up to 1024, that `changes` accepts: doubling until one does, then halving back. */
export function smallestStep(changes: (step: number) => boolean): number | undefined {
  let high = 1;
  while (high <= 1024 && !changes(high)) high *= 2;
  if (high > 1024) return undefined;
  let low = high / 2;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (changes(middle)) high = middle;
    else low = middle;
  }
  return high;
}
