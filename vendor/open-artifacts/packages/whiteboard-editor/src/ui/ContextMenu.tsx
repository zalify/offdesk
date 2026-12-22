/**
 * The board's context menu. {@link BoardContextMenu} wraps the surface and
 * opens the menu on a right-click or a touch long-press; the keyboard
 * (Menu key, ⇧F10) and the selection bar's More button open it through the
 * same store (`useContextMenu`).
 *
 * - On items (also the selection bar's More actions): open link, rename a
 *   section, table rows and columns and heat maps, lock; cut, copy, copy a
 *   link, paste, duplicate; move (within the page or to another), connect,
 *   reshape an arrow, select more; layer order, group, ungroup, tidy up;
 *   delete; ask the agent (when one is connected).
 * - On the empty board: paste, select all, fit the board, add a note here,
 *   ask the agent.
 *
 * A command that cannot run stays in the menu, disabled, with the reason
 * as its tooltip.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { Menu as BaseMenu } from '@base-ui/react/menu';
import {
  GROUPING_REFUSALS,
  MAX_PAGES,
  arrowBow,
  arrowNeedsEndsMessage,
  boardPages,
  expandSelectionToGroups,
  hitSlop,
  imageAltText,
  isElementLocked,
  planGroupSelection,
  planUngroupSelection,
  quoteSpokenText,
  tableColumnIds,
  tableRowIds,
  type BoardContent,
  type ElementId,
  type TableAxis,
} from '@openartifactsai/whiteboard-core';
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { surfaceRef } from '../canvas/BoardSurface.tsx';
import { focusBoardHome } from '../elements/embed-control.ts';
import { PAGE_MESSAGES, sendSelectionToPage } from '../services/pages.ts';
import { announceZoom, stopCameraGlideAloud } from '../services/viewport.ts';
import { screenToBoard, type Point } from '../lib/camera.ts';
import { TABLE_HEAT_LABELS, heatRefusal, takesRowHeat } from '../lib/table-heat.ts';
import { TABLE_CELL_MENU_WORDS, TABLE_LINE_WORDS, TABLE_MOVE_COMMANDS, TABLE_MOVE_WORDS, tableCellMenuShape, tableMoveTarget, type TableCellPlace, type TableMoveCommand } from '../lib/table-lines.ts';
import { isApplePlatform, modKey } from '../lib/tools.ts';
import { useContextMenu, type MenuCell, type MenuKind } from '../selection/menu-store.ts';
import { useInteraction } from '../selection/store.ts';
import {
  snapWords,
  TIDY_REFUSAL,
  arrangedContent,
  arrangeSelection,
  boardElements,
  canEditBoard,
  canTidy,
  deleteSelection,
  duplicateSelectionNow,
  groupSelection,
  groupingRefusal,
  onlyArrowsMissingEnds,
  runTableCellCommand,
  tableCellRefusals,
  tidySelection,
  toggleBoardSnap,
  toggleLockSelection,
  ungroupSelection,
  type TableCellCommand,
} from '../services/actions.ts';
import { useAgent } from '../services/agent.ts';
import { layerActionRefusals, layeredDrawing, layersAt, rightClickWhilePicked, runLayerAction, usePickedLayer, type PickedDrawingLayer } from '../services/drawing-layers.ts';
import { LAYERS_UNDER_POINTER, LAYER_MESSAGES } from '../lib/layer-picking.ts';
import { ALT_TEXT_MESSAGES, EMPTY_BOARD_MESSAGE, LOCKED_MESSAGE, READ_ONLY_MESSAGE } from '../services/announce.ts';
import { INTERNAL_PASTE_ONLY_MESSAGE, canPasteFromMenu, closeOnPasteKey, copySelectionCommand, holdMenuPastePoint, pasteFromMenu } from '../services/clipboard.ts';
import { selectEverything, isTypingTarget } from '../services/keyboard.ts';
import { moveTableCellLine, setTableHeadRow, setTableLineHeat, toggleTableLineHeat } from '../services/table-edits.ts';
import { VIEW_WORDS, centerViewOn, contentBounds, fitBoard, viewCenter } from '../services/navigation.ts';
import { useAltTextField } from '../state/alt-text.ts';
import { useAsk } from '../state/ask.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { usePreferences } from '../state/preferences.ts';
import { useSelection } from '../state/selection.ts';
import { effectiveTool, useTool } from '../state/tool.ts';
import { elementIdAt } from '../tools/gesture.ts';
import { boardSnaps, createNoteAt, placeElement } from '../tools/place.ts';
import { snappedNoteCenter } from '../tools/snap.ts';
import { isTouchScreenPen } from '../tools/pen-input.ts';
import { TOUCH_LONG_PRESS_MS, movedPastTouchSlop } from '../tools/touch.ts';
import { ChromeMenuItem, ChromeMenuLabel, ChromeMenuSeparator, ChromeSubmenu, POPUP } from './chrome.tsx';
import { LayerRows } from './LayerBar.tsx';
import { hidePartRefusal, hidePickedPart, rightClickWhilePartPicked, screenPartsUnder, screenScene, usePickedScreenPart, type PickedScreenPart } from '../services/screen-parts.ts';
import { SCREEN_LAYER_MESSAGES } from '../lib/screen-parts.ts';
import { ScreenPartRows } from './ScreenPartBar.tsx';
import { useCoarsePointer } from './hooks.ts';
import { copyElementLink, copyPageLink, copySelectionLink, openLink } from '../services/link-card.ts';
import { COPY_LINK_LABELS, COPY_LINK_REFUSAL, linkPlaceOf } from '../lib/link-place.ts';
import { rowsLeftOut } from '../lib/menu-rows.ts';
import { currentMeasures } from '../state/measures.ts';
import { containerAtPoint, hitContext, hitElementAt } from '../tools/hit.ts';
import { linkAction, selectionLinks } from './selection-links.ts';
import { severalLinksMessage } from '../lib/link-card.ts';
import { aimCommandLabel, aimCommandsFor, aimWords, type AimCommand } from '../lib/aim.ts';
import { arrowBends, startAim } from '../services/aim.ts';
import { openSizeFields } from '../services/size-fields.ts';
import { canCommentHere, commentFromMenu, startAreaChoice } from '../services/commenting.ts';
import { commentWords } from '../lib/area-comment.ts';
import { useComments } from '../collab/comments.ts';
import { useCollabPeers } from '../collab/peers.ts';
import { CURSOR_WORDS, toggleOthersCursors } from '../collab/cursor-pref.ts';

/* ------------------------------------------------------------------------ */
/* Opening                                                                  */
/* ------------------------------------------------------------------------ */

