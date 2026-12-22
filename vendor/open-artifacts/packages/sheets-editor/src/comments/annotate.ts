/**
 * Drawing on the cells in comment mode: the sheet's surface of the shared annotation tools
 * (`@openartifactsai/editor-kit`, annotate/surface.ts), and the place every comment on the cells records for the agent.
 *
 * Marks are kept in the sheet's own pixels: the space is `{kind: 'sheet', unit: 'px', width, at: {sheet: <name>}}`,
 * a point being as far from the top left of A1 as the columns and rows before it are wide and high now (headers left
 * out, hidden lines taking no room). The layer the marks are drawn on fills the cells' box, so the camera is the
 * grid's scroll and zoom. Frozen rows and columns stay put while the rest scrolls, which one camera cannot say: a
 * frozen line is measured where it is seen, its place moved on by the scroll (`lineStart`), so a mark on a frozen
 * header row and a mark on the rows under it both name the cells they were drawn on. Marks on frozen lines alone, or
 * on scrolling lines alone, are drawn again wherever the cells are scrolled to; marks on both are drawn again while
 * the scroll is where it was, and elsewhere the card shows the picture taken when they were posted.
 *
 * Marks always hang on whole cells: `anchorOf` takes the range the marks mostly cover, merged cells whole, and the
 * kit redraws posted marks from the range's box then to its box now, so they ride with their cells when rows or
 * columns are inserted above or to the left, or resized. What they touch is named by the addresses the agent's own
 * calls take (`Sheet1!B2:D9`) and charts by their `chartId`.
 *
 * The picture is the grid as drawn (its own cells, colours, borders and headers, without the selection, the comment
 * marks or other people's), painted by the browser from the page. A chart is drawn in a sandboxed frame that cannot
 * be painted from outside, so a picture over one fails into the kit's Try again / Post without picture.
 */

import { sheetPrefix } from '@openartifactsai/sheets-core/cells';
import { markBounds, type AnnotateSurface, type AnnotationBox, type AnnotationMark, type AnnotationSpace, type AnnotationTarget, type CommentPlace } from '@openartifactsai/editor-kit';
import { browserDrawing, captureHtml, documentFonts, rasterize } from '@openartifactsai/export-kit';
import type { SheetId } from '@openartifactsai/sheets-core';
import { PLACEMENT_ID_ATTRIBUTE } from '../charts/placed-views-layer.tsx';
import { areaToA1AsStored } from '../formulas/from-words/where.ts';
import { ROW_HEADER_WIDTH } from '../grid/cell-metrics-values.ts';
import { COLUMN_HEADER_HEIGHT } from '../grid/cell-metrics.ts';
import { layoutOfView } from '../grid/layout.ts';
import type { GridLayout } from '../grid/layout.ts';
import { ownRowOrderOfSheet, wholeRowSpanIn } from '../model/line-ids.ts';
import type { SheetSummary } from '../model/workbook.ts';
import { selectedAreaAsSeen, selectionInRowOrder } from '../presence/selections.ts';
import type { CellArea } from '../selection/model.ts';
import type { ReadsWithTextMeasurer, SheetController } from '../state/controller.ts';
import type { PageState } from '../state/initial-state.ts';
import { hasFilteredRowsIn } from '../tables/filtered-rows.ts';
import { cellShownText } from '../clipboard/text-escaping.ts';
import { cellsOfCommentAnchor, commentAnchorOfCells } from './anchors.ts';
import { lineAt, lineEnd, linesCovered, lineStart, type Axis } from './annotate-lines.ts';
import { commentSheetNumberDetail } from './agent-ai-comments.ts';
import type { CommentAnchor } from './page-comments.ts';

/** The space's kind: the agent reads `sheet pixels`. */
export const SHEET_SPACE_KIND = 'sheet';
/** Labels as long as a comment label's. */
const LABEL_CHARS = 40;
/** How far (sheet px) round the marks' box a chart still counts as near them. */
const NEAR_PX = 24;
/** Set on the cells' element while the picture reads the grid: the selection and the marks over the cells hide. */
export const CAPTURING_ATTRIBUTE = 'data-annotate-capturing';

/** What drawing on the cells needs of the page: the sheet as drawn, the cells' element, the zoom. */
export interface MarkingGrid {
  controller: Pick<SheetController, 'drawnPage'>;
  cells(): HTMLElement | null;
  zoom(): number;
  /** Calls `listener` when the view or the zoom changes; returns a function that stops. */
  subscribe(listener: () => void): () => void;
}

