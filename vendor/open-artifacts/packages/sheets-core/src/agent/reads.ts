/**
 * The agent's reads: readSheets, readCells, readCellFormats, readConditionalFormats, readCharts, readTrace,
 * readInteractive and readConnectedTable,
 * answered from the workbook at a revision, by the same names and keys as the agent's skill describes. showGuide goes
 * through the same command but is no read of the workbook: the host answers it (cell-links.ts checks it).
 */

import { type Block, a1, blockA1, columnLetters, columnsText, overlap, rowsText } from './addresses.ts';
import { type CellReading, encodeCell, encodeValue, shownText, usFormulaText } from './cells.ts';
import { type EngineMessage, isObject } from './engine.ts';
import { AgentError } from './errors.ts';
import { sha256Hex } from './sha256.ts';
import { linkFragmentOf } from './cell-links.ts';
import { readConnectedTable } from './connected-tables.ts';
import { cellsChangedFromDefaults, namedRangesListing, withHiddenProtectedAndNamed } from './names-and-protections.ts';
import { pivotTablesMet } from './pivot-tables.ts';
import { traceOf, UNFINISHED_TRACE } from './trace.ts';
import { checkKeys, expand, pickSheet, type SheetView, sheetsOf, type WorkbookContents } from './workbook.ts';

/** The most cells one readCells answers. */
export const MAX_READ_CELLS = 10_000;
/** About the most JSON one read answers. */
export const MAX_READ_BYTES = 190_000;

// ---------- reading ----------

/** What reads are answered from: the workbook at a revision, its formulas worked out, and the session that holds it. */
export interface ReadContext {
  workbook: WorkbookContents;
  answer(request: EngineMessage): EngineMessage;
  utility(request: EngineMessage): EngineMessage;
  /** The formulas did not finish in the time a read has. */
  calculationTookTooLong?: boolean;
  timeZone: string | null;
  charts?: (view: SheetView, sheets: SheetView[]) => EngineMessage[];
  /** The interactive panel a tab shows, or null (charts.ts, ChartReader.interactiveOf). */
  interactive?: (view: SheetView, sheets: SheetView[]) => EngineMessage | null;
}

export const READ_KINDS = ['readSheets', 'readCells', 'readCellFormats', 'readConditionalFormats', 'readCharts', 'readTrace', 'readInteractive', 'readConnectedTable'];
/** What the read command takes besides the reads: a walkthrough the host shows the person. */
export const GUIDE_KIND = 'showGuide';
const KINDS_TEXT = [...READ_KINDS, GUIDE_KIND].join(', ');

export function readWorkbook(payload: unknown, context: ReadContext): EngineMessage {
  if (!isObject(payload) || typeof payload.kind !== 'string') throw new AgentError('unknownReadKind', `A read's payload is {"kind": …}: ${KINDS_TEXT}.`);
  const sheets = sheetsOf(context.workbook);
  const revision = context.workbook.revision;
  const keys = (required: string[]) => {
    try {
      checkKeys(payload, required);
    } catch (error) {
      if (error instanceof AgentError) throw new AgentError('unreadableRead', error.message, error.extra);
      throw error;
    }
  };
  switch (payload.kind) {
    case 'readSheets':
      keys([]);
      return withHiddenProtectedAndNamed(readSheets(context, sheets), sheets, context.workbook, context.answer);
    case 'readCells': {
      keys(['sheet', 'range']);
      const view = pickSheet(sheets, payload.sheet);
      return { revision, sheet: view.name, ...readCells(view, view.range(payload.range), context, sheets) };
    }
    case 'readCellFormats': {
      keys(['sheet', 'range']);
      const view = pickSheet(sheets, payload.sheet);
      return { revision, sheet: view.name, ...readCellFormats(view, view.range(payload.range)) };
    }
    case 'readConditionalFormats': {
      keys(['sheet']);
      const view = pickSheet(sheets, payload.sheet);
      return { revision, sheet: view.name, ...conditionalFormatsOf(view, context.answer) };
    }
    case 'readCharts': {
      keys(['sheet']);
      const view = pickSheet(sheets, payload.sheet);
      return { revision, sheet: view.name, charts: context.charts?.(view, sheets) ?? [] };
    }
    case 'readInteractive': {
      keys(['sheet']);
      const view = pickSheet(sheets, payload.sheet);
      return { revision, sheet: view.name, interactive: context.interactive?.(view, sheets) ?? null };
    }
    case 'readTrace': {
      keys(['sheet', 'range']);
      const view = pickSheet(sheets, payload.sheet);
      const asked = view.range(payload.range);
      const readings = new Map<SheetView, { reading: CellReading; patterns: Map<string, string> }>();
      const encode = (on: SheetView, cell: EngineMessage) => {
        let known = readings.get(on);
        if (!known) readings.set(on, (known = { reading: cellReading(on, context, sheets), patterns: patternsOf(on) }));
        const at = `${on.rowIndex(cell.r as string)},${on.columnIndex(cell.c as string)}`;
        return encodeCell(cell, patternFor(cell, known.patterns.get(at), known.reading), known.reading);
      };
      const namedCells = new Map((context.workbook.namedRanges ?? []).flatMap((n) => (isObject(n.namedRange.cells) ? [[n.namedRangeId, n.namedRange.cells] as const] : [])));
      const trace = context.calculationTookTooLong ? UNFINISHED_TRACE : traceOf(sheets, view, asked, { encode, namedCells });
      return { revision, sheet: view.name, range: blockA1(asked), ...trace, ...(context.calculationTookTooLong ? { calculationTookTooLong: true } : {}) };
    }
    case 'readConnectedTable': {
      keys(['sheet']);
      return { revision, ...readConnectedTable(pickSheet(sheets, payload.sheet), context.answer) };
    }
    default:
      throw new AgentError('unknownReadKind', `"${payload.kind}" is not a read: ${KINDS_TEXT}.`);
  }
}

