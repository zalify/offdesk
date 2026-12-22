/**
 * Board keyboard shortcuts. {@link installKeyboard} listens on the window
 * and maps keys to the shared commands:
 *
 * - ⌘Z / ⇧⌘Z / ⌘Y undo and redo; ⌘A selects all; ⌘D duplicates;
 *   Delete / Backspace deletes.
 * - ⌘G / ⇧⌘G group and ungroup; ⇧⌘L locks or unlocks; ⌥A/H/D/W/V/S align;
 *   ] / [ and ⌘] / ⌘[ change the layer order.
 * - ⌘B / ⌘I bold or italicize the whole text of the selected notes,
 *   shapes and texts (`text-marks.ts`).
 * - ⌘F opens the find bar; while it is open ⌘G / ⇧⌘G steps through matches
 *   unless items are selected (then it groups), F3 / ⇧F3 always
 *   (`find/FindBar.tsx`).
 * - C (single keys on) or ⌥⌘M (single keys off) toggles comment mode; the
 *   Menu key or ⇧F10 opens the context menu. (⌘K, which asks the agent,
 *   belongs to the Ask panel.)
 * - ⇧0 / ⇧1 / ⇧2 (single keys on) zoom to 100%, the board or the selection;
 *   ⌘0 goes to 100%; ⌘= / ⌘- zoom in and out. Each says the zoom.
 * - ⌘S writes the waiting edits now (`save-key.ts`).
 * - A command keyed from one of the page's controls hands focus back to
 *   the board when the control went away, or when it sits in the selection
 *   bar and the command changed what is selected (`lib/key-focus.ts`).
 * - Arrows nudge the selection (⇧: ×10) or pan the view when nothing is
 *   selected; ⌥← / ⌥→ turn it (⇧: by 1°).
 * - Tab / ⇧Tab walk the board in reading order (Home / End jump to the
 *   ends) and bring each item into view. On the board's entry stop they
 *   pass the board by, and Return goes onto it ({@link enterBoardFromStop});
 *   with the focus on no control (the page's body) they, Enter and F2 are
 *   the browser's.
 * - Enter or F2 edits the selected item (opens a link card). Enter on a
 *   video plays or pauses it; on an embed it uses it instead (its frame gets the keyboard until Escape inside
 *   it), or runs one stopped for taking the keyboard again. Enter on a
 *   group selected as a whole steps into it; ⇧Enter selects the group
 *   around the item (`group-keys.ts`). With nothing selected and a placing
 *   tool armed, Enter places one in the middle of the view.
 * - Escape leaves editing, then the selection, then the tool; leaving the
 *   selection from the board puts the keyboard on the board's entry stop.
 *   From a control in one of the page's bars it also brings focus back to
 *   the board. An expanded control (its menu is open) and a toast keep
 *   their Escape.
 * - ⌘Z while a picture is cropped cancels the crop (`crop.ts`).
 * - Space held is the hand; single letters pick tools when they are on.
 *
 * Keys are left alone while text is being typed (inputs, text areas,
 * contenteditable) and inside chrome popups (`[data-wb-chrome]` menus and
 * dialogs), which handle their own keys. Undo is held back only in text
 * fields and selects: a number field with nothing typed since its last
 * commit (`data-wb-committed`, or the shared fields' `data-ui-committed`)
 * lets it reach the board.
 */

import { uiText } from '../i18n/locale.ts';
import { FOLD_OWNS_ESCAPE } from '@openartifactsai/editor-kit';
import { shortcutLetter, isComposingKey } from '@openartifactsai/ui/keys';
import { COMMITTED_FIELD_ATTRIBUTE } from '@openartifactsai/ui/number-entry';
import { DEFAULT_STICKER_SIZE, FACE_STICKER_ART, expandSelectionToGroups, isElementLocked, isFramedBoxElement, orderElementsForReading, tableColumnIds, tableRowIds, type BoardElement, type ElementId } from '@openartifactsai/whiteboard-core';
import { panBy, type Point } from '../lib/camera.ts';
import { alignShortcutOf, isApplePlatform, layerOrderShortcutOf, toolShortcutOf, zoomShortcutOf } from '../lib/tools.ts';
import { embedEnterAction, enterEmbed, focusBoardHome, isInSelectionBar, runEmbedAgain } from '../elements/embed-control.ts';
import { toggleVideo } from '../elements/video-playback.ts';
import { openLink } from './link-card.ts';
import { itemDetails } from '../lib/color-key.ts';
import { tableColorKey } from '../lib/table-heat.ts';
import { describeAnswer, describeElement } from '../elements/describe.ts';
import { isRichTextItem, markShortcutOf } from '../elements/mark-across.ts';
import { LINK_CHORD_EVENT, LIST_PRESS_EVENT } from '../elements/rich-dom.ts';
import { useContextMenu } from '../selection/menu-store.ts';
import { useInteraction } from '../selection/store.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { currentMeasures } from '../state/measures.ts';
import { usePreferences } from '../state/preferences.ts';
import { useSelection, type TextEditTarget } from '../state/selection.ts';
import { commentModeLeftOnPurpose, markCommentModeLeaving, useTool } from '../state/tool.ts';
import { hitContext } from '../tools/hit.ts';
import { DEFAULT_PLACE_SIZE, boardSnaps, createContainer, createNoteAt, createShapeAt, createTableAt, createTextAt, newItemBox, placeElement } from '../tools/place.ts';
import { snappedNoteCenter } from '../tools/snap.ts';
import { stepPenSize } from '../tools/pen.ts';
import { pickWhilePainting } from './drawing-paint.ts';
import { useDrawingPaint } from '../state/drawing-paint.ts';
import { placeSticker } from '../tools/sticker.ts';
import {
  alignSelectionTo,
  arrangeSelection,
  boardElements,
  canEditBoard,
  deleteSelection,
  duplicateSelectionNow,
  groupSelection,
  nudgeSelection,
  rotateSelectionBy,
  selectAll,
  selectedIds,
  stepTextSize,
  toggleLockSelection,
  ungroupSelection,
} from './actions.ts';
import { COMMENT_MODE_OFF_MESSAGE, LOCKED_MESSAGE, NOTHING_SELECTED_MESSAGE, announce, announceItem, groupSelectedMessage, inGroupMessage, refuse, selectionCountMessage, toolNameMessage } from './announce.ts';
import { afterMoveCanceled } from './aim.ts';
import { listedPages, openPage } from './pages.ts';
import { typeIntoWhole } from './whole-text.ts';
import { redo, undo } from './commands.ts';
import { cancelCrop } from './crop.ts';
import { deleteAfterHide, enterFirstLayer, holdWholeDrawing, leaveLayer, pickedDrawingLayer, runLayerAction, sayPickedLayer } from './drawing-layers.ts';
import { enterFirstScreenPart, enterPickedPart, hidePickedPart, holdWholeScreen, leaveScreenPart, nudgePickedPart, pickedScreenPart, settleNudge } from './screen-parts.ts';
import { nudgePickedLayer, resizePickedLayer, settleLayerKeys } from './layer-place.ts';
import { toggleSelectionMark } from './text-marks.ts';
import { maybeSession } from './session.ts';
import { pressSelectAll, selectAllFromEditMenu } from '../lib/edit-menu.ts';
import { groupKeyStep, returnGoesIntoGroup } from './group-keys.ts';
import { hintKeyNames, placementHint } from '../lib/item-hints.ts';
import { screenSketchSummary } from '../lib/sketch-summary.ts';
import { contentBounds, fitBoard, fitSelection, revealElements, viewCenter } from './navigation.ts';
import { roomForNewItem } from './room.ts';
import { announceZoom, setCamera, stopCameraGlideAloud, zoomStep, zoomTo } from './viewport.ts';
import { focusAfterKeyCommand } from '../lib/key-focus.ts';
import { textSizeKeyStep } from '../lib/text-size-step.ts';
import { pageZooms } from './page-zoom.ts';
import { hintsForCurrentItem } from './item-hints.ts';
import { bowArrowByKeys, keyBentArrow, keyBowedArrow, moveArrowLegByKeys, resizeKeyStep, resizeSelectionByKeys, routeKeyWay } from '../selection/key-shape.ts';
import { noteHintUsed, useCurrentItemHints } from '../state/item-hints.ts';
import { boardStopElement, followLastBoardItem, isBoardStop, noteBoardEntered, useBoardEntry } from '../state/board-entry.ts';
import { useShortcutSheet } from './shortcut-sheet.ts';

