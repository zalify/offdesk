/**
 * Commenting from the menus and the keyboard.
 *
 * - Choosing an area to comment on ("Comment on an area…", or Option+Return
 *   in comment mode): arrow keys move a box (Shift resizes it) and Return
 *   comments on it, or two clicks set its corners (a long enough drag does
 *   both); Escape, or most other keys, cancels. The box is drawn as comment
 *   mode draws a dragged area.
 * - "Comment" in the menus: on the item (pinned near its top right), on
 *   several items (their area), or on the board where the menu was opened.
 * - Comment mode's Return keys: Return on the selected item first says what
 *   the next Return does, then comments on it; Shift+Return, or Return with
 *   nothing selected, comments on an empty spot in view.
 */

import { uiText } from '../i18n/locale.ts';
import { create } from 'zustand';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { arrowBoundsBox, boardPointTarget, commentAreaCover, elementBounds, type BoardElement, type Box, type ElementId } from '@openartifactsai/whiteboard-core';
import { surfaceRef } from '../canvas/surface.ts';
import { areaCommentDraft, boardComments, itemCommentDraft, leaveCommentMode, pointCommentDraft, useCommentDrag, useComments } from '../collab/comments.ts';
import { currentPickedWords } from '../collab/word-pick.ts';
import { describeElement } from '../elements/describe.ts';
import { focusBoardHome } from '../elements/embed-control.ts';
import {
  AREA_DRAG_PICK_PX,
  AREA_KEY_STEPS,
  COMMENT_LIST_PX,
  areaBigEnough,
  areaCoverMessage,
  commentWords,
  emptySpot,
  itemPinPoint,
  startArea,
  steppedArea,
  type ScreenRect,
} from '../lib/area-comment.ts';
import { boardToScreen, screenToBoard, type Point } from '../lib/camera.ts';
import { rectBetween } from '../tools/select.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { useCurrentItemHints } from '../state/item-hints.ts';
import { currentMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';
import { useTool } from '../state/tool.ts';
import { pastThreshold, type Gesture, type PointerSample } from '../tools/gesture.ts';
import { panGesture } from '../tools/hand.ts';
import { announce, notify } from './announce.ts';
import { isContextMenuKey, setCommentModeKeys, zoomKeyCommand } from './keyboard.ts';
import { revealBox } from './navigation.ts';

/** Said when choosing an area is given up. */
const CANCELED_MESSAGE = uiText('Canceled');

export interface AreaChoice {
  /** Started from the keyboard (the box starts at once, and focus comes back to the board). */
  byKey: boolean;
  /** The box the keys set (board units). */
  box: Box | null;
  /** Corners set with the pointer: the first, and where the pointer is (board units). */
  corners: { from: Point; to: Point } | null;
  /** The box of the item the keyboard was on, which the first box goes around. */
  item: Box | undefined;
}

/** The area being chosen to comment on, if any. */
export const useAreaChoice = create<{ choice: AreaChoice | null }>()(() => ({ choice: null }));

/** The box shown: the corners being set, else the one the keys set. */
export function shownArea(choice: AreaChoice): Box | null {
  return choice.corners ? rectBetween(choice.corners.from, choice.corners.to) : choice.box;
}

/** Whether a comment can be written on this board now. */
export function canCommentHere(): boolean {
  return useComments.getState().available && boardComments.canComment();
}

function elementsAndMeasures() {
  return { elements: useBoard.getState().board.content.elements, measures: currentMeasures(), zoom: useCamera.getState().camera.zoom };
}

/** The names of what a box covers: its items, else the section it is in. */
function coveredNames(box: Box): string[] {
  const { elements, measures, zoom } = elementsAndMeasures();
  const { items, frame } = commentAreaCover(box, elements, measures, zoom);
  const byId = useBoard.getState().byId;
  return (items.length === 0 && frame ? [frame.el] : items).map((element) => describeElement(element, byId, measures));
}

function coverMessage(box: Box): string {
  return areaCoverMessage(box, coveredNames(box));
}

function keysMessage(box: Box): string {
  return `${commentWords().keys} ${coverMessage(box)}`;
}

/** The view in screen pixels, for the first box. */
function areaView() {
  const { width, height, insets } = useCamera.getState();
  return { w: width, h: height, top: insets.top, bottom: insets.bottom };
}

/** The element the keyboard is on: the current item when selected, else the one item selected. */
function keyItem(): BoardElement | undefined {
  const ids = useSelection.getState().ids;
  const byId = useBoard.getState().byId;
  const current = useCurrentItemHints.getState().id;
  const id = current !== null && ids.includes(current) ? current : ids.length === 1 ? ids[0] : undefined;
  return id === undefined ? undefined : byId.get(id);
}

function setChoice(choice: AreaChoice | null): void {
  useAreaChoice.setState({ choice });
  useCommentDrag.setState({ choosing: choice !== null, dragging: choice ? shownArea(choice) : null, ...(choice ? { hover: null } : {}) });
}

/**
 * Starts choosing an area to comment on: nothing stays selected and the
 * select tool is picked (the hand stays). From the keyboard a box starts
 * around the item the keyboard was on, or in the middle of the view.
 */
export function startAreaChoice(byKey: boolean): void {
  if (!canCommentHere()) return;
  const item = keyItem();
  const itemBox = item ? elementBounds(item, currentMeasures()) : undefined;
  useSelection.getState().clear();
  const tool = useTool.getState();
  if (tool.tool !== 'select' && tool.tool !== 'hand') tool.pick({ tool: 'select' });
  if (document.activeElement instanceof Element && document.activeElement.closest('[data-wb-chrome]')) focusBoardHome();
  const box = byKey ? startArea(useCamera.getState().camera, areaView(), itemBox) : null;
  setChoice({ byKey, box, corners: null, item: itemBox });
  if (box) revealBox(box);
  announce(box ? keysMessage(box) : commentWords().choose);
}

/** Stops choosing an area (focus in the bar goes back to the board). */
export function endAreaChoice(): void {
  if (useAreaChoice.getState().choice === null) return;
  setChoice(null);
  if (document.activeElement instanceof Element && document.activeElement.closest('[data-wb-aim-bar]')) focusBoardHome();
}

/** Gives up choosing an area, saying so. */
export function cancelAreaChoice(): void {
  if (useAreaChoice.getState().choice === null) return;
  announce(CANCELED_MESSAGE);
  endAreaChoice();
}

/** Comments on an area: the comment's pin goes to the box's corner nearest `point`. */
function commentOnArea(box: Box, point: Point): void {
  endAreaChoice();
  const { elements, measures, zoom } = elementsAndMeasures();
  useComments.getState().setDraft(areaCommentDraft(box, point, elements, measures, zoom));
}

/** An arrow key (`step`), or Return without one: moves or resizes the box, or comments on it. */
function keyStep(step: readonly [number, number] | undefined, resize: boolean): void {
  const choice = useAreaChoice.getState().choice;
  if (choice === null) return;
  const { camera } = useCamera.getState();
  const shown = shownArea(choice);
  const current = shown && areaBigEnough(shown, camera.zoom) ? shown : undefined;
  const next = !current ? startArea(camera, areaView(), choice.item) : step ? steppedArea(current, step, resize, camera.zoom) : current;
  const corner = { x: next.x + next.w, y: next.y + next.h };
  revealBox(resize || next === current ? { ...corner, w: 1, h: 1 } : next);
  if (next === current) {
    commentOnArea(current, corner);
    return;
  }
  setChoice({ ...choice, box: next, corners: null });
  announce(current ? coverMessage(next) : keysMessage(next));
}

/** The keys while choosing an area; returns whether the key was taken. */
export function areaChoiceKeyDown(event: KeyboardEvent): boolean {
  if (useAreaChoice.getState().choice === null || event.defaultPrevented || isComposingKey(event)) return false;
  if (['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'Fn'].includes(event.key)) return false;
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest('input, textarea, [contenteditable="true"], [role="dialog"]')) return false;
  if (event.key === 'Escape') {
    if (!event.repeat) cancelAreaChoice();
    return true;
  }
  if (target?.closest('[data-wb-chrome], [data-wb-aim-bar]')) return false;
  const step = AREA_KEY_STEPS[event.key];
  if (step !== undefined || event.key === 'Enter') {
    if (!(step === undefined && event.repeat)) keyStep(step, event.shiftKey && step !== undefined);
    return true;
  }
  const passes = event.metaKey || event.ctrlKey || event.altKey || event.code === 'Space' || /^F\d+$/.test(event.key) || zoomKeyCommand(event, true) !== undefined;
  if (isContextMenuKey(event) || !passes) cancelAreaChoice();
  return false;
}

/**
 * A press on the board while choosing an area: a drag draws the box (a
 * long one comments on it at once), a click sets a corner, the second click
 * the opposite one. A finger drags the view instead.
 */
export function areaChoicePress(sample: PointerSample): Gesture | null {
  if (useAreaChoice.getState().choice === null || useTool.getState().handOverride) return null;
  const from = sample.board;
  const camera = useCamera.getState().camera;
  const touch = sample.event.pointerType === 'touch';
  let pan: Gesture | undefined;
  let moved = false;
  return {
    move(next) {
      if (touch) {
        if (pan === undefined && pastThreshold(sample.screen, next.screen, next.event)) pan = panGesture(sample);
        pan?.move?.(next);
        return;
      }
      const choice = useAreaChoice.getState().choice;
      if (choice === null || useCamera.getState().camera !== camera) return;
      if (!moved && !pastThreshold(sample.screen, next.screen, next.event)) return;
      moved = true;
      setChoice({ ...choice, corners: choice.corners && choice.corners.from !== from ? { ...choice.corners, to: next.board } : { from, to: next.board } });
    },
    up(end) {
      if (pan !== undefined) return pan.up?.(end);
      const choice = useAreaChoice.getState().choice;
      if (choice === null) return;
      const fresh = choice.corners === null || choice.corners.from === from;
      const box = rectBetween(fresh ? from : choice.corners!.from, end.board);
      const dragged = Math.hypot(end.screen.x - sample.screen.x, end.screen.y - sample.screen.y);
      if (areaBigEnough(box, useCamera.getState().camera.zoom) && (!fresh || dragged >= AREA_DRAG_PICK_PX)) {
        commentOnArea(box, end.board);
        return;
      }
      setChoice({ ...choice, corners: { from: end.board, to: end.board } });
      announce(commentWords().opposite);
    },
    cancel() {
      pan?.cancel?.();
    },
  };
}

/** The second corner follows the pointer once the first is set. */
export function installAreaChoicePointer(surface: HTMLElement): () => void {
  const onMove = (event: PointerEvent): void => {
    const choice = useAreaChoice.getState().choice;
    if (choice?.corners == null || event.buttons !== 0) return;
    const bounds = surface.getBoundingClientRect();
    const to = screenToBoard(useCamera.getState().camera, { x: event.clientX - bounds.left, y: event.clientY - bounds.top });
    setChoice({ ...choice, corners: { ...choice.corners, to } });
  };
  surface.addEventListener('pointermove', onMove, { passive: true });
  return () => surface.removeEventListener('pointermove', onMove);
}

/** Keeps the drawn box with the choice, and gives up when the page changes or comments go away. */
export function installAreaChoice(): () => void {
  const stops = [
    useBoard.subscribe((state, previous) => {
      if (state.page !== previous.page) endAreaChoice();
    }),
    useComments.subscribe((state) => {
      if (!state.available) endAreaChoice();
    }),
  ];
  const onKey = (event: KeyboardEvent): void => {
    if (!areaChoiceKeyDown(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  window.addEventListener('keydown', onKey, true);
  return () => {
    window.removeEventListener('keydown', onKey, true);
    for (const stop of stops) stop();
    endAreaChoice();
  };
}

/* ------------------------------------------------------------------------ */
/* Comments on items and on the board                                       */
/* ------------------------------------------------------------------------ */

/** The part of the board in view, clear of the chrome (board units). */
function boardInView(): Box {
  const { camera, width, height, insets } = useCamera.getState();
  const corner = screenToBoard(camera, { x: insets.left, y: insets.top });
  return { x: corner.x, y: corner.y, w: Math.max(0, width - insets.left - insets.right) / camera.zoom, h: Math.max(0, height - insets.top - insets.bottom) / camera.zoom };
}

/**
 * Starts a comment on an item, pinned near the top right of the part of it
 * in view (`selection`: the several items selected with it, which the
 * comment is about).
 */
export function commentOnItem(element: BoardElement, selection?: ReadonlySet<ElementId>): void {
  if (!canCommentHere()) return;
  const { elements, measures, zoom } = elementsAndMeasures();
  // An arrow has no box of its own: its line's bounds place the pin.
  const box = element.type === 'arrow' ? arrowBoundsBox(element, useBoard.getState().byId, measures) : elementBounds(element, measures);
  if (!box) return;
  useComments.getState().setDraft(itemCommentDraft(element, itemPinPoint(box, boardInView(), zoom), elements, measures, zoom, currentPickedWords(), selection));
}

/**
 * "Comment" in the menus: on the one item; on several, pinned on the first
 * selected and named for how many there are; or on the board at `point` (on
 * what is there when `onItem`).
 */
export function commentFromMenu(ids: readonly ElementId[], point: Point, onItem: boolean): void {
  if (!canCommentHere()) return;
  const { elements, measures, zoom } = elementsAndMeasures();
  const byId = useBoard.getState().byId;
  const items = ids.flatMap((id) => byId.get(id) ?? []);
  if (items.length > 0) return commentOnItem(items[0]!, items.length > 1 ? new Set(items.map((element) => element.id)) : undefined);
  useComments.getState().setDraft(pointCommentDraft(point, elements, measures, zoom, onItem, currentPickedWords()));
}

/**
 * Starts a comment on the empty spot nearest the middle of the view (away
 * from items, the chrome and the open list of comments), or says there is
 * none.
 */
export function commentOnEmptySpot(): void {
  const surface = surfaceRef.current;
  if (!surface || !canCommentHere()) return;
  const { elements, measures, zoom } = elementsAndMeasures();
  const { camera, insets } = useCamera.getState();
  const bounds = surface.getBoundingClientRect();
  const view: ScreenRect = { left: bounds.left, right: bounds.right, top: bounds.top + insets.top, bottom: bounds.bottom - insets.bottom };
  const toScreen = (point: Point): Point => {
    const at = boardToScreen(camera, point);
    return { x: at.x + bounds.left, y: at.y + bounds.top };
  };
  const taken = elements.flatMap((element): ScreenRect[] => {
    if (element.type === 'arrow' || element.type === 'stroke') return [];
    const box = elementBounds(element, measures);
    if (!box) return [];
    const a = toScreen(box);
    const b = toScreen({ x: box.x + box.w, y: box.y + box.h });
    return [{ left: a.x, top: a.y, right: b.x, bottom: b.y }];
  });
  const toBoard = (x: number, y: number): Point => screenToBoard(camera, { x: x - bounds.left, y: y - bounds.top });
  const free = (x: number, y: number): boolean => {
    const under = document.elementFromPoint(x, y);
    if (!under || !surface.contains(under) || under.closest('[data-wb-chrome], [data-no-pan]')) return false;
    const point = toBoard(x, y);
    return boardPointTarget(point.x, point.y, elements, measures).selected.length === 0;
  };
  const spot = emptySpot(view, [...taken, { ...view, left: view.right - COMMENT_LIST_PX }], free) ?? emptySpot(view, taken, free);
  if (spot === undefined) {
    notify(commentWords().noSpot);
    return;
  }
  useComments.getState().setDraft(pointCommentDraft(toBoard(spot.x, spot.y), elements, measures, zoom, false));
}

/* ------------------------------------------------------------------------ */
/* Comment mode's Return keys                                               */
/* ------------------------------------------------------------------------ */

/** The item a first Return in comment mode was pressed on (the next Return comments on it). */
let armed: ElementId | null = null;

function disarm(): void {
  if (armed === null) return;
  armed = null;
  useCommentDrag.setState({ hover: null });
}

/** Closes the comment card that is open (a draft or a thread); false when none is. */
export function closeOpenComment(): boolean {
  const state = useComments.getState();
  if (state.draft === null && !state.active) return false;
  state.setDraft(null);
  state.setActive(null);
  return true;
}

/**
 * Return in comment mode (Option+Return chooses an area, Shift+Return or
 * Return with nothing selected goes to an empty spot). `true` when taken.
 */
export function commentModeEnter(event: Pick<KeyboardEvent, 'altKey' | 'shiftKey' | 'metaKey' | 'ctrlKey' | 'repeat'>): boolean {
  if (!useTool.getState().commentMode || event.metaKey || event.ctrlKey) return false;
  if (event.altKey) {
    if (event.shiftKey || event.repeat || !canCommentHere()) return false;
    startAreaChoice(true);
    return true;
  }
  const item = keyItem();
  if (item && !event.shiftKey) {
    if (event.repeat) return false;
    if (armed === item.id) {
      disarm();
      commentOnItem(item);
      return true;
    }
    armed = item.id;
    useCommentDrag.setState({ hover: elementBounds(item, currentMeasures()) ?? null });
    announce(commentWords().armed);
    return true;
  }
  if (event.repeat || (!item && useSelection.getState().ids.length > 0 && !event.shiftKey)) return false;
  commentOnEmptySpot();
  return true;
}

/** Forgets the first Return when the selection or comment mode changes. */
export function installCommentModeKeys(): () => void {
  const stops = [
    setCommentModeKeys({ enter: commentModeEnter, closeOpen: closeOpenComment, leave: leaveCommentMode, marking: () => boardComments.annotate?.pending() ?? false }),
    useSelection.subscribe((state, previous) => {
      if (state.ids !== previous.ids) disarm();
    }),
    useTool.subscribe((state, previous) => {
      if (state.commentMode !== previous.commentMode) disarm();
    }),
  ];
  return () => {
    for (const stop of stops) stop();
    disarm();
  };
}
