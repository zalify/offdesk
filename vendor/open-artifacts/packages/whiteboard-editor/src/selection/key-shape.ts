/**
 * Changing the selection's shape from the keyboard: ⌘/Ctrl with the arrow
 * keys resizes it from its right and bottom edges (one unit a press, ten with
 * Shift; a table grows by at least a unit per column or row), ⌥/Alt with
 * the arrow keys moves a leg of a lone elbow arrow across (ten units, one with
 * Shift), trying the next leg that can move when one cannot, and ⌥/Alt with
 * Up or Down curves a lone straight or curved arrow.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import {
  MAX_ARROW_BOW,
  MAX_ELEMENT_SIZE,
  applyResizeDrag,
  arrowBow,
  arrowEndClearances,
  arrowEndIds,
  arrowGeometry,
  bendsForDraggedSegment,
  canMoveRouteSegment,
  carriedArrowEnds,
  elementLayoutBox,
  layoutBoxResolver,
  resizeRectFromEdges,
  resizeRectKeepingAspect,
  resizeRotatedRect,
  rotatePointAround,
  setArrowBends,
  setArrowBow,
  tableColumnIds,
  tableRowIds,
  withoutLockedIds,
  type ArrowElement,
  type BoardElement,
  type Box,
  type ElementId,
  type ResizeDrag,
  type ResizeEdges,
  type RoutePoint,
  detouredArrow,
} from '@openartifactsai/whiteboard-core';
import { ARROW_ROUTE_MOVED_MESSAGE, LOCKED_MESSAGE, announce, refuse } from '../services/announce.ts';
import { arrowShapeLabel, boardElements, editContent, ensureEditable, selectedIds } from '../services/actions.ts';
import { curvedBowMessage, keyedBow } from '../lib/arrow-bow.ts';
import { useBoard } from '../state/board.ts';
import { useSelection } from '../state/selection.ts';
import { currentMeasures } from '../state/measures.ts';
import { RESIZE_FITTING, resizeHandlesFor, selectionFrame } from './transform.ts';

/** Said when a resize key leaves the selection as it was. */
export const SIZE_UNCHANGED_MESSAGE = uiText('Size unchanged');

/** Said when no leg of the arrow can move further the way asked. */
export const ARROW_CANT_BEND_MESSAGE = uiText('The arrow can\u2019t bend further that way');

/** Said after a resize key: the selection's new size. */
export function resizedMessage(w: number, h: number): string {
  return uiFormat`Resized to ${Math.round(w).toLocaleString()} by ${Math.round(h).toLocaleString()}`;
}

interface ArrowKey {
  key: string;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
}

const ARROW_WAYS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** The width and height change a ⌘/Ctrl arrow key asks for (Shift: ten), or `undefined`. */
export function resizeKeyStep(event: ArrowKey): { dw: number; dh: number } | undefined {
  const way = ARROW_WAYS[event.key];
  if (way === undefined || event.altKey || !(event.metaKey || event.ctrlKey)) return undefined;
  const step = event.shiftKey ? 10 : 1;
  return { dw: way[0] * step, dh: way[1] * step };
}

/** The way an ⌥/Alt arrow key moves an arrow's leg, or `undefined`. */
export function routeKeyWay(event: ArrowKey): readonly [number, number] | undefined {
  if (!event.altKey || event.metaKey || event.ctrlKey) return undefined;
  return ARROW_WAYS[event.key];
}

/** The edges a key resize drags, or `undefined` when these handles cannot take it. */
function keyEdges(handles: readonly string[], dw: number, dh: number): { edge: ResizeEdges; keepAspect: boolean } | undefined {
  if (handles.length === 0) return undefined;
  // Pictures, stickers and drawings scale from their corner.
  if (!handles.includes('e') && !handles.includes('s')) return { edge: { x: 'right', y: 'bottom' }, keepAspect: true };
  const x = dw !== 0 ? 'right' : null;
  const y = dh !== 0 && handles.includes('s') ? 'bottom' : null;
  return x === null && y === null ? undefined : { edge: { x, y }, keepAspect: false };
}

/** A table alone grows by at least a unit per column (and per row), so each of them changes. */
function tableFloor(selected: readonly BoardElement[], dw: number, dh: number): { x: number; y: number } {
  const table = selected.length === 1 && selected[0]?.type === 'table' ? selected[0] : undefined;
  if (table === undefined) return { x: dw, y: dh };
  const atLeast = (step: number, units: number): number => (step === 0 ? 0 : step < 0 ? Math.min(step, -units) : Math.max(step, units));
  return { x: atLeast(dw, tableColumnIds(table).length), y: atLeast(dh, tableRowIds(table).length) };
}

