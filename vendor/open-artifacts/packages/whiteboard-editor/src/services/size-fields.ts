/**
 * The Size and rotation fields (see `ui/SizeFields.tsx`): opened from the
 * item menu under the selection, they set its width and height, its
 * rotation (how far to turn several items), and a lone table's column
 * widths. Each change is its own undo step and is said like the keys say it.
 */

import { uiText } from '../i18n/locale.ts';
import {
  MAX_ARROW_BOW,
  arrowBoundsBox,
  arrowBow,
  isElementLocked,
  setArrowBow,
  columnWidth,
  elementTurn,
  isRotatableElement,
  tableCellValue,
  tableColumnIds,
  tableRowIds,
  widenColumnToFit,
  type ElementId,
  type TableElement,
} from '@openartifactsai/whiteboard-core';
import { create } from 'zustand';
import { SIDE_DOT_OFFSET_PX } from '../lib/side-dots.ts';
import { columnMessage, sizeFieldsAt } from '../lib/size-fields.ts';
import type { Point } from '../lib/camera.ts';
import { resizesTall } from '../selection/key-shape.ts';
import { useBoard } from '../state/board.ts';
import { currentMeasures } from '../state/measures.ts';
import { useCamera } from '../state/camera.ts';
import { useSelection } from '../state/selection.ts';
import { useTool } from '../state/tool.ts';
import { surfaceRef } from '../canvas/surface.ts';
import { announce, announceIfIdle } from './announce.ts';
import { croppedPictureMoves } from './crop.ts';
import { CROP_FIELD_WORDS, cropFieldsHow } from '../lib/crop-fields.ts';
import { enterKeyLabel } from '../selection/next-offer.ts';
import { boardElements, canEditBoard, editContent } from './actions.ts';
import { contentBounds } from './navigation.ts';

/** The fields while they are open. */
export interface SizeFieldsOpen {
  /** Where they sit (client px). */
  at: Point;
  /** The selection they were opened on: another one closes them. */
  of: readonly ElementId[];
  /** Whether the selection's height can be set (a text's follows its words). */
  tall: boolean;
  /** The item whose rotation is shown, with its rotation when they opened. */
  turning?: { id: ElementId; turn: number };
  /** A lone table's column the column fields work on. */
  column?: { table: ElementId; col: string };
  /** Remember the handle's position even while the curve passes through zero. */
  curve?: { id: ElementId; at?: number };
  /** The picture being cropped: the fields are its Exact crop fields. */
  crop?: ElementId;
}

export const useSizeFields = create<{ open: SizeFieldsOpen | null }>()(() => ({ open: null }));

/** Opens the fields under the selection (the Select tool is picked for them). */
export function openSizeFields(): boolean {
  const ids = useSelection.getState().ids;
  const chosen = new Set(ids);
  const selected = boardElements().filter((element) => chosen.has(element.id));
  const arrow = selected.length === 1 && selected[0]?.type === 'arrow' ? selected[0] : undefined;
  const bounds = arrow ? arrowBoundsBox(arrow, useBoard.getState().byId, currentMeasures()) : contentBounds(selected);
  const rect = surfaceRef.current?.getBoundingClientRect();
  if (!bounds || !rect) return false;
  const { camera, insets } = useCamera.getState();
  const corner = { x: rect.left + (bounds.x - camera.x) * camera.zoom, y: rect.top + (bounds.y + bounds.h - camera.y) * camera.zoom };
  const turning = selected.find(isRotatableElement);
  const table = selected.length === 1 && selected[0]?.type === 'table' ? selected[0] : undefined;
  const first = table ? tableColumnIds(table)[0] : undefined;
  useSizeFields.setState({
    open: {
      at: sizeFieldsAt(rect, corner, SIDE_DOT_OFFSET_PX, insets),
      of: ids,
      tall: resizesTall(),
      ...(arrow && arrowBow(arrow) !== undefined ? { curve: { id: arrow.id } } : {}),
      ...(turning ? { turning: { id: turning.id, turn: elementTurn(turning) } } : {}),
      ...(table && first !== undefined ? { column: { table: table.id, col: first } } : {}),
    },
  });
  if (useTool.getState().tool !== 'select') useTool.getState().pick({ tool: 'select' });
  return true;
}

/**
 * Opens the Exact crop fields under the crop bar of the picture being
 * cropped, and says how they work.
 */