function readSheets(context: ReadContext, sheets: SheetView[]): EngineMessage {
  const out = sheets.map((view) => sheetSummary(view, context));
  return { revision: context.workbook.revision, sheets: out, locale: context.workbook.locale ?? 'en-US', ...(context.timeZone ? { timeZone: context.timeZone } : {}), you: null };
}

const listed = <T>(list: T[]): T[] | undefined => (list.length > 0 ? list : undefined);

/** One sheet as readSheets lists it: its name, size and tab link, then only what it holds or has set. */
function sheetSummary(view: SheetView, context: ReadContext): EngineMessage {
  const own = view.contents;
  const filled = view.filledBlock();
  const frozenRow = own.lastFrozenRow ? view.rowIndex(own.lastFrozenRow) : undefined;
  const frozenColumn = own.lastFrozenColumn ? view.columnIndex(own.lastFrozenColumn) : undefined;
  const groupsOf = (of: 'rows' | 'columns') => {
    const spans = (of === 'rows' ? own.rowGroups : own.columnGroups) ?? [];
    return spans.flatMap(({ ends, isCollapsed }) => {
      const span = view.lineSpan(ends, of);
      if (!span) return [];
      return [{ [of]: of === 'rows' ? rowsText(...span) : columnsText(...span), isCollapsed }];
    });
  };
  const optional: [string, unknown][] = [
    ['isInteractive', own.interactive ? true : undefined],
    ['interactiveId', own.interactive || undefined],
    ['filledRange', filled ? blockA1(filled) : undefined],
    ['lastFrozenRow', frozenRow === undefined ? undefined : frozenRow + 1],
    ['lastFrozenColumn', frozenColumn === undefined ? undefined : columnLetters(frozenColumn)],
    ['areGridlinesHidden', own.areGridlinesHidden ? true : undefined],
    ['rowGroups', listed(groupsOf('rows'))],
    ['columnGroups', listed(groupsOf('columns'))],
    ['cellTables', listed(cellTablesOf(view))],
    ['chartCount', own.placements?.length || undefined],
    ['isConnectedTable', own.connectedTable ? true : undefined],
    ['cellsChangedFromDefaults', holdsDefaults(view) ? cellsChangedFromDefaults(view, context.answer) || undefined : undefined],
  ];
  const summary: EngineMessage = { name: view.name, rowCount: view.rowIds.length, columnCount: view.columnIds.length, linkFragment: linkFragmentOf(view.sheetId) };
  for (const [key, value] of optional) if (value !== undefined) summary[key] = value;
  return summary;
}

