/**
 * Board commands on the selection: delete, duplicate, group and ungroup,
 * lock, layer order, align and tidy, nudge and turn, select all, and the
 * style changes of the selection bar (colors, text size and alignment,
 * shape kind and outline, arrow ends and dashes, image links, table rows
 * and columns).
 *
 * Every command checks that the viewer may edit, refuses with a spoken
 * reason (and a toast) when it cannot run, and announces what it did.
 * Edits go through {@link editContent}, which also keeps stickers on their
 * hosts.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import {
  ARROW_HEAD_KINDS,
  arrowRoute,
  arrowRouteBow,
  setArrowBow,
  DUPLICATE_OFFSET,
  MAX_ARROW_WEIGHT,
  MAX_PEN_WIDTH,
  GROUPING_REFUSALS,
  MAX_BOARD_ELEMENTS,
  TABLE_LIMITS,
  alignSelection,
  distributeSelection,
  imageAltText,
  isSvgBase64DataUrl,
  sanitizeAltText,
  applyGroupChanges,
  clearedTableAligns,
  arrowHeadFields,
  arrowHeads,
  withArrowLineStyle,
  arrowNeedsEndsMessage,
  captureRotationStart,
  elementsToCopy,
  idsTakenAlong,
  collectMovingSet,
  duplicateSelection,
  elementLayoutBox,
  elementTurn,
  everyArrowEndId,
  exceedsTableCellLimit,
  gridArrangeRects,
  groupBoundsCells,
  isElementLocked,
  moveElementsWithScope,
  normalizeHttpUrl,
  normalizeImageHref,
  planGroupSelection,
  planUngroupSelection,
  rebindStickersToHosts,
  removeElements,
  reorderElements,
  rotatableSelection,
  rotateElements,
  stepElementOrder,
  stickersOnHosts,
  tableColumnIds,
  tableHasColumnAligns,
  tableRowIds,
  tidyUpSelection,
  topLevelSelectedIds,
  withoutLockedIds,
  type AlignEdge,
  type DistributeAxis,
  type ArrowHeadKind,
  type ArrowLineStyle,
  type ArrowRoute,
  type BoardContent,
  type BoardElement,
  type DrawingStyle,
  type EditAuthor,
  type ElementId,
  type FillColor,
  type GroupingRefusal,
  type ImageElement,
  type InkColor,
  type TableElement,
  type TextAlign,
  type BoardTextSize,
  DEFAULT_TEXT_STYLE,
  normalizeBoardTextSize,
  textStyleForSize,
} from '@openartifactsai/whiteboard-core';
import type { LayerMove } from '../lib/tools.ts';
import { boxForTextSize, type TextSizeBoxes } from '../lib/text-size-boxes.ts';
import { blockKindOf, isKindChangeable, setKindForElements, setShapeFillMode, type BlockKind } from '../selection/kind-change.ts';
import { isBoardAlone } from '../state/alone.ts';
import { changeBoard, useBoard, type ChangeOptions } from '../state/board.ts';
import { storedLinkOf } from '../elements/links.ts';
import { currentMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';
import {
  ALIGN_ACTION_LABELS,
  DISTRIBUTE_ACTION_LABELS,
  ALREADY_ALIGNED_MESSAGE,
  ALT_TEXT_MESSAGES,
  ARRANGE_MESSAGES,
  BOARD_FULL_MESSAGE,
  EMPTY_BOARD_MESSAGE,
  GROUPING_MESSAGES,
  LINK_EDIT_MESSAGES,
  LOCKED_MESSAGE,
  LOCK_MESSAGES,
  NOTHING_SELECTED_MESSAGE,
  READ_ONLY_MESSAGE,
  announce,
  cannotTurnMessage,
  colorUpdatedMessage,
  deletedMessage,
  duplicatedMessage,
  movedMessage,
  refuse,
  selectionCountMessage,
  shapeKindMessage,
  textAlignedMessage,
  textSizeMessage,
  turnedMessage,
  type ColorTarget,
} from './announce.ts';
import { maybeSession } from './session.ts';
import { STYLE_MESSAGES } from '../lib/style-menu.ts';
import { steppedTextPx } from '../lib/text-size-step.ts';
import { flushTableCell, removeTableLines, tableEditor } from './table-edits.ts';
import { clearPickedTableLines, pickedTableLines } from '../state/table-lines.ts';
import { INVALID_WEB_ADDRESS_MESSAGE, isUnlikelyWebAddress } from '../lib/link-address.ts';

/* ------------------------------------------------------------------------ */
/* Who, what and whether                                                    */
/* ------------------------------------------------------------------------ */

/**
 * Whether the viewer may change the board. Without a session (tests, a
 * local preview) the board is editable; the session's role decides
 * otherwise.
 */
export function canEditBoard(): boolean {
  return maybeSession()?.canEdit ?? true;
}

/** The viewer as the author of new things (either part may be unknown). */
export function viewerAuthor(): EditAuthor {
  const viewer = maybeSession()?.viewer;
  return { id: viewer?.id ?? null, name: viewer?.name ?? null };
}

/** Refuses with the read-only reason unless the viewer may edit. */
export function ensureEditable(): boolean {
  return canEditBoard() || refuse(READ_ONLY_MESSAGE);
}

/** The board's elements, back to front. */
export function boardElements(): readonly BoardElement[] {
  return useBoard.getState().board.content.elements;
}

