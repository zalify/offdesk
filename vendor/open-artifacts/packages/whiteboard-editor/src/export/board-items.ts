/**
 * The items of a board file (see whiteboard-core's board file): every
 * element as a reader outside the board sees it, in the light scheme.
 *
 * Boxes come from the layout (measured notes, text and tables), stroke
 * points are turned with their element, arrows follow their drawn route,
 * colors are the ones the board paints, and text keeps its list markers
 * with its styles as runs. A table lists its cell text row by row with its
 * column widths and row heights. Pictures are the embedded data URLs the
 * caller passes; embeds, timers, link cards and pictures left out become
 * labeled boxes, and stickers are left out. Everything here is pure.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import {
  COORDINATE_LIMIT,
  DARK_CONTRAST_TEXT,
  DEFAULT_TEXT_STYLE,
  MAX_ELEMENT_SIZE,
  MIN_ELEMENT_SIZE,
  TEXT_LINE_HEIGHT,
  TEXT_PROFILES,
  TEXT_SIZE_STYLES,
  arrowBow,
  arrowHeads,
  boxCenter,
  columnWidth,
  elementLayoutBox,
  elementTurn,
  exportSectionColor,
  highlightedItem,
  htmlDocumentTitle,
  inkColorHex,
  brushInkColor,
  linkTitle,
  measuredArrowGeometry,
  normalizeArrowLabel,
  noteFillColor,
  outermostGroupOf,
  rotateBoxAround,
  rotatePointAround,
  shapeFillColor,
  singleLineTitleText,
  sketchTextWidth,
  tableCellGrid,
  tableCellPaints,
  tableCellTextAlign,
  tableColumnIds,
  tableFontSize,
  tableHasColumnAligns,
  tableRowIds,
  textBackdrops,
  textLinesWithSpans,
  textProfileForElement,
  textStyleForSize,
  textWithListPrefixes,
  timerDigits,
  timerRemainingMs,
  withMeasuredNoteHeights,
  type ArrowElement,
  type BoardElement,
  type BoardFileArrow,
  type BoardFileBox,
  type BoardFileImage,
  type BoardFileItem,
  type BoardFileNote,
  type BoardFilePoint,
  type BoardFileRun,
  type BoardFileSection,
  type BoardFileShape,
  type BoardFileStroke,
  type BoardFileTable,
  type BoardFileText,
  type BoardFileTextItem,
  type Box,
  type ColorScheme,
  type ContainerElement,
  type ElementMeasures,
  type ElementsById,
  type ImageElement,
  type InlineToken,
  type NoteElement,
  type ShapeElement,
  type SketchWord,
  type StrokeElement,
  type TableElement,
  type TextElement,
  type TextLine,
  type TextProfile,
} from '@openartifactsai/whiteboard-core';
import { paperTextColor, tableCellShape, tableHeadColors, textAlignOf, textInkColor } from './look.ts';

/** Board files are drawn in the light scheme. */
const FILE_SCHEME: ColorScheme = 'light';

/** More words than this (with one per element) and the busiest screen sketches keep their words in their pictures. */
export const SKETCH_WORD_ITEMS_LIMIT = 800;

/** What the items are made with besides the elements. */
export interface BoardItemsContext {
  measures?: ElementMeasures;
  /** A table's row heights as the board draws them. */
  rowHeights(table: TableElement): readonly number[];
  /** The embedded picture of an image element (a data URL), when the file has one. */
  picture(image: ImageElement): string | undefined;
  /** When timers are read, epoch ms. */
  now: number;
}

/* -------------------------------------------------------------------------- */
/* Numbers and addresses                                                      */
/* -------------------------------------------------------------------------- */

function toHundredths(value: number): number {
  return Math.round(value * 100) / 100;
}