/** A sheet's declared tables as they lie now, each with the cellTableId a setCellTable names it by. */
function cellTablesOf(view: SheetView): EngineMessage[] {
  const out: EngineMessage[] = [];
  for (const entry of view.contents.cellTables ?? []) {
    const t = entry.liveCellTable ?? entry.cellTable;
    const header = t && view.lineSpan({ first: t.headerRows.firstRow, last: t.headerRows.lastRow }, 'rows');
    const columns = t && view.lineSpan({ first: t.firstColumn, last: t.lastColumn }, 'columns');
    if (!t || !header || !columns) continue;
    const footer = t.footerRows ? view.lineSpan({ first: t.footerRows.firstRow, last: t.footerRows.lastRow }, 'rows') : null;
    const opensIn = (view.contents.namedViews ?? []).find(({ namedView, opensItsTable }) => opensItsTable === true && namedView.cellTableId === entry.cellTableId);
    out.push({
      cellTableId: entry.cellTableId,
      cellTable: { columns: columnsText(...columns), headerRows: rowsText(...header), footerRows: footer ? rowsText(...footer) : null },
      ...(opensIn ? { defaultView: opensIn.namedView.name } : {}),
    });
  }
  return out;
}

/** Whether any cell of the sheet has a default value. */
function holdsDefaults(view: SheetView): boolean {
  return formatBlocks(view).some(({ format }) => isObject(format.defaultValue) && format.defaultValue.kind !== 'none');
}

/** A sheet's cell formats as blocks, later entries over earlier ones. */
export function formatBlocks(view: SheetView): { block: Block; format: EngineMessage }[] {
  return (view.contents.cellFormats ?? []).flatMap(({ rows, columns, format }) => view.blocksOf(rows, columns).map((block) => ({ block, format })));
}

/** The format a formula's result brings (=TODAY() a date's), where the cell has none of its own. */
export const broughtPattern = (cell: EngineMessage): string | null => (isObject(cell.numberFormatBrought) && typeof cell.numberFormatBrought.pattern === 'string' ? cell.numberFormatBrought.pattern : null);

/**
 * The kinds of a brought format that a read goes by, as the agent's skill has it: a date or a time as {date} / {time} /
 * {dateTime}, money or a percent as {number, shown}. A plain number format that =SUMIFS(F2:F, …) brings from its cells
 * (0.0) reads as the bare number.
 */
const READ_BY_WHEN_BROUGHT = new Set(['date', 'time', 'dateAndTime', 'currency', 'percent']);

/** The number format pattern of each cell that has one, by "row,column". */
export function patternsOf(view: SheetView): Map<string, string> {
  const out = new Map<string, string>();
  for (const { block, format } of formatBlocks(view)) {
    const pattern = isObject(format.numberFormat) ? format.numberFormat.pattern : undefined;
    if (typeof pattern !== 'string') continue;
    for (let r = block.top; r <= block.bottom; r++) for (let c = block.left; c <= block.right; c++) out.set(`${r},${c}`, pattern);
  }
  return out;
}

function cellReading(view: SheetView, context: { utility(request: EngineMessage): EngineMessage; workbook?: WorkbookContents }, sheets: SheetView[]): CellReading {
  const kinds = new Map<string, string | null>();
  const options = new Map<string, string>();
  for (const dropdown of view.contents.dropdowns ?? []) for (const option of dropdown.options ?? []) options.set(option.optionId, option.label);
  const byId = new Map(sheets.map((s) => [s.sheetId, s]));
  const usLocale = (context.workbook?.locale ?? 'en-US') === 'en-US';
  return {
    kindOf(pattern) {
      if (!kinds.has(pattern)) {
        const answer = context.utility({ kind: 'readKindOfPattern', pattern });
        kinds.set(pattern, typeof answer.numberFormatKind === 'string' ? answer.numberFormatKind : null);
      }
      return kinds.get(pattern)!;
    },
    optionLabel: (id) => options.get(id),
    formulaText(cell) {
      if (usLocale && typeof cell.formulaText === 'string') return cell.formulaText;
      const input = cell.input as EngineMessage;
      return usFormulaText(input.formula, view.sheetId, (id) => byId.get(id));
    },
  };
}