/** The selected ids that still exist. */
export function selectedIds(): Set<ElementId> {
  const byId = useBoard.getState().byId;
  return new Set(useSelection.getState().ids.filter((id) => byId.has(id)));
}

/** The selected elements, in drawing order. */
export function selectedElements(): BoardElement[] {
  const ids = selectedIds();
  return boardElements().filter((element) => ids.has(element.id));
}

/* ------------------------------------------------------------------------ */
/* Editing                                                                  */
/* ------------------------------------------------------------------------ */

/**
 * Changes the board's content. Stickers whose host moved or changed size
 * follow it, and every moved sticker records the host it now sits on.
 */
export function editContent(recipe: (content: BoardContent) => BoardContent, options?: ChangeOptions): boolean {
  return changeBoard((board) => {
    const next = recipe(board.content);
    if (next === board.content) return board;
    const elements = rebindStickersToHosts(board.content.elements, next.elements, currentMeasures());
    return { ...board, content: elements === next.elements ? next : { ...next, elements: [...elements] } };
  }, options);
}

/** Changes the board's elements (see {@link editContent}). */
export function editElements(recipe: (elements: readonly BoardElement[]) => readonly BoardElement[], options?: ChangeOptions): boolean {
  return editContent((content) => {
    const elements = recipe(content.elements);
    return elements === content.elements ? content : { ...content, elements: [...elements] };
  }, options);
}

/** Replaces some elements by id (`patch` returns the same element to skip one). */
export function patchElements(ids: Iterable<ElementId>, patch: (element: BoardElement) => BoardElement, options?: ChangeOptions): boolean {
  const wanted = new Set(ids);
  if (wanted.size === 0) return false;
  return editElements((elements) => {
    let changed = false;
    const next = elements.map((element) => {
      if (!wanted.has(element.id)) return element;
      const updated = patch(element);
      if (updated !== element) changed = true;
      return updated;
    });
    return changed ? next : elements;
  }, options);
}

/**
 * Adds new elements on top and selects them. Refuses (and adds nothing)
 * when the board would hold too many.
 */
export function addElements(elements: readonly BoardElement[], label: string, options: { select?: boolean; grows?: { id: ElementId; h: number } } = {}): boolean {
  if (!ensureEditable() || elements.length === 0) return false;
  if (useBoard.getState().whole.content.elements.length + elements.length > MAX_BOARD_ELEMENTS) return refuse(BOARD_FULL_MESSAGE);
  const { grows } = options;
  const grown = (element: BoardElement): BoardElement => (grows !== undefined && element.id === grows.id && element.type === 'container' ? { ...element, h: grows.h } : element);
  const added = editContent((current) => ({ ...current, elements: [...(grows !== undefined ? current.elements.map(grown) : current.elements), ...elements] }), { label });
  if (added && options.select !== false) useSelection.getState().select(elements.map((element) => element.id));
  return added;
}

/* ------------------------------------------------------------------------ */
/* Delete and duplicate                                                     */
/* ------------------------------------------------------------------------ */

/**
 * Deletes elements with what goes along (section content, group members,
 * stickers on them, arrows attached to them). Locked elements stay, and so
 * do the stickers on them.
 */
export function deleteIds(ids: ReadonlySet<ElementId>, message?: string): boolean {
  if (!ensureEditable() || ids.size === 0) return false;
  const elements = boardElements();
  const unlocked = withoutLockedIds(elements, ids);
  if (unlocked.size === 0) return refuse(LOCKED_MESSAGE);
  const measures = currentMeasures();
  const expanded = idsTakenAlong(elements, unlocked, measures, true);
  const before = useBoard.getState().board.content;
  const after = removeElements(before, expanded);
  const gone = topLevelSelectedIds(elements, expanded, measures);
  const named = elements.filter((element) => gone.has(element.id) && (unlocked.has(element.id) || element.type !== 'arrow'));
  const arrows = before.elements.length - after.elements.length - named.length - (expanded.size - gone.size);
  const remaining = new Set(after.elements.map((element) => element.id));
  const reselectOnUndo = useSelection.getState().ids.filter((id) => !remaining.has(id));
  const committed = editContent(() => after, { label: 'Delete', ...(reselectOnUndo.length > 0 ? { reselectOnUndo } : {}) });
  if (!committed) return false;
  useSelection.getState().clear();
  announce(message ?? deletedMessage(named, Math.max(0, arrows)));
  return true;
}

/** Deletes the selection. */
export function deleteSelection(): boolean {
  const ids = selectedIds();
  if (ids.size === 0) return refuse(NOTHING_SELECTED_MESSAGE);
  return deleteIds(ids);
}

/** The bar's Delete: the rows or columns picked with the handles of the one table selected (not every one), else the selection. */
export function deletePickedLinesOrSelection(): boolean {
  const ids = selectedIds();
  const picked = pickedTableLines();
  const table = picked !== null && ids.size === 1 && ids.has(picked.id) ? useBoard.getState().byId.get(picked.id) : undefined;
  if (picked !== null && table?.type === 'table' && picked.keys.length < (picked.axis === 'rows' ? tableRowIds(table) : tableColumnIds(table)).length) {
    const removed = removeTableLines(picked.id, picked.axis, picked.keys);
    if (removed) clearPickedTableLines(picked.id);
    return removed;
  }
  return deleteSelection();
}

