/**
 * Styling rules the exporter needs that the core model does not carry:
 * text alignment and colors per element, table colors, sticker rims, face
 * sticker rings, card colors for embeds and links, and arrow paths.
 *
 * They match how the board draws each element, so a downloaded picture
 * looks like the board. Everything here is pure.
 */

import {
  BOARD_THEME_COLORS,
  DEFAULT_STICKER_SIZE,
  textStyleForSize,
  arrowHeadFlags,
  boardInkColor,
  brushInkColor,
  chipColorOn,
  columnWidth,
  isSameBlockColor,
  parseRgbaColor,
  roundedRoutePath,
  shapeFillForColor,
  shapeTextColor,
  tableCellTextAlign,
  tableCellValue,
  tableToneFill,
  tableColumnIds,
  tableRowIds,
  inkOnGround,
  inkTextColor,
  inkTextOnFill,
  inkTextOnPaper,
  noteFillColor,
  readableTextOn,
  type ArrowGeometry,
  type BoardTextSize,
  type TextBackdrop,
  type ArrowHeadKind,
  type Box,
  type ColorScheme,
  type StrokeBrush,
  type NoteElement,
  type Rgba,
  type ShapeElement,
  type TableCellMap,
  type TableCellPaint,
  type TableElement,
  type TextAlign,
} from '@openartifactsai/whiteboard-core';

/* -------------------------------------------------------------------------- */
/* Text                                                                       */
/* -------------------------------------------------------------------------- */

/** An element's text alignment: shapes center by default, everything else starts left. */
export function textAlignOf(element: { type: string; textAlign?: TextAlign }): TextAlign {
  return element.textAlign ?? (element.type === 'shape' ? 'center' : 'left');
}

/** The text color of a note or shape: its ink fitted to its fill, else the text color that reads there. */
export function paperTextColor(element: NoteElement | ShapeElement, scheme: ColorScheme): string {
  if (element.type === 'shape') return shapeTextColor(element, scheme);
  const fill = noteFillColor(element.color);
  return element.ink !== undefined ? inkOnGround(element.ink, fill, element.size) : readableTextOn(fill);
}

/** The color an element draws its lines in (arrows, drawings and their previews, a drawing in its brush's color). */
export function elementInkColor(element: { color: string; brush?: StrokeBrush | undefined }, scheme: ColorScheme): string {
  return brushInkColor(element.brush, element.color, scheme);
}

/** The color an arrow's label is written in: its ink as text on the paper. */
export function labelInkColor(element: { color: string }, scheme: ColorScheme): string {
  return inkTextColor(element.color, scheme);
}

/** The color of a free text's words: its ink on the paper, over the note or shape it sits on, or fitted to the drawing paper under it. */
export function textInkColor(element: { color: string; size?: BoardTextSize }, backdrop: TextBackdrop | undefined, scheme: ColorScheme): string {
  if (backdrop === undefined) return inkTextColor(element.color, scheme, undefined, element.size);
  return backdrop.paper ? inkTextOnPaper(element.color, backdrop.color, scheme, element.size) : inkTextColor(element.color, scheme, backdrop.color, element.size);
}

/* -------------------------------------------------------------------------- */
/* Shapes, cards and faces                                                    */
/* -------------------------------------------------------------------------- */

/** Width of the subtle inner edge of a filled shape. */
export const SHAPE_EDGE_WIDTH = 1;

/** Fill and outline of the cards that stand in for embeds and links: `[fill, stroke]`. */
export const EXPORT_CARD_COLORS: Readonly<Record<ColorScheme, readonly [string, string]>> = {
  light: ['#ffffff', 'rgba(0,0,0,.12)'],
  dark: ['#1f1f1f', 'rgba(255,255,255,.24)'],
};

/** Ring color of a face sticker when authors are hidden. */
export const FACE_STICKER_RING_COLOR = '#D1D1D1';

/** The white rim of a face sticker `size` across. */
export function faceStickerRingWidth(size: number): number {
  return Math.max(2, size * 0.06);
}