let grid: MarkingGrid | null = null;
const gridListeners = new Set<() => void>();
let stopWatchingGrid: (() => void) | null = null;

/** The cells marks are drawn on, while a sheet page of this workbook is drawn; returns a function that lets go. */
export function registerMarkingGrid(given: MarkingGrid): () => void {
  stopWatchingGrid?.();
  grid = given;
  stopWatchingGrid = given.subscribe(() => {
    for (const listener of gridListeners) listener();
  });
  for (const listener of gridListeners) listener();
  return () => {
    if (grid !== given) return;
    stopWatchingGrid?.();
    stopWatchingGrid = null;
    grid = null;
    for (const listener of gridListeners) listener();
  };
}

/** Calls `listener` when the grid marks are drawn on moves, scrolls, zooms or goes; returns a function that stops. */
export function watchMarkingGrid(listener: () => void): () => void {
  gridListeners.add(listener);
  return () => void gridListeners.delete(listener);
}

/** Whether a cell is being typed into now (the cells' own field then takes the keys, not the tools). */
export function isTypingInCells(): boolean {
  return grid !== null && grid.controller.drawnPage().state.mode.kind === 'editing';
}

/** The marks of the comment being written (the tools' own), read by `targets` to name what each one touches. */
let marksNow: () => readonly AnnotationMark[] = () => [];
export function readMarksWith(read: () => readonly AnnotationMark[]): void {
  marksNow = read;
}

/** The sheet as it is drawn now. */
interface Drawn {
  state: PageState;
  reads: ReadsWithTextMeasurer;
  layout: GridLayout;
  sheet: SheetSummary;
  x: Axis;
  y: Axis;
  zoom: number;
  cells: HTMLElement;
}

function drawnNow(): Drawn | null {
  const cells = grid?.cells() ?? null;
  if (grid === null || cells === null || !cells.isConnected) return null;
  const { state, reads } = grid.controller.drawnPage();
  const sheet = reads.listSheets().find((listed) => listed.sheetId === state.sheetId);
  // An interactive tab shows its controls in place of cells; a connected table's sheet takes no comments.
  if (sheet === undefined || sheet.interactive !== null || reads.connectedTableIn(sheet.sheetId) !== null) return null;
  const layout = layoutOfView(state, reads);
  return {
    state,
    reads,
    layout,
    sheet,
    x: { edges: layout.columnEdges, count: layout.columnCount, frozen: layout.frozenColumnCount, scroll: state.scrollLeft },
    y: { edges: layout.rowEdges, count: layout.rowCount, frozen: layout.frozenRowCount, scroll: state.scrollTop },
    zoom: grid.zoom(),
    cells,
  };
}

/** The area with every merged area it cuts taken in whole. */
function withMergedAreas(drawn: Drawn, area: CellArea): CellArea {
  let grown = area;
  for (let rounds = 0; rounds < 8; rounds += 1) {
    let next = grown;
    for (const merged of drawn.reads.mergedAreasIn(drawn.sheet.sheetId, grown)) {
      const top = Math.min(next.topRowIndex, merged.topRowIndex);
      const left = Math.min(next.leftColumnIndex, merged.leftColumnIndex);
      const bottom = Math.max(next.topRowIndex + next.rowCount, merged.topRowIndex + merged.rowCount);
      const right = Math.max(next.leftColumnIndex + next.columnCount, merged.leftColumnIndex + merged.columnCount);
      next = { topRowIndex: top, leftColumnIndex: left, rowCount: bottom - top, columnCount: right - left };
    }
    if (next.topRowIndex === grown.topRowIndex && next.leftColumnIndex === grown.leftColumnIndex && next.rowCount === grown.rowCount && next.columnCount === grown.columnCount) return grown;
    grown = next;
  }
  return grown;
}

/** The cell (or merged cells) at a point of the space. */
function areaAt(drawn: Drawn, x: number, y: number): CellArea {
  const cell = { topRowIndex: lineAt(drawn.y, y), leftColumnIndex: lineAt(drawn.x, x), rowCount: 1, columnCount: 1 };
  return withMergedAreas(drawn, cell);
}