/** True when the selection holds only arrows that would lose an end. */
export function onlyArrowsMissingEnds(elements: readonly BoardElement[], ids: ReadonlySet<ElementId>): boolean {
  const selected = elements.filter((element) => ids.has(element.id));
  return selected.length > 0 && !selected.some((element) => element.type !== 'arrow' || everyArrowEndId(element, (id) => ids.has(id)));
}

/**
 * Copies elements `offset` down and right (with what moves along) and
 * selects the copies; `undefined` when nothing was copied.
 */
export function duplicateIds(ids: ReadonlySet<ElementId>, offset: number = DUPLICATE_OFFSET, label = uiText('Duplicate'), coalesce?: string): ElementId[] | undefined {
  if (!ensureEditable() || ids.size === 0) return undefined;
  const elements = boardElements();
  if (onlyArrowsMissingEnds(elements, ids)) return void refuse(arrowNeedsEndsMessage('duplicate'));
  const measures = currentMeasures();
  const source = new Set(elementsToCopy(elements, ids, measures).map((element) => element.id));
  let newIds: ElementId[] = [];
  editContent(
    (content) => {
      const result = duplicateSelection(content, source, offset, viewerAuthor().id, measures);
      newIds = result.newIds;
      return result.content;
    },
    { label, ...(coalesce !== undefined ? { coalesce } : {}) },
  );
  if (newIds.length === 0) return void refuse(BOARD_FULL_MESSAGE);
  useSelection.getState().select(newIds);
  return newIds;
}

/** Duplicates the selection. */
export function duplicateSelectionNow(): boolean {
  const ids = selectedIds();
  if (ids.size === 0) return refuse(NOTHING_SELECTED_MESSAGE);
  const copies = duplicateIds(ids);
  if (copies === undefined) return false;
  announce(duplicatedMessage(topLevelSelectedIds(boardElements(), new Set(copies), currentMeasures()).size));
  return true;
}

/* ------------------------------------------------------------------------ */
/* Groups and locks                                                         */
/* ------------------------------------------------------------------------ */

function isRefusal(plan: Map<ElementId, string[]> | GroupingRefusal): plan is GroupingRefusal {
  return 'refused' in plan;
}

/** The refusal of a grouping plan, if any. */
export function groupingRefusal(plan: Map<ElementId, string[]> | GroupingRefusal): string | undefined {
  return isRefusal(plan) ? plan.refused : undefined;
}

/** Groups the selection. */
export function groupSelection(): boolean {
  if (!ensureEditable()) return false;
  const ids = selectedIds();
  if (ids.size === 0) return refuse(GROUPING_REFUSALS.few);
  const elements = boardElements();
  if (elements.some((element) => ids.has(element.id) && isElementLocked(element))) return refuse(LOCKED_MESSAGE);
  const plan = planGroupSelection(elements, ids);
  if (isRefusal(plan)) return refuse(plan.refused);
  if (!editContent((content) => applyGroupChanges(content, plan), { label: uiText('Group') })) return false;
  announce(GROUPING_MESSAGES.group);
  return true;
}

/** Ungroups the selection's outermost groups. */
export function ungroupSelection(): boolean {
  if (!ensureEditable()) return false;
  const ids = selectedIds();
  const elements = boardElements();
  if (elements.some((element) => ids.has(element.id) && isElementLocked(element))) return refuse(LOCKED_MESSAGE);
  const plan = planUngroupSelection(elements, ids);
  if (isRefusal(plan)) return refuse(plan.refused);
  if (!editContent((content) => applyGroupChanges(content, plan), { label: uiText('Ungroup') })) return false;
  announce(GROUPING_MESSAGES.ungroup);
  return true;
}

/** Whether every selected element is locked. */
export function selectionAllLocked(): boolean {
  const selected = selectedElements();
  return selected.length > 0 && selected.every(isElementLocked);
}

/** Locks the selection, or unlocks it when all of it is locked. */
export function toggleLockSelection(): boolean {
  if (!ensureEditable()) return false;
  const ids = selectedIds();
  if (ids.size === 0) return refuse(NOTHING_SELECTED_MESSAGE);
  const unlock = selectionAllLocked();
  const changed = patchElements(
    ids,
    (element) => {
      if (unlock) {
        if (!isElementLocked(element)) return element;
        const { locked: _locked, ...rest } = element;
        return rest as BoardElement;
      }
      return isElementLocked(element) ? element : { ...element, locked: true };
    },
    { label: unlock ? uiText('Unlock') : uiText('Lock') },
  );
  if (changed) announce(unlock ? LOCK_MESSAGES.off : LOCK_MESSAGES.on);
  return changed;
}

/* ------------------------------------------------------------------------ */
/* Layer order                                                              */
/* ------------------------------------------------------------------------ */

/** The ids a layer move acts on: the selection and the stickers riding on it. */
function arrangeIds(elements: readonly BoardElement[], ids: ReadonlySet<ElementId>): Set<ElementId> {
  return new Set([...ids, ...stickersOnHosts(ids, elements, currentMeasures())]);
}

/** The content after a layer move (the same content when nothing moves). */
export function arrangedContent(content: BoardContent, ids: ReadonlySet<ElementId>, move: LayerMove): BoardContent {
  if (move === 'front' || move === 'back') return reorderElements(content, arrangeIds(content.elements, ids), move);
  return stepElementOrder(content, ids, move, currentMeasures());
}

