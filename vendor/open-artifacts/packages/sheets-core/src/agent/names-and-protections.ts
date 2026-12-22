/**
 * Named ranges, default values and protections, as the agent reads and edits them. A name stands for cells in
 * formulas (=SUM(Prices)); a default value is what "Reset to default" puts back in a cell, and its limits the least and
 * most number the cell takes; a protection keeps a range, or a whole sheet but its open ranges, to its editors.
 *
 * The agent writes ranges in A1 ("B2:C9", rows "3:5", columns "A:C"); the engine keeps them by row and column ids, so
 * a protection follows its cells when rows move. Each edit here is checked against the sheet and made into one engine
 * edit; the engine refuses the rest (a name already taken, a default value outside its limits, a protection that
 * would leave out whoever sets it).
 */

import { type Block, blockA1, columnLetters } from './addresses.ts';
import { type EngineMessage, isObject } from './engine.ts';
import { AgentError } from './errors.ts';
import { type CellsOrLines, checkKeys, pickSheet, type SheetProtection, type SheetView, type WorkbookContents } from './workbook.ts';

/** The most open ranges one protection lists. */
const MOST_OPEN_RANGES = 1000;
const WHOLE_ROWS = /^[1-9][0-9]*(?::[1-9][0-9]*)?$/;
const WHOLE_COLUMNS = /^[A-Z]{1,3}(?::[A-Z]{1,3})?$/;

// ---------- ranges ----------

/** Cells ("B2:C9", "B2"), whole rows ("3:5", "3") or whole columns ("A:C", "A") of a sheet, by their ids. */
export function cellsOrLinesOf(view: SheetView, text: unknown, key: string): CellsOrLines {
  if (typeof text === 'string' && WHOLE_ROWS.test(text)) {
    const [first, last] = view.rows(text, key);
    return { kind: 'wholeRows', first: view.rowIds[first]!, last: view.rowIds[last]! };
  }
  if (typeof text === 'string' && WHOLE_COLUMNS.test(text)) {
    const [first, last] = view.columns(text, key);
    return { kind: 'wholeColumns', first: view.columnIds[first]!, last: view.columnIds[last]! };
  }
  const block = view.range(text, key);
  return {
    kind: 'cells',
    topLeft: { r: view.rowIds[block.top]!, c: view.columnIds[block.left]! },
    bottomRight: { r: view.rowIds[block.bottom]!, c: view.columnIds[block.right]! },
  };
}

/** The A1 text of cells or lines; null once a row or column at either end is deleted. */
export function cellsOrLinesText(view: SheetView, range: CellsOrLines): string | null {
  if (range.kind === 'cells') {
    const top = view.rowIndex(range.topLeft.r);
    const left = view.columnIndex(range.topLeft.c);
    const bottom = view.rowIndex(range.bottomRight.r);
    const right = view.columnIndex(range.bottomRight.c);
    if (top === undefined || left === undefined || bottom === undefined || right === undefined) return null;
    return blockA1({ top, left, bottom, right });
  }
  const rows = range.kind === 'wholeRows';
  const first = rows ? view.rowIndex(range.first) : view.columnIndex(range.first);
  const last = rows ? view.rowIndex(range.last) : view.columnIndex(range.last);
  if (first === undefined || last === undefined) return null;
  const name = rows ? (i: number) => String(i + 1) : columnLetters;
  return `${name(first)}:${name(last)}`;
}

// ---------- reads ----------

/**
 * A protection as readSheets lists it, in setProtection's words: `range`, its A1 text (null for the whole sheet, with
 * the `openRanges` anyone may still edit), and `editors`, the person ids who may edit there.
 */
export function protectionListing(view: SheetView, protectionId: string, protection: SheetProtection): EngineMessage {
  const { protects, editors } = protection;
  if (protects.kind === 'range') return { protectionId, range: cellsOrLinesText(view, protects.range), editors };
  const openRanges = protects.openRanges.flatMap((range) => {
    const text = cellsOrLinesText(view, range);
    return text === null ? [] : [text];
  });
  return { protectionId, range: null, ...(openRanges.length > 0 ? { openRanges } : {}), editors };
}

/**
 * The named ranges by name and the range each names now, as a formula writes it ("Q1!B2:B9", null once its cells are
 * gone), as the session reads them. A workbook with none is not asked.
 */