/** The whole cells a box mostly covers, merged cells whole; the cell at its middle when it covers none. */
function areaOfBox(drawn: Drawn, box: AnnotationBox): CellArea {
  const columns = linesCovered(drawn.x, box.x, box.x + box.w);
  const rows = linesCovered(drawn.y, box.y, box.y + box.h);
  if (columns === null || rows === null) return areaAt(drawn, box.x + box.w / 2, box.y + box.h / 2);
  return withMergedAreas(drawn, { topRowIndex: rows.first, rowCount: rows.count, leftColumnIndex: columns.first, columnCount: columns.count });
}

/** An area's box in the space now. */
function boxOfArea(drawn: Drawn, area: CellArea): AnnotationBox {
  const [left, top] = [lineStart(drawn.x, area.leftColumnIndex), lineStart(drawn.y, area.topRowIndex)];
  const right = lineEnd(drawn.x, area.leftColumnIndex + area.columnCount - 1);
  const bottom = lineEnd(drawn.y, area.topRowIndex + area.rowCount - 1);
  return { x: left, y: top, w: Math.max(0, right - left), h: Math.max(0, bottom - top) };
}

/** Whether the rows of an area, as seen, are rows side by side in the sheet's own order and none is filtered out. */
const isWholeInStoredOrder = (drawn: Drawn, area: CellArea): boolean =>
  !hasFilteredRowsIn(drawn.state, drawn.reads, area) &&
  wholeRowSpanIn('stored', ownRowOrderOfSheet(drawn.reads, drawn.sheet.sheetId), { firstIndex: area.topRowIndex, count: area.rowCount }) !== null;

/** The comment anchor of an area of the sheet shown, or `null` when its ids cannot make one. */
function anchorOfArea(drawn: Drawn, area: CellArea): CommentAnchor | null {
  const { sheetId } = drawn.sheet;
  const start = drawn.reads.cellIdAt(sheetId, area.topRowIndex, area.leftColumnIndex);
  const end = drawn.reads.cellIdAt(sheetId, area.topRowIndex + area.rowCount - 1, area.leftColumnIndex + area.columnCount - 1);
  if (start === null || end === null) return null;
  const stored = selectionInRowOrder('stored', { activeCell: start, selectionCorner: end }, drawn.reads);
  const anchor = commentAnchorOfCells(stored.activeCell, stored.selectionCorner);
  const sheetNumber = drawn.reads.listSheets().findIndex((sheet) => sheet.sheetId === sheetId) + 1;
  if (anchor === null || sheetNumber < 1) return null;
  return { anchor, label: areaToA1AsStored(area, ownRowOrderOfSheet(drawn.reads, sheetId)), detail: commentSheetNumberDetail(sheetNumber) };
}

/** What a cell shows, for a label: its words, cut short. */
function shownWords(reads: ReadsWithTextMeasurer, sheetId: SheetId, area: CellArea): string {
  const cell = reads.cellIdAt(sheetId, area.topRowIndex, area.leftColumnIndex);
  if (cell === null) return '';
  const words = cellShownText(reads.cellOnShowIn(cell), reads.decimalSign).replace(/\s+/g, ' ').trim();
  return [...words].length > LABEL_CHARS ? `${[...words].slice(0, LABEL_CHARS - 1).join('')}…` : words;
}

const round = (value: number): number => Math.round(value * 10) / 10 || 0;
const boundsOf = (box: AnnotationBox): [number, number, number, number] => [round(box.x), round(box.y), round(box.w), round(box.h)];

/** Whether an area is one cell, or the cells of one merged area. */
function isOneCell(reads: ReadsWithTextMeasurer, sheetId: SheetId, area: CellArea): boolean {
  if (area.rowCount === 1 && area.columnCount === 1) return true;
  const merged = reads.mergedAreaAt(sheetId, { rowIndex: area.topRowIndex, columnIndex: area.leftColumnIndex });
  return merged !== null && merged.topRowIndex === area.topRowIndex && merged.leftColumnIndex === area.leftColumnIndex && merged.rowCount === area.rowCount && merged.columnCount === area.columnCount;
}

/** Cells as a target: their address as the agent's calls take it (`Sheet1!B7`, `'Q3 plan'!B2:D9`), what they show. */
function targetOfArea(reads: ReadsWithTextMeasurer, sheet: Pick<SheetSummary, 'sheetId' | 'name'>, area: CellArea, box?: AnnotationBox): AnnotationTarget {
  const address = areaToA1AsStored(area, ownRowOrderOfSheet(reads, sheet.sheetId));
  const one = isOneCell(reads, sheet.sheetId, area);
  // A cell is named by what it shows; a range by its address alone.
  const label = one ? shownWords(reads, sheet.sheetId, area) : '';
  return {
    id: `${sheetPrefix(sheet.name)}${address}`,
    kind: one ? 'cell' : 'range',
    ...(label ? { label } : {}),
    ...(box ? { bounds: boundsOf(box) } : {}),
  };
}