/** Moves the selection in the drawing order. */
export function arrangeSelection(move: LayerMove): boolean {
  if (!ensureEditable()) return false;
  const ids = selectedIds();
  if (ids.size === 0) return refuse(NOTHING_SELECTED_MESSAGE);
  const elements = boardElements();
  if (elements.some((element) => ids.has(element.id) && isElementLocked(element))) return refuse(LOCKED_MESSAGE);
  const content = useBoard.getState().board.content;
  if (arrangedContent(content, ids, move) === content)
    return refuse(move === 'front' || move === 'forward' ? uiText('Already at the front') : uiText('Already at the back'));
  if (!editContent((current) => arrangedContent(current, ids, move), { label: ARRANGE_MESSAGES[move] })) return false;
  announce(ARRANGE_MESSAGES[move]);
  return true;
}

/* ------------------------------------------------------------------------ */
/* Align, tidy, nudge and turn                                              */
/* ------------------------------------------------------------------------ */

/** Aligns the selection's units to an edge or center line of their bounds. */
export function alignSelectionTo(edge: AlignEdge): boolean {
  if (!ensureEditable()) return false;
  const ids = withoutLockedIds(boardElements(), selectedIds());
  if (ids.size === 0) return refuse(selectedIds().size > 0 ? LOCKED_MESSAGE : NOTHING_SELECTED_MESSAGE);
  const measures = currentMeasures();
  const result = alignSelection(useBoard.getState().board.content, ids, edge, measures);
  if (result === undefined) return refuse(ALREADY_ALIGNED_MESSAGE);
  if (!editContent((content) => alignSelection(content, ids, edge, measures)?.after ?? content, { label: ALIGN_ACTION_LABELS[edge].name })) return false;
  announce(ALIGN_ACTION_LABELS[edge].said);
  return true;
}

/** Spreads the selection's units at equal gaps along an axis; says so even when they already were. */
export function distributeSelectionAlong(axis: DistributeAxis): boolean {
  if (!ensureEditable()) return false;
  const ids = withoutLockedIds(boardElements(), selectedIds());
  if (ids.size === 0) return refuse(selectedIds().size > 0 ? LOCKED_MESSAGE : NOTHING_SELECTED_MESSAGE);
  const measures = currentMeasures();
  if (distributeSelection(useBoard.getState().board.content, ids, axis, measures) !== undefined) {
    if (!editContent((content) => distributeSelection(content, ids, axis, measures)?.after ?? content, { label: DISTRIBUTE_ACTION_LABELS[axis].name })) return false;
  }
  announce(DISTRIBUTE_ACTION_LABELS[axis].said);
  return true;
}

/** The refusal Tidy up gives for a selection it cannot arrange. */
export const TIDY_REFUSAL =
  uiText('Tidy up needs two or more items that are not pen strokes, arrows, Sections or stickers lying on a selected item; a group counts as one item');

/** Whether Tidy up can arrange the selection. */
export function canTidy(elements: readonly BoardElement[], ids: ReadonlySet<ElementId>): boolean {
  const measures = currentMeasures();
  const selected = elements.filter((element) => ids.has(element.id));
  return gridArrangeRects(groupBoundsCells(selected, elements, measures).cells, elements, measures).length >= 2;
}

/** Tidies the selection into a grid (notes straighten). */
export function tidySelection(): boolean {
  if (!ensureEditable()) return false;
  const ids = selectedIds();
  const elements = boardElements();
  if (elements.some((element) => ids.has(element.id) && isElementLocked(element))) return refuse(LOCKED_MESSAGE);
  if (!canTidy(elements, ids)) return refuse(TIDY_REFUSAL);
  const measures = currentMeasures();
  if (!editContent((content) => tidyUpSelection(content, ids, measures)?.after ?? content, { label: uiText('Tidy up') })) return refuse(ALREADY_ALIGNED_MESSAGE);
  announce(uiText('Tidied up'));
  return true;
}

/** Moves the selection (with what moves along) by a board offset. */
export function nudgeSelection(dx: number, dy: number, coalesce?: string): boolean {
  if (!ensureEditable()) return false;
  const elements = boardElements();
  const ids = withoutLockedIds(elements, selectedIds());
  if (ids.size === 0) return refuse(selectedIds().size > 0 ? LOCKED_MESSAGE : NOTHING_SELECTED_MESSAGE);
  const moving = collectMovingSet(elements, ids, currentMeasures());
  const moved = editContent((content) => moveElementsWithScope(content, withoutLockedIds(content.elements, moving.ids), dx, dy, moving.frames).after, {
    label: uiText('Move'),
    ...(coalesce !== undefined ? { coalesce } : {}),
  });
  if (moved) announce(movedMessage(dx, dy));
  return moved;
}

/** Turns the selection by `degrees` around its middle. */
export function rotateSelectionBy(degrees: number, coalesce?: string): boolean {
  if (!ensureEditable()) return false;
  const elements = boardElements();
  const ids = selectedIds();
  if (ids.size === 0) return refuse(NOTHING_SELECTED_MESSAGE);
  if (elements.some((element) => ids.has(element.id) && isElementLocked(element))) return refuse(LOCKED_MESSAGE);
  const turnables = rotatableSelection(elements, ids);
  if (turnables.upright.length > 0) return refuse(cannotTurnMessage(turnables.upright));
  if (turnables.items.length === 0) return false;
  const start = captureRotationStart(turnables.items, elements, currentMeasures());
  const turned = editElements((current) => rotateElements(current, start, degrees), { label: uiText('Turn'), ...(coalesce !== undefined ? { coalesce } : {}) });
  if (turned) {
    const [only] = turnables.items;
    announce(turnables.items.length === 1 && only ? turnedMessage(degrees, elementTurn(boardElements().find((element) => element.id === only.id))) : turnedMessage(degrees));
  }
  return turned;
}