export function openCropFields(id: ElementId): boolean {
  const selection = useSelection.getState();
  const rect = surfaceRef.current?.getBoundingClientRect();
  if (selection.cropping !== id || !rect) return false;
  const bar = surfaceRef.current?.querySelector('.wb-crop-bar')?.getBoundingClientRect();
  const { insets } = useCamera.getState();
  const corner = bar ? { x: bar.left, y: bar.bottom } : { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  useSizeFields.setState({ open: { at: sizeFieldsAt(rect, corner, 0, insets), of: selection.ids, tall: false, crop: id } });
  announce(cropFieldsHow(enterKeyLabel()));
  return true;
}

/** Ends cropping from the Exact crop fields (their Return): the crop is kept. */
export function finishCropFromFields(): void {
  const open = useSizeFields.getState().open;
  if (open?.crop !== undefined && useSelection.getState().cropping === open.crop) useSelection.getState().setCropping(null);
  closeSizeFields();
}

/**
 * Closes the fields; the board takes the keys back when the page has them
 * (while a picture is still cropped, its Exact crop button does).
 */
export function closeSizeFields(): void {
  const open = useSizeFields.getState().open;
  if (open === null) return;
  useSizeFields.setState({ open: null });
  if (typeof document === 'undefined' || !document.hasFocus()) return;
  const stillCropping = open.crop !== undefined && useSelection.getState().cropping === open.crop;
  const toggle = stillCropping ? document.querySelector<HTMLElement>('[data-wb-crop-toggle="fields"]') : null;
  (toggle ?? surfaceRef.current)?.focus({ preventScroll: true });
  if (stillCropping && open.crop !== undefined && croppedPictureMoves(open.crop)) announceIfIdle(CROP_FIELD_WORDS.moves);
}

/** The table the column fields work on, as it is now. */
function columnTable(open: SizeFieldsOpen): TableElement | undefined {
  const id = open.column?.table;
  const element = id === undefined ? undefined : boardElements().find((each) => each.id === id);
  return element?.type === 'table' ? element : undefined;
}

/** Says which column the fields are on, its first words and its width. */
function sayColumn(table: TableElement, col: string): void {
  const [row] = tableRowIds(table);
  const words = row === undefined ? '' : tableCellValue(table, row, col).replace(/\s+/g, ' ').trim().slice(0, 40);
  announce(columnMessage(tableColumnIds(table).indexOf(col) + 1, words, Math.round(columnWidth(table, col))));
}

/** Puts the column fields on column `n` (from 1). */
export function pickSizeColumn(n: number): void {
  const open = useSizeFields.getState().open;
  const table = open && columnTable(open);
  const col = table ? tableColumnIds(table)[Math.round(n) - 1] : undefined;
  if (!open || !table || col === undefined) return;
  useSizeFields.setState({ open: { ...open, column: { table: table.id, col } } });
  sayColumn(table, col);
}

/** Sets the picked column's width (never narrower than its words). */
export function setSizeColumnWidth(width: number): void {
  const open = useSizeFields.getState().open;
  const table = open && columnTable(open);
  const col = open?.column?.col;
  if (!table || col === undefined) return;
  const current = columnWidth(table, col);
  editContent((content) => ({ ...content, elements: content.elements.map((element) => (element.id === table.id && element.type === 'table' ? widenColumnToFit(element, col, width, current) : element)) }), { label: uiText('Column width') });
  const now = columnTable(open);
  if (now) sayColumn(now, col);
}

/**
 * The handle's offset across the line is half the stored quadratic bow.
 * Along the line, 0% and 100% are the ends. A straight arrow has no
 * position to save, so keep the field local until it curves again.
 */
export function setCurvePercent(part: 'curve' | 'at', percent: number, coalesce?: string): void {
  const open = useSizeFields.getState().open;
  if (!open?.curve || open.of !== useSelection.getState().ids || !canEditBoard() || !Number.isFinite(percent)) return;
  const arrow = useBoard.getState().byId.get(open.curve.id);
  if (arrow?.type !== 'arrow' || isElementLocked(arrow)) return;
  const before = arrowBow(arrow);
  if (before === undefined) return;
  const half = MAX_ARROW_BOW / 2;
  const value = Math.round(percent) / 100;
  const previousAt = before ? arrow.bowAt ?? 0.5 : open.curve.at;
  const at = part === 'at' ? Math.min(0.5 + half, Math.max(0.5 - half, value)) : previousAt;
  const bow = part === 'curve' ? 2 * Math.min(half, Math.max(-half, value)) : before;
  if (bow === before && at === previousAt) return;
  if (!bow && at !== undefined) useSizeFields.setState({ open: { ...open, curve: { id: arrow.id, at } } });
  if (!before && !bow) return;
  const next = setArrowBow(arrow, bow, at);
  editContent(
    (content) => ({ ...content, elements: content.elements.map((item) => (item.id === arrow.id ? next : item)) }),
    { label: uiText('Move arrow route'), ...(coalesce ? { coalesce } : {}) },
  );
}