/** The sheet's space now. */
function spaceOf(drawn: Drawn): AnnotationSpace {
  return { kind: SHEET_SPACE_KIND, unit: 'px', width: round(drawn.layout.columnEdges.totalSize), at: { sheet: drawn.sheet.name } };
}

/** Layer pixels (the cells' box) of the space now. */
function cameraOf(drawn: Drawn): { x: number; y: number; zoom: number } {
  return { x: (ROW_HEADER_WIDTH - drawn.x.scroll) * drawn.zoom, y: (COLUMN_HEADER_HEIGHT - drawn.y.scroll) * drawn.zoom, zoom: drawn.zoom };
}

/** The cells' box on the page (client pixels), where the layer is: inside its border. */
export function cellsBoxOnPage(cells: HTMLElement): { left: number; top: number; width: number; height: number } {
  const box = cells.getBoundingClientRect();
  return { left: box.left + cells.clientLeft, top: box.top + cells.clientTop, width: cells.clientWidth, height: cells.clientHeight };
}

/** The charts (and other placed views) on the sheet shown, as targets, by where they are drawn. */
function chartsDrawn(drawn: Drawn): (AnnotationTarget & { bounds: [number, number, number, number] })[] {
  const placements = drawn.reads.placementsIn(drawn.sheet.sheetId);
  const page = cellsBoxOnPage(drawn.cells);
  const camera = cameraOf(drawn);
  const out: (AnnotationTarget & { bounds: [number, number, number, number] })[] = [];
  for (const element of drawn.cells.ownerDocument.querySelectorAll(`[${PLACEMENT_ID_ATTRIBUTE}]`)) {
    const placement = placements.find(({ placementId }) => placementId === element.getAttribute(PLACEMENT_ID_ATTRIBUTE));
    const box = element.getBoundingClientRect();
    if (placement === undefined || box.width <= 0 || box.height <= 0 || out.some((chart) => chart.id === placement.viewId)) continue;
    const name = drawn.reads.viewAsItStands(placement.viewId)?.view.name.replace(/\s+/g, ' ').trim() ?? '';
    const space = {
      x: (box.left - page.left - camera.x) / camera.zoom,
      y: (box.top - page.top - camera.y) / camera.zoom,
      w: box.width / camera.zoom,
      h: box.height / camera.zoom,
    };
    out.push({ id: placement.viewId, kind: 'chart', ...(name ? { label: [...name].slice(0, LABEL_CHARS).join('') } : {}), bounds: boundsOf(space) });
  }
  return out;
}

const overlaps = (a: AnnotationBox, b: AnnotationBox): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const boxOfBounds = ([x, y, w, h]: [number, number, number, number]): AnnotationBox => ({ x, y, w, h });

/** The cells a mark touches, as the kit reads marks: what a box or a ring holds, what a line's ends and a label sit on. */
function cellsTouched(drawn: Drawn, mark: AnnotationMark): CellArea[] {
  switch (mark.kind) {
    case 'rect':
    case 'ellipse':
      return [areaOfBox(drawn, { x: Math.min(mark.x1, mark.x2), y: Math.min(mark.y1, mark.y2), w: Math.abs(mark.x2 - mark.x1), h: Math.abs(mark.y2 - mark.y1) })];
    case 'line':
    case 'arrow':
      return [areaAt(drawn, mark.x1, mark.y1), areaAt(drawn, mark.x2, mark.y2)];
    case 'freehand': {
      const first = mark.points[0];
      const last = mark.points.at(-1);
      const box = markBounds(mark);
      return [...(box ? [areaOfBox(drawn, box)] : []), ...(first && last ? [areaAt(drawn, first.x, first.y), areaAt(drawn, last.x, last.y)] : [])];
    }
    case 'step':
      return [areaAt(drawn, mark.x, mark.y)];
    case 'text':
      return [areaAt(drawn, mark.x + mark.size / 2, mark.y + mark.size / 2)];
  }
}

/** How far (sheet px) marks may stray past a chart's edge and still be on it. */
const ON_CHART_SLACK = 2;