/* ------------------------------------------------------------------------ */
/* Selection                                                                */
/* ------------------------------------------------------------------------ */

/** Selects every unlocked element. */
export function selectAll(): boolean {
  const elements = boardElements();
  if (elements.length === 0) return refuse(EMPTY_BOARD_MESSAGE);
  const ids = elements.filter((element) => !isElementLocked(element)).map((element) => element.id);
  useSelection.getState().select(ids);
  announce(selectionCountMessage(ids.length));
  return ids.length > 0;
}

/* ------------------------------------------------------------------------ */
/* Style                                                                    */
/* ------------------------------------------------------------------------ */

/** Applies a style patch to the unlocked selection (or to `among` of it); announces `said` when something changed. */
function restyle(patch: (element: BoardElement) => BoardElement, label: string, said: string, among?: Iterable<ElementId>): boolean {
  if (!ensureEditable()) return false;
  const wanted = among === undefined ? selectedIds() : new Set(among);
  const ids = withoutLockedIds(boardElements(), wanted);
  if (ids.size === 0) return refuse(wanted.size > 0 ? LOCKED_MESSAGE : NOTHING_SELECTED_MESSAGE);
  const changed = patchElements(ids, patch, { label });
  if (changed) announce(said);
  return changed;
}

/**
 * Sets the fill of notes, shapes, sections and table headers (of the
 * selection, or of `among` it): a hollow shape fills again, and notes and
 * shapes drop their own text color so their text fits the new fill.
 */
export function setFillColor(color: FillColor, among?: Iterable<ElementId>): boolean {
  return restyle(
    (element) => {
      switch (element.type) {
        case 'container':
          return element.color === color ? element : { ...element, color };
        case 'note': {
          if (element.color === color && element.ink === undefined) return element;
          const { ink: _ink, ...rest } = element;
          return { ...rest, color };
        }
        case 'table':
          return element.color === color && element.head ? element : { ...element, color, head: true };
        case 'shape': {
          if (element.color === color && element.hollow !== true && element.ink === undefined) return element;
          const { hollow: _hollow, ink: _ink, ...filled } = element;
          return { ...filled, color };
        }
        default:
          return element;
      }
    },
    uiText('Fill color'),
    colorUpdatedMessage('fill'),
    among,
  );
}

/** The color target of an ink change for one element. */
export function inkTargetOf(element: BoardElement): ColorTarget | undefined {
  switch (element.type) {
    case 'stroke':
      return 'ink';
    case 'arrow':
      return 'line';
    case 'text':
    case 'note':
    case 'shape':
    case 'table':
      return 'text';
    default:
      return undefined;
  }
}

/** Sets the ink: a drawing's color, an arrow's line, a text's color, or the words on a note, shape or table. */
export function setInkColor(color: InkColor): boolean {
  const target = selectedElements().map(inkTargetOf).find((value) => value !== undefined) ?? 'ink';
  return restyle(
    (element) => {
      switch (element.type) {
        case 'stroke':
        case 'arrow':
        case 'text':
          return element.color === color ? element : { ...element, color };
        case 'note':
        case 'shape':
        case 'table':
          return element.ink === color ? element : { ...element, ink: color };
        default:
          return element;
      }
    },
    uiText('Ink color'),
    colorUpdatedMessage(target),
  );
}

/** Sets or removes the outline of shapes (`null`: none; a hollow shape fills again). */
export function setShapeBorder(stroke: InkColor | null): boolean {
  return restyle(
    (element) => {
      if (element.type !== 'shape') return element;
      if (stroke === null) {
        if (element.stroke === undefined && element.hollow !== true) return element;
        const { stroke: _stroke, solid: _solid, hollow: _hollow, ...rest } = element;
        return rest;
      }
      return element.stroke === stroke ? element : { ...element, stroke };
    },
    uiText('Border'),
    stroke === null ? uiText('Border none') : colorUpdatedMessage('outline'),
  );
}

/** Hollows the selected shapes out (`none`) or fills them again. */
export function setShapeFill(mode: 'fill' | 'none'): boolean {
  if (!ensureEditable()) return false;
  const shapes = selectedElements().filter((element): element is Extract<BoardElement, { type: 'shape' }> => element.type === 'shape' && !isElementLocked(element));
  if (shapes.length === 0) return false;
  const changed = editContent((content) => setShapeFillMode(content, shapes, mode), { label: uiText('Fill') });
  if (changed) announce(mode === 'fill' ? colorUpdatedMessage('fill') : uiText('Border none'));
  return changed;
}

/** The boxes notes and shapes had before their text size changed (see `boxForTextSize`). */
const textSizeBoxes: TextSizeBoxes = new Map();

/** Sets the text size of notes, shapes, texts and tables; a note or shape takes the box that fits it (or the one it had at that size). */
export function setTextSize(size: BoardTextSize): boolean {
  return restyle(
    (element) => {
      if (element.type === 'text' || element.type === 'table') return element.size !== size ? { ...element, size } : element;
      if (element.type !== 'note' && element.type !== 'shape') return element;
      if (element.size === size) return element;
      return { ...element, size, ...boxForTextSize(element, size, textSizeBoxes) };
    },
    uiText('Text size'),
    textSizeMessage(size),
  );
}