/** Why table row and column commands are off when the table is gone. */
const TABLE_GONE_MESSAGE = uiText('That table is no longer on the board');

/** The table cell under a DOM node (table views mark cells with `data-wb-row` and `data-wb-col`). */
function cellAt(node: Element | null): { row: string; col: string } | undefined {
  const cell = node?.closest<HTMLElement>('[data-wb-row][data-wb-col]');
  const row = cell?.dataset.wbRow;
  const col = cell?.dataset.wbCol;
  return row !== undefined && col !== undefined ? { row, col } : undefined;
}

/** True when a board point lies within the selection's bounds. */
function insideSelection(point: Point): boolean {
  const ids = new Set(useSelection.getState().ids);
  const bounds = contentBounds(boardElements().filter((element) => ids.has(element.id)));
  return bounds !== undefined && point.x >= bounds.x && point.x <= bounds.x + bounds.w && point.y >= bounds.y && point.y <= bounds.y + bounds.h;
}

/**
 * Opens the menu for a press at client coordinates on `target`: an item
 * there is selected first (with its group), a press on empty board outside
 * the selection clears it.
 */
export function openContextMenuAt(client: Point, target: Element | null): void {
  const rect = surfaceRef.current?.getBoundingClientRect();
  const board = rect ? screenToBoard(useCamera.getState().camera, { x: client.x - rect.left, y: client.y - rect.top }) : null;
  // The hand tool's right-click is always the board's menu, and leaves the selection as it is.
  if (effectiveTool() === 'hand') {
    useContextMenu.getState().show({ at: client, kind: 'board', board, cell: null });
    return;
  }
  const selection = useSelection.getState();
  const byId = useBoard.getState().byId;
  // A highlight takes no presses itself: an editor's right-click on one is for it, a viewer's for what it is drawn on.
  const top = board === null ? undefined : hitElementAt(hitContext(), board, 'mouse', canEditBoard() ? 'top' : 'host');
  const pressed = top?.type === 'stroke' && top.brush === 'highlighter' ? top.id : elementIdAt(target);
  // A viewer right-clicking inside a section, off its title and edges, gets the board's menu (with a link to the section).
  const id =
    pressed !== null && board !== null && !canEditBoard() && byId.get(pressed)?.type === 'container' && hitElementAt(hitContext(), board, 'mouse')?.id !== pressed
      ? null
      : pressed;
  let kind: MenuKind = 'board';
  let cell: MenuCell | null = null;
  if (board !== null && id !== null && id === selection.layer?.el) {
    rightClickWhilePicked(board);
    rightClickWhilePartPicked(board);
  }
  if (id !== null && byId.has(id)) {
    if (!selection.ids.includes(id)) selection.select([...expandSelectionToGroups(boardElements(), new Set([id]), selection.ids)]);
    kind = 'items';
    const found = byId.get(id)?.type === 'table' ? cellAt(target) : undefined;
    if (found) cell = { table: id, ...found };
  } else if (selection.ids.length > 0 && board !== null && insideSelection(board)) {
    kind = 'items';
  } else if (selection.ids.length > 0) {
    selection.clear();
  }
  useContextMenu.getState().show({ at: client, kind, board, cell });
}

/** Listens for right-clicks and long-presses under `root`; returns a function that stops. */
function listenForMenu(root: HTMLElement): () => void {
  /** A touch press that may become a long press; `held` once it lasted long enough. */
  let press: { id: number; at: Point; target: Element | null; held: boolean; pen: boolean; timer: ReturnType<typeof setTimeout> } | null = null;
  // When a long press last opened the menu; never yet (0 would swallow right-clicks in the page's first second).
  let longPressAt = Number.NEGATIVE_INFINITY;
  const cancel = (): void => {
    if (press) clearTimeout(press.timer);
    press = null;
  };
  const ownsTarget = (target: EventTarget | null): target is Element =>
    target instanceof Element && target.closest('[data-wb-chrome]') === null && !isTypingTarget(target);

  const onContextMenu = (event: MouseEvent): void => {
    if (!ownsTarget(event.target)) return;
    event.preventDefault();
    // A touch long-press opens it when the finger lifts (touch browsers also send `contextmenu`).
    if (press !== null || performance.now() - longPressAt < 1000) return;
    openContextMenuAt({ x: event.clientX, y: event.clientY }, event.target);
  };
  const onDown = (event: PointerEvent): void => {
    cancel();
    // A stylus on a touch screen holds like a finger, but only on empty board (where the select tool shows the hold ring).
    const pen = isTouchScreenPen(event);
    if ((event.pointerType !== 'touch' && !pen) || !event.isPrimary || !ownsTarget(event.target)) return;
    if (useTool.getState().tool !== 'select' || useTool.getState().commentMode) return;
    const current = {
      id: event.pointerId,
      at: { x: event.clientX, y: event.clientY },
      target: event.target,
      held: false,
      pen,
      timer: setTimeout(() => {
        current.held = true;
      }, TOUCH_LONG_PRESS_MS),
    };
    press = current;
  };
  const onMove = (event: PointerEvent): void => {
    // Moving after the hold drags the picked-up item instead (see `tools/touch.ts`).
    if (press && event.pointerId === press.id && movedPastTouchSlop(press.at, { x: event.clientX, y: event.clientY })) cancel();
  };
  const onEnd = (event: PointerEvent): void => {
    if (!press || event.pointerId !== press.id) return;
    const { held, at, target, pen } = press;
    cancel();
    if (!held || event.type !== 'pointerup' || (pen && useInteraction.getState().holdRing === null)) return;
    longPressAt = performance.now();
    openContextMenuAt(at, target);
  };

  root.addEventListener('contextmenu', onContextMenu, { capture: true });
  root.addEventListener('pointerdown', onDown, { capture: true });
  root.addEventListener('pointermove', onMove, { capture: true });
  root.addEventListener('pointerup', onEnd, { capture: true });
  root.addEventListener('pointercancel', onEnd, { capture: true });
  return () => {
    cancel();
    root.removeEventListener('contextmenu', onContextMenu, { capture: true });
    root.removeEventListener('pointerdown', onDown, { capture: true });
    root.removeEventListener('pointermove', onMove, { capture: true });
    root.removeEventListener('pointerup', onEnd, { capture: true });
    root.removeEventListener('pointercancel', onEnd, { capture: true });
  };
}

