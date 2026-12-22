/**
 * Erasing. A stylus's eraser end (or its eraser button) sweeps away pen
 * strokes: every unlocked stroke it passes within {@link ERASER_REACH_PX}
 * of disappears from view while the eraser is down, and all of them go in
 * one Delete step when it lifts. It does nothing on a read-only board, in
 * comment mode or while an image is being cropped.
 *
 * The drawing tools' eraser does one of two things. Taking whole lines, it
 * sweeps strokes the same way, and arrows too, in one Erase step. Rubbing
 * out, it cuts the strokes it passes where it passed: the board shows the
 * pieces as it goes, and the whole rub is one Rub out step.
 */

import { uiText } from '../i18n/locale.ts';
import {
  arrowLineBounds,
  createElementId,
  hitTestElement,
  isElementLocked,
  measuredArrowGeometry,
  removeElements,
  wouldExceedElementLimit,
  type ArrowElement,
  type BoardContent,
  type BoardElement,
  type ElementId,
  type StrokeElement,
} from '@openartifactsai/whiteboard-core';
import type { Point } from '../lib/camera.ts';
import { SLOT_ACTIONS } from '../lib/pen-kit.ts';
import { rubPass, settledPieces, type RubbedStroke } from '../lib/rub-out.ts';
import { BOARD_FULL_MESSAGE, announce, deletedMessage, refuse } from '../services/announce.ts';
import { boardElements, canEditBoard, editContent } from '../services/actions.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { currentMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';
import { useTool } from '../state/tool.ts';
import { setErasingElements } from '../elements/view-state.ts';
import { useInteraction } from '../selection/store.ts';
import { gestureKey, type Gesture, type PointerSample } from './gesture.ts';

/** How far from the eraser a stroke is swept, screen pixels. */
export const ERASER_REACH_PX = 10;

/**
 * The strokes in `strokes` that a sweep from `from` to `to` passes within
 * `reach` of (board units), skipping those already in `taken`. The sweep
 * is checked every half reach, so a fast stroke of the eraser skips none.
 */
export function strokesSwept(strokes: readonly StrokeElement[], from: Point, to: Point, reach: number, taken: ReadonlySet<ElementId>): ElementId[] {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const steps = length > 0 ? Math.ceil((2 * length) / reach) : 1;
  const swept: ElementId[] = [];
  for (const stroke of strokes) {
    if (taken.has(stroke.id)) continue;
    for (let step = 0; step <= steps; step++) {
      const x = from.x + ((to.x - from.x) * step) / steps;
      const y = from.y + ((to.y - from.y) * step) / steps;
      if (hitTestElement(stroke, x, y, reach)) {
        swept.push(stroke.id);
        break;
      }
    }
  }
  return swept;
}

/** The eraser's press, or `null` when the board can't be erased now. */
export function eraserPress(sample: PointerSample): Gesture | null {
  if (!canEditBoard() || useTool.getState().commentMode || useSelection.getState().cropping !== null) return null;
  const strokes = boardElements().filter((element): element is StrokeElement => element.type === 'stroke' && !isElementLocked(element));
  const erasing = new Set<ElementId>();
  let last = sample.board;
  const sweep = (to: Point): void => {
    const reach = ERASER_REACH_PX / useCamera.getState().camera.zoom;
    const swept = strokesSwept(strokes, last, to, reach, erasing);
    last = to;
    if (swept.length === 0) return;
    for (const id of swept) erasing.add(id);
    setErasingElements(new Set(erasing));
  };
  sweep(sample.board);
  return {
    cursor: 'cell',
    move(next) {
      sweep(next.board);
    },
    up() {
      setErasingElements(null);
      if (erasing.size === 0) return;
      const gone: BoardElement[] = useBoard.getState().board.content.elements.filter((element) => erasing.has(element.id));
      if (!editContent((content) => removeElements(content, erasing), { label: 'Delete' })) return;
      const selection = useSelection.getState().ids;
      if (selection.some((id) => erasing.has(id))) useSelection.getState().select(selection.filter((id) => !erasing.has(id)));
      announce(deletedMessage(gone));
    },
    cancel() {
      setErasingElements(null);
    },
  };
}