/** The selection's resized elements, or `undefined` when the keys change nothing. */
function resizedByKeys(dw: number, dh: number): { elements: BoardElement[]; box: Box } | undefined {
  const before = useBoard.getState().board.content;
  const measures = currentMeasures();
  const ids = withoutLockedIds(before.elements, selectedIds());
  const selected = before.elements.filter((element) => ids.has(element.id) && element.type !== 'arrow');
  const frame = selectionFrame(selected, measures);
  const edges = keyEdges(resizeHandlesFor(selected), dw, dh);
  if (!frame || !edges || selected.length === 0) return undefined;
  const members = new Map<ElementId, Box>();
  for (const element of selected) {
    const box = elementLayoutBox(element, measures);
    if (box) members.set(element.id, box);
  }
  const start = frame.box;
  const drag: ResizeDrag = { before, members, start, edge: edges.edge, freeEnds: carriedArrowEnds(before.elements, new Set(members.keys()), []) };
  const { x: dx, y: dy } = rotatePointAround(tableFloor(selected, dw, dh), { x: 0, y: 0 }, frame.turn);
  const min = { w: Math.min(40, start.w), h: Math.min(40, start.h) };
  const max = { w: MAX_ELEMENT_SIZE, h: MAX_ELEMENT_SIZE };
  const box =
    frame.turn !== 0
      ? resizeRotatedRect(start, frame.turn, edges.edge, dx, dy, min, max, edges.keepAspect)
      : edges.keepAspect
        ? resizeRectKeepingAspect(start, edges.edge, dx, dy, min, max)
        : resizeRectFromEdges(start, edges.edge, dx, dy, min, max);
  if (Math.abs(box.w - start.w) < 0.01 && Math.abs(box.h - start.h) < 0.01) return undefined;
  const elements = applyResizeDrag(before.elements, drag, box, RESIZE_FITTING);
  if (elements.every((element, index) => element === before.elements[index])) return undefined;
  return { elements, box };
}

/** Whether the selection's height can be set (a text's height follows its words). */
export function resizesTall(): boolean {
  return (resizedByKeys(0, 10) ?? resizedByKeys(0, -10)) !== undefined;
}

/** Whether the keys can resize the selection now (its resize hint is said). */
export function canResizeByKeys(): boolean {
  const elements = boardElements();
  const ids = withoutLockedIds(elements, selectedIds());
  return resizeHandlesFor(elements.filter((element) => ids.has(element.id) && element.type !== 'arrow')).length > 0;
}

/** Resizes the selection by `dw` × `dh` from its right and bottom edges, and says its new size. */
export function resizeSelectionByKeys(dw: number, dh: number, repeat = false): boolean {
  if (!ensureEditable()) return false;
  const ids = selectedIds();
  if (ids.size === 0 || useSelection.getState().cropping !== null) return false;
  // A held key says why only once.
  if (withoutLockedIds(boardElements(), ids).size === 0) return repeat ? false : refuse(LOCKED_MESSAGE);
  const resized = resizedByKeys(dw, dh);
  if (!resized || !editContent((content) => ({ ...content, elements: resized.elements }), { label: uiText('Resize') })) {
    announce(SIZE_UNCHANGED_MESSAGE);
    return false;
  }
  const after = selectionFrame(boardElements().filter((element) => ids.has(element.id) && element.type !== 'arrow'), currentMeasures());
  const box = after?.box ?? resized.box;
  announce(resizedMessage(box.w, box.h));
  return true;
}

/** The arrow and leg moved last, tried first next time while the route keeps its shape. */
let lastLeg: { id: ElementId; leg: number; of: number } | undefined;

/** The lone selected elbow arrow an ⌥/Alt arrow key bends, if any. */
export function keyBentArrow(key: string): { arrow: ArrowElement; route: readonly RoutePoint[] } | undefined {
  const ids = selectedIds();
  if (ids.size !== 1) return undefined;
  const [id] = ids;
  const found = id === undefined ? undefined : useBoard.getState().byId.get(id);
  // Left and Right turn an arrow with both ends free.
  if (found?.type !== 'arrow' || (arrowEndIds(found).length === 0 && (key === 'ArrowLeft' || key === 'ArrowRight'))) return undefined;
  // Bent from the line as shown, round what is in its way when it goes round.
  const arrow = detouredArrow(found, useBoard.getState().byId, currentMeasures());
  const route = arrowGeometry(arrow, useBoard.getState().byId, layoutBoxResolver(currentMeasures()))?.elbow;
  return route ? { arrow, route } : undefined;
}

/** The lone selected straight or curved arrow that ⌥/Alt with Up or Down curves, if any. */
export function keyBowedArrow(key: string): ArrowElement | undefined {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) return undefined;
  const ids = selectedIds();
  if (ids.size !== 1) return undefined;
  const [id] = ids;
  const arrow = id === undefined ? undefined : useBoard.getState().byId.get(id);
  if (arrow?.type !== 'arrow' || arrowBow(arrow) === undefined) return undefined;
  return !arrow.bow && (key === 'ArrowLeft' || key === 'ArrowRight') ? undefined : arrow;
}