/* ------------------------------------------------------------------------ */
/* Commands                                                                 */
/* ------------------------------------------------------------------------ */

/** Commands of the item menu. */
type ItemCommand =
  | 'open-link'
  | 'copy-element-link'
  | 'alt'
  | 'rename'
  | 'lock'
  | TableCellCommand
  | TableHeatCommand
  | TableMoveCommand
  | 'header'
  | 'cut'
  | 'copy'
  | 'paste'
  | 'duplicate'
  | 'front'
  | 'back'
  | 'group'
  | 'ungroup'
  | 'tidy'
  | 'delete'
  | 'hide-layer'
  | AimMenuCommand
  | 'comment'
  | 'center'
  | 'ask';

/** The aiming commands of the item menu (Resize… and Rotate… open the size fields). */
type AimMenuCommand = AimCommand | 'curve';

/** Aiming commands a read-only board refuses (Select more still works). */
const AIM_EDITS: readonly AimMenuCommand[] = ['move', 'turn', 'size-turn', 'resize', 'connect', 'move-start', 'move-end', 'bend', 'curve'];

/** Aiming commands a locked selection refuses. */
const AIM_LOCKED: readonly AimMenuCommand[] = ['move', 'turn', 'size-turn', 'resize', 'move-start', 'move-end', 'bend', 'curve'];

/** Heat map commands on a table cell: turn its column's or row's heat map on or off, or remove it. */
type TableHeatCommand = 'heat-cols' | 'heat-rows' | 'heat-cols-off' | 'heat-rows-off';

const TABLE_HEAT_COMMANDS: readonly TableHeatCommand[] = ['heat-cols', 'heat-rows', 'heat-cols-off', 'heat-rows-off'];

/** A cell menu's row and column commands. */
const TABLE_CELL_ROWS = ['row-above', 'row-below', 'row-delete', 'col-left', 'col-right', 'col-delete', ...TABLE_MOVE_COMMANDS, 'header'] as const;

/** The axis a heat map command works on. */
function heatCommandAxis(command: TableHeatCommand): TableAxis {
  return command.startsWith('heat-rows') ? 'rows' : 'cols';
}

/** Commands of the board menu. */
type BoardCommand = 'paste' | 'select-all' | 'fit' | 'center' | 'cursors' | 'snap' | 'add-note' | 'comment' | 'comment-area' | 'ask';

/** Why the agent cannot be asked now (absent when it can). */
function askRefusal(editable: boolean, agentAvailable: boolean): string | undefined {
  if (!editable) return READ_ONLY_MESSAGE;
  return agentAvailable ? undefined : uiText('No agent is connected to this board.');
}

/** Why each item command cannot run on the selection (absent when it can). */
function itemRefusals(
  content: BoardContent,
  ids: ReadonlySet<ElementId>,
  cell: MenuCell | null,
  facts: { editable: boolean; agentAvailable: boolean; canPaste: boolean },
): Partial<Record<ItemCommand, string>> {
  const refusals: Partial<Record<ItemCommand, string>> = {};
  const elements = content.elements;
  const selected = elements.filter((element) => ids.has(element.id));
  const allLocked = selected.length > 0 && selected.every(isElementLocked);
  const arrowsOnly = onlyArrowsMissingEnds(elements, ids);
  if (arrowsOnly) {
    refusals.copy = arrowNeedsEndsMessage('copy');
  }
  if (linkPlaceOf(elements, ids) === undefined) refusals['copy-element-link'] = COPY_LINK_REFUSAL;
  const ask = askRefusal(facts.editable, facts.agentAvailable);
  if (ask) refusals.ask = ask;
  if (!facts.editable) {
    for (const command of ['alt', 'rename', 'lock', 'cut', 'paste', 'duplicate', 'front', 'back', 'group', 'ungroup', 'tidy', 'delete'] as const) refusals[command] = READ_ONLY_MESSAGE;
    for (const command of [...TABLE_CELL_ROWS, ...TABLE_HEAT_COMMANDS] as const) refusals[command] = READ_ONLY_MESSAGE;
    for (const command of AIM_EDITS) refusals[command] = READ_ONLY_MESSAGE;
    return refusals;
  }
  if (arrowsOnly) {
    refusals.cut = arrowNeedsEndsMessage('cut');
    refusals.duplicate = arrowNeedsEndsMessage('duplicate');
  }
  if (!facts.canPaste) refusals.paste = INTERNAL_PASTE_ONLY_MESSAGE;
  if (allLocked) {
    for (const command of ['alt', 'rename', 'cut', 'front', 'back', 'group', 'ungroup', 'tidy', 'delete', ...AIM_LOCKED] as const) refusals[command] ??= LOCKED_MESSAGE;
  } else {
    if (arrangedContent(content, ids, 'front') === content) refusals.front = uiText('Already at the front');
    if (arrangedContent(content, ids, 'back') === content) refusals.back = uiText('Already at the back');
    const group = groupingRefusal(planGroupSelection(elements, ids));
    if (group) refusals.group = group;
    const ungroup = groupingRefusal(planUngroupSelection(elements, ids));
    if (ungroup) refusals.ungroup = ungroup;
    if (!canTidy(elements, ids)) refusals.tidy = TIDY_REFUSAL;
  }
  if (cell) {
    const table = elements.find((element) => element.id === cell.table);
    if (table?.type === 'table') {
      const cellRefusals = isElementLocked(table) ? undefined : tableCellRefusals(table, cell);
      for (const command of ['row-above', 'row-below', 'row-delete', 'col-left', 'col-right', 'col-delete'] as const) {
        const reason = cellRefusals ? cellRefusals[command] : LOCKED_MESSAGE;
        if (reason) refusals[command] = reason;
      }
      const rows = tableRowIds(table);
      const cols = tableColumnIds(table);
      const now = { row: rows.indexOf(cell.row), col: cols.indexOf(cell.col), rows: rows.length, cols: cols.length, head: table.head };
      for (const command of TABLE_MOVE_COMMANDS) {
        const reason = cellRefusals === undefined ? LOCKED_MESSAGE : tableMoveTarget(command, now) === undefined ? TABLE_CELL_MENU_WORDS.changed : undefined;
        if (reason) refusals[command] = reason;
      }
      if (cellRefusals === undefined) refusals.header = LOCKED_MESSAGE;
      if (isElementLocked(table)) for (const command of TABLE_HEAT_COMMANDS) refusals[command] = LOCKED_MESSAGE;
      else
        for (const command of ['heat-cols', 'heat-rows'] as const) {
          const axis = heatCommandAxis(command);
          const reason = heatRefusal(table, axis, axis === 'rows' ? cell.row : cell.col);
          if (reason) refusals[command] = reason;
        }
    } else {
      // The table went away under the open menu (a peer deleted it).
      for (const command of [...TABLE_CELL_ROWS, ...TABLE_HEAT_COMMANDS] as const) refusals[command] = TABLE_GONE_MESSAGE;
    }
  }
  return refusals;
}