function readCells(view: SheetView, asked: Block, context: ReadContext, sheets: SheetView[]): EngineMessage {
  const inside = view.filled().filter(({ row, column }) => row >= asked.top && row <= asked.bottom && column >= asked.left && column <= asked.right);
  // Blank rows and columns at the end of the range are cut: `range` is what `rows` covers.
  let bottom = -1;
  let right = -1;
  for (const { row, column } of inside) {
    bottom = Math.max(bottom, row);
    right = Math.max(right, column);
  }
  const out: EngineMessage = {};
  const patterns = patternsOf(view);
  if (bottom < 0) {
    out.range = null;
    out.rows = {};
  } else {
    const block = { top: asked.top, left: asked.left, bottom, right };
    const count = (bottom - block.top + 1) * (right - block.left + 1);
    if (count > MAX_READ_CELLS) {
      throw new AgentError('tooManyCellsInARead', `${blockA1(block)} holds ${count} cells; one read answers at most ${MAX_READ_CELLS}: read some hundreds of rows at a time.`, { cellCount: count });
    }
    const reading = cellReading(view, context, sheets);
    const width = right - block.left + 1;
    const rows: Record<string, unknown[]> = {};
    for (const { row, column, cell, spilled } of inside) {
      const line = (rows[String(row + 1)] ??= Array<unknown>(width).fill(null));
      const pattern = patternFor(cell, patterns.get(`${row},${column}`), reading);
      if (spilled) {
        const from = isObject(cell.from) ? cell.from : {};
        const [fr, fc] = [view.rowIndex(from.r as string), view.columnIndex(from.c as string)];
        const value = encodeCell({ value: cell.value, shown: cell.shown }, pattern, reading);
        line[column - block.left] = fr === undefined || fc === undefined ? value : { spilledFrom: a1(fr, fc), value };
        continue;
      }
      const encoded = encodeCell(cell, pattern, reading);
      const spill = isObject(cell.spill) ? spillOf(view, cell.spill) : null;
      line[column - block.left] = spill && isObject(encoded) ? { ...encoded, spill } : encoded;
    }
    out.range = blockA1(block);
    out.rows = Object.fromEntries(Object.entries(rows).sort(([x], [y]) => Number(x) - Number(y)));
  }
  // What lies over the cells goes as far as the range that was read, blank cells too (a dropdown's C2:C12 over C1:C2).
  const { mergedRanges, ...others } = overlays(view, asked, patterns, context.utility);
  if (mergedRanges) out.mergedRanges = mergedRanges;
  const pivotTables = pivotTablesMet(view, asked, sheets, context.answer, (on) => ({ reading: cellReading(on, context, sheets), patterns: patternsOf(on) }));
  if (pivotTables.length) out.pivotTables = pivotTables;
  Object.assign(out, defaultsAndLimits(view, asked, context, cellReading(view, context, sheets), patterns), others);
  if (JSON.stringify(out).length > MAX_READ_BYTES) {
    throw new AgentError('answerTooLarge', `What ${out.range ?? blockA1(asked)} holds is over ${Math.round(MAX_READ_BYTES / 1000)} KB: read fewer rows at a time.`);
  }
  if (context.calculationTookTooLong) out.calculationTookTooLong = true;
  return out;
}

/** The pattern a cell is read by: its own format's, or the one a date, a time or an amount was brought in with. */
function patternFor(cell: EngineMessage, own: string | undefined, reading: CellReading): string | null {
  if (own !== undefined) return own;
  const brought = broughtPattern(cell);
  return brought !== null && READ_BY_WHEN_BROUGHT.has(reading.kindOf(brought) ?? '') ? brought : null;
}

/**
 * Where a formula's list goes: {"kind": "fills", "to": "D9"}, or {"kind": "blocked", "by": {"kind": "filledCell" |
 * "earlierFormula", "cell": "D4"} or {"kind": "endOfSheet"}, "wouldFillTo": "D9"}. Null when its cells are gone.
 */