/** The chart a box lies on, whole: marks drawn only on a chart are about the chart, not the cells it hides. */
function chartHolding(drawn: Drawn, box: AnnotationBox): (AnnotationTarget & { bounds: [number, number, number, number] }) | undefined {
  return chartsDrawn(drawn).find(({ bounds: [x, y, w, h] }) => box.x >= x - ON_CHART_SLACK && box.y >= y - ON_CHART_SLACK && box.x + box.w <= x + w + ON_CHART_SLACK && box.y + box.h <= y + h + ON_CHART_SLACK);
}

/** Whether a picture of the grid there would leave something out: a chart's frame cannot be painted from outside. */
function chartUnder(drawn: Drawn, box: AnnotationBox): boolean {
  return chartsDrawn(drawn).some((chart) => overlaps(boxOfBounds(chart.bounds), box));
}

/** The page's web fonts, read once for every picture. */
let fontCss: Promise<string> | null = null;
/** Starts reading the fonts a picture carries, so the first picture is quick. */
export function readyPictureFonts(doc: Document): void {
  fontCss ??= documentFonts(doc).then((fonts) => fonts.css);
}

/** A picture of the grid as drawn, the box (space units) at `scale` pixels per unit. */
async function gridPicture(drawn: Drawn, box: AnnotationBox, scale: number): Promise<Blob> {
  const rows = drawn.cells.querySelector<HTMLElement>('[role=grid]');
  if (rows === null) throw new Error('The cells are not drawn.');
  if (chartUnder(drawn, box)) throw new Error('A chart is drawn in its own frame, which a picture cannot take.');
  readyPictureFonts(drawn.cells.ownerDocument);
  // The grid's own pixels: unzoomed, from its top left corner, headers included.
  const region = { x: box.x + ROW_HEADER_WIDTH - drawn.x.scroll, y: box.y + COLUMN_HEADER_HEIGHT - drawn.y.scroll, w: box.w, h: box.h };
  const [width, height] = [rows.offsetWidth, rows.offsetHeight];
  if (width <= 0 || height <= 0) throw new Error('The cells are not drawn.');
  // The selection, the comments' marks and other people's hide while the page is read (at once, as it is drawn now).
  drawn.cells.setAttribute(CAPTURING_ATTRIBUTE, '');
  let html: Promise<string>;
  try {
    html = captureHtml(rows, 'raster');
  } finally {
    drawn.cells.removeAttribute(CAPTURING_ATTRIBUTE);
  }
  const background = getComputedStyle(drawn.cells).backgroundColor || '#ffffff';
  const svg = await browserDrawing(rows, width, height, 0, await (fontCss ?? Promise.resolve('')), await html);
  const whole = await rasterize(svg, width, height, { scale, background });
  const image = await createImageBitmap(whole);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(region.w * scale));
  canvas.height = Math.max(1, Math.round(region.h * scale));
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('The picture could not be drawn.');
  context.fillStyle = background;
  context.fillRect(0, 0, canvas.width, canvas.height);
  const k = image.width / width;
  context.drawImage(image, region.x * k, region.y * k, region.w * k, region.h * k, 0, 0, canvas.width, canvas.height);
  image.close();
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture is empty.'))), 'image/png'));
}