/* -------------------------------------------------------------------------- */
/* Sticker rims                                                               */
/* -------------------------------------------------------------------------- */

/** Width of a sticker's white die-cut rim at the default sticker size. */
export const STICKER_OUTLINE_WIDTH = 4;
/** Color of the die-cut rim. */
export const STICKER_OUTLINE_COLOR = '#FFFFFF';
/** Width of the faint edge around the rim (light boards only). */
export const STICKER_EDGE_WIDTH = 0.6;
/** Color of the faint edge around the rim. */
export const STICKER_EDGE_COLOR = '#D6D6D6';

/** How far a sticker's rim reaches past its box. */
export function stickerOutlinePadding(size: number): number {
  return ((STICKER_OUTLINE_WIDTH + STICKER_EDGE_WIDTH + 4) * size) / DEFAULT_STICKER_SIZE;
}

/** One rim stamp: an offset as a share of the sticker size, and its color. */
export type StickerRimStamp = readonly [dx: number, dy: number, color: string];

/** `count` stamps on a circle of `radius` (default-size units). */
function ringStamps(radius: number, color: string, count: number): StickerRimStamp[] {
  return Array.from({ length: count }, (_, index) => [
    (Math.cos((index * 2 * Math.PI) / count) * radius) / DEFAULT_STICKER_SIZE,
    (Math.sin((index * 2 * Math.PI) / count) * radius) / DEFAULT_STICKER_SIZE,
    color,
  ]);
}

/**
 * The stamps that draw a sticker's rim: the art repeated in the rim color
 * around itself, then (on light boards) a faint edge outside it.
 */
export function stickerOutlineShadows(withEdge: boolean): StickerRimStamp[] {
  return [
    ...ringStamps(STICKER_OUTLINE_WIDTH / 2, STICKER_OUTLINE_COLOR, 8),
    ...ringStamps(STICKER_OUTLINE_WIDTH, STICKER_OUTLINE_COLOR, 16),
    ...(withEdge ? ringStamps(STICKER_OUTLINE_WIDTH + STICKER_EDGE_WIDTH, STICKER_EDGE_COLOR, 16) : []),
  ];
}

/* -------------------------------------------------------------------------- */
/* Tables                                                                     */
/* -------------------------------------------------------------------------- */

/** Corner radius of a table (and of the frames drawn around one). */
export const TABLE_RADIUS = 3;
/** Grid line color of tables. */
export const TABLE_LINE_COLORS: Readonly<Record<ColorScheme, string>> = { light: 'rgba(0,0,0,.1)', dark: 'rgba(255,255,255,.1)' };
/** Header fill of tables with a white header. */
export const TABLE_HEAD_FILLS: Readonly<Record<ColorScheme, string>> = { light: '#f3f3f3', dark: '#252525' };
/** Header text of tables with a white header and no ink of their own. */
export const TABLE_PLAIN_HEAD_INKS: Readonly<Record<ColorScheme, string>> = { light: '#515151', dark: '#c2c2c2' };
/** How strongly a header color tints the paper. */
export const TABLE_HEAD_TINT_ALPHA = 0.25;