function within(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

function fileCoordinate(value: number): number {
  return within(toHundredths(value), -COORDINATE_LIMIT, COORDINATE_LIMIT);
}

function filePoint(x: number, y: number): BoardFilePoint {
  return [fileCoordinate(x), fileCoordinate(y)];
}

/** A box in file units: two decimals, coordinates within the board, sizes within what an element may be. */
export function fileBox(box: Box): BoardFileBox {
  return {
    x: fileCoordinate(box.x),
    y: fileCoordinate(box.y),
    w: within(toHundredths(box.w), MIN_ELEMENT_SIZE, MAX_ELEMENT_SIZE),
    h: within(toHundredths(box.h), MIN_ELEMENT_SIZE, MAX_ELEMENT_SIZE),
  };
}

/** `{ turn }` for a turned element, nothing otherwise. */
function turnField(element: BoardElement): { turn?: number } {
  const turn = elementTurn(element);
  return turn === 0 ? {} : { turn };
}

/**
 * An address as a file gives it: absolute, without sign-in details, query
 * or fragment (`""` when it is not an absolute address).
 */
export function portableHref(href: string): string {
  try {
    const url = new URL(href);
    url.username = '';
    url.password = '';
    url.search = '';
    url.hash = '';
    return url.href;
  } catch {
    return '';
  }
}

/* -------------------------------------------------------------------------- */
/* Text                                                                       */
/* -------------------------------------------------------------------------- */

/** Each drawn line's list marker as typed (`""` for a paragraph line). */
function lineMarkers(drawn: string, lines: readonly TextLine[]): string[] {
  const shown = drawn.split('\n');
  return lines.map((line, index) => {
    const whole = shown[index] ?? '';
    const words = line.spans.reduce((length, span) => length + span.text.length, 0);
    return whole.slice(0, Math.max(0, whole.length - words));
  });
}

/** A span as a styled run; a link written as its own address keeps it whole. */
function spanRun(span: InlineToken): BoardFileRun {
  switch (span.kind) {
    case 'bold':
      return { text: span.text, bold: true };
    case 'italic':
      return { text: span.text, italic: true };
    case 'bolditalic':
      return { text: span.text, bold: true, italic: true };
    case 'code':
      return { text: span.text, code: true };
    case 'link':
      return { text: span.text, link: span.href === span.text ? span.href : portableHref(span.href) };
    default:
      return { text: span.text };
  }
}

/** The words of a text and, when part of it is styled, its runs. */
export function fileText(markup: string, profile: TextProfile | undefined): Pick<BoardFileText, 'text' | 'bold' | 'rich'> {
  const text = textWithListPrefixes(markup, profile);
  const lines = textLinesWithSpans(markup, profile);
  const markers = lineMarkers(text, lines);
  const runsByLine = lines.map((line) => line.spans.filter((span) => span.text !== '').map(spanRun));
  const runs = runsByLine.flat();
  const allBold = runs.length > 0 && runs.every((run) => run.bold === true);
  const styled = runs.some((run) => run.italic === true || run.code === true || run.link !== undefined || (run.bold === true && !allBold));
  const rich = runsByLine
    .flatMap((lineRuns, index): BoardFileRun[] => [{ text: (index === 0 ? '' : '\n') + (markers[index] ?? '') }, ...lineRuns])
    .filter((run) => run.text !== '');
  const richMatches = rich.map((run) => run.text).join('') === text;
  return { text, ...(allBold ? { bold: true } : {}), ...(styled && richMatches ? { rich } : {}) };
}

/** A cell's text: list markers kept, a link written as `label (address)` unless its label is the address. */
export function fileCellText(markup: string): string {
  const lines = textLinesWithSpans(markup, TEXT_PROFILES.cell);
  const markers = lineMarkers(textWithListPrefixes(markup, TEXT_PROFILES.cell), lines);
  return lines
    .map((line, index) => (markers[index] ?? '') + line.spans.map((span) => (span.kind === 'link' && span.href !== span.text ? `${span.text} (${portableHref(span.href)})` : span.text)).join(''))
    .join('\n');
}

/** The pixel size of a note's or shape's text. */
function boxTextSize(element: NoteElement | ShapeElement): number {
  return element.size === undefined ? DEFAULT_TEXT_STYLE.px : textStyleForSize(element.size).px;
}

/* -------------------------------------------------------------------------- */
/* One item per kind                                                          */
/* -------------------------------------------------------------------------- */

function sectionItem(element: ContainerElement, box: Box): BoardFileSection {
  return {
    id: element.id,
    type: 'section',
    ...fileBox(box),
    color: exportSectionColor(element.color),
    text: singleLineTitleText(textWithListPrefixes(element.text, TEXT_PROFILES.title)),
  };
}

function noteItem(element: NoteElement, box: Box): BoardFileNote {
  return {
    id: element.id,
    type: 'note',
    ...fileBox(box),
    ...turnField(element),
    color: noteFillColor(element.color),
    ...fileText(element.text, textProfileForElement(element)),
    size: boxTextSize(element),
    ink: paperTextColor(element, FILE_SCHEME),
    align: textAlignOf(element),
  };
}

function shapeItem(element: ShapeElement, box: Box): BoardFileShape {
  return {
    id: element.id,
    type: 'shape',
    ...fileBox(box),
    ...turnField(element),
    kind: element.kind,
    ...(element.hollow === true ? {} : { color: shapeFillColor(element) }),
    ...(element.stroke !== undefined ? { stroke: inkColorHex(element.stroke) } : {}),
    ...fileText(element.text, textProfileForElement(element)),
    size: boxTextSize(element),
    ink: paperTextColor(element, FILE_SCHEME),
    align: textAlignOf(element),
  };
}

function textItem(element: TextElement, box: Box, backdrops: ReturnType<typeof textBackdrops>): BoardFileTextItem {
  return {
    id: element.id,
    type: 'text',
    ...fileBox(box),
    ...turnField(element),
    ...fileText(element.text, textProfileForElement(element)),
    size: textStyleForSize(element.size).px,
    ink: textInkColor(element, backdrops.get(element.id), FILE_SCHEME),
    align: textAlignOf(element),
  };
}

/** The box that stands in for an element with no portable form: a white rectangle with a gray outline and a centered label. */
function standInItem(element: BoardElement, box: Box, text: string, extra: Partial<Pick<BoardFileShape, 'kind' | 'link'>> = {}): BoardFileShape {
  return {
    id: element.id,
    type: 'shape',
    ...fileBox(box),
    ...turnField(element),
    kind: 'rect',
    color: '#FFFFFF',
    stroke: '#D1D1D1',
    size: DEFAULT_TEXT_STYLE.px,
    ink: DARK_CONTRAST_TEXT,
    align: 'center',
    text,
    ...extra,
  };
}

function imageItem(element: ImageElement, box: Box, picture: string | undefined): BoardFileImage | BoardFileShape {
  const link = element.href !== undefined ? { link: portableHref(element.href) } : {};
  if (picture === undefined) return standInItem(element, box, uiText('Picture not included'), link);
  return { id: element.id, type: 'image', ...fileBox(box), ...turnField(element), src: picture, ...link };
}

/** A stroke's points on the board, turned with it about the middle of its box. */
function strokeItem(element: StrokeElement, box: Box): BoardFileStroke {
  const center = boxCenter(box);
  const turn = elementTurn(element);
  const points: BoardFilePoint[] = [];
  for (let index = 0; index + 1 < element.points.length; index += 2) {
    const at = { x: element.x + (element.points[index] ?? 0), y: element.y + (element.points[index + 1] ?? 0) };
    const placed = turn === 0 ? at : rotatePointAround(at, center, turn);
    points.push(filePoint(placed.x, placed.y));
  }
  const { brush } = element;
  return {
    id: element.id,
    type: 'stroke',
    points,
    color: brush === undefined ? inkColorHex(element.color) : brushInkColor(brush, element.color, 'light'),
    width: element.width,
    ...(brush !== undefined ? { brush } : {}),
  };
}

/** An arrow along its drawn route; `undefined` when it cannot be drawn. Ends name items only when they are boxes. */
function arrowItem(element: ArrowElement, byId: ElementsById, measures: ElementMeasures | undefined): BoardFileArrow | undefined {
  const line = measuredArrowGeometry(element, byId, measures);
  if (line === undefined) return undefined;
  const reachable = (end: ArrowElement['from']): end is string => {
    if (typeof end !== 'string') return false;
    const target = byId.get(end);
    return target !== undefined && target.type !== 'sticker' && target.type !== 'arrow';
  };
  const bow = arrowBow(element);
  const [start, end] = arrowHeads(element);
  const label = normalizeArrowLabel(element.label ?? '');
  const path = line.elbow ?? line.curve?.points ?? [[line.x1, line.y1], [line.x2, line.y2]];
  return {
    id: element.id,
    type: 'arrow',
    ...(reachable(element.from) ? { from: element.from } : {}),
    ...(reachable(element.to) ? { to: element.to } : {}),
    points: path.map(([x, y]) => filePoint(x, y)),
    ...(bow === undefined ? {} : { route: bow === 0 ? 'straight' : 'curved' }),
    heads: [start, end],
    dash: element.dash,
    color: inkColorHex(element.color),
    ...(label !== '' ? { label } : {}),
  };
}

function tableItem(element: TableElement, box: Box, rowHeights: readonly number[]): BoardFileTable {
  const columns = tableColumnIds(element);
  const rows = tableRowIds(element);
  const widths = columns.map((columnId) => columnWidth(element, columnId));
  const heights = rowHeights.map(toHundredths);
  const total = (sizes: readonly number[]): number => toHundredths(sizes.reduce((sum, size) => sum + size, 0));
  const paints = tableCellPaints(element, FILE_SCHEME);
  const tinted = rows.some((rowId) => columns.some((columnId) => paints[rowId]?.[columnId] !== undefined));
  const cellPaint = (rowId: string, columnId: string) => paints[rowId]?.[columnId];
  const bodyCell = tableCellShape({ ...element, head: false }, rows[0] ?? '', columns[0] ?? '');
  return {
    id: element.id,
    type: 'table',
    x: fileCoordinate(box.x),
    y: fileCoordinate(box.y),
    w: total(widths),
    h: total(heights),
    head: element.head,
    color: tableHeadColors(element, FILE_SCHEME).fill,
    size: tableFontSize(element),
    ink: paperTextColor(bodyCell, FILE_SCHEME),
    align: element.textAlign ?? 'left',
    ...(tableHasColumnAligns(element) ? { aligns: columns.map((columnId) => tableCellTextAlign(element, columnId) ?? 'left') } : {}),
    widths,
    heights,
    rows: tableCellGrid(element).map((cells) => cells.map(fileCellText)),
    ...(tinted
      ? {
          fills: rows.map((rowId) => columns.map((columnId) => cellPaint(rowId, columnId)?.fill ?? null)),
          cellInks: rows.map((rowId) => columns.map((columnId) => cellPaint(rowId, columnId)?.ink ?? null)),
        }
      : {}),
  };
}

/* -------------------------------------------------------------------------- */
/* Screen sketch words                                                        */
/* -------------------------------------------------------------------------- */

/** Where a sketch word sits in its sketch: its wrap width (or its width) by its lines. */
function sketchWordBox(word: SketchWord): Box {
  const width = sketchTextWidth(word.text, word.size);
  const lines = word.wrap === undefined ? 1 : Math.max(1, Math.ceil(width / word.wrap));
  return { x: word.x, y: word.y, w: word.wrap ?? width, h: TEXT_SIZE_STYLES[word.size].px * TEXT_LINE_HEIGHT * lines };
}

/** A sketch's words as text items, placed on the board and turned with the sketch. */
function sketchWordItems(element: ImageElement): BoardFileTextItem[] {
  const center = boxCenter(element);
  const turn = elementTurn(element);
  return (element.sketchWords ?? []).map((word, index) => {
    const inSketch = sketchWordBox(word);
    const onBoard = rotateBoxAround({ ...inSketch, x: element.x + inSketch.x, y: element.y + inSketch.y }, center, turn);
    return {
      id: `${element.id}~${index}`,
      type: 'text',
      ...fileBox(onBoard),
      ...turnField(element),
      text: word.text,
      size: TEXT_SIZE_STYLES[word.size].px,
      ink: inkColorHex('ink'),
      align: word.center === true ? 'center' : 'left',
    };
  });
}

/**
 * The sketches whose words stay in their pictures rather than become
 * items: when the elements (stickers aside) and every sketch word pass
 * {@link SKETCH_WORD_ITEMS_LIMIT}, the sketches with the most words, until
 * the rest fit.
 */
export function sketchesKeepingWords(elements: readonly BoardElement[]): Set<string> {
  const sketches = elements
    .flatMap((element) => (element.type === 'image' && element.sketchWords !== undefined ? [{ id: element.id, words: element.sketchWords.length }] : []))
    .sort((a, b) => b.words - a.words);
  let excess = elements.filter((element) => element.type !== 'sticker').length + sketches.reduce((sum, sketch) => sum + sketch.words, 0) - SKETCH_WORD_ITEMS_LIMIT;
  const keeping = new Set<string>();
  for (const sketch of sketches) {
    if (excess <= 0) break;
    keeping.add(sketch.id);
    excess -= sketch.words;
  }
  return keeping;
}

/* -------------------------------------------------------------------------- */
/* The items                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Puts sections first, largest first; then highlights drawn on nothing;
 * then the rest in drawing order, each right after the highlights on it.
 */
function sectionsFirst(items: readonly BoardFileItem[], hostOf: (id: string) => string | undefined): BoardFileItem[] {
  const area = (item: BoardFileSection): number => item.w * item.h;
  const sections = items.filter((item): item is BoardFileSection => item.type === 'section').sort((a, b) => area(b) - area(a));
  const highlights = new Map(items.flatMap((item): Array<[BoardFileItem, string | undefined]> => (item.type === 'stroke' && item.brush === 'highlighter' ? [[item, hostOf(item.id)]] : [])));
  const on = (id: string | undefined): BoardFileItem[] => [...highlights].flatMap(([item, host]) => (host === id ? [item] : []));
  return [...sections, ...on(undefined), ...items.filter((item) => item.type !== 'section' && !highlights.has(item)).flatMap((item) => [...on(item.id), item])];
}

/** The items of a board file for these elements (in drawing order). */
export function boardFileItems(elements: readonly BoardElement[], context: BoardItemsContext): BoardFileItem[] {
  const { measures } = context;
  const byId: ElementsById = new Map(elements.map((element) => [element.id, element]));
  const backdrops = textBackdrops(withMeasuredNoteHeights(elements, measures), measures, FILE_SCHEME);
  const keepingWords = sketchesKeepingWords(elements);
  const itemOf = (element: BoardElement): BoardFileItem | undefined => {
    if (element.type === 'arrow') return arrowItem(element, byId, measures);
    const box = elementLayoutBox(element, measures);
    if (box === undefined) return undefined;
    switch (element.type) {
      case 'container':
        return sectionItem(element, box);
      case 'note':
        return noteItem(element, box);
      case 'shape':
        return shapeItem(element, box);
      case 'text':
        return textItem(element, box, backdrops);
      case 'image':
        return imageItem(element, box, context.picture(element));
      case 'stroke':
        return strokeItem(element, box);
      case 'table':
        return tableItem(element, box, context.rowHeights(element));
      case 'timer':
        return standInItem(element, box, uiFormat`Timer: ${timerDigits(timerRemainingMs(element, context.now)).join(':')} left`, { kind: 'rounded' });
      case 'html':
        return standInItem(element, box, htmlDocumentTitle(element.html) ?? uiText('Embed (not included)'));
      case 'link':
        return standInItem(element, box, linkTitle(element), { kind: 'rounded', link: portableHref(element.href) });
      case 'sticker':
        return undefined;
    }
  };
  const items = elements.flatMap((element): BoardFileItem[] => {
    const item = itemOf(element);
    if (item === undefined) return [];
    const group = outermostGroupOf(elements, element.id);
    const grouped = group !== undefined ? { group } : {};
    const words = element.type === 'image' && !keepingWords.has(element.id) ? sketchWordItems(element) : [];
    return [{ ...item, ...grouped }, ...words.map((word) => ({ ...word, ...grouped }))];
  });
  return sectionsFirst(items, (id) => {
    const element = byId.get(id);
    return element === undefined ? undefined : highlightedItem(element, byId, measures)?.id;
  });
}