export function namedRangesListing(workbook: WorkbookContents, answer: (request: EngineMessage) => EngineMessage): { name: string; range: string | null }[] {
  if (!workbook.namedRanges?.length) return [];
  const read = answer({ kind: 'readNamedRanges' });
  const listed: unknown[] = Array.isArray(read.namedRanges) ? read.namedRanges : [];
  const out: { name: string; range: string | null }[] = [];
  for (const entry of listed) {
    if (!isObject(entry) || !isObject(entry.namedRange) || typeof entry.namedRange.name !== 'string') continue;
    // The engine reads a name whose cells are gone as `#REF!` with no live cells: that is no address.
    const isGone = entry.liveCells === null || entry.address === '#REF!';
    out.push({ name: entry.namedRange.name, range: typeof entry.address === 'string' && !isGone ? entry.address : null });
  }
  return out;
}

/**
 * readSheets' answer with what this module keeps added: each sheet's `isHidden` and `protections` (`listed` holds the
 * sheets in the order of `views`), and the workbook's `namedRanges` after its sheets, each only when there is any.
 */
export function withHiddenProtectedAndNamed(
  listed: EngineMessage,
  views: readonly SheetView[],
  workbook: WorkbookContents,
  answer: (request: EngineMessage) => EngineMessage,
): EngineMessage {
  const entries: unknown[] = Array.isArray(listed.sheets) ? listed.sheets : [];
  const sheets = entries.map((entry, i) => {
    const view = views[i];
    if (!isObject(entry) || view === undefined) return entry;
    const { isHidden, protections = [] } = view.contents;
    return {
      ...entry,
      ...(isHidden ? { isHidden: true } : {}),
      ...(protections.length > 0 ? { protections: protections.map((kept) => protectionListing(view, kept.protectionId, kept.protection)) } : {}),
    };
  });
  const namedRanges = namedRangesListing(workbook, answer);
  const { revision, sheets: _replaced, ...rest } = listed;
  return { revision, sheets, ...(namedRanges.length > 0 ? { namedRanges } : {}), ...rest };
}

/** How many cells of a sheet hold something other than their default (what resetToDefaults would put back). */
export function cellsChangedFromDefaults(view: SheetView, answer: (request: EngineMessage) => EngineMessage): number {
  const read = answer({ kind: 'readCellsChangedFromTheirDefaults', sheetId: view.sheetId });
  return Array.isArray(read.cells) ? read.cells.length : 0;
}

// ---------- edits ----------

/** The id of the range named `name`, capitals and the spaces around it aside; namedRangeIsGone when none is. */
export function namedRangeIdOf(workbook: WorkbookContents, name: unknown): string {
  const found = typeof name === 'string' ? namedRangeIdIfAny(workbook, name) : null;
  if (found !== null) return found;
  const names = (workbook.namedRanges ?? []).map((entry) => entry.namedRange.name);
  throw new AgentError('namedRangeIsGone', `No range has the name ${JSON.stringify(name)}${names.length ? `; the workbook names ${names.join(', ')}` : ''}.`);
}

function namedRangeIdIfAny(workbook: WorkbookContents, name: string): string | null {
  const wanted = name.trim().toLowerCase();
  return (workbook.namedRanges ?? []).find((entry) => entry.namedRange.name.toLowerCase() === wanted)?.namedRangeId ?? null;
}

/**
 * The cells a name stands for, written as a formula refers to them, sheet first: "Q1!B2:B9", "'Q1 plan'!B:B". The
 * engine reads the whole text; the sheet and its cells are checked here.
 */
export function namedRangeTarget(sheets: readonly SheetView[], range: unknown): { view: SheetView; address: string } {
  const help = 'range is the cells the name stands for as a formula writes them, with their sheet: "Q1!B2:B9", "\'Q1 plan\'!B:B".';
  if (typeof range !== 'string') throw new AgentError('rangeNotReadable', help);
  const bang = range.lastIndexOf('!');
  if (bang < 1) throw new AgentError('rangeNotReadable', help);
  const quoted = range.slice(0, bang);
  const sheetName = /^'.*'$/.test(quoted) ? quoted.slice(1, -1).replaceAll("''", "'") : quoted;
  const view = pickSheet([...sheets], sheetName, 'range');
  cellsOrLinesOf(view, range.slice(bang + 1).replaceAll('$', ''), 'range');
  return { view, address: range };
}