/* ------------------------------------------------------------------------ */
/* Pure key readers                                                         */
/* ------------------------------------------------------------------------ */

/** The parts of a key event the readers look at. */
export interface KeyPress {
  key: string;
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  /** Whether a modifier such as `AltGraph` is held (a key event has it). */
  getModifierState?(key: string): boolean;
}

/** True when `event` is the letter: as typed on a Latin layout, by its physical key on others. */
function isLetter(event: Pick<KeyPress, 'key' | 'code'>, letter: string): boolean {
  return shortcutLetter(event) === letter;
}

/** The primary modifier (⌘ or Ctrl) is down. */
function hasMod(event: Pick<KeyPress, 'metaKey' | 'ctrlKey'>): boolean {
  return event.metaKey || event.ctrlKey;
}

/** ⌘Z undoes; ⇧⌘Z, ⌘Y and Ctrl+Y redo. */
export function undoKeyCommand(event: KeyPress): 'undo' | 'redo' | undefined {
  if (!hasMod(event) || event.altKey) return undefined;
  if (isLetter(event, 'z')) return event.shiftKey ? 'redo' : 'undo';
  if (isLetter(event, 'y') && !event.shiftKey) return 'redo';
  return undefined;
}

/** ⌘G groups; ⇧⌘G ungroups. */
export function groupingKeyCommand(event: KeyPress): 'group' | 'ungroup' | undefined {
  if (!hasMod(event) || event.altKey || !isLetter(event, 'g')) return undefined;
  return event.shiftKey ? 'ungroup' : 'group';
}

/** ⇧⌘L locks or unlocks. */
export function isLockShortcut(event: KeyPress): boolean {
  return hasMod(event) && event.shiftKey && !event.altKey && isLetter(event, 'l');
}

/** ⌥⌘L (Ctrl+Alt+L off Apple) copies the link to the selection, by the key's place under ⌘. */
export function isCopyLinkShortcut(event: KeyPress, apple = isApplePlatform()): boolean {
  if (!event.altKey || event.shiftKey || (apple && event.ctrlKey)) return false;
  return event.metaKey ? event.code === 'KeyL' : event.ctrlKey && event.key.toLowerCase() === 'l';
}

/** PageDown / PageUp with no modifier: the next (`1`) or previous (`-1`) page. */
export function pageStepKey(event: KeyPress): 1 | -1 | undefined {
  if (hasMod(event) || event.altKey || event.shiftKey) return undefined;
  return event.key === 'PageDown' ? 1 : event.key === 'PageUp' ? -1 : undefined;
}

/**
 * ⇧⌘8 toggles a bulleted list and ⇧⌘7 a numbered one, by the key's place;
 * not on layouts where ⇧ makes that key / = + or − (⌘/ is another command).
 */
export function listKeyOf(event: KeyPress): 'ul' | 'ol' | undefined {
  if (!hasMod(event) || !event.shiftKey || event.altKey || /^[/=+-]$/.test(event.key)) return undefined;
  return event.code === 'Digit8' ? 'ul' : event.code === 'Digit7' ? 'ol' : undefined;
}

/** ⇧⌘U links the selected text (or picture). */
export function isSelectionLinkShortcut(event: KeyPress): boolean {
  return hasMod(event) && event.shiftKey && !event.altKey && isLetter(event, 'u');
}

/** Dispatched on the document by ⇧⌘U with one picture selected: its link field opens. */
export const PICTURE_LINK_KEY_EVENT = 'wb-picture-link-key';

/** ⌘D duplicates. */
export function isDuplicateShortcut(event: KeyPress): boolean {
  return hasMod(event) && !event.shiftKey && !event.altKey && isLetter(event, 'd');
}

/** ⌘A selects everything. */
export function isSelectAllShortcut(event: KeyPress): boolean {
  return hasMod(event) && !event.shiftKey && !event.altKey && isLetter(event, 'a');
}

/** The Menu key or ⇧F10 opens the context menu. */
export function isContextMenuKey(event: Pick<KeyPress, 'key' | 'shiftKey'>): boolean {
  return event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey);
}

/** C toggles comment mode while single keys are on; ⌥⌘M does while they are off. */
export function isCommentModeShortcut(event: KeyPress, keysOn: boolean): boolean {
  if (keysOn) return !hasMod(event) && !event.altKey && !event.shiftKey && isLetter(event, 'c');
  return hasMod(event) && event.altKey && !event.shiftKey && isLetter(event, 'm');
}

/** ⌘S / Ctrl+S, on any keyboard layout. */
export function isSaveShortcut(event: KeyPress): boolean {
  return hasMod(event) && !event.altKey && isLetter(event, 's');
}

/** ⌥← / ⌥→ turn by 15°, or by 1° with ⇧; `undefined` for other keys. */
export function rotationKeyStep(event: KeyPress): number | undefined {
  if (!event.altKey || hasMod(event)) return undefined;
  const way = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
  return way === 0 ? undefined : way * (event.shiftKey ? 1 : 15);
}

/** The unit direction of an arrow key, if it is one. */
export function arrowKeyDirection(key: string): readonly [number, number] | undefined {
  switch (key) {
    case 'ArrowLeft':
      return [-1, 0];
    case 'ArrowRight':
      return [1, 0];
    case 'ArrowUp':
      return [0, -1];
    case 'ArrowDown':
      return [0, 1];
    default:
      return undefined;
  }
}