/** Commands that work on the whole drawing, refused while one of its layers is picked. */
const WHOLE_DRAWING_COMMANDS = ['cut', 'copy', 'duplicate', 'group', 'ungroup', 'tidy'] as const;

/** Refusals while a layer is picked: whole-drawing commands are held; front, back and delete work on the layer. */
function layerPickRefusals(picked: PickedDrawingLayer): Partial<Record<ItemCommand, string>> {
  const refusals: Partial<Record<ItemCommand, string>> = {};
  for (const command of WHOLE_DRAWING_COMMANDS) refusals[command] = LAYER_MESSAGES.whole;
  refusals.move = LAYER_MESSAGES.whole;
  const layer = layerActionRefusals(picked);
  if (layer.front !== undefined) refusals.front = layer.front;
  if (layer.back !== undefined) refusals.back = layer.back;
  if (layer.hide !== undefined) refusals['hide-layer'] = layer.hide;
  return refusals;
}

/** Refusals while a screen's part is picked: whole-screen commands are held (front and back among them); delete hides the part. */
function partPickRefusals(picked: PickedScreenPart): Partial<Record<ItemCommand, string>> {
  const refusals: Partial<Record<ItemCommand, string>> = {};
  for (const command of [...WHOLE_DRAWING_COMMANDS, 'front', 'back'] as const) refusals[command] = SCREEN_LAYER_MESSAGES.whole;
  refusals.move = SCREEN_LAYER_MESSAGES.whole;
  const hide = hidePartRefusal(picked);
  if (hide !== undefined) refusals['hide-layer'] = hide;
  return refusals;
}

/** Whether the last menu row was chosen with a key (aiming then speaks its keys). */
let chosenByKey = false;

/** Where the open menu's table cell sat when the menu opened (the header row switch flips what it showed). */
let cellMenuPlace: TableCellPlace | undefined;

/** Runs an item command. */
function runItemCommand(command: ItemCommand, cell: MenuCell | null, board: Point | null, link: string | undefined): void {
  switch (command) {
    case 'comment':
      commentFromMenu(useSelection.getState().ids, board ?? viewCenter(), true);
      return;
    case 'center':
      if (board !== null) centerViewOn(board);
      return;
    case 'move':
    case 'connect':
    case 'move-start':
    case 'move-end':
    case 'bend':
    case 'more': {
      startAim(command, { keyboard: useContextMenu.getState().keyboard || chosenByKey, ...(board !== null ? { at: board } : {}) });
      return;
    }
    case 'resize':
    case 'turn':
    case 'size-turn':
    case 'curve':
      openSizeFields();
      return;
    case 'open-link':
      if (link !== undefined) openLink(link);
      return;
    case 'copy-element-link':
      void copySelectionLink();
      return;
    case 'alt': {
      const [id] = useSelection.getState().ids;
      if (id !== undefined) requestAnimationFrame(() => useAltTextField.getState().open(id));
      return;
    }
    case 'rename': {
      const [id] = useSelection.getState().ids;
      if (id !== undefined) requestAnimationFrame(() => useSelection.getState().edit({ kind: 'element', id }));
      return;
    }
    case 'lock':
      toggleLockSelection();
      return;
    case 'row-above':
    case 'row-below':
    case 'row-delete':
    case 'col-left':
    case 'col-right':
    case 'col-delete':
      if (cell) runTableCellCommand(cell.table, cell, command);
      return;
    case 'move-up':
    case 'move-down':
    case 'move-left':
    case 'move-right':
      if (cell) moveTableCellLine(cell.table, cell, command);
      return;
    case 'header':
      if (cell) setTableHeadRow(cell.table, cellMenuPlace?.head !== true);
      return;
    case 'heat-cols':
    case 'heat-rows':
    case 'heat-cols-off':
    case 'heat-rows-off': {
      if (!cell) return;
      const axis = heatCommandAxis(command);
      const line = axis === 'rows' ? cell.row : cell.col;
      if (command.endsWith('-off')) setTableLineHeat(cell.table, axis, line, '');
      else toggleTableLineHeat(cell.table, axis, line);
      return;
    }
    case 'cut':
    case 'copy':
      copySelectionCommand(command);
      return;
    case 'paste':
      pasteFromMenu(board);
      return;
    case 'duplicate':
      duplicateSelectionNow();
      return;
    case 'front':
    case 'back':
      if (!runLayerAction(command) && useSelection.getState().layer === null) arrangeSelection(command);
      return;
    case 'hide-layer':
      if (!runLayerAction('hide')) hidePickedPart();
      return;
    case 'group':
      groupSelection();
      return;
    case 'ungroup':
      ungroupSelection();
      return;
    case 'tidy':
      tidySelection();
      return;
    case 'delete':
      deleteSelection();
      return;
    case 'ask':
      useAsk.getState().show({ kind: 'selection', ids: [...useSelection.getState().ids] });
      return;
  }
}