/** What is said and kept as the undo label when a line thickness changes. */
export const LINE_THICKNESS_LABEL = uiText('Line thickness');

/**
 * Sets the thickness of the selected arrows (their weight) and drawings
 * (their pen width), of the selection or of `among` it. Changes with the
 * same `coalesce` key make one undo step (a scrub).
 */
export function setLineThickness(width: number, among?: Iterable<ElementId>, coalesce?: string): boolean {
  if (!ensureEditable()) return false;
  const ids = withoutLockedIds(boardElements(), among === undefined ? selectedIds() : new Set(among));
  if (ids.size === 0) return false;
  return patchElements(
    ids,
    (element) => {
      if (element.type === 'arrow') {
        const weight = Math.max(1, Math.min(MAX_ARROW_WEIGHT, width));
        return element.weight === weight ? element : { ...element, weight };
      }
      if (element.type === 'stroke') {
        const pen = Math.max(1, Math.min(MAX_PEN_WIDTH, width));
        return element.width === pen ? element : { ...element, width: pen };
      }
      return element;
    },
    { label: LINE_THICKNESS_LABEL, ...(coalesce !== undefined ? { coalesce } : {}) },
  );
}

/**
 * Makes the text of the selected notes, shapes, texts and tables (or of
 * `ids`) one size bigger or smaller, each from its own size; says the
 * first new size.
 */
export function stepTextSize(direction: 1 | -1, ids: Iterable<ElementId> = selectedIds()): boolean {
  if (!ensureEditable()) return false;
  const wanted = new Set(ids);
  const open = withoutLockedIds(boardElements(), wanted);
  if (open.size === 0) return refuse(wanted.size > 0 ? LOCKED_MESSAGE : NOTHING_SELECTED_MESSAGE);
  let said: BoardTextSize | undefined;
  const changed = patchElements(
    open,
    (element) => {
      if (element.type !== 'note' && element.type !== 'shape' && element.type !== 'text' && element.type !== 'table') return element;
      const current = element.size ?? (element.type === 'table' ? 'body' : undefined);
      const px = steppedTextPx(current === undefined ? DEFAULT_TEXT_STYLE.px : textStyleForSize(current).px, direction);
      const size = px === undefined ? undefined : normalizeBoardTextSize(px);
      if (size === undefined || size === element.size) return element;
      said ??= size;
      return { ...element, size };
    },
    { label: uiText('Text size') },
  );
  if (changed && said !== undefined) announce(textSizeMessage(said));
  return changed;
}

/** Sets the text alignment of notes, shapes, texts and tables (a table's columns follow it again). */
export function setTextAlign(textAlign: TextAlign): boolean {
  return restyle(
    (element) =>
      element.type === 'table' && (element.textAlign !== textAlign || tableHasColumnAligns(element))
        ? { ...element, textAlign, ...clearedTableAligns(element) }
        : (element.type === 'note' || element.type === 'shape' || element.type === 'text') && element.textAlign !== textAlign
          ? { ...element, textAlign }
          : element,
    uiText('Text alignment'),
    textAlignedMessage(textAlign),
  );
}

/** Turns the selected shapes and texts into another kind. */
export function setBlockKind(kind: BlockKind, label: string): boolean {
  if (!ensureEditable()) return false;
  const targets = selectedElements().filter(isKindChangeable).filter((element) => !isElementLocked(element) && blockKindOf(element) !== kind);
  if (targets.length === 0) return false;
  const measures = currentMeasures();
  const changed = editContent((content) => setKindForElements(content, targets, kind, (element) => elementLayoutBox(element, measures)), { label: uiText('Change kind') });
  if (changed) announce(shapeKindMessage(label));
  return changed;
}

/** Sets one end style of the selected arrows. */
export function setArrowHead(end: 'start' | 'end', kind: ArrowHeadKind): boolean {
  if (!ARROW_HEAD_KINDS.includes(kind)) return false;
  const headName = kind === 'arrow' ? uiText('arrowhead') : kind === 'circle' ? uiText('circle') : uiText('none');
  return restyle(
    (element) => {
      if (element.type !== 'arrow') return element;
      const heads = arrowHeads(element);
      const next: readonly [ArrowHeadKind, ArrowHeadKind] = end === 'start' ? [kind, heads[1]] : [heads[0], kind];
      if (next[0] === heads[0] && next[1] === heads[1]) return element;
      const { heads: _heads, ...rest } = element;
      return { ...rest, ...arrowHeadFields(next) };
    },
    uiText('Arrow ends'),
    end === 'start' ? uiFormat`Arrow start: ${headName}` : uiFormat`Arrow end: ${headName}`,
  );
}

/** What is said when arrows take a line style. */
export const ARROW_LINE_STYLE_MESSAGES: Readonly<Record<ArrowLineStyle, string>> = { solid: uiText('Solid'), dashed: uiText('Dashed'), flowing: uiText('Flowing') };

/** Makes the selected arrows solid, dashed or flowing (moving dashes). */
export function setArrowLineStyle(style: ArrowLineStyle): boolean {
  return restyle((element) => (element.type === 'arrow' ? withArrowLineStyle(element, style) : element), uiText('Line style'), ARROW_LINE_STYLE_MESSAGES[style]);
}