/** setNamedRange {name, range, inPlaceOf?}: gives the cells a name, or a name already there other cells; inPlaceOf renames a name. */
export function setNamedRangeEdit(edit: EngineMessage, sheets: readonly SheetView[], workbook: WorkbookContents): EngineMessage {
  checkKeys(edit, ['name', 'range'], ['inPlaceOf']);
  const { name } = edit;
  if (typeof name !== 'string' || name.trim() === '') throw new AgentError('nameOfNamedRangeNotAllowed', 'name is what the cells are called in formulas, such as "Sales".');
  const { view, address } = namedRangeTarget(sheets, edit.range);
  const replaced = edit.inPlaceOf === undefined ? namedRangeIdIfAny(workbook, name) : namedRangeIdOf(workbook, edit.inPlaceOf);
  return { kind: 'saveNamedRange', namedRangeId: replaced, name: name.trim(), sheetId: view.sheetId, address };
}

/** deleteNamedRange {name}. */
export function deleteNamedRangeEdit(edit: EngineMessage, workbook: WorkbookContents): EngineMessage {
  checkKeys(edit, ['name']);
  return { kind: 'removeNamedRange', namedRangeId: namedRangeIdOf(workbook, edit.name) };
}

/**
 * A limit as the engine reads it, typed in the range's first cell: a number as the cell holds it (in a percent cell
 * 0.08 is typed 8%), a date or a time as written, "" for none.
 */
export function limitText(given: unknown, key: string, kind: string | null): string {
  const help = `${key} is a number as the cell holds it (8% is 0.08), {"date": "2026-03-15"}, {"time": "09:00"}, or null for no limit.`;
  if (given === null) return '';
  if (typeof given === 'number') {
    if (!Number.isFinite(given)) throw new AgentError('unreadableEdit', help);
    return kind === 'percent' ? `${Number((given * 100).toPrecision(15))}%` : String(given);
  }
  if (isObject(given)) {
    const keys = Object.keys(given).join();
    if (keys === 'date' && typeof given.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(given.date)) return given.date;
    if (keys === 'time' && typeof given.time === 'string' && /^\d{1,2}:\d{2}(:\d{2})?$/.test(given.time)) return given.time;
    if (keys === 'dateTime' && typeof given.dateTime === 'string' && /^\d{4}-\d{2}-\d{2}T\d{1,2}:\d{2}(:\d{2})?$/.test(given.dateTime)) return given.dateTime.replace('T', ' ');
  }
  throw new AgentError('unreadableEdit', help);
}

function existingProtection(view: SheetView, protectionId: unknown): string {
  const kept = view.contents.protections ?? [];
  if (typeof protectionId === 'string' && kept.some((entry) => entry.protectionId === protectionId)) return protectionId;
  throw new AgentError('protectionIsGone', `Sheet "${view.name}" has no protection ${JSON.stringify(protectionId)}; readSheets lists its protections.`);
}

/**
 * setProtection {sheet, protection, protectionId?}: `protection` is {range} for one range, or {range: null,
 * openRanges?} for the whole sheet but those; only its `editors` (person ids) may edit there, whoever sets it when none
 * are named. With protectionId it says that protection anew, or (`protection: null`) takes it away.
 */