/** The board offset an arrow key nudges by (1, or 10 with ⇧); `undefined` for other keys or with modifiers. */
export function nudgeOffset(event: KeyPress): { dx: number; dy: number } | undefined {
  if (hasMod(event) || event.altKey) return undefined;
  const direction = arrowKeyDirection(event.key);
  if (!direction) return undefined;
  const step = event.shiftKey ? 10 : 1;
  return { dx: direction[0] * step, dy: direction[1] * step };
}

/** What a zoom key asks for: ⇧0 / ⇧1 / ⇧2 (single keys on), ⌘0, ⌘= / ⌘+ and ⌘- (left to the browser when it zooms the page); nothing with AltGraph held. */
export function zoomKeyCommand(event: KeyPress, keysOn: boolean, browserZooms = false): 'actual' | 'board' | 'selection' | 'fit' | 'in' | 'out' | undefined {
  if (event.getModifierState?.('AltGraph') === true) return undefined;
  const preset = zoomShortcutOf(event, keysOn);
  if (preset) return preset;
  if (!hasMod(event) || event.altKey || browserZooms) return undefined;
  if (event.key === '0' || (event.code === 'Digit0' && !event.shiftKey)) return 'actual';
  if (event.key === '=' || event.key === '+' || event.code === 'Equal' || event.code === 'NumpadAdd') return 'in';
  if (event.key === '-' || event.key === '_' || event.code === 'Minus' || event.code === 'NumpadSubtract') return 'out';
  return undefined;
}

/**
 * The next item when walking the reading order from the selection: the one
 * after (or before, `backwards`) the selected item furthest along that way,
 * the first (or last) when nothing in the order is selected, and
 * `undefined` past either end (focus leaves the board).
 */
export function nextInReadingOrder(order: readonly ElementId[], selected: readonly ElementId[], backwards: boolean): ElementId | undefined {
  if (order.length === 0) return undefined;
  const positions = selected.map((id) => order.indexOf(id)).filter((index) => index >= 0);
  if (positions.length === 0) return backwards ? order.at(-1) : order[0];
  const from = backwards ? Math.min(...positions) : Math.max(...positions);
  return order[from + (backwards ? -1 : 1)];
}

/**
 * The size step a bracket typed on its own (`]` thicker, `[` thinner, the
 * keys that bring a selection forward or back) asks of the pen in hand
 * while single keys are on; `0` for any other key or a layer shortcut.
 */
export function penSizeKeyStep(event: Pick<KeyboardEvent, 'key' | 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>, keysOn: boolean, apple: boolean = isApplePlatform()): 1 | -1 | 0 {
  const bare = layerOrderShortcutOf(event, keysOn, apple);
  if (bare === undefined || layerOrderShortcutOf(event, false, apple) !== undefined) return 0;
  return bare === 'front' ? 1 : -1;
}

/** True when a DOM node takes typing (its keys belong to the text, not the board). */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (typeof Element === 'undefined' || !(target instanceof Element)) return false;
  return target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"]') !== null;
}

/** What {@link fieldTakesUndo} reads of the focused element. */
export interface FieldFacts {
  /** Lower-case tag name. */
  tag: string;
  /** An input's `type` (lower case; `''` for none). */
  type: string;
  role: string | null;
  /** Content-editable, or a text box by role. */
  editable: boolean;
  /** A number field with nothing typed since its value was last committed, or an empty list search that hands undo on. */
  committed: boolean;
}

/** Input types that take text (their undo is the browser's). */
const TEXT_INPUT_TYPES: ReadonlySet<string> = new Set(['', 'text', 'search', 'url', 'email', 'tel', 'password']);

/** Whether the board's undo may run with focus on this element: everywhere but text fields, selects and number fields being typed in. */
export function fieldTakesUndo(field: FieldFacts): boolean {
  if (field.editable || field.tag === 'textarea' || field.tag === 'select') return false;
  if (field.tag !== 'input') return true;
  if (field.role === 'spinbutton' || field.type === 'number') return field.committed;
  return field.committed || !TEXT_INPUT_TYPES.has(field.type);
}

/** {@link FieldFacts} of a DOM node (the typing target itself, or the field it is in). */
function fieldFactsOf(target: EventTarget | null): FieldFacts | undefined {
  if (typeof Element === 'undefined' || !(target instanceof Element)) return undefined;
  const field = target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"]');
  if (field === null) return undefined;
  return {
    tag: field.tagName.toLowerCase(),
    type: field instanceof HTMLInputElement ? (field.getAttribute('type') ?? '').toLowerCase() : '',
    role: field.getAttribute('role'),
    editable: field.matches('[contenteditable=""], [contenteditable="true"], [role="textbox"]'),
    committed: field.hasAttribute('data-wb-committed') || field.hasAttribute(COMMITTED_FIELD_ATTRIBUTE),
  };
}

/** Whether Escape on a DOM node belongs to it: an expanded control (its menu is open), a toast, or the selection bar's open "More tools" card. */
export function keepsOwnEscape(target: EventTarget | null): boolean {
  if (typeof Element === 'undefined' || !(target instanceof Element)) return false;
  return target.closest(`[aria-expanded="true"], [data-toast], ${FOLD_OWNS_ESCAPE}`) !== null;
}

/** Whether a DOM node is in one of the page's bars (an F6 region other than the board). */
function inPageBar(target: EventTarget | null): boolean {
  if (typeof Element === 'undefined' || !(target instanceof Element)) return false;
  const region = target.closest('[data-wb-region]');
  return region !== null && region.getAttribute('data-wb-region') !== 'canvas';
}

/** True when a DOM node is inside a chrome popup (a menu, popover or dialog that handles its own keys). */
export function isChromePopupTarget(target: EventTarget | null): boolean {
  if (typeof Element === 'undefined' || !(target instanceof Element)) return false;
  const popup = target.closest('[role="menu"], [role="menubar"], [role="dialog"], [role="listbox"], [role="radiogroup"], [data-wb-popup]');
  return popup !== null && popup.closest('[data-wb-chrome]') !== null;
}

/** True when a DOM node is a chrome control (its Enter, Space, Tab and arrows stay native). */
export function isChromeTarget(target: EventTarget | null): boolean {
  if (typeof Element === 'undefined' || !(target instanceof Element)) return false;
  return target.closest('[data-wb-chrome]') !== null;
}

/* ------------------------------------------------------------------------ */
/* Arrow-key panning                                                        */
/* ------------------------------------------------------------------------ */

/** Screen pixels per second while an arrow key pans the view (×3 with ⇧). */
export const ARROW_PAN_SPEED = 800;