/** Curves a straight or curved arrow one step (`up`: Up; `fine`: Shift, a smaller step) and says how it curves now. */
export function bowArrowByKeys(arrow: ArrowElement, up: boolean, fine: boolean, repeat = false, along = 0): boolean {
  if (!ensureEditable()) return false;
  if (withoutLockedIds(boardElements(), new Set([arrow.id])).size === 0) return repeat ? false : refuse(LOCKED_MESSAGE);
  const straight = arrowGeometry({ ...arrow, bow: 0 }, useBoard.getState().byId, layoutBoxResolver(currentMeasures()));
  if (straight === undefined) return false;
  const [from, to] = [{ x: straight.x1, y: straight.y1 }, { x: straight.x2, y: straight.y2 }];
  const bow = arrow.bow ?? 0;
  if (along && bow) {
    const next = (arrow.bowAt ?? 0.5) + along * (fine ? 0.01 : 0.05);
    const half = MAX_ARROW_BOW / 2;
    const at = Math.round(1000 * Math.max(0.5 - half, Math.min(0.5 + half, next))) / 1000;
    if (at !== (arrow.bowAt ?? 0.5))
      editContent((content) => ({ ...content, elements: content.elements.map((e) => e.id === arrow.id && e.type === 'arrow' ? setArrowBow(e, bow, at) : e) }), { label: uiText('Move arrow route') });
    announce(uiFormat`Curve at ${Math.round(at * 100)}%`);
    return true;
  }
  const next = keyedBow(bow, up, fine, from, to);
  const unchanged = next === bow && Math.abs(next) === MAX_ARROW_BOW;
  const curved = unchanged || editContent((content) => ({ ...content, elements: content.elements.map((element) => (element.id === arrow.id && element.type === 'arrow' ? setArrowBow(element, next, element.bowAt) : element)) }), { label: uiText('Move arrow route') });
  if (curved) announce(next === 0 ? arrowShapeLabel('straight') : curvedBowMessage(next, from, to));
  return curved;
}

/** Whether a lone elbow arrow has legs to move with ⌥/Alt and the arrow keys (its hint is said). */
export function hasKeyBentLegs(arrow: ArrowElement): boolean {
  const route = arrowGeometry(arrow, useBoard.getState().byId, layoutBoxResolver(currentMeasures()))?.elbow;
  return route !== undefined && route.length > 2 && arrowEndIds(arrow).length > 0;
}

/** Moves a leg of the arrow `way` (ten units, one with Shift), the leg nearest the middle that can go. */
export function moveArrowLegByKeys(bent: { arrow: ArrowElement; route: readonly RoutePoint[] }, way: readonly [number, number], fine: boolean, repeat = false): boolean {
  if (!ensureEditable()) return false;
  const { arrow, route } = bent;
  if (withoutLockedIds(boardElements(), new Set([arrow.id])).size === 0) return repeat ? false : refuse(LOCKED_MESSAGE);
  const board = useBoard.getState().byId;
  const layoutBox = layoutBoxResolver(currentMeasures());
  const attached: [boolean, boolean] = [typeof arrow.from === 'string', typeof arrow.to === 'string'];
  const clearances = arrowEndClearances(arrow, route, board, layoutBox);
  const across = way[0] === 0;
  const middle = (route.length - 2) / 2;
  const legs = route
    .slice(1)
    .flatMap((end, leg) => {
      const start = route[leg]!;
      const horizontal = Math.abs(end[0] - start[0]) >= Math.abs(end[1] - start[1]);
      return horizontal === across && canMoveRouteSegment(route, leg, attached, clearances) ? [leg] : [];
    })
    .sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle));
  const remembered = lastLeg?.id === arrow.id && lastLeg.of === route.length ? lastLeg.leg : undefined;
  const ordered = remembered !== undefined && legs.includes(remembered) ? [remembered, ...legs.filter((leg) => leg !== remembered)] : legs;
  const step = fine ? 1 : 10;
  const tries = fine ? 30 : 3;
  for (const leg of ordered) {
    const from = route[leg]!;
    for (let n = 1; n <= tries; n++) {
      const bends = bendsForDraggedSegment(arrow, route, leg, from[0] + way[0] * step * n, from[1] + way[1] * step * n, 0.5, board, layoutBox);
      if (bends === undefined || bends === 'same') continue;
      const moved = editContent((content) => ({ ...content, elements: content.elements.map((element) => (element.id === arrow.id && element.type === 'arrow' ? setArrowBends(withShownSides(element, arrow), bends ?? undefined) : element)) }), {
        label: uiText('Move arrow route'),
      });
      if (!moved) break;
      lastLeg = { id: arrow.id, leg, of: route.length };
      announce(ARROW_ROUTE_MOVED_MESSAGE);
      return true;
    }
  }
  announce(ARROW_CANT_BEND_MESSAGE);
  return false;
}

/** `stored` with the sides its line is shown leaving and entering by (a detour picks its own). */
function withShownSides(stored: ArrowElement, shown: ArrowElement): ArrowElement {
  return { ...stored, ...(shown.fromSide !== undefined ? { fromSide: shown.fromSide } : {}), ...(shown.toSide !== undefined ? { toSide: shown.toSide } : {}) };
}