export function setProtectionEdit(edit: EngineMessage, view: SheetView, person: string | undefined): EngineMessage {
  checkKeys(edit, ['sheet', 'protection'], ['protectionId']);
  const protectionId = edit.protectionId === undefined ? null : existingProtection(view, edit.protectionId);
  const given = edit.protection;
  if (given === null) {
    if (protectionId === null) throw new AgentError('unreadableEdit', '"protection": null takes away the protection protectionId names; readSheets lists them.');
    return { kind: 'removeProtection', sheetId: view.sheetId, protectionId };
  }
  if (!isObject(given)) throw new AgentError('unreadableEdit', 'protection is {"range": "B2:D9"}, {"range": null, "openRanges": ["B2:C9"]} for the whole sheet but those, or null to take one away.');
  checkKeys({ ...given, kind: 'protection' }, ['range'], ['openRanges', 'editors']);
  const { range, openRanges } = given;
  if (range !== null && openRanges !== undefined) throw new AgentError('unreadableEdit', 'openRanges goes with "range": null, a protection of the whole sheet but those ranges.');
  if (openRanges !== undefined && (!Array.isArray(openRanges) || openRanges.length > MOST_OPEN_RANGES)) throw new AgentError('unreadableEdit', `openRanges lists the ranges anyone may still edit, at most ${MOST_OPEN_RANGES}: ["B2:C9", "5:6"].`);
  const editors = given.editors ?? (person === undefined ? [] : [person]);
  if (!Array.isArray(editors) || editors.some((editor) => typeof editor !== 'string')) throw new AgentError('unreadableEdit', 'editors lists person ids, as readSheets gives them.');
  const protects =
    range === null
      ? { kind: 'sheet', openRanges: (Array.isArray(openRanges) ? openRanges : []).map((each) => cellsOrLinesOf(view, each, 'each of openRanges')) }
      : { kind: 'range', range: cellsOrLinesOf(view, range, 'range') };
  return { kind: 'saveProtection', sheetId: view.sheetId, protectionId, protection: { protects, editors } };
}

/** What an edit of this module needs of the applyEdits it is in. */
export interface KeptEditContext {
  sheet: () => SheetView;
  sheets: () => SheetView[];
  workbook: () => WorkbookContents;
  person: string | undefined;
  /** An edit's `ranges`, as blocks of the sheet. */
  ranges: (view: SheetView, given: unknown) => Block[];
  /** The kind of number format a cell shows (date, percent…), or null. */
  kindAt: (view: SheetView, row: number, column: number) => string | null;
}

const KEPT_EDITS: Readonly<Record<string, (edit: EngineMessage, context: KeptEditContext) => EngineMessage[]>> = {
  setNamedRange: (edit, { sheets, workbook }) => [setNamedRangeEdit(edit, sheets(), workbook())],
  deleteNamedRange: (edit, { workbook }) => [deleteNamedRangeEdit(edit, workbook())],
  saveAsDefaults: (edit, { sheet, ranges }) => {
    checkKeys(edit, ['sheet', 'ranges']);
    const view = sheet();
    return ranges(view, edit.ranges).map((block) => ({ kind: 'setDefaultValuesAndLimits', cells: view.engineBlock(block), defaultValue: { kind: 'whatEachCellHolds' } }));
  },
  removeDefaults: (edit, { sheet, ranges }) => {
    checkKeys(edit, ['sheet', 'ranges']);
    const view = sheet();
    return ranges(view, edit.ranges).map((block) => ({ kind: 'setDefaultValuesAndLimits', cells: view.engineBlock(block), defaultValue: { kind: 'none' } }));
  },
  resetToDefaults: (edit, { sheet, ranges }) => {
    checkKeys(edit, ['sheet', 'ranges']);
    const view = sheet();
    return ranges(view, edit.ranges).map((block) => ({ kind: 'resetCellsToDefaultValues', cells: view.engineBlock(block) }));
  },
  setLimits: (edit, { sheet, ranges, kindAt }) => {
    checkKeys(edit, ['sheet', 'ranges', 'minimum', 'maximum']);
    const view = sheet();
    return ranges(view, edit.ranges).map((block) => {
      const kind = kindAt(view, block.top, block.left);
      const limits = { typedIn: { r: view.rowIds[block.top], c: view.columnIds[block.left] }, minimum: limitText(edit.minimum, 'minimum', kind), maximum: limitText(edit.maximum, 'maximum', kind) };
      return { kind: 'setDefaultValuesAndLimits', cells: view.engineBlock(block), limits };
    });
  },
  setProtection: (edit, { sheet, person }) => [setProtectionEdit(edit, sheet(), person)],
};

export const KEPT_EDIT_KINDS = Object.keys(KEPT_EDITS);

/** The engine edits for one of the agent's named range, default or protection edits; null for any other kind. */
export function namesAndProtectionsEdit(edit: EngineMessage, context: KeptEditContext): EngineMessage[] | null {
  const make = typeof edit.kind === 'string' && Object.hasOwn(KEPT_EDITS, edit.kind) ? KEPT_EDITS[edit.kind] : undefined;
  return make ? make(edit, context) : null;
}