/** Pans the view smoothly while arrow keys are held. */
function createArrowPanner(): { press(code: string, key: string, fast: boolean): void; release(code: string): void; stop(): void } {
  const held = new Map<string, { way: readonly [number, number]; fast: boolean }>();
  let frame: number | undefined;
  let last = 0;
  const step = (time: number): void => {
    const elapsed = Math.max(0, Math.min(time - last, 50)) / 1000;
    last = time;
    let dx = 0;
    let dy = 0;
    for (const entry of held.values()) {
      const distance = (entry.fast ? ARROW_PAN_SPEED * 3 : ARROW_PAN_SPEED) * elapsed;
      dx += entry.way[0] * distance;
      dy += entry.way[1] * distance;
    }
    if (dx !== 0 || dy !== 0) setCamera(panBy(useCamera.getState().camera, -dx, -dy));
    frame = held.size > 0 ? requestAnimationFrame(step) : undefined;
  };
  return {
    press(code, key, fast) {
      const way = arrowKeyDirection(key);
      if (!way) return;
      held.set(code, { way, fast });
      if (frame === undefined) {
        last = performance.now();
        frame = requestAnimationFrame(step);
      }
    },
    release(code) {
      held.delete(code);
    },
    stop() {
      held.clear();
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
    },
  };
}

/* ------------------------------------------------------------------------ */
/* Commands the keys run                                                    */
/* ------------------------------------------------------------------------ */

/** What editing a selected element's words starts (`undefined`: it has none, or cannot be edited). */
export function editTargetFor(element: BoardElement): TextEditTarget | undefined {
  switch (element.type) {
    case 'note':
    case 'shape':
    case 'text':
    case 'container':
    case 'html':
      return { kind: 'element', id: element.id };
    case 'arrow':
      return { kind: 'arrow-label', id: element.id };
    case 'table': {
      const row = tableRowIds(element)[0];
      const col = tableColumnIds(element)[0];
      return row !== undefined && col !== undefined ? { kind: 'cell', id: element.id, row, col } : undefined;
    }
    default:
      return undefined;
  }
}

/** The words said after an item reached in a group of `group` (none when it is alone, or was selected already). */
function inGroupWords(element: BoardElement, group: ReadonlySet<ElementId>, before: readonly ElementId[]): string {
  if (group.size < 2 || before.includes(element.id)) return '';
  const tool = useTool.getState();
  const readOnly = !canEditBoard();
  const action = itemKeyAction(element, true, !readOnly);
  const goesIn = returnGoesIntoGroup(boardElements(), element.id, group, {
    commenting: tool.commentMode,
    readOnly,
    placing: placementHint(tool.tool) !== undefined,
    connecting: tool.tool === 'arrow' && isFramedBoxElement(element),
    acts: action !== undefined && action !== 'play',
  });
  return inGroupMessage(group.size, goesIn ? hintKeyNames().enter : undefined);
}

/**
 * Selects one item, brings it into view and says what it is (with a screen
 * sketch's parts, a form answer's question) and its keys. With `groups`,
 * its whole group is selected (the item first, so Return goes in from it)
 * and said last.
 */
export function focusItem(id: ElementId, groups = false): void {
  const state = useBoard.getState();
  const element = state.byId.get(id);
  if (!element) return;
  const before = useSelection.getState().ids;
  const group = groups ? expandSelectionToGroups(boardElements(), new Set([id]), before) : new Set([id]);
  const inGroup = inGroupWords(element, group, before);
  useSelection.getState().select([id, ...[...group].filter((other) => other !== id)]);
  revealElements([element]);
  const hints = hintsForCurrentItem(id);
  const extra = [element.type === 'table' ? tableColorKey(element) : screenSketchSummary(element), itemDetails(boardElements(), element.id), describeAnswer(element, boardElements()) ?? '', hints, inGroup];
  announceItem(describeElement(element, state.byId, currentMeasures()), extra.filter((words) => words !== '').join(' '));
}

/** Walks the reading order from the item the keyboard is on (else the selection); `false` past either end (the key then does its native thing). */
function walkReadingOrder(backwards: boolean): boolean {
  const order = orderElementsForReading(boardElements(), currentMeasures()).map((element) => element.id);
  const selected = useSelection.getState().ids;
  const current = useCurrentItemHints.getState().id;
  const next = nextInReadingOrder(order, current !== null && selected.includes(current) ? [current] : selected, backwards);
  if (next === undefined) {
    if (useSelection.getState().ids.length > 0) useSelection.getState().clear();
    return false;
  }
  focusItem(next, true);
  return true;
}

/** Jumps to the first or last item in reading order. */
function jumpReadingOrder(last: boolean): boolean {
  const order = orderElementsForReading(boardElements(), currentMeasures());
  const target = last ? order.at(-1) : order[0];
  if (!target) return false;
  focusItem(target.id, true);
  return true;
}

/** What Enter (`enter`), or F2, does to an item selected alone. */
export type ItemKeyAction = 'open' | 'play' | 'use' | 'run-again' | 'edit' | 'locked';

/**
 * What Enter (`enter`) or F2 does to an item selected alone: open a link
 * card; on Enter, play or pause a video, use an embed that runs or run one stopped for taking the
 * keyboard again (on any board, even locked); edit its words (`editable`
 * board, unlocked) or say it is locked; or nothing.
 */
export function itemKeyAction(element: BoardElement, enter: boolean, editable: boolean): ItemKeyAction | undefined {
  if (element.type === 'link') return 'open';
  if (element.type === 'image' && element.video !== undefined && enter) return 'play';
  if (element.type === 'html' && enter) {
    const embed = embedEnterAction(element);
    if (embed !== undefined) return embed;
  }
  if (editable && editTargetFor(element) !== undefined) return isElementLocked(element) ? 'locked' : 'edit';
  if (element.type === 'image' && element.href !== undefined && enter) return 'open';
  return undefined;
}

/** Enter / F2 on an item selected alone: does its {@link itemKeyAction}. */
function actOnSelection(enter: boolean): boolean {
  const ids = selectedIds();
  if (ids.size !== 1) return false;
  const [id] = ids;
  const element = id === undefined ? undefined : useBoard.getState().byId.get(id);
  if (!element) return false;
  switch (itemKeyAction(element, enter, canEditBoard())) {
    case 'open':
      if (element.type === 'link') openLink(element.href);
      else if (element.type === 'image' && element.href !== undefined) openLink(element.href);
      return true;
    case 'play':
      toggleVideo(element.id);
      return true;
    case 'use':
      return enterEmbed(element.id);
    case 'run-again':
      runEmbedAgain(element.id);
      return true;
    case 'locked':
      refuse(LOCKED_MESSAGE);
      return true;
    case 'edit': {
      const target = editTargetFor(element);
      if (!target) return false;
      noteHintUsed('edit');
      useSelection.getState().edit(target);
      return true;
    }
    default:
      return false;
  }
}

