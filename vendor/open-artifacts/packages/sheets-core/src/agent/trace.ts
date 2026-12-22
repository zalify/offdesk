/**
 * readTrace: what a range's numbers are worked out from (precedents) and what is worked out from them (dependents),
 * across every sheet and as many formulas deep as it goes. Cells come back as blocks: cells side by side that hold
 * copies of one formula, or typed values, with how many formulas away they are and the labels next to them.
 *
 * A formula reads everything it names (both branches of an IF, a lookup's whole table) and the cells a named range in
 * it stands for, but not a reference that ROW, ROWS, COLUMN or COLUMNS takes alone. A cell a formula fills stands for
 * that formula. A blank cell is listed only when a formula names it on its own. Charts and conditional formats are
 * not followed.
 */

import { type Block, a1 } from './addresses.ts';
import { type EngineMessage, isObject } from './engine.ts';
import type { SheetView } from './workbook.ts';

/** The most blocks listed each way. */
export const MOST_TRACE_BLOCKS = 100;
/** The longest label kept from the text next to a block. */
const LABEL_LIMIT = 40;

export interface TraceReading {
  /** A cell as readCells gives it, on its own sheet. */
  encode(view: SheetView, cell: EngineMessage): unknown;
  /** The cells each named range stands for, by its id, as a formula's reference (none once they are gone). */
  namedCells: ReadonlyMap<string, EngineMessage>;
}

/** A block of cells on one sheet, the sheet by its place in the workbook. */
interface Area extends Block {
  sheet: number;
}

interface Filled {
  sheet: number;
  row: number;
  column: number;
  cell: EngineMessage;
  /** For a cell a formula fills: where that formula is. */
  filledFrom?: { row: number; column: number };
}

interface FormulaCell {
  home: Filled;
  /** What it reads; `single` for a reference to one cell. */
  reads: { area: Area; single: boolean }[];
  /** Equal for copies of one formula (the same text and the same relative references). */
  shape: string;
  /** Its own cell and the cells it fills. */
  reach: Area;
}

interface Found {
  sheet: number;
  row: number;
  column: number;
  steps: number;
  /** Cells with the same group key side by side join into one block; a blank cell is a group of its own. */
  group: string;
}

const placeKey = (sheet: number, row: number, column: number) => `${sheet}|${row}|${column}`;
const holds = (area: Area, sheet: number, row: number, column: number) =>
  area.sheet === sheet && row >= area.top && row <= area.bottom && column >= area.left && column <= area.right;
const touch = (a: Area, b: Area) => a.sheet === b.sheet && a.top <= b.bottom && b.top <= a.bottom && a.left <= b.right && b.left <= a.right;

/** The text before and after a reference that a place function reads for its place alone: =ROWS(B2:B9). */
const PLACE_FUNCTION_OPENS = /\b(?:ROWS?|COLUMNS?)\(\s*$/i;
const PLACE_FUNCTION_CLOSES = /^\s*\)/;

/** Every filled cell of the workbook, by place, and each sheet's cells by row. */
class FilledCells {
  readonly byPlace = new Map<string, Filled>();
  readonly rowsOf: Map<number, Filled[]>[];

  constructor(sheets: readonly SheetView[]) {
    this.rowsOf = sheets.map(() => new Map());
    sheets.forEach((view, sheet) => {
      for (const { row, column, cell, spilled } of view.filled()) {
        const filled: Filled = { sheet, row, column, cell };
        if (spilled) {
          const origin = isObject(cell.from) ? cell.from : null;
          const originRow = origin ? view.rowIndex(origin.r as string) : undefined;
          const originColumn = origin ? view.columnIndex(origin.c as string) : undefined;
          if (originRow === undefined || originColumn === undefined) continue;
          filled.filledFrom = { row: originRow, column: originColumn };
        }
        this.byPlace.set(placeKey(sheet, row, column), filled);
        const line = this.rowsOf[sheet]!.get(row);
        if (line) line.push(filled);
        else this.rowsOf[sheet]!.set(row, [filled]);
      }
    });
  }

  at(sheet: number, row: number, column: number): Filled | undefined {
    return this.byPlace.get(placeKey(sheet, row, column));
  }

  inside(area: Area): Filled[] {
    const rows = [...(this.rowsOf[area.sheet]?.entries() ?? [])].filter(([row]) => row >= area.top && row <= area.bottom);
    return rows.flatMap(([, line]) => line.filter(({ column }) => column >= area.left && column <= area.right));
  }
}

