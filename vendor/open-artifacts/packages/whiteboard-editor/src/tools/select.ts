/**
 * The Select tool's press: pick what is under the pointer (or the section
 * around an empty spot), move it (snapping to neighbours, carrying stickers
 * on moving hosts and free arrow ends; ⌥ drags a copy, ⌘ moves freely),
 * rubber-band select on empty board (Shift toggles; ⌘ asks the agent about
 * the area), and double-tap: into a group, into an item's words, into an
 * image's crop, open a link, or new text on empty board. A click on a link
 * opens it (see `services/link-card.ts`).
 *
 * A stylus on a touch screen draws a lasso over empty board (see
 * `tools/lasso.ts`); a finger or such a stylus held still on empty board
 * shows a ring, then opens the board menu on release or draws a rubber
 * band when it moves. After a finger or stylus picks with either, taps
 * gather (add to or take from the selection).
 *
 * Moves write the board on every frame under one coalesced undo step.
 */

import { uiText } from '../i18n/locale.ts';
import {
  applyMoveDrag,
  carriedArrowEnds,
  collectMovingSet,
  elementBounds,
  expandSelectionToGroups,
  groupSelectionFor,
  hitSlop,
  isElementLocked,
  marqueeSelection,
  outermostGroupOf,
  showsTextPlaceholder,
  snapRectToGuidesStraight,
  straightDragAxis,
  tableColumnIds,
  tableRowIds,
  topLevelSelectedIds,
  unionBounds,
  withoutLockedIds,
  withoutLockedIdsUnlessAll,
  type ArrowElement,
  type BoardElement,
  type Box,
  type CarriedArrowEnds,
  type ElementId,
} from '@openartifactsai/whiteboard-core';
import type { Point, Rect } from '../lib/camera.ts';
import { LOCKED_MESSAGE, announce, duplicatedMessage, movedMessage, refuse, selectionCountMessage } from '../services/announce.ts';
import { boardElements, canEditBoard, duplicateIds, editContent, selectedIds } from '../services/actions.ts';
import { boardLinkNode, cancelPendingLinkOpen, clickBoardLink, openLink } from '../services/link-card.ts';
import { enterLayerAt, pressWhilePicked } from '../services/drawing-layers.ts';
import { layerDragGesture } from '../services/layer-place.ts';
import { enterScreenPartAt, pressWhilePartPicked } from '../services/screen-parts.ts';
import { useAsk } from '../state/ask.ts';
import { currentMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';
import { useTool } from '../state/tool.ts';
import { useInteraction } from '../selection/store.ts';
import { setLiftedElements, setRisingElements } from '../elements/view-state.ts';
import { cropAvailable, MISSING_CROP_IMAGE } from '../selection/crop-guard.ts';
import { videoClickedRecently } from '../elements/video-playback.ts';
import { inOrder, notesThatRise, withNotesRisen, type RisingNotes } from '../lib/rising-notes.ts';
import { ARROW_LIFT_DISTANCE_PX, arrowLiftOnPress, liftedArrowAt, type LiftDrag } from './arrow-lift.ts';
import { scrollAtEdges } from './edge-scroll.ts';
import { gestureKey, pastThreshold, type Gesture, type PointerSample } from './gesture.ts';
import { panGesture } from './hand.ts';
import { containerAtPoint, hitContext, hitElementAt, pressTargetAt, secondPressPick, type HitContext } from './hit.ts';
import { LASSO, isGathering, lassoPick, setGathering } from './lasso.ts';
import { PEN_DOUBLE_TAP, isTouchScreenPen, pressKind } from './pen-input.ts';
import { penPressWhileTyping } from './pen-text.ts';
import { DOUBLE_TAP, MARQUEE_START_SLOP_PX, boardSnaps, createTextAt, placeElement } from './place.ts';
import { gridSnapNear, guideLines, snapCandidatesNear, snapDistanceFor, stillBoxes, type SnapBox } from './snap.ts';
import { TOUCH_LONG_PRESS_MS, isQuickTap, movedPastTouchSlop, reduceTouchPress, type TouchPress } from './touch.ts';

/* ------------------------------------------------------------------------ */
/* Shared bits                                                              */
/* ------------------------------------------------------------------------ */

/** True when the event asks for the platform's primary modifier (⌘ on Apple platforms, Ctrl elsewhere). */
export function hasModifier(event: Pick<PointerEvent, 'metaKey' | 'ctrlKey'>): boolean {
  return event.metaKey || event.ctrlKey;
}

/** True when a DOM node takes typing (the press belongs to the text, not to the board). */
export function isTypingTarget(node: Element | null): boolean {
  return node?.closest('[contenteditable="true"],[contenteditable=""],input,textarea,select') != null;
}

/** Ends in-place typing elsewhere: blurs the editor so it commits, then clears the editing state. */
export function stopTyping(): void {
  if (useSelection.getState().editing === null) return;
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  if (active instanceof HTMLElement && isTypingTarget(active)) active.blur();
  useSelection.getState().edit(null);
}

/** The table cell under a DOM node, if the table view marks its cells with `data-wb-row` and `data-wb-col`. */
export function tableCellAt(node: Element | null): { row: string; col: string } | undefined {
  const cell = node?.closest<HTMLElement>('[data-wb-row][data-wb-col]');
  const row = cell?.dataset.wbRow;
  const col = cell?.dataset.wbCol;
  return row !== undefined && col !== undefined ? { row, col } : undefined;
}

/* ------------------------------------------------------------------------ */
/* Double tap                                                               */
/* ------------------------------------------------------------------------ */

/** The last completed tap, for double-tap detection. */
let lastTap: { at: number; screen: Point; id: ElementId | null } | null = null;

/** Remembers a completed tap (a press released without dragging). */
function rememberTap(sample: PointerSample, id: ElementId | null): void {
  lastTap = { at: sample.event.timeStamp, screen: sample.screen, id };
}

/** True when this press completes a double tap on the same target. */
function isSecondTap(sample: PointerSample, id: ElementId | null): boolean {
  const tap = lastTap;
  if (!tap || tap.id !== id) return false;
  const pen = sample.event.pointerType === 'pen';
  const slop = pen ? PEN_DOUBLE_TAP.px : sample.event.pointerType === 'touch' ? DOUBLE_TAP.px * 3 : DOUBLE_TAP.px;
  const ms = pen ? PEN_DOUBLE_TAP.ms : DOUBLE_TAP.ms;
  return sample.event.timeStamp - tap.at <= ms && Math.hypot(sample.screen.x - tap.screen.x, sample.screen.y - tap.screen.y) <= slop;
}

/** When a finger's tap last cleared a selection (a double tap right after makes no text). */
let touchClearedAt = Number.NEGATIVE_INFINITY;
/** How long after a finger clears the selection a double tap makes no text, ms. */
const NO_TEXT_AFTER_TOUCH_CLEAR_MS = 700;

/**
 * A press on an arrow's middle handle let go without dragging: a tap like one on the arrow itself. A second one in
 * time, with no modifier key held, starts typing the arrow's label.
 */
export function tapArrowHandle(sample: PointerSample, arrowId: ElementId): void {
  const event = sample.event;
  const bare = !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey;
  if (bare && isSecondTap(sample, arrowId)) {
    lastTap = null;
    useSelection.getState().edit({ kind: 'arrow-label', id: arrowId });
    return;
  }
  if (bare) rememberTap(sample, arrowId);
  else lastTap = null;
}

/** Forgets the last tap (another tool ran in between). */
export function forgetTap(): void {
  lastTap = null;
}

/** Items a double tap types into (a locked one says so instead). */
const TYPED_INTO: ReadonlySet<BoardElement['type']> = new Set(['note', 'shape', 'text', 'container', 'html', 'arrow', 'table']);

/**
 * What a double tap on an element does: enter its group, start typing into
 * it (a table cell, an arrow label), crop an image, or open a link.
 * A drawing with layers picks the layer at `at` instead of cropping.
 * Returns `true` when it did something.
 */
export function openElement(element: BoardElement, node: Element | null, at?: { point: Point; pointerType: string; client?: { x: number; y: number } }): boolean {
  const elements = boardElements();
  const selection = selectedIds();
  if (outermostGroupOf(elements, element.id) !== undefined) {
    // Entering a group: the tap picks the next group down (or the item itself).
    const inner = groupSelectionFor(elements, element.id, selection);
    if (inner.size !== selection.size || [...inner].some((id) => !selection.has(id))) {
      useSelection.getState().select([...inner]);
      return true;
    }
  }
  if (element.type === 'link') {
    if (typeof window !== 'undefined') openLink(element.href);
    return true;
  }
  if (!canEditBoard()) return false;
  if (isElementLocked(element)) {
    if (!TYPED_INTO.has(element.type)) return false;
    refuse(LOCKED_MESSAGE);
    return true;
  }
  switch (element.type) {
    case 'note':
    case 'shape':
    case 'text':
    case 'container':
    case 'html':
      useSelection.getState().edit({ kind: 'element', id: element.id, ...(at?.pointerType === 'mouse' && at.client !== undefined ? { caretAt: at.client } : {}) });
      return true;
    case 'arrow':
      useSelection.getState().edit({ kind: 'arrow-label', id: element.id });
      return true;
    case 'table': {
      const cell = tableCellAt(node);
      const row = cell?.row ?? tableRowIds(element)[0];
      const col = cell?.col ?? tableColumnIds(element)[0];
      if (row === undefined || col === undefined) return false;
      useSelection.getState().edit({ kind: 'cell', id: element.id, row, col });
      return true;
    }
    case 'image':
      if (at !== undefined && enterLayerAt(element, at.point, at.pointerType)) return true;
      if (at !== undefined && enterScreenPartAt(element, at.point, at.pointerType)) return true;
      // A double click on a video that just started or paused it does not crop it; a screen sketch has no crop.
      if (element.video !== undefined && videoClickedRecently()) return false;
      if (element.sketch !== undefined) return false;
      if (!cropAvailable(element.id)) {
        refuse(MISSING_CROP_IMAGE);
        return false;
      }
      useSelection.getState().select([element.id]);
      useSelection.getState().setCropping(element.id);
      return true;
    default:
      return false;
  }
}

/**
 * Whether a click released on `element`, now the only selection, starts
 * typing into it: a text showing only its placeholder does.
 */
export function clickStartsTyping(element: BoardElement): boolean {
  const { ids } = useSelection.getState();
  return showsTextPlaceholder(element) && !isElementLocked(element) && canEditBoard() && ids.length === 1 && ids[0] === element.id;
}

/* ------------------------------------------------------------------------ */
/* Marquee                                                                  */
/* ------------------------------------------------------------------------ */

/** The rectangle between two board points. */
export function rectBetween(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}

/**
 * The selection a marquee gives: what it touches (grown to whole groups),
 * toggled against `base` with Shift, without locked items unless only
 * locked items are touched.
 */
export function marqueePick(context: HitContext, rect: Rect, base: ReadonlySet<ElementId>, toggle: boolean, editable: boolean): ReadonlySet<ElementId> {
  const candidates = editable ? context.elements.filter((element) => !isElementLocked(element)) : context.elements;
  const hits = expandSelectionToGroups(context.elements, new Set(marqueeSelection(candidates, rect, context.measures, context.byId, context.zoom)), base);
  const picked = new Set<ElementId>([...[...base].filter((id) => !hits.has(id) && context.byId.has(id)), ...[...hits].filter((id) => !toggle || !base.has(id))]);
  return editable ? withoutLockedIdsUnlessAll(context.elements, picked) : picked;
}

function sameSet(a: ReadonlySet<ElementId>, b: readonly ElementId[]): boolean {
  return a.size === b.length && b.every((id) => a.has(id));
}

/** The rubber band over empty board. */
function marqueeGesture(sample: PointerSample, base: ReadonlySet<ElementId>, toggle: boolean, asks: boolean): Gesture {
  const was = useSelection.getState().ids;
  const start = sample.board;
  const startScreen = sample.screen;
  let armed = false;
  let rect: Rect | null = null;
  const editable = canEditBoard();
  return {
    cursor: 'crosshair',
    move(next) {
      if (!armed && Math.hypot(next.screen.x - startScreen.x, next.screen.y - startScreen.y) < MARQUEE_START_SLOP_PX) return;
      armed = true;
      scrollAtEdges();
      rect = rectBetween(start, next.board);
      useSelection.getState().setMarquee(rect);
      const picked = marqueePick(hitContext(), rect, base, toggle, editable);
      if (!sameSet(picked, useSelection.getState().ids)) useSelection.getState().select([...picked]);
    },
    up(end) {
      useSelection.getState().setMarquee(null);
      if (!armed) {
        if (!toggle) useSelection.getState().clear();
        rememberTap(end, null);
        return;
      }
      if (asks && rect && !end.event.altKey) useAsk.getState().show({ kind: 'area', rect });
      if (end.event.pointerType !== 'mouse') setGathering(useSelection.getState().ids.length > 0);
    },
    cancel() {
      useSelection.getState().setMarquee(null);
      useSelection.getState().select(was);
    },
  };
}

/**
 * Holding still on empty board: after {@link TOUCH_LONG_PRESS_MS} a ring
 * shows under the press; lifting then opens the board menu (`ui/ContextMenu`),
 * moving draws a rubber band. `armed` tells whether the hold happened.
 */
function emptyHold(sample: PointerSample): { armed(): boolean; marquee(): Gesture; stop(): void } {
  let armed = false;
  const timer = setTimeout(() => {
    armed = true;
    useInteraction.getState().setHoldRing(sample.board);
  }, TOUCH_LONG_PRESS_MS);
  const stop = (): void => {
    clearTimeout(timer);
    useInteraction.getState().setHoldRing(null);
  };
  return {
    armed: () => armed,
    marquee() {
      stop();
      return marqueeGesture(sample, new Set(), false, false);
    },
    stop,
  };
}

/** A stylus's lasso (see `tools/lasso.ts`); `hit` is what the stylus pressed, if anything. */
function lassoGesture(sample: PointerSample, hit: BoardElement | undefined): Gesture {
  const hold = emptyHold(sample);
  const points: Point[] = [sample.board];
  let last = sample.screen;
  let travel = 0;
  let then: Gesture | null = null;
  const stop = (): void => {
    hold.stop();
    useInteraction.getState().setLasso(null);
  };
  return {
    cursor: 'crosshair',
    move(next) {
      if (then) return then.move?.(next);
      if (hold.armed()) {
        if (!movedPastTouchSlop(sample.screen, next.screen)) return;
        stop();
        then = hold.marquee();
        return then.move?.(next);
      }
      const step = Math.hypot(next.screen.x - last.x, next.screen.y - last.y);
      if (step < LASSO.stepPx) return;
      if (movedPastTouchSlop(sample.screen, next.screen)) hold.stop();
      travel += step;
      last = next.screen;
      points.push(next.board);
      useInteraction.getState().setLasso([...points]);
    },
    up(end) {
      if (then) return then.up?.(end);
      const held = hold.armed();
      stop();
      // A hold lifted in place: the board menu opens (ui/ContextMenu).
      if (held) return;
      if (travel >= LASSO.loopPx) {
        const context = hitContext();
        const picked = lassoPick(context.elements, points, sample.board, context.measures, context.byId);
        useSelection.getState().select([...picked]);
        announce(selectionCountMessage(picked.size));
        setGathering(picked.size > 0);
        return;
      }
      if (hit) useSelection.getState().select([...expandSelectionToGroups(boardElements(), new Set([hit.id]), selectedIds())]);
      else {
        useSelection.getState().clear();
        setGathering(false);
      }
      rememberTap(end, hit?.id ?? null);
    },
    cancel() {
      stop();
      then?.cancel?.();
    },
  };
}

/* ------------------------------------------------------------------------ */
/* Move                                                                     */
/* ------------------------------------------------------------------------ */

/** A move in progress. */
export interface MoveState {
  /** The element the press was on. */
  hit: ElementId;
  /** Coalescing key of the move's undo step. */
  key: string;
  /** Undo label (`Move`, or `Duplicate` for an ⌥-drag). */
  label: string;
  /** Board point the drag started at. */
  start: Point;
  /** Everything that moves (arrows with carried ends included). */
  ids: Set<ElementId>;
  /** Stickers riding on moving hosts. */
  riders: Set<ElementId>;
  /** Where each moving element (not arrows) started. */
  origins: Map<ElementId, Point>;
  /** Free arrow ends that move along. */
  freeEnds: CarriedArrowEnds;
  /** Boxes of the moving items at the start (riders and arrows left out), for snapping. */
  startBoxes: Box[];
  /** The same without drawings and stickers: what snaps to the grid while the board snaps for everyone. */
  gridBoxes: Box[];
  /** True when a note is among the moving items (it lines up with the grid, not with guides). */
  movesNote: boolean;
  /** Boxes of the items staying put. */
  still: SnapBox[];
  /** How many top-level items were copied (an ⌥-drag), for the announcement. */
  copies: number;
  /** Notes that rise over what they are dragged onto, with the board's order at the start to put back on cancel (not for an ⌥-drag). */
  rising?: { notes: RisingNotes; order: readonly ElementId[] };
}

/**
 * Starts a move of the item under the press: its group, or the selection
 * when it is part of it (Shift adds it to the selection; ⌥ copies first).
 * Returns `undefined` when nothing can move (locked, or a refused copy).
 */
export function startMove(hit: ElementId, start: Point, options: { additive: boolean; duplicate: boolean }): MoveState | undefined {
  let elements = boardElements();
  const measures = currentMeasures();
  const selection = selectedIds();
  const group = expandSelectionToGroups(elements, new Set([hit]), selection);
  let ids: ReadonlySet<ElementId> = options.additive ? new Set([...selection, ...group]) : selection.has(hit) ? selection : group;
  const hitElement = elements.find((element) => element.id === hit);
  if (!options.duplicate) ids = isElementLocked(hitElement) ? new Set() : withoutLockedIds(elements, ids);
  if (ids.size === 0) return undefined;
  useSelection.getState().select([...ids]);
  const key = gestureKey(options.duplicate ? 'duplicate' : 'move', hit);
  let copyIds: Set<ElementId> | undefined;
  let copies = 0;
  if (options.duplicate) {
    const made = duplicateIds(ids, 0, uiText('Duplicate'), key);
    if (made === undefined) return undefined;
    copyIds = new Set(made);
    elements = boardElements();
    ids = topLevelSelectedIds(elements, copyIds, measures);
    copies = ids.size;
    useSelection.getState().select([...ids]);
  }
  const moving = collectMovingSet(elements, ids, measures, copyIds ? { among: (id) => copyIds.has(id) } : {});
  const origins = new Map<ElementId, Point>();
  const startBoxes: Box[] = [];
  const gridBoxes: Box[] = [];
  for (const element of elements) {
    if (!moving.ids.has(element.id) || element.type === 'arrow') continue;
    origins.set(element.id, { x: element.x, y: element.y });
    if (moving.riders.has(element.id)) continue;
    const box = elementBounds(element, measures);
    if (!box) continue;
    startBoxes.push(box);
    if (element.type !== 'stroke' && element.type !== 'sticker') gridBoxes.push(box);
  }
  const freeEnds = carriedArrowEnds(copyIds ? elements.filter((element) => copyIds.has(element.id)) : elements, moving.ids, moving.frames);
  if (origins.size === 0 && freeEnds.size === 0) return undefined;
  for (const id of freeEnds.keys()) moving.ids.add(id);
  const notes = copyIds === undefined ? notesThatRise(elements, ids, moving.ids, measures) : undefined;
  return {
    ...(notes !== undefined && notes.size > 0 ? { rising: { notes, order: elements.map((element) => element.id) } } : {}),
    hit,
    key,
    label: options.duplicate ? uiText('Duplicate') : uiText('Move'),
    start,
    ids: moving.ids,
    riders: moving.riders,
    origins,
    freeEnds,
    startBoxes,
    gridBoxes,
    movesNote: elements.some((element) => element.type === 'note' && moving.ids.has(element.id)),
    still: stillBoxes(elements, moving.ids, measures),
    copies,
  };
}

/**
 * Moves to a pointer position: snaps the moving items' box to its
 * neighbours (unless `free`), shows the matched guides, and writes the
 * board. A `straight` (Shift) move holds still the axis the pointer moved
 * less along. A snapped lone note straightens. Returns the applied offset.
 */
export function stepMove(move: MoveState, point: Point, free: boolean, straight = false): Point {
  const axis = straight ? straightDragAxis(point.x - move.start.x, point.y - move.start.y) : undefined;
  let dx = axis === 'x' ? 0 : point.x - move.start.x;
  let dy = axis === 'y' ? 0 : point.y - move.start.y;
  const context = hitContext();
  const shifted = (boxes: readonly Box[]): Box | undefined => unionBounds(boxes.map((box) => ({ ...box, x: box.x + dx, y: box.y + dy })));
  // While the board snaps for everyone, drawings and stickers ride along and the rest lines up with the grid.
  const gridded = boardSnaps() ? shifted(move.gridBoxes) : undefined;
  const union = gridded ?? shifted(move.startBoxes);
  let snappedGuides = false;
  if (union && !free) {
    const lined = gridded !== undefined && move.movesNote ? { dx: 0, dy: 0, guides: [] } : snapRectToGuidesStraight(union, snapCandidatesNear(move.still, union, context.view, context.zoom), snapDistanceFor(union, context.zoom), axis);
    const held = [...(axis !== undefined ? [axis] : []), ...lined.guides.map((guide) => guide.axis)];
    const grid = gridded !== undefined ? gridSnapNear(move.still, { ...union, x: union.x + lined.dx, y: union.y + lined.dy }, context.view, context.zoom, held) : undefined;
    const snap = { dx: lined.dx + (grid?.dx ?? 0), dy: lined.dy + (grid?.dy ?? 0), guides: [...lined.guides, ...(grid?.guides ?? [])] };
    dx += snap.dx;
    dy += snap.dy;
    snappedGuides = grid !== undefined || snap.guides.length > 0;
    useInteraction.getState().setGuides(guideLines(snap.guides, move.still, { ...union, x: union.x + snap.dx, y: union.y + snap.dy }, context.view, context.zoom));
  } else useInteraction.getState().setGuides([]);
  const lone = move.ids.size - move.riders.size === 1 ? move.hit : undefined;
  editContent(
    (content) => {
      const dragged = applyMoveDrag(content, { dx, dy, origins: move.origins, freeEnds: move.freeEnds });
      const moved = move.rising === undefined ? dragged : withNotesRisen(dragged, move.rising.notes, move.ids, context.measures);
      if (!snappedGuides || lone === undefined) return moved;
      return {
        ...moved,
        elements: moved.elements.map((element) => (element.id === lone && element.type === 'note' && element.tilt !== 0 ? { ...element, tilt: 0 } : element)),
      };
    },
    { label: move.label, coalesce: move.key },
  );
  return { x: dx, y: dy };
}

/**
 * A move gesture: writes each frame, announces at the end, undoes on
 * cancel. Pressing or letting go of Shift mid-drag locks or frees the axis
 * at once, without waiting for the pointer to move.
 */
function moveGesture(move: MoveState): Gesture {
  let offset: Point = { x: 0, y: 0 };
  let last: { board: Point; free: boolean; straight: boolean } | undefined;
  const step = (): void => {
    if (last) offset = stepMove(move, last.board, last.free, last.straight);
  };
  const onShift = (event: KeyboardEvent): void => {
    if (event.key !== 'Shift' || !last || last.straight === event.shiftKey) return;
    last = { ...last, straight: event.shiftKey };
    step();
  };
  const stop = (): void => {
    window.removeEventListener('keydown', onShift, true);
    window.removeEventListener('keyup', onShift, true);
    useInteraction.getState().reset();
    setRisingElements([]);
  };
  window.addEventListener('keydown', onShift, true);
  window.addEventListener('keyup', onShift, true);
  useInteraction.getState().setTransform('move');
  // A dragged note and what goes up with it are drawn over the rest while the drag lasts.
  if (move.rising !== undefined) setRisingElements(move.rising.notes.keys());
  return {
    cursor: 'grabbing',
    move(next) {
      scrollAtEdges();
      last = { board: next.board, free: hasModifier(next.event), straight: next.event.shiftKey };
      step();
    },
    up() {
      stop();
      if (move.copies > 0) announce(duplicatedMessage(move.copies));
      else if (offset.x !== 0 || offset.y !== 0) announce(movedMessage(offset.x, offset.y));
    },
    cancel() {
      stop();
      editContent(
        (content) => {
          const back = applyMoveDrag(content, { dx: 0, dy: 0, origins: move.origins, freeEnds: move.freeEnds });
          return move.rising === undefined ? back : inOrder(back, move.rising.order);
        },
        { label: move.label, coalesce: move.key },
      );
    },
  };
}

/** The drag a pointer sample makes on an arrow pressed at `press`. */
function liftDrag(press: PointerSample, next: PointerSample): LiftDrag {
  return { from: press.board, to: next.board, free: hasModifier(next.event), straight: next.event.shiftKey, pointerType: next.event.pointerType };
}

/**
 * Moves an arrow lifted off its items (see `tools/arrow-lift.ts`) as one
 * undo step; dropped back on its items it stays as it was. Undoes on
 * cancel.
 */
function liftedArrowGesture(arrow: ArrowElement, lifted: ArrowElement, press: PointerSample): Gesture {
  const key = gestureKey('move', arrow.id);
  const put = (next: ArrowElement): void => {
    editContent((content) => ({ ...content, elements: content.elements.map((element) => (element.id === arrow.id ? next : element)) }), { label: uiText('Move'), coalesce: key });
  };
  let moved = false;
  useInteraction.getState().setTransform('move');
  return {
    cursor: 'grabbing',
    move(next) {
      scrollAtEdges();
      const placed = liftedArrowAt(arrow, lifted, liftDrag(press, next), hitContext());
      moved = placed !== undefined;
      put(placed ?? arrow);
    },
    up(end) {
      useInteraction.getState().reset();
      if (moved) announce(movedMessage(end.board.x - press.board.x, end.board.y - press.board.y));
    },
    cancel() {
      useInteraction.getState().reset();
      put(arrow);
    },
  };
}

/* ------------------------------------------------------------------------ */
/* The press                                                                */
/* ------------------------------------------------------------------------ */

/** A gesture that swallows the rest of a press. */
const SWALLOW: Gesture = {};

/** The Select tool's press (also used by other tools when the press lands on an item). */
export function selectPress(sample: PointerSample): Gesture | null {
  const { event } = sample;
  if (useTool.getState().commentMode) return null;
  if (isTypingTarget(sample.node)) return null;
  const editing = useSelection.getState().editing;
  const context = hitContext();
  const editable = canEditBoard();
  const mod = hasModifier(event);
  if (editing?.kind === 'element' && isTouchScreenPen(event)) {
    const near = penPressWhileTyping(sample, editing.id, stopTyping);
    if (near) return near;
    stopTyping();
  }
  const hit = pressTargetAt(context, sample.board, pressKind(event), editable && !event.shiftKey && !mod);
  if (editing && editing.id !== hit?.id) stopTyping();
  if (useSelection.getState().layer !== null && event.button === 0 && !event.shiftKey && !mod && !event.altKey) {
    const onLayer = pressWhilePicked(hit, sample.board, event.pointerType);
    if (onLayer !== false || pressWhilePartPicked(hit, sample.board, event.pointerType)) {
      lastTap = null;
      return onLayer === false ? SWALLOW : layerDragGesture(sample, onLayer, editable);
    }
  }

  // A double press on a highlight opens what it is drawn on.
  const opened = hit?.type === 'stroke' && hit.brush === 'highlighter' ? (hitElementAt(context, sample.board, pressKind(event), 'through') ?? hit) : hit;
  if (isSecondTap(sample, opened?.id ?? null)) {
    lastTap = null;
    cancelPendingLinkOpen();
    if (opened) openElement(opened, sample.node, { point: sample.board, pointerType: event.pointerType, client: { x: event.clientX, y: event.clientY } });
    else if (editable && event.timeStamp - touchClearedAt > NO_TEXT_AFTER_TOUCH_CLEAR_MS) placeElement(createTextAt(sample.board), { label: uiText('Add text'), keepTool: true });
    return SWALLOW;
  }
  if (event.pointerType === 'mouse') setGathering(false);

  // A stylus on a touch screen lassoes from empty board, from a section it did not press directly, or (with a
  // selection) from a locked item.
  if (isTouchScreenPen(event) && !event.shiftKey && !mod && !event.altKey) {
    const selection = selectedIds();
    const direct = hit?.type === 'container' ? hitElementAt(context, sample.board, 'touch-pen') : hit;
    if (!hit || (hit.type === 'container' && direct?.id !== hit.id && !selection.has(hit.id)) || (selection.size > 0 && isElementLocked(hit)))
      return lassoGesture(sample, hit);
  }

  // One finger on a touch screen pans first (see `tools/touch.ts`).
  if (event.pointerType === 'touch' && !event.shiftKey && !mod) {
    const pressed = hit ?? null;
    return touchGesture(sample, pressed, editable && pressed !== null && !isElementLocked(pressed), (end) => {
      if (pressed === null) {
        if (useSelection.getState().ids.length > 0) touchClearedAt = end.event.timeStamp;
        useSelection.getState().clear();
        setGathering(false);
      } else if (isGathering()) {
        togglePicked(expandSelectionToGroups(boardElements(), new Set([pressed.id]), new Set()), selectedIds());
        rememberTap(end, pressed.id);
        return;
      } else {
        const picked = event.altKey ? pressed : secondPressPick(context, pressed, sample.board, event.pointerType);
        useSelection.getState().select([...expandSelectionToGroups(boardElements(), new Set([picked.id]), useSelection.getState().ids)]);
      }
      rememberTap(end, pressed?.id ?? null);
      if (pressed !== null && isQuickTap(sample.screen, sample.event.timeStamp, end.screen, end.event.timeStamp) && clickStartsTyping(pressed)) {
        useSelection.getState().edit({ kind: 'element', id: pressed.id });
        return;
      }
      clickBoardLink(sample, end);
    });
  }

  if (!hit) {
    const selection = useSelection.getState().ids;
    return marqueeGesture(sample, event.shiftKey ? new Set(selection) : new Set(), event.shiftKey, mod);
  }

  const elements = context.elements;
  const selection = selectedIds();
  if (!editable) {
    useSelection.getState().select([...expandSelectionToGroups(elements, new Set([hit.id]), selection)]);
    return {
      up(end) {
        rememberTap(end, hit.id);
        clickBoardLink(sample, end);
      },
    };
  }

  const boxSelect = (mod || isElementLocked(hit)) && !event.altKey;
  const fresh = !event.shiftKey && !(isGathering() && isTouchScreenPen(event)) && !selection.has(hit.id);
  if (fresh && !boxSelect) useSelection.getState().select([...expandSelectionToGroups(elements, new Set([hit.id]), selection)]);

  if (boxSelect) {
    // A press on a locked item (or with ⌘) selects it on release; dragging draws a marquee instead.
    const marquee = marqueeGesture(sample, event.shiftKey ? selection : new Set(), event.shiftKey, mod);
    let dragging = false;
    return {
      cursor: 'default',
      move(next) {
        if (!dragging && !pastThreshold(sample.screen, next.screen, next.event)) return;
        dragging = true;
        marquee.move?.(next);
      },
      up(end) {
        if (dragging) return marquee.up?.(end);
        if (event.shiftKey) shiftToggle(elements, hit.id, selection);
        else useSelection.getState().select([...expandSelectionToGroups(elements, new Set([hit.id]), selection)]);
        rememberTap(end, hit.id);
        clickBoardLink(sample, end);
      },
      cancel() {
        if (dragging) marquee.cancel?.();
      },
    };
  }

  // A press on the line of an arrow selected alone may move it whole, letting go of its items.
  const lifted = !event.altKey && !isGathering() && event.pointerType !== 'touch' ? arrowLiftOnPress(hit, selection, sample.board, context) : undefined;
  let move: Gesture | null = null;
  return {
    move(next) {
      if (move) return move.move?.(next);
      if (lifted !== undefined && hit.type === 'arrow') {
        if (Math.hypot(next.screen.x - sample.screen.x, next.screen.y - sample.screen.y) < ARROW_LIFT_DISTANCE_PX) return;
        move = liftedArrowGesture(hit, lifted, sample);
        move.move?.(next);
        return;
      }
      if (!pastThreshold(sample.screen, next.screen, next.event)) return;
      const state = startMove(hit.id, sample.board, { additive: event.shiftKey && !event.altKey, duplicate: event.altKey });
      if (!state) {
        move = SWALLOW;
        return;
      }
      move = moveGesture(state);
      move.move?.(next);
    },
    up(end) {
      if (move) return move.up?.(end);
      const highlight =
        fresh || event.altKey || editing?.id === hit.id || boardLinkNode(sample.node) !== null ? hit : secondPressPick(context, hit, sample.board, event.pointerType);
      if (event.shiftKey) shiftToggle(elements, hit.id, selection);
      else if (isGathering() && isTouchScreenPen(event)) togglePicked(expandSelectionToGroups(elements, new Set([hit.id]), new Set()), selection);
      else if (highlight !== hit) useSelection.getState().select([highlight.id]);
      else {
        useSelection.getState().select([...expandSelectionToGroups(elements, new Set([hit.id]), useSelection.getState().ids)]);
        if (clickStartsTyping(hit)) useSelection.getState().edit({ kind: 'element', id: hit.id });
        // A click on an untitled section's title band starts typing its title.
        else if (
          hit.type === 'container' &&
          hit.text.trim() === '' &&
          !isElementLocked(hit) &&
          useSelection.getState().ids.length === 1 &&
          containerAtPoint([hit], sample.board, hitSlop(event.pointerType, context.zoom), context.measures, context.zoom, true)
        )
          useSelection.getState().edit({ kind: 'element', id: hit.id });
      }
      rememberTap(end, hit.id);
      clickBoardLink(sample, end);
    },
    cancel() {
      move?.cancel?.();
    },
  };
}

/* ------------------------------------------------------------------------ */
/* Touch                                                                    */
/* ------------------------------------------------------------------------ */

/** Draws `ids` with the touch lift look (scaled up, see-through), or none with `null`. */
function touchLift(surface: HTMLElement | null | undefined, ids: ReadonlySet<ElementId> | null): void {
  setLiftedElements(ids ?? new Set());
  if (!surface) return;
  if (ids !== null && ids.size > 0) surface.dataset.wbTouchLift = '';
  else delete surface.dataset.wbTouchLift;
}

/**
 * The Select tool's one-finger touch press: pans, drags what is already
 * selected, picks the item up on a long press (then drags it), and runs
 * `tap` on a quick tap. `movable` is whether the pressed item can move.
 */
function touchGesture(sample: PointerSample, hit: BoardElement | null, movable: boolean, tap: (end: PointerSample) => void): Gesture {
  const surface = sample.node?.closest<HTMLElement>('.wb-surface');
  let press: TouchPress | null = { start: sample.screen, selected: hit !== null && movable && selectedIds().has(hit.id), popped: false };
  let then: Gesture | null = null;
  const timer =
    hit !== null && movable
      ? setTimeout(() => {
          if (press === null) return;
          const decided = reduceTouchPress(press, { kind: 'hold' });
          press = decided.press;
          if (decided.outcome !== 'pop') return;
          const elements = boardElements();
          const picked = expandSelectionToGroups(elements, new Set([hit.id]), selectedIds());
          useSelection.getState().select([...picked]);
          touchLift(surface, withoutLockedIds(elements, picked));
        }, TOUCH_LONG_PRESS_MS)
      : undefined;
  // Empty board: a hold shows the ring, then opens the menu or draws a rubber band.
  const hold = hit === null ? emptyHold(sample) : null;
  const settle = (): void => {
    clearTimeout(timer);
    hold?.stop();
  };
  return {
    move(next) {
      if (then) return then.move?.(next);
      if (press === null) return;
      if (hold?.armed()) {
        if (!movedPastTouchSlop(sample.screen, next.screen)) return;
        press = null;
        then = hold.marquee();
        return then.move?.(next);
      }
      const decided = reduceTouchPress(press, { kind: 'move', at: next.screen });
      press = decided.press;
      if (decided.outcome === 'none') return;
      settle();
      const state = decided.outcome === 'drag' && hit !== null ? startMove(hit.id, sample.board, { additive: false, duplicate: false }) : undefined;
      if (state) {
        touchLift(surface, state.ids);
        then = moveGesture(state);
      } else {
        // Panning, or nothing could move after all.
        touchLift(surface, null);
        then = panGesture(sample);
      }
      then.move?.(next);
    },
    up(end) {
      settle();
      touchLift(surface, null);
      if (then) return then.up?.(end);
      const current = press;
      press = null;
      // A hold on empty board lifted in place: the board menu opens (ui/ContextMenu).
      if (hold?.armed()) return;
      // A picked-up item lifted without moving: the context menu opens (ui/ContextMenu).
      if (current !== null && reduceTouchPress(current, { kind: 'up' }).outcome === 'tap') tap(end);
    },
    cancel() {
      settle();
      touchLift(surface, null);
      press = null;
      then?.cancel?.();
    },
  };
}

/** Shift-click: removes a picked item (or group) from the selection, or adds it. */
function togglePicked(picked: ReadonlySet<ElementId>, selection: ReadonlySet<ElementId>): void {
  const has = [...picked].every((id) => selection.has(id));
  useSelection.getState().select(has ? [...selection].filter((id) => !picked.has(id)) : [...selection, ...picked]);
}

/**
 * The selection a Shift click last made by taking in a whole group (`made`, the store's own array) and the selection
 * it started from: the next Shift click picks against the earlier one, so a second click on a member can take back
 * what the first click added.
 */
let shiftGrew: { made: readonly ElementId[]; from: ReadonlySet<ElementId> } | null = null;

/** A Shift click on `id`: adds or removes it (with its group, as seen from the selection before the last such click). */
function shiftToggle(elements: readonly BoardElement[], id: ElementId, selection: ReadonlySet<ElementId>): void {
  const store = useSelection.getState();
  const from = shiftGrew !== null && shiftGrew.made === store.ids ? shiftGrew.from : selection;
  togglePicked(expandSelectionToGroups(elements, new Set([id]), from), selection);
  const now = useSelection.getState().ids;
  const fromWhole = expandSelectionToGroups(elements, from);
  shiftGrew = fromWhole.size > from.size && now.some((each) => fromWhole.has(each)) ? { made: now, from } : null;
}
