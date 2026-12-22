/**
 * Pivot tables: a PIVOT formula that sums up a table of the workbook by the values of some of its columns. The agent
 * describes one by the source's columns (letters) and the engine writes and checks the formula; a read lists each
 * pivot table a range meets in the same words.
 */

import { type Block, a1, CELL_ADDRESS, columnLetters, parseColumns } from './addresses.ts';
import { type CellReading, encodeValue } from './cells.ts';
import { type EngineMessage, isObject } from './engine.ts';
import { AgentError } from './errors.ts';
import { checkKeys, pickSheet, type SheetView } from './workbook.ts';

/** Words each part of a field may take, checked against what setPivotTable accepts. */
const ALLOWED: Record<'by' | 'order' | 'total', readonly string[]> = {
  by: ['year', 'quarter', 'month', 'day'],
  order: ['descending', 'ascending'],
  total: ['sum', 'average', 'count', 'distinctCount', 'max', 'min', 'shareOfTotal'],
};

type Answer = (request: EngineMessage) => EngineMessage;

const PIVOT_FORMULA = /^=\s*PIVOT\s*\(/i;

/** Whether a cell's formula is a PIVOT. */
function holdsPivot(cell: EngineMessage): boolean {
  if (!isObject(cell.input) || cell.input.kind !== 'formula') return false;
  const written = cell.input.formula;
  const opening = isObject(written) && Array.isArray(written.textBetweenReferences) ? written.textBetweenReferences[0] : cell.formulaText;
  return typeof opening === 'string' && PIVOT_FORMULA.test(opening);
}

/** How a sheet's cells are read: the reading of their values and the number format pattern of each cell. */
export type ReadingOf = (view: SheetView) => { reading: CellReading; patterns: Map<string, string> };

// ---------- reading ----------

/** The pivot tables a range meets, by the cell that holds the formula or any cell it fills. */
export function pivotTablesMet(view: SheetView, block: Block, sheets: SheetView[], answer: Answer, readingOf: ReadingOf): EngineMessage[] {
  const inside = (row: number, column: number) => row >= block.top && row <= block.bottom && column >= block.left && column <= block.right;
  const met = new Set<string>();
  for (const { row, column, cell, spilled } of view.filled()) {
    if (!inside(row, column)) continue;
    const origin = spilled && isObject(cell.from) ? cell.from : cell;
    met.add(`${String(origin.r)}/${String(origin.c)}`);
  }
  const out: EngineMessage[] = [];
  for (const { row, column, cell, spilled } of view.filled()) {
    if (spilled || !met.has(`${String(cell.r)}/${String(cell.c)}`) || !holdsPivot(cell)) continue;
    const read = answer({ kind: 'readPivotTableAt', sheetId: view.sheetId, cell: { r: cell.r, c: cell.c } });
    const pivot = isObject(read.read) && isObject(read.read.pivotTable) ? read.read.pivotTable : null;
    const said = pivot && describe(view, a1(row, column), pivot, sheets, readingOf);
    if (said) out.push(said);
  }
  return out;
}

/** A text property of a field, kept when it is set and is not what the call assumes anyway. */
const textPart = (key: string, value: unknown, assumed?: string | null): EngineMessage =>
  typeof value === 'string' && value !== assumed ? { [key]: value } : {};

/** A pivot table in setPivotTable's words; null when its formula says something those words cannot. */
function describe(view: SheetView, topLeft: string, pivot: EngineMessage, sheets: SheetView[], readingOf: ReadingOf): EngineMessage | null {
  const origin = isObject(pivot.source) ? pivot.source : {};
  const table = sheets.find((s) => s.sheetId === origin.sheetId);
  if (table === undefined || typeof origin.headerRow !== 'string') return null;
  const headerIndex = table.rowIndex(origin.headerRow);
  if (headerIndex === undefined) return null;
  const letters = (columnId: unknown): string | null => {
    if (typeof columnId !== 'string') return null;
    const index = table.columnIndex(columnId);
    return index === undefined ? null : columnLetters(index);
  };
  const field = (raw: unknown, assumedOrder: string | null): EngineMessage | null => {
    if (!isObject(raw)) return null;
    const column = letters(raw.column);
    if (column === null) return null;
    return { column, ...textPart('by', raw.by), ...textPart('total', raw.total), ...textPart('name', raw.name), ...textPart('order', raw.order, assumedOrder) };
  };
  const all = (list: unknown, assumedOrder: string | null): EngineMessage[] | null => {
    const said = (Array.isArray(list) ? list : []).map((raw) => field(raw, assumedOrder));
    return said.every((one) => one !== null) ? (said as EngineMessage[]) : null;
  };
  const rows = all(pivot.rows, 'ascending');
  const values = all(pivot.values, null);
  const across = pivot.columns == null ? undefined : field(pivot.columns, 'ascending');
  if (rows === null || values === null || across === null) return null;
  const { reading, patterns } = readingOf(table);
  const filters: EngineMessage[] = [];
  for (const filter of Array.isArray(pivot.filters) ? pivot.filters : []) {
    const said = isObject(filter) ? filterSaid(filter, letters, sheets, (columnId) => patterns.get(`${headerIndex + 1},${table.columnIndex(columnId)}`) ?? null, reading) : null;
    if (said === null) return null;
    filters.push(said);
  }
  const described: EngineMessage = { sheet: view.name, topLeft, source: { sheet: table.name, headerRow: headerIndex + 1 }, rows, values };
  if (across) described.columns = across;
  if (filters.length > 0) described.filters = filters;
  return described;
}

/** One filter of a pivot table in setPivotTable's words, or null when it says more than they can. */
function filterSaid(filter: EngineMessage, letters: (columnId: unknown) => string | null, sheets: SheetView[], patternOf: (columnId: string) => string | null, reading: CellReading): EngineMessage | null {
  const column = letters(filter.column);
  const listed = isObject(filter.listed) ? filter.listed : null;
  if (column === null || listed === null) return null;
  if (listed.kind === 'inACell') {
    if (filter.keeps !== 'oneOf' || !isObject(listed.cell)) return null;
    const on = sheets.find((s) => s.sheetId === listed.sheetId);
    const row = on?.rowIndex(String(listed.cell.r));
    const at = on?.columnIndex(String(listed.cell.c));
    return on && row !== undefined && at !== undefined ? { kind: 'matchesCell', column, sheet: on.name, cell: a1(row, at) } : null;
  }
  const kind = filter.keeps === 'oneOf' ? 'isOneOf' : filter.keeps === 'noneOf' ? 'isNoneOf' : null;
  if (kind === null || listed.kind !== 'written' || !Array.isArray(listed.values)) return null;
  // The values read as the column's first row of data shows them.
  const pattern = patternOf(String(filter.column));
  return { kind, column, values: listed.values.map((v) => (v === null ? null : encodeValue(v, pattern, undefined, reading))) };
}

// ---------- writing ----------

/** A day's number as cells hold dates: days since 1899-12-30, a time as the part of a day. */
function serialOf(given: EngineMessage): number | null {
  const day = (text: string) => {
    const [y, m, d] = text.split('-').map(Number) as [number, number, number];
    return (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86_400_000;
  };
  const time = (text: string) => {
    const [h = 0, min = 0, sec = 0] = text.split(':').map(Number);
    return (h * 3600 + min * 60 + sec) / 86_400;
  };
  const keys = Object.keys(given).join();
  if (keys === 'date' && typeof given.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(given.date)) return day(given.date);
  if (keys === 'time' && typeof given.time === 'string' && /^\d{1,2}:\d{2}(:\d{2})?$/.test(given.time)) return time(given.time);
  if (keys === 'dateTime' && typeof given.dateTime === 'string') {
    const parts = /^(\d{4}-\d{2}-\d{2})T(\d{1,2}:\d{2}(?::\d{2})?)$/.exec(given.dateTime);
    if (parts) return day(parts[1]!) + time(parts[2]!);
  }
  return null;
}

/** A value a filter lists, as the engine compares it with the cells of the column. */
function filterValueOf(given: unknown): EngineMessage | null {
  if (given === null) return null;
  if (typeof given === 'number' && Number.isFinite(given)) return { kind: 'number', value: given };
  if (typeof given === 'boolean') return { kind: 'boolean', value: given };
  if (typeof given === 'string') return { kind: 'text', value: given };
  const serial = isObject(given) ? serialOf(given) : null;
  if (serial !== null) return { kind: 'number', value: serial };
  throw new AgentError('unreadableEdit', 'A filter lists values as cells hold them: a number, text, true or false, {"date": "2026-01-05"}, {"time": "09:00"}, {"dateTime": "2026-01-05T09:00"}, or null for a blank cell.');
}

/**
 * setPivotTable {sheet, topLeft, source, values, rows?, columns?, filters?}: a new pivot table at topLeft, or the one
 * whose formula is in that cell said anew. The engine edit that makes or changes it.
 */
export function pivotTableEdit(edit: EngineMessage, view: SheetView, sheets: SheetView[], answer: Answer): EngineMessage {
  checkKeys(edit, ['sheet', 'topLeft', 'source', 'values'], ['rows', 'columns', 'filters']);
  if (typeof edit.topLeft !== 'string' || !CELL_ADDRESS.test(edit.topLeft)) throw new AgentError('addressNotReadable', 'topLeft is one cell, such as "A1".');
  const at = view.range(edit.topLeft, 'topLeft');
  const cell = { r: view.rowIds[at.top], c: view.columnIds[at.left] };
  if (!isObject(edit.source)) throw new AgentError('unreadableEdit', 'source is {"sheet": "Deals", "headerRow": 1}: the sheet the table is on, and the row that names its columns.');
  checkKeys({ ...edit.source, kind: 'source' }, ['sheet'], ['headerRow']);
  const table = pickSheet(sheets, edit.source.sheet, 'source.sheet');
  const parts = new FieldReader(table);
  const pivotTable = {
    source: { sheetId: table.sheetId, headerRow: headerRowOf(table, edit.source.headerRow, answer) },
    rows: parts.list(edit.rows, 'rows', false).map((raw) => parts.grouping(raw, 'rows')),
    columns: edit.columns == null ? null : parts.grouping(edit.columns, 'columns'),
    values: parts.list(edit.values, 'values', true).map((raw) => parts.total(raw)),
    filters: parts.list(edit.filters, 'filters', false).map((raw) => parts.filter(raw, sheets)),
  };
  const there = answer({ kind: 'readPivotTableAt', sheetId: view.sheetId, cell });
  const found = isObject(there.read) && isObject(there.read.cell) ? there.read.cell : null;
  if (found && found.r === cell.r && found.c === cell.c) return { kind: 'changePivotTable', sheetId: view.sheetId, cell, pivotTable };
  return { kind: 'insertPivotTable', place: { kind: 'cell', sheetId: view.sheetId, cell }, pivotTable };
}

const EXAMPLES = {
  rows: '[{"column": "A"}]',
  values: '[{"column": "C", "total": "sum"}]',
  filters: '[{"kind": "isOneOf", "column": "B", "values": ["Won"]}]',
} as const;

/** Reads the fields of a setPivotTable against the source table's columns. */
class FieldReader {
  private readonly table: SheetView;

  constructor(table: SheetView) {
    this.table = table;
  }

  /** A part that is a list; an absent optional one is empty. */
  list(given: unknown, part: keyof typeof EXAMPLES, needed: boolean): unknown[] {
    if (Array.isArray(given) && (given.length > 0 || !needed)) return given;
    if (given === undefined && !needed) return [];
    throw new AgentError('unreadableEdit', `${part} is a list${needed ? ' of at least one' : ''}: ${EXAMPLES[part]}.`);
  }

  grouping(raw: unknown, part: 'rows' | 'columns'): EngineMessage {
    if (!isObject(raw)) throw new AgentError('unreadableEdit', `A field of ${part} is {"column": "A"}, with "by", "order" or "name" when wanted.`);
    checkKeys({ ...raw, kind: part }, ['column'], ['by', 'order', 'name']);
    return { column: this.column(raw.column, `${part}.column`), by: this.choice(raw.by, 'by', part) ?? null, order: this.choice(raw.order, 'order', part) ?? 'ascending', name: this.heading(raw.name, part) };
  }

  total(raw: unknown): EngineMessage {
    if (!isObject(raw)) throw new AgentError('unreadableEdit', `A value is {"column": "C", "total": "sum"}.`);
    checkKeys({ ...raw, kind: 'values' }, ['column', 'total'], ['order', 'name']);
    const total = this.choice(raw.total, 'total', 'values');
    if (total === undefined) throw new AgentError('unreadableEdit', `values.total is one of ${ALLOWED.total.join(', ')}.`);
    return { column: this.column(raw.column, 'values.column'), total, order: this.choice(raw.order, 'order', 'values') ?? null, name: this.heading(raw.name, 'values') };
  }

  filter(raw: unknown, sheets: SheetView[]): EngineMessage {
    const shape = 'A filter is {"kind": "isOneOf" or "isNoneOf", "column", "values"}, or {"kind": "matchesCell", "column", "sheet", "cell"}.';
    if (!isObject(raw)) throw new AgentError('unreadableEdit', shape);
    switch (raw.kind) {
      case 'matchesCell': {
        checkKeys(raw, ['column', 'sheet', 'cell']);
        const on = pickSheet(sheets, raw.sheet, 'filters.sheet');
        const spot = on.range(raw.cell, 'filters.cell');
        if (spot.bottom > spot.top || spot.right > spot.left) throw new AgentError('addressNotReadable', 'filters.cell is one cell, such as "B1".');
        const listed = { kind: 'inACell', sheetId: on.sheetId, cell: { r: on.rowIds[spot.top], c: on.columnIds[spot.left] } };
        return { column: this.column(raw.column, 'filters.column'), keeps: 'oneOf', listed };
      }
      case 'isOneOf':
      case 'isNoneOf': {
        const values = Array.isArray(raw.values) && raw.values.length > 0 ? raw.values.map(filterValueOf) : null;
        checkKeys(raw, ['column', 'values']);
        if (values === null) throw new AgentError('unreadableEdit', 'values names what to keep or leave out, as cells hold it: ["Won"], [5], [{"date": "2026-01-05"}], or null for an empty cell.');
        return { column: this.column(raw.column, 'filters.column'), keeps: raw.kind === 'isNoneOf' ? 'noneOf' : 'oneOf', listed: { kind: 'written', values } };
      }
      default:
        throw new AgentError('unreadableEdit', "A filter's kind is isOneOf, isNoneOf or matchesCell.");
    }
  }

  private column(letters: unknown, key: string): string | undefined {
    const [first, last] = parseColumns(letters, key);
    if (last !== first) throw new AgentError('unreadableEdit', `${key} is the letters of one column, such as "C".`);
    if (first >= this.table.columnIds.length) throw new AgentError('outsideTheSheet', `${key} ${String(letters)} is outside sheet "${this.table.name}".`);
    return this.table.columnIds[first];
  }

  private choice(value: unknown, key: keyof typeof ALLOWED, part: string): string | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value === 'string' && ALLOWED[key].includes(value)) return value;
    throw new AgentError('unreadableEdit', `${part}.${key} is one of ${ALLOWED[key].join(', ')}.`);
  }

  private heading(value: unknown, part: string): string | null {
    if (value === undefined || value === null) return null;
    if (typeof value === 'string') return value;
    throw new AgentError('unreadableEdit', `${part}.name is the heading, as text.`);
  }
}

/** The row id that names the table's columns: the one given, else the header of the sheet's first table. */
function headerRowOf(table: SheetView, given: unknown, answer: Answer): string {
  if (given !== undefined) {
    if (typeof given !== 'number' || !Number.isInteger(given) || given < 1 || given > table.rowIds.length) throw new AgentError('unreadableEdit', `source.headerRow is a row of "${table.name}", from 1 to ${table.rowIds.length}.`);
    return table.rowIds[given - 1]!;
  }
  const found = answer({ kind: 'readTablesOfSheet', sheetId: table.sheetId });
  const first = Array.isArray(found.tables) ? found.tables[0] : undefined;
  const last = isObject(first) && isObject(first.headerRows) ? first.headerRows.lastRow : undefined;
  if (typeof last !== 'string') throw new AgentError('noTableForPivotTable', `No table was found on "${table.name}": give source.headerRow, the row that names its columns.`);
  return last;
}