export function traceOf(sheets: SheetView[], view: SheetView, asked: Block, reading: TraceReading): EngineMessage {
  const own = sheets.indexOf(view);
  const filled = new FilledCells(sheets);
  const formulas = new Map<string, FormulaCell>();
  for (const cell of filled.byPlace.values()) {
    const input = isObject(cell.cell.input) ? cell.cell.input : null;
    if (!cell.filledFrom && input?.kind === 'formula') formulas.set(placeKey(cell.sheet, cell.row, cell.column), formulaCell(cell, input.formula, sheets, reading.namedCells));
  }
  for (const cell of filled.byPlace.values()) {
    const formula = cell.filledFrom && formulas.get(placeKey(cell.sheet, cell.filledFrom.row, cell.filledFrom.column));
    if (!formula) continue;
    formula.reach.bottom = Math.max(formula.reach.bottom, cell.row);
    formula.reach.right = Math.max(formula.reach.right, cell.column);
  }
  const formulaFor = (cell: Filled) => formulas.get(cell.filledFrom ? placeKey(cell.sheet, cell.filledFrom.row, cell.filledFrom.column) : placeKey(cell.sheet, cell.row, cell.column));
  const start: Area = { sheet: own, ...asked };
  const listed = (found: Map<string, Found>) => asBlocks([...found.values()], sheets, filled, reading);
  return {
    precedents: listed(precedentsOf(start, filled, formulaFor)),
    dependents: listed(dependentsOf(start, filled, formulas)),
  };
}

/** A trace when the formulas did not finish: nothing can be said, either way. */
export const UNFINISHED_TRACE: EngineMessage = { precedents: { blocks: [], notEveryBlockIsListed: true }, dependents: { blocks: [], notEveryBlockIsListed: true } };

function precedentsOf(start: Area, filled: FilledCells, formulaFor: (cell: Filled) => FormulaCell | undefined): Map<string, Found> {
  const found = new Map<string, Found>();
  const walked = new Set<FormulaCell>();
  let wave: FormulaCell[] = [];
  for (const cell of filled.inside(start)) {
    const formula = formulaFor(cell);
    if (formula && !walked.has(formula)) wave.push(formula), walked.add(formula);
  }
  for (let steps = 1; wave.length > 0; steps++) {
    const nextWave: FormulaCell[] = [];
    const take = (sheet: number, row: number, column: number) => {
      if (holds(start, sheet, row, column) || found.has(placeKey(sheet, row, column))) return;
      const cell = filled.at(sheet, row, column);
      if (cell?.filledFrom) {
        // A filled cell stands for the formula that fills it.
        if (formulaFor(cell)) take(sheet, cell.filledFrom.row, cell.filledFrom.column);
        return;
      }
      const formula = cell && formulaFor(cell);
      const group = !cell ? `blank|${placeKey(sheet, row, column)}` : formula ? formula.shape : 'typed';
      found.set(placeKey(sheet, row, column), { sheet, row, column, steps, group });
      if (formula && !walked.has(formula)) nextWave.push(formula), walked.add(formula);
    };
    for (const formula of wave) {
      for (const { area, single } of formula.reads) {
        if (single && !filled.at(area.sheet, area.top, area.left)) take(area.sheet, area.top, area.left);
        else for (const cell of filled.inside(area)) take(cell.sheet, cell.row, cell.column);
      }
    }
    wave = nextWave;
  }
  return found;
}

function dependentsOf(start: Area, filled: FilledCells, formulas: Map<string, FormulaCell>): Map<string, Found> {
  const found = new Map<string, Found>();
  const walked = new Set<FormulaCell>();
  for (const cell of filled.inside(start)) {
    const formula = !cell.filledFrom && formulas.get(placeKey(cell.sheet, cell.row, cell.column));
    if (formula) walked.add(formula);
  }
  let wave: Area[] = [start];
  for (let steps = 1; wave.length > 0; steps++) {
    const nextWave: Area[] = [];
    for (const formula of formulas.values()) {
      if (walked.has(formula) || !formula.reads.some(({ area }) => wave.some((reached) => touch(area, reached)))) continue;
      walked.add(formula);
      const { sheet, row, column } = formula.home;
      found.set(placeKey(sheet, row, column), { sheet, row, column, steps, group: formula.shape });
      nextWave.push(formula.reach);
    }
    wave = nextWave;
  }
  return found;
}