/** Runs a board command. */
function runBoardCommand(command: BoardCommand, board: Point | null): void {
  switch (command) {
    case 'paste':
      pasteFromMenu(board);
      return;
    case 'select-all':
      selectEverything();
      return;
    case 'fit':
      stopCameraGlideAloud();
      fitBoard();
      announceZoom();
      return;
    case 'center':
      if (board !== null) centerViewOn(board);
      return;
    case 'cursors':
      toggleOthersCursors();
      return;
    case 'snap':
      toggleBoardSnap();
      return;
    case 'add-note':
      placeElement(createNoteAt(snappedNoteCenter(board ?? viewCenter(), boardSnaps(), hitContext())), { label: uiText('Add note') });
      return;
    case 'comment': {
      const byKey = useContextMenu.getState().keyboard || chosenByKey;
      commentFromMenu([], board !== null && !byKey ? board : viewCenter(), !byKey);
      return;
    }
    case 'comment-area':
      startAreaChoice(useContextMenu.getState().keyboard || chosenByKey);
      return;
    case 'ask':
      useAsk.getState().show();
      return;
  }
}

/* ------------------------------------------------------------------------ */
/* Views                                                                    */
/* ------------------------------------------------------------------------ */

/** A key label with the platform's modifiers (`⇧⌘G` on Apple platforms, `Ctrl+Shift+G` elsewhere). */
function keyLabel(key: string, options: { mod?: boolean; shift?: boolean; alt?: boolean } = {}): string {
  if (isApplePlatform()) return (options.alt ? '⌥' : '') + (options.shift ? '⇧' : '') + (options.mod ? '⌘' : '') + key;
  return (options.mod ? 'Ctrl+' : '') + (options.alt ? 'Alt+' : '') + (options.shift ? 'Shift+' : '') + key;
}

/** One menu row for a command. */
function CommandItem({
  label,
  refusal,
  shortcut,
  description,
  danger,
  onSelect,
}: {
  label: string;
  refusal: string | undefined;
  shortcut?: string;
  /** A second line under the label (a link's address). */
  description?: string;
  danger?: boolean;
  onSelect: () => void;
}) {
  return (
    <ChromeMenuItem
      onSelect={onSelect}
      {...(description !== undefined ? { description } : {})}
      disabled={refusal !== undefined}
      {...(refusal !== undefined ? { title: refusal } : {})}
      {...(shortcut !== undefined ? { shortcut } : {})}
      {...(danger ? { danger } : {})}
    >
      {label}
    </ChromeMenuItem>
  );
}