/** Arrow routes as named on the bar and in what is said. */
export const ARROW_ROUTE_LABELS: Readonly<Record<ArrowRoute, string>> = { elbow: uiText('Elbow'), straight: uiText('Straight'), curved: uiText('Curved') };

/** What the arrow shape control is called for a route (`undefined`: the arrows differ). */
export function arrowShapeLabel(route: ArrowRoute | undefined): string {
  return uiFormat`Arrow shape: ${route === undefined ? uiText('Mixed') : ARROW_ROUTE_LABELS[route]}`;
}

/** Makes the selected arrows elbow-routed, straight or curved (a hand-set route goes). */
export function setArrowRoute(route: ArrowRoute): boolean {
  return restyle(
    (element) => (element.type === 'arrow' && arrowRoute(element) !== route ? setArrowBow(element, arrowRouteBow(route)) : element),
    uiText('Arrow shape'),
    arrowShapeLabel(route),
  );
}

/** Drops the hand-set route of the selected arrows (they route themselves again). */
export function resetArrowRoute(): boolean {
  return restyle(
    (element) => {
      if (element.type !== 'arrow' || (element.bends === undefined && element.jog === undefined)) return element;
      const { bends: _bends, jog: _jog, ...rest } = element;
      return rest;
    },
    uiText('Reset route'),
    uiText('Arrow route reset'),
  );
}

/** Told when a picture's link is not one it can follow. */
export const NOT_A_LINK_MESSAGE = INVALID_WEB_ADDRESS_MESSAGE;

/** The link a picture keeps for a typed address (`undefined` when it cannot be one). */
export function imageLinkOf(typed: string): string | undefined {
  const trimmed = typed.trim();
  const board = normalizeImageHref(storedLinkOf(trimmed));
  if (board !== undefined) return board;
  const schemed = /^[a-z][a-z\d+.-]*:/i.test(trimmed) || trimmed.startsWith('#');
  if (!schemed && isUnlikelyWebAddress(trimmed)) return undefined;
  return normalizeHttpUrl(schemed ? trimmed : 'https://' + trimmed);
}

/**
 * Sets, changes or removes the link of the selected image (`null` or
 * empty: remove): a web address, an artifact address or an element of this
 * board (`#element=<id>`; a page URL of the Shell becomes one of those).
 */
export function setImageLink(id: ElementId, href: string | null): boolean {
  if (!ensureEditable()) return false;
  const image = useBoard.getState().byId.get(id);
  if (image?.type !== 'image') return false;
  if (isElementLocked(image)) return refuse(LOCKED_MESSAGE);
  const trimmed = href?.trim() ?? '';
  const next =
    trimmed === '' ? undefined : imageLinkOf(trimmed);
  if (trimmed !== '' && next === undefined) return refuse(NOT_A_LINK_MESSAGE);
  if (next === image.href) {
    announce(LINK_EDIT_MESSAGES.kept);
    return false;
  }
  const changed = patchElements(
    [id],
    (element) => {
      if (element.type !== 'image') return element;
      const { href: _href, ...rest } = element;
      return next === undefined ? rest : { ...rest, href: next };
    },
    { label: uiText('Link') },
  );
  if (changed) announce(next === undefined ? LINK_EDIT_MESSAGES.removed : image.href === undefined ? LINK_EDIT_MESSAGES.added : LINK_EDIT_MESSAGES.changed);
  return changed;
}

/**
 * Sets a picture's alt text. Cleared, a drawing keeps an empty alt (it is
 * then decorative, not described from its layers); another picture or a
 * screen sketch drops it.
 */
export function setImageAlt(id: ElementId, text: string): boolean {
  if (!ensureEditable()) return false;
  const image = useBoard.getState().byId.get(id);
  if (image?.type !== 'image') return false;
  if (isElementLocked(image)) return refuse(LOCKED_MESSAGE);
  const next = sanitizeAltText(text);
  if (next === imageAltText(image)) return false;
  const keepEmpty = next === '' && image.sketch === undefined && isSvgBase64DataUrl(image.src);
  const changed = patchElements(
    [id],
    (element) => {
      if (element.type !== 'image') return element;
      const { alt: _alt, ...rest } = element;
      return next !== '' || keepEmpty ? { ...rest, alt: next } : rest;
    },
    { label: ALT_TEXT_MESSAGES.name },
  );
  if (changed) announce(next !== '' ? ALT_TEXT_MESSAGES.updated : ALT_TEXT_MESSAGES.removed);
  return changed;
}

/**
 * Gives drawings a style, each that can be shown in it (`takes`); says the
 * style when any changed.
 */
export function restyleDrawings(ids: readonly ElementId[], style: DrawingStyle, takes: (image: ImageElement) => boolean): boolean {
  if (!ensureEditable()) return false;
  const { byId } = useBoard.getState();
  const targets = ids.filter((id) => {
    const element = byId.get(id);
    return element?.type === 'image' && !isElementLocked(element) && element.style !== style && takes(element);
  });
  if (targets.length === 0) return false;
  const changed = patchElements(targets, (element) => (element.type === 'image' ? { ...element, style } : element), { label: uiText('Restyle') });
  if (changed) announce(STYLE_MESSAGES.restyled(style));
  return changed;
}