/** The cells' surface of the annotation tools. */
export const sheetAnnotate: AnnotateSurface<CommentAnchor> = {
  space() {
    const drawn = drawnNow();
    return drawn === null ? null : spaceOf(drawn);
  },
  camera() {
    const drawn = drawnNow();
    return drawn === null ? { x: 0, y: 0, zoom: 1 } : cameraOf(drawn);
  },
  // The grid in view, headers too: a mark is kept on it when moved, and the picture is cut to it (the grid draws only
  // what is in view).
  bounds() {
    const drawn = drawnNow();
    if (drawn === null) return null;
    return { x: drawn.x.scroll - ROW_HEADER_WIDTH, y: drawn.y.scroll - COLUMN_HEADER_HEIGHT, w: Math.max(0, drawn.state.gridWidth), h: Math.max(0, drawn.state.gridHeight) };
  },
  anchorOf(box) {
    const drawn = drawnNow();
    if (drawn === null) return { anchor: '', label: 'Whole artifact' };
    // Marks all on a chart: the comment is on the chart, kept on the cells under it.
    const chart = chartHolding(drawn, box);
    if (chart !== undefined) {
      const under = anchorOfArea(drawn, areaOfBox(drawn, boxOfBounds(chart.bounds))) ?? anchorOfArea(drawn, areaAt(drawn, box.x + box.w / 2, box.y + box.h / 2));
      if (under !== null) return { ...under, ...(chart.label ? { label: chart.label } : {}), chart: { id: chart.id, ...(chart.label ? { label: chart.label } : {}) } };
    }
    const area = areaOfBox(drawn, box);
    // Rows a filter hides, or rows the person's own sort put apart, make no range: the cell at the marks' middle does.
    const kept = isWholeInStoredOrder(drawn, area) ? area : areaAt(drawn, box.x + box.w / 2, box.y + box.h / 2);
    return anchorOfArea(drawn, kept) ?? anchorOfArea(drawn, areaAt(drawn, box.x + box.w / 2, box.y + box.h / 2)) ?? { anchor: '', label: 'Whole artifact' };
  },
  boxOf(anchor) {
    const drawn = drawnNow();
    const cells = cellsOfCommentAnchor(anchor.anchor);
    if (drawn === null || cells === null || cells.activeCell.sheetId !== drawn.sheet.sheetId) return null;
    const area = selectedAreaAsSeen(cells, drawn.reads);
    return area === null ? null : boxOfArea(drawn, area);
  },
  targets(box) {
    const drawn = drawnNow();
    if (drawn === null) return [];
    const out: AnnotationTarget[] = [];
    const add = (target: AnnotationTarget): void => {
      if (!out.some((listed) => listed.id === target.id)) out.push(target);
    };
    // What each mark covers and points at first (a mark on a chart: the chart, not the cells it hides), then the charts
    // near them, and the cells under them all unless they are all on a chart.
    for (const mark of marksNow()) {
      const bounds = markBounds(mark);
      const chart = bounds ? chartHolding(drawn, bounds) : undefined;
      if (chart !== undefined) add(chart);
      else for (const area of cellsTouched(drawn, mark)) add(targetOfArea(drawn.reads, drawn.sheet, area, boxOfArea(drawn, area)));
    }
    const near = { x: box.x - NEAR_PX, y: box.y - NEAR_PX, w: box.w + 2 * NEAR_PX, h: box.h + 2 * NEAR_PX };
    for (const chart of chartsDrawn(drawn)) if (overlaps(boxOfBounds(chart.bounds), near)) add(chart);
    if (chartHolding(drawn, box) === undefined) {
      const under = areaOfBox(drawn, box);
      add(targetOfArea(drawn.reads, drawn.sheet, under, boxOfArea(drawn, under)));
    }
    return out;
  },
  async picture(box, scale) {
    const drawn = drawnNow();
    if (drawn === null) throw new Error('The cells are not shown.');
    return gridPicture(drawn, box, scale);
  },
};

/** Where a comment on `anchor` is, for the agent: the cells by address and what they show, and the sheet's space. */
export function sheetPlace(anchor: CommentAnchor): CommentPlace {
  if (anchor.anchor === '' || grid === null) return {};
  const cells = cellsOfCommentAnchor(anchor.anchor);
  if (cells === null) return {};
  const { reads } = grid.controller.drawnPage();
  const sheet = reads.listSheets().find((listed) => listed.sheetId === cells.activeCell.sheetId);
  const area = selectedAreaAsSeen(cells, reads);
  if (sheet === undefined || area === null) return {};
  const drawn = drawnNow();
  const shown = drawn !== null && drawn.sheet.sheetId === sheet.sheetId ? drawn : null;
  // A comment on a chart: the chart, by the id the files use and its title, where it is drawn now.
  const chart = anchor.chart === undefined ? undefined : (shown === null ? undefined : chartsDrawn(shown).find((each) => each.id === anchor.chart!.id)) ?? { ...anchor.chart, kind: 'chart' as const };
  return {
    target: chart ?? targetOfArea(reads, sheet, area, shown === null ? undefined : boxOfArea(shown, area)),
    space: shown === null ? { kind: SHEET_SPACE_KIND, unit: 'px', at: { sheet: sheet.name } } : spaceOf(shown),
  };
}

/** The layer's camera and the cells' box on the page now, for the views: `null` while nothing can be drawn on. */
export function markingView(): { camera: { x: number; y: number; zoom: number }; page: { left: number; top: number; width: number; height: number } } | null {
  const drawn = drawnNow();
  return drawn === null ? null : { camera: cameraOf(drawn), page: cellsBoxOnPage(drawn.cells) };
}