/** The rows of the item menu. */
function ItemMenuItems({ cell, board }: { cell: MenuCell | null; board: Point | null }) {
  const ids = useSelection((state) => state.ids);
  const content = useBoard((state) => state.board.content);
  const whole = useBoard((state) => state.whole.content);
  const open = useBoard((state) => state.page);
  const agentAvailable = useAgent((state) => state.available);
  const keysOn = usePreferences((state) => state.letterKeys);
  const coarse = useCoarsePointer();
  const editable = canEditBoard();
  const commenting = useComments((state) => state.available) && canCommentHere();
  const idSet = useMemo(() => new Set(ids), [ids]);
  const selected = useMemo(() => content.elements.filter((element) => idSet.has(element.id)), [content, idSet]);
  const picked = usePickedLayer();
  const pickedPart = usePickedScreenPart();
  const refusals = useMemo(() => {
    const base = itemRefusals(content, idSet, cell, { editable, agentAvailable, canPaste: canPasteFromMenu() });
    if (picked !== undefined) return { ...base, ...layerPickRefusals(picked) };
    return pickedPart === undefined ? base : { ...base, ...partPickRefusals(pickedPart) };
  }, [content, idSet, cell, editable, agentAvailable, picked, pickedPart]);
  const links = selectionLinks(selected);
  const [link] = links;
  const [only] = selected;
  const section = selected.length === 1 && only?.type === 'container' ? only : undefined;
  const locked = selected.length > 0 && selected.every(isElementLocked);
  const byPointer = useContextMenu((state) => !state.keyboard && !state.fromBar);
  const leftOut = rowsLeftOut(refusals, {
    locked,
    readOnly: !editable,
    partPicked: picked !== undefined || pickedPart !== undefined,
    groupTooDeep: refusals.group === GROUPING_REFUSALS.deep,
  });
  const run = (command: ItemCommand) => (): void => runItemCommand(command, cell, board, link);
  useEffect(() => {
    menuShowsPaste = !leftOut.has('paste');
  });
  const item = (command: ItemCommand, label: string, shortcut?: string, danger?: boolean) =>
    leftOut.has(command) ? null : (
    <CommandItem
      key={command}
      label={label}
      refusal={refusals[command]}
      onSelect={run(command)}
      {...(shortcut !== undefined ? { shortcut } : {})}
      {...(danger ? { danger } : {})}
    />
  );
  const lockItem = item('lock', locked ? uiText('Unlock') : uiText('Lock'), keyLabel('L', { mod: true, shift: true }));
  const table = cell ? content.elements.find((element) => element.id === cell.table) : undefined;
  // Where the cell sat when the menu opened: its table rows are built from it.
  const placeOf = useRef<{ cell: MenuCell | null; place: TableCellPlace | undefined }>({ cell: null, place: undefined });
  if (placeOf.current.cell !== cell) {
    const rows = table?.type === 'table' ? tableRowIds(table) : [];
    const cols = table?.type === 'table' ? tableColumnIds(table) : [];
    const [row, col] = cell ? [rows.indexOf(cell.row), cols.indexOf(cell.col)] : [-1, -1];
    placeOf.current = {
      cell,
      place: editable && table?.type === 'table' && row >= 0 && col >= 0 ? { row, col, rows: rows.length, cols: cols.length, head: table.head, locked: isElementLocked(table) } : undefined,
    };
  }
  const place = placeOf.current.place;
  useEffect(() => {
    cellMenuPlace = place;
  });
  const cellShape = place === undefined ? undefined : tableCellMenuShape(place);
  const heatItems: ReactNode[] = [];
  if (cell && place !== undefined && table?.type === 'table') {
    const axes: readonly TableAxis[] = takesRowHeat(table, cell.row) ? ['cols', 'rows'] : ['cols'];
    const heatOn = (axis: TableAxis): boolean => table.heat?.[axis]?.[axis === 'rows' ? cell.row : cell.col] !== undefined;
    for (const axis of axes) {
      const command: TableHeatCommand = axis === 'rows' ? 'heat-rows' : 'heat-cols';
      const refusal = refusals[command];
      heatItems.push(
        <ChromeMenuItem key={command} checked={heatOn(axis)} onSelect={run(command)} disabled={refusal !== undefined} {...(refusal !== undefined ? { title: refusal } : {})}>
          {TABLE_HEAT_LABELS.toggle(axis)}
        </ChromeMenuItem>,
      );
    }
    for (const axis of axes.filter(heatOn)) heatItems.push(item(axis === 'rows' ? 'heat-rows-off' : 'heat-cols-off', TABLE_HEAT_LABELS.remove(axis)));
  }

  const first: ReactNode[] = [];
  if (link !== undefined) {
    const action = linkAction(link);
    first.push(
      <CommandItem
        key="open-link"
        label={links.length === 1 ? action.label : uiText('Open link')}
        refusal={links.length > 1 ? severalLinksMessage(coarse) : undefined}
        onSelect={run('open-link')}
        {...(links.length === 1 ? { description: action.description } : {})}
      />,
    );
  }
  if (selected.length === 1 && only?.type === 'image') first.push(item('alt', imageAltText(only) !== '' ? ALT_TEXT_MESSAGES.edit : ALT_TEXT_MESSAGES.add));
  if (section) first.push(item('rename', section.text.trim() === '' ? uiText('Add a title') : uiText('Rename')));
  // Comment first, then rows about the items themselves, then (in a table cell) the cell's rows and columns.
  const groups: ReactNode[][] = [commenting ? [item('comment', commentWords().comment)] : [], first];
  if (cellShape !== undefined)
    groups.push(
      [
        <ChromeSubmenu key="table-insert" label={TABLE_CELL_MENU_WORDS.insert}>
          {cellShape.insert.map((command) => item(command, TABLE_CELL_MENU_WORDS.insertRow[command]))}
        </ChromeSubmenu>,
        cellShape.moves.length > 0 ? (
          <ChromeSubmenu key="table-move" label={TABLE_CELL_MENU_WORDS.move}>
            {cellShape.moves.map((command) => item(command, TABLE_MOVE_WORDS[command]))}
          </ChromeSubmenu>
        ) : null,
      ],
      cellShape.header === undefined
        ? []
        : [
            <ChromeMenuItem key="header" checked={cellShape.header} onSelect={run('header')} disabled={refusals.header !== undefined} {...(refusals.header !== undefined ? { title: refusals.header } : {})}>
              {TABLE_LINE_WORDS.header}
            </ChromeMenuItem>,
          ],
      heatItems,
    );
  const commentMode = useTool.getState().commentMode;
  const aims = aimCommandsFor(selected, arrowBends);
  const reshapes = aims.includes('move-start') && refusals['move-start'] === undefined;
  const sends = place === undefined && editable && !commentMode && selected.length > 0 && refusals.move === undefined && picked === undefined;
  const others = sends ? boardPages(whole).filter((page) => page.id !== open) : [];
  const words = aimWords();
  const aimRows = aims
    .filter((command) => command !== 'bend' && !(reshapes && command === 'move-end'))
    .map((command) => {
      if (reshapes && command === 'move-start')
        return (
          <ChromeSubmenu key="reshape" label={words.reshape}>
            {item('move-start', words.moveStart)}
            {item('move-end', words.moveEnd)}
            {aims.includes('bend') ? item('bend', words.bend) : null}
            {selected[0]?.type === 'arrow' && arrowBow(selected[0]) !== undefined ? item('curve', uiText('Curve\u2026')) : null}
          </ChromeSubmenu>
        );
      if (sends && command === 'move')
        return (
          <ChromeSubmenu key="move" label={PAGE_MESSAGES.move}>
            {item('move', words.withinPage)}
            <ChromeMenuItem
              disabled={others.length + 1 >= MAX_PAGES}
              {...(others.length + 1 >= MAX_PAGES ? { title: PAGE_MESSAGES.full } : {})}
              onSelect={() => void sendSelectionToPage()}
            >
              {PAGE_MESSAGES.toNew}
            </ChromeMenuItem>
            {others.map((page) => (
              <ChromeMenuItem key={page.id} onSelect={() => void sendSelectionToPage(page.id)}>
                {PAGE_MESSAGES.to(page.name)}
              </ChromeMenuItem>
            ))}
          </ChromeSubmenu>
        );
      return item(command, command === 'move' && place !== undefined ? TABLE_CELL_MENU_WORDS.moveTable : aimCommandLabel(command));
    });
  const layered = editable && selected.length === 1 ? layeredDrawing(only) : undefined;
  if (layered !== undefined) {
    const why = locked ? LOCKED_MESSAGE : undefined;
    const under = board === null || why !== undefined ? [] : layersAt(layered, board, hitSlop('mouse', useCamera.getState().camera.zoom)).slice(0, LAYERS_UNDER_POINTER);
    groups.unshift([
      <ChromeMenuLabel key="layer-label">{LAYER_MESSAGES.select}</ChromeMenuLabel>,
      <LayerRows key="layers-under" drawing={layered} layers={under} picked={picked?.layer.n} why={why} />,
      <ChromeSubmenu key="all-layers" label={LAYER_MESSAGES.all}>
        <LayerRows drawing={layered} layers={layered.listed.toReversed()} picked={picked?.layer.n} why={why} />
      </ChromeSubmenu>,
    ]);
  }
  const screen = editable && selected.length === 1 ? screenScene(only) : undefined;
  if (screen !== undefined) {
    const why = locked ? LOCKED_MESSAGE : undefined;
    const under = board === null || why !== undefined ? [] : screenPartsUnder(screen, board).slice(0, LAYERS_UNDER_POINTER);
    groups.unshift([
      <ChromeMenuLabel key="part-label">{LAYER_MESSAGES.select}</ChromeMenuLabel>,
      <ScreenPartRows key="parts-under" scene={screen} parts={under} picked={pickedPart?.part.n} why={why} />,
      <ChromeSubmenu key="all-parts" label={LAYER_MESSAGES.all}>
        <ScreenPartRows scene={screen} parts={screen.listed} picked={pickedPart?.part.n} why={why} nested />
      </ChromeSubmenu>,
    ]);
  }
  groups.push([
    item('cut', uiText('Cut'), keyLabel('X', { mod: true })),
    item('copy', uiText('Copy'), keyLabel('C', { mod: true })),
    item('copy-element-link', COPY_LINK_LABELS[linkPlaceOf(content.elements, idSet)?.kind ?? 'item'], keyLabel('L', { mod: true, alt: true })),
    item('paste', uiText('Paste'), keyLabel('V', { mod: true })),
    item('duplicate', uiText('Duplicate'), keyLabel('D', { mod: true })),
    lockItem,
  ]);
  // Someone who can only look can still center the view where they pressed.
  const centerHere = !editable && byPointer && board !== null ? [item('center', VIEW_WORDS.center)] : [];
  if (aimRows.length > 0) groups.push([...aimRows, ...centerHere]);
  groups.push(
    [
      item('front', uiText('Bring to front'), keysOn ? ']' : isApplePlatform() ? keyLabel(']', { mod: true, alt: true }) : keyLabel(']', { mod: true, shift: true })),
      item('back', uiText('Send to back'), keysOn ? '[' : isApplePlatform() ? keyLabel('[', { mod: true, alt: true }) : keyLabel('[', { mod: true, shift: true })),
      item('group', uiText('Group'), keyLabel('G', { mod: true })),
      item('ungroup', uiText('Ungroup'), keyLabel('G', { mod: true, shift: true })),
      item('tidy', uiText('Tidy up')),
    ],
    [
      picked !== undefined || pickedPart !== undefined ? (
        item('hide-layer', LAYER_MESSAGES.hide, isApplePlatform() ? '\u232b' : 'Delete')
      ) : cellShape !== undefined && cellShape.remove.length > 0 ? (
        <ChromeSubmenu key="table-delete" label={TABLE_CELL_MENU_WORDS.remove}>
          {cellShape.remove.map((command) => item(command, TABLE_CELL_MENU_WORDS.removeLine[command], undefined, true))}
          {cellShape.removeTable ? item('delete', TABLE_CELL_MENU_WORDS.table, isApplePlatform() ? '\u232b' : 'Delete', true) : null}
        </ChromeSubmenu>
      ) : (
        item('delete', cellShape !== undefined ? TABLE_CELL_MENU_WORDS.deleteTable : 'Delete', isApplePlatform() ? '\u232b' : 'Delete', true)
      ),
    ],
  );
  if (refusals.ask === undefined) groups.push([item('ask', uiText('Ask the agent'), modKey() + 'K')]);
  return <MenuGroups groups={groups} />;
}