/** A formula's cell, the areas it reads and its shape. */
function formulaCell(home: Filled, formula: unknown, sheets: readonly SheetView[], namedCells: ReadonlyMap<string, EngineMessage>): FormulaCell {
  const reach: Area = { sheet: home.sheet, top: home.row, bottom: home.row, left: home.column, right: home.column };
  const pieces = isObject(formula) ? formula.textBetweenReferences : undefined;
  const references = isObject(formula) ? formula.references : undefined;
  if (!Array.isArray(pieces) || !Array.isArray(references)) return { home, reads: [], shape: `formula|${placeKey(home.sheet, home.row, home.column)}`, reach };
  const texts = pieces.map((piece) => (typeof piece === 'string' ? piece : ''));
  const reads: FormulaCell['reads'] = [];
  const relative: string[] = [];
  references.forEach((written, i) => {
    if (!isObject(written)) return;
    relative.push(written.kind === 'namedRange' ? `name@${String(written.namedRangeId)}` : relativeShape(written, home, sheets));
    // A named range reads the cells it stands for.
    const reference = written.kind === 'namedRange' ? namedCells.get(String(written.namedRangeId)) : written;
    const sheet = reference ? sheets.findIndex((s) => s.sheetId === reference.sheetId) : -1;
    const view = sheets[sheet];
    if (!reference || !view) return;
    if (PLACE_FUNCTION_OPENS.test(texts[i] ?? '') && PLACE_FUNCTION_CLOSES.test(texts[i + 1] ?? '')) return;
    const area = referenceArea(reference, view);
    if (area) reads.push({ area: { sheet, ...area }, single: reference.kind === 'cell' });
  });
  return { home, reads, shape: `formula|${texts.join('\u0000')}|${relative.join('|')}`, reach };
}

/** A reference written relative to the formula's own cell, so copies of one formula read alike. */
function relativeShape(reference: EngineMessage, home: Filled, sheets: readonly SheetView[]): string {
  const view = sheets.find((s) => s.sheetId === reference.sheetId);
  const corner = (point: unknown) => {
    if (!isObject(point) || !view) return '-';
    const row = typeof point.r === 'string' ? view.rowIndex(point.r) : undefined;
    const column = typeof point.c === 'string' ? view.columnIndex(point.c) : undefined;
    const rowPart = row === undefined ? '' : point.isRowAbsolute ? `R${row}` : `r${row - home.row}`;
    const columnPart = column === undefined ? '' : point.isColumnAbsolute ? `C${column}` : `c${column - home.column}`;
    return rowPart + columnPart;
  };
  const where = reference.sheetId === sheets[home.sheet]!.sheetId ? '' : String(reference.sheetId);
  return `${String(reference.kind)}@${where}:${['cell', 'topLeft', 'bottomRight', 'left', 'right', 'top', 'bottom'].map((key) => corner(reference[key])).join(',')}`;
}

/** The cells a reference names: one cell, a range, whole columns (from a row on) or whole rows (from a column on). */
function referenceArea(reference: EngineMessage, view: SheetView): Block | null {
  const rowOf = (point: unknown) => (isObject(point) && typeof point.r === 'string' ? view.rowIndex(point.r) : undefined);
  const columnOf = (point: unknown) => (isObject(point) && typeof point.c === 'string' ? view.columnIndex(point.c) : undefined);
  const span = (a: number | undefined, b: number | undefined): [number, number] | null => (a === undefined || b === undefined ? null : [Math.min(a, b), Math.max(a, b)]);
  if (reference.kind === 'cell') {
    const rows = span(rowOf(reference.cell), rowOf(reference.cell));
    const columns = span(columnOf(reference.cell), columnOf(reference.cell));
    return rows && columns ? { top: rows[0], bottom: rows[1], left: columns[0], right: columns[1] } : null;
  }
  if (reference.kind === 'range') {
    const rows = span(rowOf(reference.topLeft), rowOf(reference.bottomRight));
    const columns = span(columnOf(reference.topLeft), columnOf(reference.bottomRight));
    return rows && columns ? { top: rows[0], bottom: rows[1], left: columns[0], right: columns[1] } : null;
  }
  if (reference.kind === 'columns') {
    const columns = span(columnOf(reference.left), columnOf(reference.right));
    const from = isObject(reference.top) ? rowOf(reference.top) : 0;
    return columns && from !== undefined ? { top: from, bottom: view.rowIds.length - 1, left: columns[0], right: columns[1] } : null;
  }
  if (reference.kind === 'rows') {
    const rows = span(rowOf(reference.top), rowOf(reference.bottom));
    const from = isObject(reference.left) ? columnOf(reference.left) : 0;
    return rows && from !== undefined ? { top: rows[0], bottom: rows[1], left: from, right: view.columnIds.length - 1 } : null;
  }
  return null;
}