/**
 * Enter / ⇧Enter / F2 on the selection: first steps into or out of groups
 * (`group-keys.ts`; not in comment mode), then acts on the item selected
 * alone.
 */
function enterSelection(event: KeyboardEvent): boolean {
  const enter = event.key === 'Enter';
  if (!useTool.getState().commentMode) {
    const byId = useBoard.getState().byId;
    const ids = useSelection.getState().ids.filter((id) => byId.has(id));
    const focus = ids[0] === undefined ? undefined : byId.get(ids[0]);
    const acts = focus !== undefined && itemKeyAction(focus, enter, canEditBoard()) !== undefined;
    const step = groupKeyStep(boardElements(), ids, { enter, shift: event.shiftKey, repeat: event.repeat, acts });
    if (step !== undefined) {
      if ('select' in step) useSelection.getState().select([...step.select]);
      if (step.done) {
        if ('announce' in step) announce(step.announce === 'group' ? groupSelectedMessage(step.select.size) : selectionCountMessage(1));
        return true;
      }
    }
  }
  return actOnSelection(enter);
}

/** Enter with a placing tool armed: places one where there is room beside the selection or in view (a vote: the middle of the view). */
function placeWithTool(): boolean {
  const tool = useTool.getState();
  switch (tool.tool) {
    case 'note':
      return placeElement(createNoteAt(snappedNoteCenter(pointWithRoom('note'), boardSnaps(), hitContext())), { label: uiText('Add note') });
    case 'text':
      return placeElement(createTextAt(pointWithRoom('text')), { label: uiText('Add text') });
    case 'shape':
      return placeElement(createShapeAt(tool.shapeKind, pointWithRoom(tool.shapeKind)), { label: uiText('Add shape') });
    case 'container':
      return placeElement(createContainer({ ...pointWithRoom('container'), ...DEFAULT_PLACE_SIZE }), { label: uiText('Add section') });
    case 'table':
      return placeElement(createTableAt(pointWithRoom('table')), { label: uiText('Add table') });
    case 'sticker': {
      if (tool.sticker === undefined) return false;
      const at = tool.sticker.art === FACE_STICKER_ART ? viewCenter() : roomForNewItem({ w: DEFAULT_STICKER_SIZE, h: DEFAULT_STICKER_SIZE }, []);
      return placeSticker(tool.sticker, at) !== undefined;
    }
    default:
      return false;
  }
}

/**
 * Return on the board's entry stop. In comment mode it comments on an empty
 * spot (with Shift, or when the board is empty); with a placing tool it
 * places one; otherwise, and in comment mode without Shift, it goes onto the
 * board at the item selected alone, else the item the keyboard was last on,
 * else the first in reading order. `false` when there is nothing to go to.
 */
export function enterBoardFromStop(shift: boolean): boolean {
  const tool = useTool.getState();
  const order = orderElementsForReading(boardElements(), currentMeasures());
  if (tool.commentMode) {
    if (shift || order.length === 0) return commentKeys?.enter({ altKey: false, shiftKey: true, metaKey: false, ctrlKey: false, repeat: false }) ?? false;
  } else if (canEditBoard() && placementHint(tool.tool) !== undefined) return placeWithTool();
  const ids = useSelection.getState().ids;
  const last = useBoardEntry.getState().last;
  const only = ids.length === 1 ? order.find((element) => element.id === ids[0]) : undefined;
  const current = only ?? order.find((element) => element.id === last) ?? order[0];
  if (current === undefined) return false;
  focusBoardHome();
  focusItem(current.id);
  noteBoardEntered();
  return true;
}

/** The point to create a tool's new item at so that it lands where there is room beside the selection or in view. */
function pointWithRoom(kind: Parameters<typeof newItemBox>[0]): Point {
  const box = newItemBox(kind);
  const middle = roomForNewItem({ w: box.w, h: box.h }, []);
  return { x: middle.x - box.w / 2 - box.x, y: middle.y - box.h / 2 - box.y };
}

/**
 * Escape from the selection's bar goes back to the selection on the board
 * and keeps it (and a picked layer, said again). `true` when it did.
 */
function escapeFromSelectionBar(target: EventTarget | null): boolean {
  const selection = useSelection.getState();
  if (!isInSelectionBar(target) || isTypingTarget(target) || keepsOwnEscape(target) || isChromePopupTarget(target)) return false;
  if (selection.ids.length === 0 || selection.editing !== null || selection.cropping !== null) return false;
  focusBoardHome();
  sayPickedLayer();
  return true;
}

/** What comment mode does with Return and Escape, handed over while comments are wired up. */
export interface CommentModeKeys {
  /** Handles Return in comment mode; false when it is not for comments. */
  enter(event: Pick<KeyboardEvent, 'altKey' | 'shiftKey' | 'metaKey' | 'ctrlKey' | 'repeat'>): boolean;
  /** Closes the open comment card; false when none is open. */
  closeOpen(): boolean;
  /** Ends comment mode, asking first when marks drawn there are not posted. */
  leave(): void;
  /** Marks drawn in comment mode wait to be posted. */
  marking(): boolean;
}

let commentKeys: CommentModeKeys | null = null;

/** Hands comment mode's Return and Escape to the board's keys; returns a function that takes them back. */
export function setCommentModeKeys(keys: CommentModeKeys): () => void {
  commentKeys = keys;
  return () => {
    if (commentKeys === keys) commentKeys = null;
  };
}

/** Whether a key's target is the board itself (its focus home, or inside an item), as opposed to the entry stop or a control. */
function isOnBoard(target: EventTarget | null): boolean {
  return typeof Element !== 'undefined' && target instanceof Element && (target.classList.contains('wb-surface') || target.closest('.wb-elements') !== null);
}

/**
 * Escape: leaves editing, then cropping, then comment mode, then the
 * selection (from the board, for its entry stop), then the tool.
 */
function escapeStep(target: EventTarget | null): boolean {
  const selection = useSelection.getState();
  if (selection.editing !== null) {
    selection.edit(null);
    return true;
  }
  if (selection.cropping !== null) {
    selection.setCropping(null);
    return true;
  }
  const tool = useTool.getState();
  // In comment mode an open card closes first; then the mode ends, the selection kept.
  if (tool.commentMode) {
    if (!(commentKeys?.closeOpen() ?? false)) {
      if (commentKeys) commentKeys.leave();
      else tool.setCommentMode(false);
    }
    return true;
  }
  if (selection.ids.length > 0) {
    selection.clear();
    noteHintUsed('leave');
    // The stop says where the keyboard is as it takes the focus.
    if (isOnBoard(target)) boardStopElement()?.focus({ preventScroll: true });
    else announce(NOTHING_SELECTED_MESSAGE);
    return true;
  }
  if (tool.tool !== 'select') {
    tool.pick({ tool: 'select' });
    announce(toolNameMessage(uiText('Select')));
    return true;
  }
  return false;
}