/** Most points along one move at which the eraser looks for arrows. */
const MOST_ARROW_LOOKS = 60;

/** The undo name of taking whole lines. */
export const ERASE_ACTION = uiText('Erase');

/** Said when a rub is done. */
export const RUBBED_OUT_MESSAGE = uiText('Rubbed out');

/**
 * The unlocked arrows in `elements` (not in `taken`) that a move from
 * `from` to `to` passes within `reach` of (board units), looked at in
 * steps of the reach (at most {@link MOST_ARROW_LOOKS}).
 */
export function arrowsSwept(elements: readonly BoardElement[], from: Point, to: Point, reach: number, taken: ReadonlySet<ElementId>, zoom: number): ElementId[] {
  const byId = new Map(elements.map((element) => [element.id, element]));
  const measures = currentMeasures();
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  const steps = distance <= reach ? 1 : Math.min(MOST_ARROW_LOOKS, Math.ceil(distance / reach));
  const looks = Array.from({ length: steps + 1 }, (_, step) => ({ x: from.x + ((to.x - from.x) * step) / steps, y: from.y + ((to.y - from.y) * step) / steps }));
  const room = reach + 3;
  const near = (arrow: ArrowElement): boolean => {
    const line = measuredArrowGeometry(arrow, byId, measures);
    if (line === undefined) return false;
    const box = arrowLineBounds(line);
    return Math.max(from.x, to.x) >= box.x0 - room && Math.min(from.x, to.x) <= box.x1 + room && Math.max(from.y, to.y) >= box.y0 - room && Math.min(from.y, to.y) <= box.y1 + room;
  };
  return elements
    .filter((element): element is ArrowElement => element.type === 'arrow' && !taken.has(element.id) && !isElementLocked(element) && near(element) && looks.some((look) => hitTestElement(element, look.x, look.y, reach, measures, byId, zoom)))
    .map((arrow) => arrow.id);
}

/** Whether the board can be erased now. */
function canErase(): boolean {
  return canEditBoard() && !useTool.getState().commentMode && useSelection.getState().cropping === null;
}

/** Takes the erased ids out of the selection. */
function unselect(ids: ReadonlySet<ElementId>): void {
  const selection = useSelection.getState().ids;
  if (selection.some((id) => ids.has(id))) useSelection.getState().select(selection.filter((id) => !ids.has(id)));
}

/** The eraser taking whole lines: strokes and arrows within half of `px` (screen pixels). */
export function wholeLinePress(sample: PointerSample, px: number): Gesture | null {
  if (!canErase()) return null;
  const elements = boardElements();
  const strokes = elements.filter((element): element is StrokeElement => element.type === 'stroke' && !isElementLocked(element));
  const erasing = new Set<ElementId>();
  let last = sample.board;
  const sweep = (to: Point): void => {
    const zoom = useCamera.getState().camera.zoom;
    const reach = px / 2 / zoom;
    const swept = [...strokesSwept(strokes, last, to, reach, erasing), ...arrowsSwept(elements, last, to, reach, erasing, zoom)];
    last = to;
    if (swept.length === 0) return;
    for (const id of swept) erasing.add(id);
    setErasingElements(new Set(erasing));
  };
  useInteraction.getState().setTransform('draw');
  sweep(sample.board);
  const finish = (): void => {
    setErasingElements(null);
    useInteraction.getState().reset();
  };
  return {
    move(next) {
      sweep(next.board);
    },
    up(next) {
      sweep(next.board);
      finish();
      const gone = useBoard.getState().board.content.elements.filter((element) => erasing.has(element.id) && !isElementLocked(element));
      if (gone.length === 0) return;
      const ids = new Set(gone.map((element) => element.id));
      let alsoGone = 0;
      const erased = editContent(
        (content) => {
          const after = removeElements(content, ids);
          alsoGone = content.elements.length - after.elements.length - gone.length;
          return after;
        },
        { label: ERASE_ACTION },
      );
      if (!erased) return;
      unselect(ids);
      announce(deletedMessage(gone, alsoGone) ?? '');
    },
    cancel() {
      finish();
    },
  };
}