function spillOf(view: SheetView, spill: EngineMessage): EngineMessage | null {
  const cellAt = (place: unknown): string | null => {
    if (!isObject(place)) return null;
    const row = view.rowIndex(place.r as string);
    const column = view.columnIndex(place.c as string);
    return row === undefined || column === undefined ? null : a1(row, column);
  };
  if (spill.kind === 'fills') {
    const to = cellAt(spill.to);
    return to === null ? null : { kind: 'fills', to };
  }
  if (spill.kind !== 'blocked' || !isObject(spill.by)) return null;
  const cell = spill.by.cell === undefined ? null : cellAt(spill.by.cell);
  const wouldFillTo = cellAt(spill.wouldFillTo);
  return { kind: 'blocked', by: { kind: String(spill.by.kind), ...(cell ? { cell } : {}) }, ...(wouldFillTo ? { wouldFillTo } : {}) };
}

/**
 * The defaults and limits of a read's cells, the later of a sheet's formats over the earlier: `defaults` cell by cell
 * (`isChanged` when the cell holds something else now), `limits` by the ranges that share the same two.
 */
function defaultsAndLimits(view: SheetView, block: Block, context: ReadContext, reading: CellReading, patterns: Map<string, string>): EngineMessage {
  const defaultAt = new Map<string, EngineMessage>();
  const limitsAt = new Map<string, EngineMessage>();
  for (const { block: b, format } of formatBlocks(view)) {
    const o = overlap(b, block);
    if (!o) continue;
    for (let row = o.top; row <= o.bottom; row++) {
      for (let column = o.left; column <= o.right; column++) {
        if (isObject(format.defaultValue)) defaultAt.set(`${row},${column}`, format.defaultValue);
        if (isObject(format.valueLimits)) limitsAt.set(`${row},${column}`, format.valueLimits);
      }
    }
  }
  const place = (key: string): [number, number] => key.split(',').map(Number) as [number, number];
  const out: EngineMessage = {};
  const withDefault = [...defaultAt].filter(([, value]) => value.kind !== 'none').map(([key]) => place(key)).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  if (withDefault.length) {
    const read = context.answer({ kind: 'readCellsChangedFromTheirDefaults', sheetId: view.sheetId });
    const changed = new Set((Array.isArray(read.cells) ? read.cells : []).map((entry) => (isObject(entry) && isObject(entry.cell) ? `${String(entry.cell.r)}/${String(entry.cell.c)}` : isObject(entry) ? String(entry.address) : '')));
    out.defaults = withDefault.map(([row, column]) => {
      const engineCell = { r: view.rowIds[row], c: view.columnIds[column] };
      const asked = context.answer({ kind: 'readDefaultValueAndLimits', sheetId: view.sheetId, cell: engineCell });
      const shown = isObject(asked.defaultValue) && typeof asked.defaultValue.shown === 'string' ? asked.defaultValue.shown : undefined;
      const value = encodeValue(defaultAt.get(`${row},${column}`), patterns.get(`${row},${column}`) ?? null, shown, reading);
      const isChanged = changed.has(`${engineCell.r}/${engineCell.c}`) || changed.has(a1(row, column));
      return { address: a1(row, column), default: value, ...(isChanged ? { isChanged: true } : {}) };
    });
  }
  const byPair = new Map<string, [number, number][]>();
  for (const [key, limits] of limitsAt) {
    if (limits.minimum == null && limits.maximum == null) continue;
    const pair = JSON.stringify([limits.minimum ?? null, limits.maximum ?? null]);
    byPair.set(pair, [...(byPair.get(pair) ?? []), place(key)]);
  }
  if (byPair.size) {
    out.limits = [...byPair].map(([pair, places]) => {
      const [minimum, maximum] = JSON.parse(pair) as [number | null, number | null];
      const ranges = blocksOfPlaces(places);
      const pattern = patterns.get(`${ranges[0]!.top},${ranges[0]!.left}`) ?? null;
      const shownAs = (n: number | null) => (n === null ? null : encodeValue({ kind: 'number', value: n }, pattern, undefined, reading));
      return { ranges: ranges.map(blockA1), minimum: shownAs(minimum), maximum: shownAs(maximum) };
    });
  }
  return out;
}