/** Pins a style for the agent's next drawings, or takes the pin off (`undefined`). Not an undo step. */
export function pinDrawingStyle(style: DrawingStyle | undefined): boolean {
  if (!ensureEditable()) return false;
  const next = style ?? false;
  changeBoard((board) => (board.content.pinnedStyle === next ? board : { ...board, content: { ...board.content, pinnedStyle: next } }), { history: false });
  announce(STYLE_MESSAGES.pinned(style));
  return true;
}

/** Turns a table's header row off, or on in a color. */
export function setTableHeader(color: FillColor | null): boolean {
  return restyle(
    (element) => {
      if (element.type !== 'table') return element;
      if (color === null) return element.head ? { ...element, head: false } : element;
      return element.head && element.color === color ? element : { ...element, head: true, color };
    },
    uiText('Header'),
    color === null ? uiText('Header off') : colorUpdatedMessage('fill'),
  );
}

/* ------------------------------------------------------------------------ */
/* Table rows and columns                                                   */
/* ------------------------------------------------------------------------ */

/** A row or column command on a table cell. */
export type TableCellCommand = 'row-above' | 'row-below' | 'row-delete' | 'col-left' | 'col-right' | 'col-delete';

/** Table refusals. */
export const TABLE_MESSAGES = {
  full: uiFormat`A table holds at most ${TABLE_LIMITS.cells.toLocaleString('en-US')} cells. Start another table.`,
  last: (axis: 'row' | 'column'): string => axis === 'row' ? uiText('A table keeps at least one row') : uiText('A table keeps at least one column'),
  aboveHead: uiText('Set the header color to None to add a row above it'),
  added: (axis: 'row' | 'column'): string => axis === 'row' ? uiText('Row added') : uiText('Column added'),
  removed: (axis: 'row' | 'column'): string => axis === 'row' ? uiText('Row deleted') : uiText('Column deleted'),
  pasted: uiText('Cells pasted'),
} as const;

/** Why each table command cannot run on a cell (absent when it can). */
export function tableCellRefusals(table: TableElement, cell: { row: string; col: string }): Partial<Record<TableCellCommand, string>> {
  const rows = tableRowIds(table);
  const cols = tableColumnIds(table);
  const rowsFull = exceedsTableCellLimit(rows.length + 1, cols.length) ? TABLE_MESSAGES.full : undefined;
  const colsFull = exceedsTableCellLimit(rows.length, cols.length + 1) ? TABLE_MESSAGES.full : undefined;
  const refusals: Partial<Record<TableCellCommand, string>> = {};
  const above = rowsFull ?? (table.head && rows[0] === cell.row ? TABLE_MESSAGES.aboveHead : undefined);
  if (above) refusals['row-above'] = above;
  if (rowsFull) refusals['row-below'] = rowsFull;
  if (rows.length <= 1) refusals['row-delete'] = TABLE_MESSAGES.last('row');
  if (colsFull) {
    refusals['col-left'] = colsFull;
    refusals['col-right'] = colsFull;
  }
  if (cols.length <= 1) refusals['col-delete'] = TABLE_MESSAGES.last('column');
  return refusals;
}

/** Runs a row or column command on a table cell. */
export function runTableCellCommand(tableId: ElementId, cell: { row: string; col: string }, command: TableCellCommand): boolean {
  if (!ensureEditable()) return false;
  const table = useBoard.getState().byId.get(tableId);
  if (table?.type !== 'table') return false;
  if (isElementLocked(table)) return refuse(LOCKED_MESSAGE);
  const refusal = tableCellRefusals(table, cell)[command];
  if (refusal) return refuse(refusal);
  const tables = tableEditor();
  if (tables === null) return false;
  // The cell being typed in records its step before the row or column changes.
  flushTableCell();
  const rowIndex = Math.max(0, tableRowIds(table).indexOf(cell.row));
  const colIndex = Math.max(0, tableColumnIds(table).indexOf(cell.col));
  const axis = command.startsWith('row') ? 'row' : 'column';
  const changed = ((): boolean => {
    switch (command) {
      case 'row-above':
      case 'row-below':
        return tables.addRow(tableId, command === 'row-above' ? rowIndex : rowIndex + 1) !== undefined;
      case 'col-left':
      case 'col-right':
        return tables.addCol(tableId, command === 'col-left' ? colIndex : colIndex + 1) !== undefined;
      case 'row-delete':
        return tables.removeRow(tableId, cell.row);
      case 'col-delete':
        return tables.removeCol(tableId, cell.col);
    }
  })();
  if (changed) announce(command.endsWith('delete') ? TABLE_MESSAGES.removed(axis) : TABLE_MESSAGES.added(axis));
  return changed;
}

/** The words of snap to grid: its menu row and what is said when it changes ("for everyone" unless the board is one person's). */
export function snapWords(alone: boolean = isBoardAlone()): { menu: string; on: string; off: string } {
  return alone
    ? { menu: uiText('Snap to grid'), on: uiText('Snap to grid is on'), off: uiText('Snap to grid is off') }
    : { menu: uiText('Snap to grid for everyone'), on: uiText('Snap to grid is on for everyone'), off: uiText('Snap to grid is off for everyone') };
}

/** Turns snap to grid on or off for everyone on the board, and says which. */
export function toggleBoardSnap(): boolean {
  if (!ensureEditable()) return false;
  const on = useBoard.getState().board.content.snap !== true;
  changeBoard((board) => ({ ...board, content: { ...board.content, snap: on } }), { history: false });
  announce(on ? snapWords().on : snapWords().off);
  return true;
}