/** The rows of the board menu. */
function BoardMenuItems({ board }: { board: Point | null }) {
  const elements = useBoard((state) => state.board.content.elements);
  const zoom = useCamera((state) => state.camera.zoom);
  const empty = elements.length === 0;
  const agentAvailable = useAgent((state) => state.available);
  const byPointer = useContextMenu((state) => !state.keyboard && !state.fromBar);
  const cursorsShown = usePreferences((state) => state.othersCursors);
  const snaps = useBoard((state) => state.board.content.snap === true);
  const othersHere = useCollabPeers((state) => [...state.peers.values()].some((peer) => peer.kind === 'person'));
  const commenting = useComments((state) => state.available) && canCommentHere();
  const words = commentWords();
  const keysOn = usePreferences((state) => state.letterKeys);
  const paged = useBoard((state) => boardPages(state.whole.content).length > 1);
  const open = useBoard((state) => state.page);
  const editable = canEditBoard();
  const refusals: Partial<Record<BoardCommand, string>> = {};
  if (!editable) {
    refusals.paste = READ_ONLY_MESSAGE;
    refusals['add-note'] = READ_ONLY_MESSAGE;
  } else if (!canPasteFromMenu()) {
    refusals.paste = INTERNAL_PASTE_ONLY_MESSAGE;
  }
  if (empty) {
    refusals['select-all'] = EMPTY_BOARD_MESSAGE;
    refusals.fit = EMPTY_BOARD_MESSAGE;
  }
  const ask = askRefusal(editable, agentAvailable);
  if (ask) refusals.ask = ask;
  const leftOut = rowsLeftOut(refusals, { locked: false, readOnly: !editable, partPicked: false, groupTooDeep: false });
  useEffect(() => {
    menuShowsPaste = !leftOut.has('paste');
  });
  const item = (command: BoardCommand, label: string, shortcut?: string) =>
    leftOut.has(command) ? null : (
      <CommandItem key={command} label={label} refusal={refusals[command]} onSelect={() => runBoardCommand(command, board)} {...(shortcut !== undefined ? { shortcut } : {})} />
    );
  // Right-clicked inside a section: a link to that section.
  const section = byPointer && board !== null ? containerAtPoint(elements, board, 0, currentMeasures(), zoom) : undefined;
  const sectionTitle = section === undefined ? '' : (quoteSpokenText(section.text, section) ?? '');
  const sectionLink =
    section === undefined
      ? []
      : [
          <CommandItem
            key="section-link"
            label={COPY_LINK_LABELS.section}
            refusal={undefined}
            onSelect={() => void copyElementLink(section.id)}
            {...(sectionTitle !== '' ? { description: sectionTitle } : {})}
          />,
        ];
  // With more than one page, a link to the open one (⌥⌘L with nothing selected).
  const pageLink = paged
    ? [<CommandItem key="page-link" label={PAGE_MESSAGES.copyLink} refusal={undefined} shortcut={keyLabel('L', { mod: true, alt: true })} onSelect={() => void copyPageLink(open)} />]
    : [];
  return (
    <MenuGroups
      groups={[
        commenting ? [item('comment', words.comment), item('comment-area', words.onArea)] : [],
        [item('paste', uiText('Paste'), keyLabel('V', { mod: true })), item('select-all', uiText('Select all'), keyLabel('A', { mod: true }))],
        [...sectionLink, ...pageLink],
        [
          item('fit', uiText('Fit the board'), keysOn ? keyLabel('1', { shift: true }) : undefined),
          ...(byPointer && board !== null ? [item('center', VIEW_WORDS.center)] : []),
          ...(editable ? [<ChromeMenuItem key="snap" checked={snaps} onSelect={() => runBoardCommand('snap', board)}>{snapWords().menu}</ChromeMenuItem>] : []),
          ...(!cursorsShown || othersHere ? [<ChromeMenuItem key="cursors" checked={cursorsShown} onSelect={() => runBoardCommand('cursors', board)}>{CURSOR_WORDS.show}</ChromeMenuItem>] : []),
          item('add-note', uiText('Add a note here')),
        ],
        [item('ask', uiText('Ask the agent'), modKey() + 'K')],
      ]}
    />
  );
}