/**
 * The board with each rubbed stroke's pieces where the stroke (or its
 * earlier pieces) stood; a stroke rubbed away and brought back goes after
 * what stood before it (`order`: the board's ids when the rub began).
 */
function withPieces(content: BoardContent, cuts: ReadonlyMap<ElementId, RubbedStroke>, shown: ReadonlyMap<ElementId, readonly ElementId[]>, order: ReadonlyMap<ElementId, number>, settle: boolean): BoardContent {
  const owner = new Map<ElementId, ElementId>();
  for (const [id, ids] of shown) for (const each of ids) owner.set(each, id);
  const placed = new Set<ElementId>();
  const piecesOf = (record: RubbedStroke): StrokeElement[] => (settle ? settledPieces(record) : [...record.left]);
  const elements = content.elements.flatMap((element) => {
    const id = owner.get(element.id) ?? (cuts.has(element.id) ? element.id : undefined);
    if (id === undefined) return [element];
    if (placed.has(id)) return [];
    placed.add(id);
    const record = cuts.get(id);
    return record === undefined ? [element] : piecesOf(record);
  });
  for (const [id, record] of cuts) {
    if (placed.has(id) || record.left.length === 0) continue;
    const at = order.get(id) ?? -1;
    const after = elements.findLastIndex((element) => (order.get(element.id) ?? Infinity) < at);
    elements.splice(after + 1, 0, ...piecesOf(record));
  }
  return { ...content, elements };
}

/** The eraser rubbing out: cuts the unlocked strokes it passes within half of `px` (screen pixels). */
export function rubOutPress(sample: PointerSample, px: number): Gesture | null {
  if (!canErase()) return null;
  const elements = boardElements();
  const order = new Map(elements.map((element, index) => [element.id, index]));
  const strokes = elements.filter((element): element is StrokeElement => element.type === 'stroke' && !isElementLocked(element));
  const key = gestureKey('rub', sample.target ?? 'board');
  let cuts: ReadonlyMap<ElementId, RubbedStroke> = new Map();
  /** The ids each rubbed stroke shows on the board now. */
  let shown = new Map<ElementId, readonly ElementId[]>();
  let last = sample.board;
  const write = (settle: boolean): boolean => {
    const ok = editContent((content) => withPieces(content, cuts, shown, order, settle), { label: SLOT_ACTIONS.eraser, coalesce: key });
    shown = new Map([...cuts].map(([id, record]) => [id, (settle ? settledPieces(record) : record.left).map((piece) => piece.id)]));
    return ok;
  };
  const rub = (to: Point): void => {
    const reach = px / 2 / useCamera.getState().camera.zoom;
    const next = rubPass(strokes, last, to, reach, cuts, createElementId);
    last = to;
    if (next === cuts) return;
    let changed = next.size !== cuts.size;
    for (const [id, record] of next) if (cuts.get(id) !== record) changed = true;
    if (!changed) return;
    cuts = next;
    write(false);
  };
  useInteraction.getState().setTransform('draw');
  rub(sample.board);
  const restore = (): void => {
    if (cuts.size === 0) return;
    const originals = new Map([...cuts].map(([id, record]) => [id, { was: record.was, left: [record.was] }]));
    cuts = originals;
    write(false);
  };
  return {
    move(next) {
      rub(next.board);
    },
    up(next) {
      rub(next.board);
      useInteraction.getState().reset();
      if (cuts.size === 0) return;
      const pieces = [...cuts.values()].reduce((count, record) => count + record.left.length - 1, 0);
      const before = useBoard.getState().whole.content;
      if (pieces > 0 && wouldExceedElementLimit(before, 0)) {
        restore();
        refuse(BOARD_FULL_MESSAGE);
        return;
      }
      if (write(true)) {
        unselect(new Set([...cuts.values()].filter((record) => record.left.length === 0).map((record) => record.was.id)));
        announce(RUBBED_OUT_MESSAGE);
      }
    },
    cancel() {
      useInteraction.getState().reset();
      restore();
    },
  };
}