/** Cells (row, column) as blocks: the runs along each row, joined down the rows where the same runs continue. */
function blocksOfPlaces(places: [number, number][]): Block[] {
  const byRow = new Map<number, number[]>();
  for (const [row, column] of places) byRow.set(row, [...(byRow.get(row) ?? []), column]);
  const blocks: Block[] = [];
  const growing = new Map<string, Block>();
  for (const row of [...byRow.keys()].sort((x, y) => x - y)) {
    const columns = byRow.get(row)!.sort((x, y) => x - y);
    for (let start = 0; start < columns.length; ) {
      let end = start;
      while (end + 1 < columns.length && columns[end + 1] === columns[end]! + 1) end++;
      const span = `${columns[start]}-${columns[end]}`;
      const above = growing.get(span);
      if (above && above.bottom === row - 1) above.bottom = row;
      else {
        const made = { top: row, bottom: row, left: columns[start]!, right: columns[end]! };
        blocks.push(made);
        growing.set(span, made);
      }
      start = end + 1;
    }
  }
  return blocks;
}

/** What lies over a read's cells: merged ranges, dropdowns, checkboxes, columns too narrow for their numbers. */
function overlays(view: SheetView, block: Block, patterns: Map<string, string>, utility: (request: EngineMessage) => EngineMessage): EngineMessage {
  const out: EngineMessage = {};
  const merged = (view.contents.mergedRanges ?? []).flatMap(({ range: m }) => {
    const rows = view.lineSpan({ first: m.topLeft.r, last: m.bottomRight.r }, 'rows');
    const columns = view.lineSpan({ first: m.topLeft.c, last: m.bottomRight.c }, 'columns');
    if (!rows || !columns) return [];
    const b = { top: rows[0], bottom: rows[1], left: columns[0], right: columns[1] };
    return overlap(b, block) ? [blockA1(b)] : [];
  });
  if (merged.length) out.mergedRanges = merged;
  const dropdownRanges = new Map<string, string[]>();
  const checkboxes: string[] = [];
  for (const { block: b, format } of formatBlocks(view)) {
    const control = isObject(format.cellControl) ? format.cellControl : null;
    const o = control ? overlap(b, block) : null;
    if (!o || !control) continue;
    if (control.kind === 'dropdown' && typeof control.dropdownId === 'string') dropdownRanges.set(control.dropdownId, [...(dropdownRanges.get(control.dropdownId) ?? []), blockA1(o)]);
    else if (control.kind === 'checkbox') checkboxes.push(blockA1(o));
  }
  const dropdowns = (view.contents.dropdowns ?? []).filter((d) => dropdownRanges.has(d.dropdownId)).map((d) => ({ dropdownId: d.dropdownId, ranges: dropdownRanges.get(d.dropdownId), options: d.options, ...(d.allowsSeveral === true ? { allowsSeveral: true } : {}) }));
  if (dropdowns.length) out.dropdowns = dropdowns;
  if (checkboxes.length) out.checkboxes = checkboxes;
  // A number or a date wider than its column, by the engine's own measure of a digit (the page's ### test, roughly).
  const described = utility({ kind: 'describeSharedCode' });
  const measure = isObject(described.widthsOfNumbers) ? described.widthsOfNumbers : {};
  const num = (v: unknown, or: number) => (typeof v === 'number' ? v : or);
  const digit = num(measure.widthOfADigit, 0.64) * num(measure.pixelsInTenPoints, 13);
  const half = typeof measure.halfAsWideAsADigit === 'string' ? measure.halfAsWideAsADigit : '';
  const one = typeof measure.noWiderThanADigit === 'string' ? measure.noWiderThanADigit : '0123456789';
  const widthOf = (text: string) => [...text].reduce((w, ch) => w + digit * (half.includes(ch) ? 0.5 : one.includes(ch) ? 1 : num(measure.widthOfAnyOtherCharacter, 1.75)), num(measure.aroundTheTextInPixels, 8));
  const standard = num(described.defaultColumnWidthInPixels, 104);
  const widths = new Map<number, number>();
  for (const w of view.contents.columnWidths ?? []) for (const id of expand(w.columns)) {
    const i = view.columnIndex(id);
    if (i !== undefined) widths.set(i, w.widthInPixels);
  }
  const narrow = new Set<number>();
  for (const { row, column, cell } of view.filled()) {
    if (row < block.top || row > block.bottom || column < block.left || column > block.right) continue;
    const value = isObject(cell.value) ? cell.value : isObject(cell.input) ? cell.input : null;
    const shown = shownText(cell) ?? null;
    if (value?.kind !== 'number' || !shown || !(patterns.has(`${row},${column}`) || broughtPattern(cell))) continue;
    if (widthOf(shown) > (widths.get(column) ?? standard)) narrow.add(column);
  }
  if (narrow.size) out.columnsTooNarrowForTheirNumbers = [...narrow].sort((x, y) => x - y).map(columnLetters);
  return out;
}