/** A 0–1 RGB color as `#rrggbb`. */
function rgbToHex({ r, g, b }: Rgba): string {
  return `#${[r, g, b].map((channel) => Math.round(channel * 255).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Colors of a table's header row: its fill, text and code chips. A palette
 * color takes the table's shade of it, white a plain gray (with gray text
 * unless the table has an ink), a color of one's own tints the paper.
 */
export function tableHeadColors(table: Pick<TableElement, 'color' | 'ink' | 'size'>, scheme: ColorScheme): { fill: string; ink: string; chip: string } {
  const white = isSameBlockColor(table.color, 'white');
  const color = parseRgbaColor(shapeFillForColor(table.color));
  const paper = parseRgbaColor(BOARD_THEME_COLORS[scheme].paper);
  const fill =
    (white ? undefined : tableToneFill(table.color, scheme)) ??
    (white || color === undefined || paper === undefined
      ? TABLE_HEAD_FILLS[scheme]
      : rgbToHex({
          r: TABLE_HEAD_TINT_ALPHA * color.r + (1 - TABLE_HEAD_TINT_ALPHA) * paper.r,
          g: TABLE_HEAD_TINT_ALPHA * color.g + (1 - TABLE_HEAD_TINT_ALPHA) * paper.g,
          b: TABLE_HEAD_TINT_ALPHA * color.b + (1 - TABLE_HEAD_TINT_ALPHA) * paper.b,
          a: 1,
        }));
  const ink = table.ink !== undefined ? inkTextOnFill(table.ink, fill, scheme, table.size) : white ? TABLE_PLAIN_HEAD_INKS[scheme] : boardInkColor(scheme);
  return { fill, ink, chip: chipColorOn(fill) };
}

/** The weight of a table's header text (at least medium). */
export function tableHeadWeight(table: Pick<TableElement, 'size'>): number {
  return textStyleForSize(table.size ?? 'body').weight;
}

/** Which sides of a tinted cell meet another tinted cell: there the board draws a divider in the paper color. */
export interface TableCellDividers {
  right: boolean;
  bottom: boolean;
}

/** The dividers of each tinted cell that has a tinted neighbor on its right or below it. */
export function tableTintDividers(
  table: Pick<TableElement, 'rows' | 'cols'>,
  paints: TableCellMap<TableCellPaint>,
): TableCellMap<TableCellDividers> {
  const rowIds = tableRowIds(table);
  const columnIds = tableColumnIds(table);
  const dividers: TableCellMap<TableCellDividers> = {};
  rowIds.forEach((rowId, rowIndex) => {
    columnIds.forEach((columnId, columnIndex) => {
      if (paints[rowId]?.[columnId] === undefined) return;
      const nextColumn = columnIds[columnIndex + 1];
      const nextRow = rowIds[rowIndex + 1];
      const right = nextColumn !== undefined && paints[rowId]?.[nextColumn] !== undefined;
      const bottom = nextRow !== undefined && paints[nextRow]?.[columnId] !== undefined;
      if (right || bottom) (dividers[rowId] ??= {})[columnId] = { right, bottom };
    });
  });
  return dividers;
}

/**
 * A table cell as the shape it is styled like: the header row filled with
 * the table's color, body cells hollow on the paper.
 */
export function tableCellShape(table: TableElement, rowId: string, columnId: string): ShapeElement {
  const head = table.head && tableRowIds(table)[0] === rowId;
  return {
    type: 'shape',
    id: table.id,
    kind: 'rect',
    x: 0,
    y: 0,
    w: columnWidth(table, columnId),
    h: 0,
    color: head ? table.color : 'white',
    ...(head ? {} : { stroke: 'ink', hollow: true as const }),
    size: table.size ?? 'body',
    ...(table.ink !== undefined ? { ink: table.ink } : {}),
    textAlign: tableCellTextAlign(table, columnId) ?? 'left',
    text: tableCellValue(table, rowId, columnId),
  };
}

/* -------------------------------------------------------------------------- */
/* Arrows                                                                     */
/* -------------------------------------------------------------------------- */

/** SVG `d` of an arrow's line: straight, its route with rounded corners, or its curve. */
export function arrowPathData(line: ArrowGeometry, heads: readonly [ArrowHeadKind, ArrowHeadKind]): string {
  if (line.elbow) return roundedRoutePath(line.elbow, arrowHeadFlags(heads));
  if (line.curve) return `M ${line.x1} ${line.y1} Q ${line.curve.c.x} ${line.curve.c.y} ${line.x2} ${line.y2}`;
  return `M ${line.x1} ${line.y1} L ${line.x2} ${line.y2}`;
}

/** SVG `d` of a rectangle. */
export function rectPathData(box: Box): string {
  return `M${box.x} ${box.y}h${box.w}v${box.h}h${-box.w}Z`;
}