/** Opens the context menu from the keyboard: at the selection, else in the middle of the view. */
export function openContextMenuFromKeyboard(): void {
  const camera = useCamera.getState();
  const surface = typeof document !== 'undefined' ? document.querySelector('.wb-surface') : null;
  const rect = surface?.getBoundingClientRect();
  const left = rect?.left ?? 0;
  const top = rect?.top ?? 0;
  const selected = boardElements().filter((element) => selectedIds().has(element.id));
  const bounds = selected.length > 0 ? contentBounds(selected) : undefined;
  const boardPoint: Point = bounds ? { x: bounds.x + Math.min(40 / camera.camera.zoom, bounds.w / 2), y: bounds.y + Math.min(24 / camera.camera.zoom, bounds.h / 2) } : viewCenter();
  const screen = { x: (boardPoint.x - camera.camera.x) * camera.camera.zoom, y: (boardPoint.y - camera.camera.y) * camera.camera.zoom };
  const clamp = (value: number, size: number): number => Math.min(Math.max(value, 8), Math.max(8, size - 8));
  const at = { x: left + clamp(screen.x, camera.width), y: top + clamp(screen.y, camera.height) };
  useContextMenu.getState().show({ at, kind: selected.length > 0 ? 'items' : 'board', board: boardPoint, keyboard: true });
}

/** ⌘A and the menu's Select all: every unlocked item (every item on a read-only board). */
export function selectEverything(): void {
  if (canEditBoard()) {
    selectAll();
    return;
  }
  const ids = boardElements().map((element) => element.id);
  useSelection.getState().select(ids);
  announce(selectionCountMessage(ids.length));
}

/* ------------------------------------------------------------------------ */
/* Install                                                                  */
/* ------------------------------------------------------------------------ */

/**
 * The list keys and ⇧⌘U on a selection: on one text item they start typing
 * into all of its text and toggle the list or open the link field; ⇧⌘U on
 * one picture opens its link field. A locked selection says so. Returns
 * whether the key was taken.
 */
function selectionTextKeys(listKind: 'ul' | 'ol' | undefined, linkKey: boolean, repeat: boolean): boolean {
  const { byId } = useBoard.getState();
  const items = useSelection.getState().ids.flatMap((id) => byId.get(id) ?? []);
  if (items.length === 0) return false;
  if (items.every(isElementLocked)) {
    if (!repeat) refuse(LOCKED_MESSAGE);
    return true;
  }
  const only = items.length === 1 ? items[0] : undefined;
  if (only !== undefined && isRichTextItem(only)) {
    if (!repeat) {
      typeIntoWhole(only.id, (root) =>
        listKind !== undefined ? root.dispatchEvent(new CustomEvent(LIST_PRESS_EVENT, { detail: listKind })) : document.dispatchEvent(new CustomEvent(LINK_CHORD_EVENT)),
      );
    }
    return true;
  }
  if (!linkKey || only?.type !== 'image' || useSelection.getState().layer !== null) return false;
  if (!repeat) document.dispatchEvent(new CustomEvent(PICTURE_LINK_KEY_EVENT));
  return true;
}

/** Whether any of the items carries text with a size (a note, shape, text or table). */
function hasSizedText(ids: readonly ElementId[]): boolean {
  const { byId } = useBoard.getState();
  return ids.some((id) => {
    const type = byId.get(id)?.type;
    return type === 'note' || type === 'shape' || type === 'text' || type === 'table';
  });
}

/** After a key command run from a control: brings focus back to the board when {@link focusAfterKeyCommand} says so. */
function settleKeyFocus(control: HTMLElement, selectedBefore: readonly ElementId[]): void {
  const selection = useSelection.getState();
  const where = focusAfterKeyCommand({
    stillThere: control.isConnected,
    stillFocused: document.activeElement === control,
    focusLost: document.activeElement === null || document.activeElement === document.body,
    inSelectionBar: isInSelectionBar(control),
    selectionChanged: selection.ids.length !== selectedBefore.length || selection.ids.some((id, index) => id !== selectedBefore[index]),
    somethingSelected: selection.ids.length > 0,
    editing: selection.editing !== null,
  });
  if (where === 'board') focusBoardHome();
}