/**
 * The looks given to a range's cells, and the widths and heights set for its columns and rows (by a person, the agent
 * or an import; not how tall a row is drawn). A cell's default and limits are readCells'.
 */
function readCellFormats(view: SheetView, block: Block): EngineMessage {
  const entries: { format: EngineMessage; ranges: string[] }[] = [];
  for (const { block: b, format: kept } of formatBlocks(view)) {
    const o = overlap(b, block);
    if (!o) continue;
    const { defaultValue: _default, valueLimits: _limits, ...format } = kept;
    if (Object.keys(format).length === 0) continue;
    // The engine keeps wrapping as a boolean; the agent reads and writes "wrap" or "overflow".
    if (isObject(format.alignment) && typeof format.alignment.wrap === 'boolean') format.alignment = { ...format.alignment, wrap: format.alignment.wrap ? 'wrap' : 'overflow' };
    const key = JSON.stringify(format);
    const same = entries.find((e) => JSON.stringify(e.format) === key);
    if (same) same.ranges.push(blockA1(o));
    else entries.push({ format, ranges: [blockA1(o)] });
  }
  const out: EngineMessage = { formats: entries.map(({ ranges, format }) => ({ ranges, format })) };
  const sized = (given: { ids: string[]; pixels: number }[], indexOf: (id: string) => number | undefined, from: number, to: number) => {
    const pixelsAt = new Map<number, number>();
    for (const { ids, pixels } of given) for (const id of ids) {
      const i = indexOf(id);
      if (i !== undefined && i >= from && i <= to) pixelsAt.set(i, pixels);
    }
    const spans: { first: number; last: number; pixels: number }[] = [];
    for (const i of [...pixelsAt.keys()].sort((x, y) => x - y)) {
      const previous = spans.at(-1);
      if (previous && previous.last === i - 1 && previous.pixels === pixelsAt.get(i)) previous.last = i;
      else spans.push({ first: i, last: i, pixels: pixelsAt.get(i)! });
    }
    return spans;
  };
  const widths = sized((view.contents.columnWidths ?? []).map((w) => ({ ids: expand(w.columns), pixels: w.widthInPixels })), (id) => view.columnIndex(id), block.left, block.right);
  if (widths.length) out.columnWidths = widths.map((w) => ({ columns: columnsText(w.first, w.last), widthInPixels: w.pixels }));
  const heights = sized((view.contents.rowHeights ?? []).map((h) => ({ ids: expand(h.rows), pixels: h.heightInPixels })), (id) => view.rowIndex(id), block.top, block.bottom);
  if (heights.length) out.rowHeights = heights.map((h) => ({ rows: rowsText(h.first, h.last), heightInPixels: h.pixels }));
  return out;
}

/** A sheet's rules by address, with the fingerprint a replace names, and how many no address can name. */
export function conditionalFormatsOf(view: SheetView, answer: (request: EngineMessage) => EngineMessage): { rules: EngineMessage[]; fingerprint: string; rulesWithoutAnAddress: number } {
  const listed = [...(view.contents.conditionalFormats ?? [])].sort((x, y) => (x.priority ?? 0) - (y.priority ?? 0));
  const fingerprint = sha256Hex(JSON.stringify(listed)).slice(0, 16);
  if (listed.length === 0) return { rules: [], fingerprint, rulesWithoutAnAddress: 0 };
  const read = answer({ kind: 'readConditionalFormatsByAddress', sheetId: view.sheetId, rules: listed.map((r) => ({ ranges: r.ranges, effect: r.effect })) });
  const byAddress = Array.isArray(read.rules) ? (read.rules as unknown[]) : [];
  const rules: EngineMessage[] = [];
  let without = 0;
  listed.forEach((_, i) => {
    const rule = byAddress[i];
    if (isObject(rule) && Array.isArray(rule.cells) && rule.cells.length > 0) rules.push({ cells: rule.cells, effect: rule.effect });
    else without++;
  });
  return { rules, fingerprint, rulesWithoutAnAddress: without };
}