/** Menu groups with separators between the non-empty ones. */
function MenuGroups({ groups }: { groups: readonly (readonly ReactNode[])[] }) {
  const shown = groups.map((group) => group.filter((row) => row !== null)).filter((group) => group.length > 0);
  return (
    <>
      {shown.map((group, index) => (
        <MenuGroupRows key={index} first={index === 0} rows={group} />
      ))}
    </>
  );
}

function MenuGroupRows({ first, rows }: { first: boolean; rows: readonly ReactNode[] }) {
  return (
    <>
      {first ? null : <ChromeMenuSeparator />}
      {rows}
    </>
  );
}

/** Whether the open menu shows its Paste row. */
let menuShowsPaste = false;

/** The menu itself, anchored at the press. */
function BoardMenuPopup() {
  const open = useContextMenu((state) => state.open);
  const at = useContextMenu((state) => state.at);
  const kind = useContextMenu((state) => state.kind);
  const board = useContextMenu((state) => state.board);
  const cell = useContextMenu((state) => state.cell);
  const keyboard = useContextMenu((state) => state.keyboard);
  const count = useSelection((state) => state.ids.length);
  const picked = usePickedLayer() !== undefined;
  const popup = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) chosenByKey = false;
  }, [open]);
  useEffect(() => {
    if (!open || !keyboard) return undefined;
    let frame = 0;
    let tries = 0;
    const focusFirst = (): void => {
      const node = popup.current;
      const active = document.activeElement;
      // A row of this menu or of a submenu (or a submenu itself) keeps its focus.
      const inMenu = node !== null && active !== null && active !== node && (node.contains(active) || active.closest('[role="menu"]') !== null);
      if (!inMenu) node?.querySelector<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"]):not([data-disabled])')?.focus();
      tries += 1;
      if (tries < 12) frame = requestAnimationFrame(focusFirst);
    };
    frame = requestAnimationFrame(focusFirst);
    return () => cancelAnimationFrame(frame);
  }, [open, keyboard]);
  // ⌘V in the menu while it shows Paste: the menu closes so the paste reaches the board, where the menu was right-clicked open.
  useEffect(() => {
    if (!open) return undefined;
    return closeOnPasteKey(() => {
      const node = popup.current;
      const active = document.activeElement;
      const focusedHere = node !== null && active !== null && (node.contains(active) || active.closest('[role="menu"]') !== null);
      if (!focusedHere || !menuShowsPaste) return;
      const menu = useContextMenu.getState();
      if (menu.board !== null && !menu.keyboard && !menu.fromBar) holdMenuPastePoint(menu.board);
      flushSync(() => menu.hide());
      focusBoardHome();
      const left = document.activeElement;
      if (left instanceof HTMLElement && left.closest('[role="menu"]') !== null) left.blur();
    });
  }, [open]);
  const anchor = useMemo(() => ({ getBoundingClientRect: () => DOMRect.fromRect({ x: at.x, y: at.y, width: 0, height: 0 }) }), [at]);
  const name = kind === 'board' ? uiText('Board actions') : picked ? LAYER_MESSAGES.menu : count > 1 ? uiFormat`Actions for ${count} items` : uiText('Item actions');
  return (
    <BaseMenu.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) useContextMenu.getState().hide();
      }}
    >
      {/* A menu opened at a point still needs a trigger to own its submenus (Move, All layers): without one, opening a submenu reads as another menu opening and the keys cannot step into it. */}
      {open ? <BaseMenu.Trigger nativeButton={false} render={<span hidden />} /> : null}
      <BaseMenu.Portal>
        <BaseMenu.Positioner anchor={anchor} side="bottom" align="start" sideOffset={2} collisionPadding={8} className="z-[1000]">
          <BaseMenu.Popup
            ref={popup}
            data-wb-chrome=""
            aria-label={name}
            className={POPUP}
            onKeyDownCapture={(event) => {
              if (event.key === 'Enter' || event.key === ' ') chosenByKey = true;
            }}
            onPointerDownCapture={() => {
              chosenByKey = false;
            }}
          >
            {open ? kind === 'items' ? <ItemMenuItems cell={cell} board={board} /> : <BoardMenuItems board={board} /> : null}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

/** Wraps the board surface: right-click or long-press opens the board's context menu. */
export function BoardContextMenu({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = root.current;
    return element ? listenForMenu(element) : undefined;
  }, []);
  return (
    <div ref={root} style={{ display: 'contents' }}>
      {children}
      <BoardMenuPopup />
    </div>
  );
}