/** Found cells as blocks, nearest first: same-group runs along a row, then those runs down the rows. */
function asBlocks(found: Found[], sheets: readonly SheetView[], filled: FilledCells, reading: TraceReading): EngineMessage {
  type Piece = Area & { group: string; steps: number };
  const ordered = [...found].sort((x, y) => x.sheet - y.sheet || x.row - y.row || x.column - y.column);
  const blank = (group: string) => group.startsWith('blank|');
  const runs: Piece[] = [];
  for (const cell of ordered) {
    const previous = runs.at(-1);
    const joins = previous && !blank(cell.group) && previous.group === cell.group && previous.sheet === cell.sheet && previous.top === cell.row && previous.right === cell.column - 1;
    if (joins) {
      previous.right = cell.column;
      previous.steps = Math.min(previous.steps, cell.steps);
    } else runs.push({ sheet: cell.sheet, top: cell.row, bottom: cell.row, left: cell.column, right: cell.column, group: cell.group, steps: cell.steps });
  }
  const pieces: Piece[] = [];
  const lowest = new Map<string, Piece>();
  for (const run of runs) {
    const column = `${run.sheet}|${run.left}|${run.right}|${run.group}`;
    const above = lowest.get(column);
    if (above && !blank(run.group) && above.bottom === run.top - 1) {
      above.bottom = run.top;
      above.steps = Math.min(above.steps, run.steps);
    } else {
      pieces.push(run);
      lowest.set(column, run);
    }
  }
  pieces.sort((x, y) => x.steps - y.steps || x.sheet - y.sheet || x.top - y.top || x.left - y.left);
  const blocks = pieces.slice(0, MOST_TRACE_BLOCKS).map((piece) => {
    const view = sheets[piece.sheet]!;
    const first = filled.at(piece.sheet, piece.top, piece.left);
    const range = piece.top === piece.bottom && piece.left === piece.right ? a1(piece.top, piece.left) : `${a1(piece.top, piece.left)}:${a1(piece.bottom, piece.right)}`;
    const left = labelNear(filled, piece.sheet, piece.top, piece.left, 0, -1);
    const above = labelNear(filled, piece.sheet, piece.top, piece.left, -1, 0);
    return {
      sheet: view.name,
      range,
      steps: piece.steps,
      firstCell: first ? reading.encode(view, first.cell) : null,
      ...(left === null ? {} : { textToTheLeft: left }),
      ...(above === null ? {} : { textAbove: above }),
    };
  });
  return { blocks, ...(pieces.length > MOST_TRACE_BLOCKS ? { notEveryBlockIsListed: true } : {}) };
}

/** The text a cell shows when it is text, typed or worked out; '' otherwise. */
function shownText(cell: EngineMessage): string {
  const input = isObject(cell.input) ? cell.input : {};
  if (input.kind === 'text') return typeof input.value === 'string' ? input.value.trim() : '';
  if (input.kind !== 'richText' && input.kind !== 'formula') return '';
  const result = isObject(cell.value) ? cell.value : {};
  return result.kind === 'text' && typeof result.value === 'string' ? result.value.trim() : '';
}

/** The nearest text to the left of a cell in its row, or above it in its column, cut to LABEL_LIMIT characters. */
function labelNear(filled: FilledCells, sheet: number, row: number, column: number, rowStep: number, columnStep: number): string | null {
  let r = row;
  let c = column;
  for (;;) {
    r += rowStep;
    c += columnStep;
    if (r < 0 || c < 0) return null;
    const near = filled.at(sheet, r, c);
    const text = near !== undefined && !near.filledFrom ? shownText(near.cell) : '';
    if (text !== '') return text.length <= LABEL_LIMIT ? text : `${text.slice(0, LABEL_LIMIT - 1)}…`;
  }
}