/** Installs the board's keyboard shortcuts; returns a function that removes them. */
export function installKeyboard(): () => void {
  if (typeof window === 'undefined') return () => {};
  const panner = createArrowPanner();

  const releaseHand = (): void => {
    useTool.getState().setHandOverride(false);
  };
  /** Closing an item's text left the board's focus on the page's body, to be taken back (see `stopEditFocus`). */
  let homeOwed = false;

  const onKeyDown = (event: KeyboardEvent): void => {
    if (!useBoard.getState().revealed || useShortcutSheet.getState().open) return;
    if (event.defaultPrevented || isComposingKey(event)) return;
    let target = event.target;
    const selection = useSelection.getState();
    const history = undoKeyCommand(event);
    const field = fieldFactsOf(target);
    const undoHeld = field !== undefined && !fieldTakesUndo(field);

    if (history === 'undo' && selection.cropping !== null && selection.editing === null && !undoHeld) {
      event.preventDefault();
      cancelCrop();
      return;
    }

    // Text being typed keeps its keys (⌘D still must not bookmark the page).
    if ((isTypingTarget(target) && (history === undefined || undoHeld)) || selection.editing !== null) {
      if (isDuplicateShortcut(event)) event.preventDefault();
      if (event.key === 'Escape' && selection.editing !== null && !isTypingTarget(target)) {
        selection.edit(null);
        event.preventDefault();
      }
      return;
    }
    // A committed number field in a popup still hands undo to the board.
    if (isChromePopupTarget(target) && !(history !== undefined && field !== undefined)) return;
    const onChrome = isChromeTarget(target);
    let onBody = target === document.body || target === document.documentElement;
    if (onBody && homeOwed) {
      homeOwed = false;
      focusBoardHome();
      target = document.activeElement;
      onBody = target === document.body;
    }
    const keysOn = usePreferences.getState().letterKeys;
    const editable = canEditBoard();
    const focused = document.activeElement;
    const selectedBefore = selection.ids;
    const run = (done: boolean | void = true): void => {
      if (done === false) return;
      event.preventDefault();
      if (focused instanceof HTMLElement && focused !== document.body && !focused.classList.contains('wb-surface') && !isBoardStop(focused)) {
        requestAnimationFrame(() => settleKeyFocus(focused, selectedBefore));
      }
    };

    if (isBoardStop(target) && !hasMod(event) && !event.altKey) {
      // Tab passes the board by.
      if (event.key === 'Tab') return;
      if (event.key === 'Enter') {
        run(!event.repeat && enterBoardFromStop(event.shiftKey));
        return;
      }
    }

    if (screenPartKeys(event, keysOn, onChrome) || layerKeys(event, keysOn, onChrome)) {
      run();
      return;
    }
    const pageStep = onChrome ? undefined : pageStepKey(event);
    if (pageStep !== undefined) {
      const pages = listedPages();
      if (pages.length > 1) {
        run();
        const next = pages[pages.findIndex((page) => page.id === useBoard.getState().page) + pageStep];
        if (next !== undefined && !event.repeat) openPage(next.id);
        return;
      }
    }
    if (history) {
      run();
      if (history === 'undo') undo();
      else redo();
      return;
    }
    const mark = markShortcutOf(event);
    if (mark && toggleSelectionMark(mark, event.repeat)) {
      run();
      return;
    }
    const sizeStep = editable ? textSizeKeyStep(event) : undefined;
    if (sizeStep !== undefined && hasSizedText(selection.ids)) {
      run();
      stepTextSize(sizeStep);
      return;
    }
    const listKind = editable ? listKeyOf(event) : undefined;
    const linkKey = editable && isSelectionLinkShortcut(event);
    if ((listKind !== undefined || linkKey) && selection.ids.length > 0 && selectionTextKeys(listKind, linkKey, event.repeat)) {
      run();
      return;
    }
    if (isContextMenuKey(event)) {
      run();
      if (selection.ids.length > 0) noteHintUsed('menu');
      openContextMenuFromKeyboard();
      return;
    }
    if (isSelectAllShortcut(event)) {
      run();
      selectEverything();
      return;
    }
    if (isDuplicateShortcut(event)) {
      run();
      if (!event.repeat && selection.ids.length > 0) duplicateSelectionNow();
      return;
    }
    const grouping = groupingKeyCommand(event);
    if (grouping) {
      run();
      if (grouping === 'group') groupSelection();
      else ungroupSelection();
      return;
    }
    if (isLockShortcut(event)) {
      if (selection.ids.length === 0) return;
      run();
      toggleLockSelection();
      return;
    }
    const edge = alignShortcutOf(event);
    if (edge && selection.ids.length > 0) {
      run();
      alignSelectionTo(edge);
      return;
    }
    const layer = layerOrderShortcutOf(event, keysOn);
    if (layer && selection.ids.length > 0) {
      run();
      arrangeSelection(layer);
      return;
    }
    const penStep = penSizeKeyStep(event, keysOn);
    if (penStep !== 0 && selection.ids.length === 0 && useTool.getState().tool === 'pen' && !useTool.getState().commentMode) {
      run();
      if (!event.repeat) stepPenSize(penStep);
      return;
    }
    const zoom = zoomKeyCommand(event, keysOn, pageZooms());
    if (zoom) {
      run();
      stopCameraGlideAloud();
      if (zoom === 'actual') zoomTo(1);
      else if (zoom === 'board' || zoom === 'fit') fitBoard();
      else if (zoom === 'selection') fitSelection();
      else zoomStep(zoom === 'in' ? 1 : -1);
      announceZoom();
      return;
    }

    switch (event.key) {
      case 'Delete':
      case 'Backspace':
        if (hasMod(event) || event.altKey || selection.ids.length === 0) return;
        run();
        if (!event.repeat) deleteSelection();
        return;
      case 'Escape': {
        if (keepsOwnEscape(target)) return;
        const stepped = escapeStep(target);
        if (inPageBar(target)) {
          focusBoardHome();
          run();
        } else if (stepped) run();
        return;
      }
      case 'Enter':
      case 'F2':
        if (onChrome || onBody || hasMod(event)) return;
        if (event.key === 'Enter' && commentKeys?.enter(event) === true) {
          run();
          return;
        }
        if (event.altKey) return;
        if (event.key === 'Enter' && editable && placementHint(useTool.getState().tool) !== undefined && !useTool.getState().commentMode) run(placeWithTool());
        else if (selection.ids.length > 0) run(enterSelection(event));
        return;
      case 'Tab':
        if (onChrome || onBody || hasMod(event) || event.altKey) return;
        run(walkReadingOrder(event.shiftKey));
        return;
      case 'Home':
      case 'End':
        if (onChrome || onBody || hasMod(event) || event.altKey || event.shiftKey) return;
        run(jumpReadingOrder(event.key === 'End'));
        return;
      case ' ':
        if (onChrome || hasMod(event) || event.altKey) return;
        run();
        if (useInteraction.getState().transform === null) useTool.getState().setHandOverride(true);
        return;
      default:
        break;
    }

    if (arrowKeyDirection(event.key) && !onChrome) {
      const commenting = useTool.getState().commentMode;
      const way = commenting || !editable ? undefined : routeKeyWay(event);
      const bowed = way === undefined ? undefined : keyBowedArrow(event.key);
      if (bowed !== undefined) {
        run();
        if (useInteraction.getState().transform === null) bowArrowByKeys(bowed, event.key === 'ArrowUp', event.shiftKey, event.repeat, way?.[0] ?? 0);
        return;
      }
      const bent = way === undefined ? undefined : keyBentArrow(event.key);
      if (way !== undefined && bent !== undefined) {
        run();
        if (useInteraction.getState().transform === null) moveArrowLegByKeys(bent, way, event.shiftKey, event.repeat);
        return;
      }
      const turn = commenting ? undefined : rotationKeyStep(event);
      if (turn !== undefined) {
        if (selection.ids.length === 0 || !editable) return;
        run();
        noteHintUsed('turn');
        rotateSelectionBy(turn, 'turn-keys');
        return;
      }
      const resize = commenting || !editable || selection.ids.length === 0 ? undefined : resizeKeyStep(event);
      if (resize !== undefined) {
        run();
        if (useInteraction.getState().transform !== null) return;
        noteHintUsed('resize');
        resizeSelectionByKeys(resize.dw, resize.dh, event.repeat);
        return;
      }
      const nudge = nudgeOffset(event);
      if (!nudge) return;
      run();
      if (selection.ids.length === 0 || !editable) panner.press(event.code, event.key, event.shiftKey);
      else nudgeSelection(nudge.dx, nudge.dy, 'nudge-keys');
      return;
    }

    if (isCommentModeShortcut(event, keysOn)) {
      const session = maybeSession();
      if (!session?.comments || !session.canComment) return;
      run();
      const tool = useTool.getState();
      if (tool.commentMode) markCommentModeLeaving();
      if (session.shell) session.shell.requestCommentMode(!tool.commentMode);
      else if (tool.commentMode && commentKeys) commentKeys.leave();
      else tool.setCommentMode(!tool.commentMode);
      return;
    }

    const shortcut = toolShortcutOf(event, { enabled: keysOn, readOnly: !editable });
    if (shortcut) {
      run();
      // A board tool ends comment mode: with marks not posted, it asks first and the tool waits.
      if (useTool.getState().commentMode && commentKeys?.marking()) {
        commentKeys.leave();
        return;
      }
      const painting = shortcut.tool === 'pen' && useDrawingPaint.getState().on !== null;
      if (shortcut.tool === 'pen' && pickWhilePainting({ tool: 'pen', ...(shortcut.pen !== undefined ? { pen: shortcut.pen } : {}) }, 'keys')) return;
      const tool = useTool.getState();
      const same =
        tool.tool === shortcut.tool && (shortcut.tool !== 'shape' || shortcut.kind === undefined || shortcut.kind === tool.shapeKind) && (shortcut.pen === undefined || shortcut.pen === tool.kit.pen);
      if (same && shortcut.tool !== 'select' && !painting) {
        tool.pick({ tool: 'select' });
        announce(afterMoveCanceled(toolNameMessage(uiText('Select'))));
        return;
      }
      if (shortcut.tool === 'sticker') tool.armSticker(tool.sticker);
      else tool.pick(shortcut.kind !== undefined ? { tool: shortcut.tool, kind: shortcut.kind } : shortcut.pen !== undefined ? { tool: shortcut.tool, pen: shortcut.pen } : { tool: shortcut.tool });
      announce(afterMoveCanceled(toolNameMessage(shortcut.label)));
    }
  };

  const onKeyUp = (event: KeyboardEvent): void => {
    if (!useBoard.getState().revealed) return;
    if (event.key === ' ') releaseHand();
    if (arrowKeyDirection(event.key)) panner.release(event.code);
  };
  const onBlur = (): void => {
    releaseHand();
    panner.stop();
  };
  const onVisibility = (): void => {
    if (document.visibilityState === 'hidden') onBlur();
  };

  // Taken while capturing, before a tooltip open on the focused button keeps the key.
  const onBarEscape = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || event.defaultPrevented || isComposingKey(event) || !useBoard.getState().revealed) return;
    if (escapeFromSelectionBar(event.target)) event.preventDefault();
  };

  const stopFollowing = followLastBoardItem();
  // Once an item's text closes, the keyboard is back on the board unless something else took it: the editor is gone
  // and focus would otherwise rest on the page's body, where the board's walking keys are not taken. A key that comes
  // before the task runs settles it first.
  const stopEditFocus = useSelection.subscribe((state, before) => {
    if (before.editing === null || state.editing !== null) return;
    homeOwed = true;
    setTimeout(() => {
      if (homeOwed && document.hasFocus() && (document.activeElement === null || document.activeElement === document.body)) focusBoardHome();
      homeOwed = false;
    });
  });
  window.addEventListener('keydown', onBarEscape, true);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  document.addEventListener('visibilitychange', onVisibility);
  // The Edit menu's Select all picks every item, as ⌘A does.
  const apple = isApplePlatform();
  const stopEditMenuSelectAll = selectAllFromEditMenu(document, (focused) => pressSelectAll(focused, apple));
  // Comment mode left by picking a tool in it (or the comment key) is said, after what the key itself says, unless the board sits in a nested frame.
  const stopCommentModeOff = useTool.subscribe((state, previous) => {
    if (previous.commentMode && !state.commentMode && commentModeLeftOnPurpose() && window.parent === window.top) queueMicrotask(() => announce(COMMENT_MODE_OFF_MESSAGE));
  });
  return () => {
    stopEditMenuSelectAll();
    stopCommentModeOff();
    stopFollowing();
    stopEditFocus();
    window.removeEventListener('keydown', onBarEscape, true);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onBlur);
    document.removeEventListener('visibilitychange', onVisibility);
    onBlur();
  };
}

/**
 * Keys of a screen sketch's parts: Enter on a selected screen picks its
 * first part; while one is picked, Enter goes into it, Delete hides it,
 * arrows move it (⇧: ×10), Escape goes back out, and whole-screen commands
 * (the layer order keys among them) are held. `true` when a key was taken.
 */
function screenPartKeys(event: KeyboardEvent, keysOn: boolean, onChrome: boolean): boolean {
  if (arrowKeyDirection(event.key) === undefined) settleNudge();
  if (pickedScreenPart() === undefined) {
    if (deleteAfterHide(event.key, event.repeat)) return true;
    return event.key === 'Enter' && !onChrome && !event.repeat && !hasMod(event) && !event.altKey && !event.shiftKey && !useTool.getState().commentMode && enterFirstScreenPart();
  }
  if (isDuplicateShortcut(event) || groupingKeyCommand(event) !== undefined || rotationKeyStep(event) !== undefined || layerOrderShortcutOf(event, keysOn) !== undefined) {
    holdWholeScreen(event.repeat);
    return true;
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    if (!event.repeat) hidePickedPart();
    return true;
  }
  if (onChrome) return false;
  if (arrowKeyDirection(event.key) !== undefined) {
    const step = nudgeOffset(event);
    if (step === undefined) holdWholeScreen(event.repeat);
    else nudgePickedPart(step.dx, step.dy);
    return true;
  }
  if (event.key === 'Enter' && !event.repeat && !hasMod(event) && !event.altKey && !event.shiftKey) return enterPickedPart();
  return event.key === 'Escape' && !event.repeat && leaveScreenPart();
}

/**
 * Keys of a drawing's layers: Enter on a selected drawing picks its first
 * layer; while one is picked, Delete hides it, the layer order keys move
 * it, arrows move it, ⌘/Ctrl arrows resize it, Escape goes back to the
 * whole drawing and whole-drawing commands are held. `true` when a key was taken.
 */
function layerKeys(event: KeyboardEvent, keysOn: boolean, onChrome: boolean): boolean {
  if (arrowKeyDirection(event.key) === undefined) settleLayerKeys();
  if (deleteAfterHide(event.key, event.repeat)) return true;
  if (pickedDrawingLayer() === undefined)
    return event.key === 'Enter' && !onChrome && !event.repeat && !hasMod(event) && !event.altKey && !event.shiftKey && !useTool.getState().commentMode && enterFirstLayer();
  if (isDuplicateShortcut(event) || groupingKeyCommand(event) !== undefined || rotationKeyStep(event) !== undefined) {
    holdWholeDrawing(event.repeat);
    return true;
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    if (!event.repeat) runLayerAction('hide');
    return true;
  }
  const order = layerOrderShortcutOf(event, keysOn);
  if (order !== undefined) {
    if (!event.repeat) runLayerAction(order);
    return true;
  }
  if (onChrome) return false;
  const resize = useTool.getState().commentMode ? undefined : resizeKeyStep(event);
  if (resize !== undefined) {
    resizePickedLayer(resize.dw !== 0 ? resize.dw : resize.dh);
    return true;
  }
  const nudge = useTool.getState().commentMode ? undefined : nudgeOffset(event);
  if (nudge !== undefined) {
    nudgePickedLayer(nudge.dx, nudge.dy);
    return true;
  }
  if (arrowKeyDirection(event.key) !== undefined) return true;
  return event.key === 'Escape' && !event.repeat && leaveLayer();
}
