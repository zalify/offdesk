import type {
  CellContents,
  CellReadByAnInput,
  IdRun,
  InputOfAWidget,
  InteractiveValue,
  MadeBy,
  Reference,
  SheetId,
  ViewElement,
} from '@openartifactsai/sheets-core';
import type { CellId, InputRow, SheetSummary, ViewWithInputs, WorkbookReads } from '../model/workbook.ts';
import type { CellArea, CellPosition, CellSelection, RangeWalked } from '../selection/model.ts';
import type { PageState, SavedPlace } from './initial-state.ts';
import type { ChangeInInteractiveResetChosen, InteractiveWrote, PageEvent, PlaceAreaChanged, UndoOrRedoAnswered } from './event-reducer.ts';
import type { OfSitting } from '../store/workbook-sync.ts';
import type { PageTransition } from './transitions.ts';
import type { ChartOfView } from '../charts/placed-views.ts';
import { findSheetById } from '../grid/layout.ts';
import { cachedChartOfView } from '../charts/placed-views.ts';
import { withNoEffects } from './transitions.ts';
import { writeScenarioCells, sharedRowsOfInteractive } from '../words/table-holds.ts';
import { queueEdit, IF_QUEUED_DEFAULTS } from '../model/edit-effects.ts';
import { leadingRunCount, collapsedIndexRuns } from '../grid/line-runs.ts';
import { selectionAtCell, isSameCell, selectionAreaAndKind } from '../selection/model.ts';
import { readsAsStored, numberFormatOfCell } from '../model/workbook.ts';
import { columnLetters } from '../model/a1-references.ts';
import { formulaSpilledOverCell } from '../grid/entry-hints.ts';
import { editTextOfCell } from '../editor/start-entry.ts';
import { referencedSheetsOfChart, chartRangesUsedByCode, chartInputRangeRows } from '../charts/chart-inputs.ts';
import { placedTablesOfSheet, type PlacedTable } from '../tables/finding.ts';
import { YEAR_NUMBER_PATTERN } from '../formulas/from-words/aggregates.ts';
import { chartCodeWithPlaces } from '../selection/move-table-columns.ts';
import { interactiveInputsOfSheet } from '../formulas/fix/answer-checks.ts';
/** Where the page stands on a sheet: the selection and how far the grid is scrolled. */
export interface Place {
  sheetId: SheetId;
  activeCell: CellId;
  selectionCorner: CellId;
  rangeWalked?: RangeWalked | null;
  scrollLeft: number;
  scrollTop: number;
}
/** A place with the whole selection told, as a sheet opens on it. */
export type PlaceAtCell = Place & CellSelection;
/** A place kept as it was left, without the fingerprint of the lines its selection took. */
export type PlaceRestored = Place | Omit<SavedPlace, 'lines'>;
/** How many formulas of other sheets read a sheet, and the names of those sheets. */
export interface FormulasReadingSheet {
  count: number;
  sheetNames: [string, ...string[]];
}
/** How many formulas of the other sheets read what `readsIt` accepts, and the names of those sheets. */
export function formulasReadingFromOtherSheets(
  workbook: WorkbookReads,
  readsIt: (reference: Reference) => boolean,
  sheetIdLeftOut: SheetId | null,
): FormulasReadingSheet | null {
  let formulaCount: number = 0;
  let sheetNames: string[] = [];
  for (let { sheetId: otherSheetId, name: otherSheetName } of workbook.listSheets()) {
    if (otherSheetId === sheetIdLeftOut) continue;
    let countBefore = formulaCount;
    for (let row of workbook.cellsHeldByRow(otherSheetId).values())
      for (let columnId of row.columnsWithAFormula()) {
        let input = row.get(columnId)?.input;
        if (input?.kind === 'formula' && input.formula.references.some(readsIt)) formulaCount += 1;
      }
    if (formulaCount > countBefore) sheetNames.push(otherSheetName);
  }
  let [firstName, ...otherNames] = sheetNames;
  return firstName === undefined
    ? null
    : {
        count: formulaCount,
        sheetNames: [firstName, ...otherNames],
      };
}
/** Formulas of other sheets reading a sheet, directly or through a named range on it. */
export function formulasReadingSheet(workbook: WorkbookReads, sheetId: SheetId): FormulasReadingSheet | null {
  let namedRangeIds = new Set(
    workbook
      .namedRanges()
      .filter(({ liveCells }) => liveCells?.sheetId === sheetId)
      .map(({ namedRangeId }) => namedRangeId),
  );
  return formulasReadingFromOtherSheets(
    workbook,
    (reference) =>
      reference.kind === 'namedRange'
        ? namedRangeIds.has(reference.namedRangeId)
        : reference.sheetId === sheetId &&
          (reference.kind !== 'cell' ||
            (workbook.rowIndexOf(sheetId, reference.cell.r) !== null && workbook.columnIndexOf(sheetId, reference.cell.c) !== null)),
    sheetId,
  );
}
export const formulasReadingNamedRange = (workbook: WorkbookReads, namedRangeId: string): FormulasReadingSheet | null =>
  formulasReadingFromOtherSheets(workbook, (reference) => reference.kind === 'namedRange' && reference.namedRangeId === namedRangeId, null);

export let MAX_SCENARIO_COLUMNS = 12;

export let isBlankValue = (value: ControlValue | undefined): boolean => value === null || value === '';

export let wordsOfName = (name: string): string[] =>
  name
    .replaceAll(/\([^()]*\)|\//gu, '')
    .replaceAll(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '');

export let areWordsAlike = (one: string, other: string): boolean =>
  one === other || (Math.min(one.length, other.length) >= 4 && (one.startsWith(other) || other.startsWith(one)));

export let doAllWordsMatch = (words: string[], others: string[]): boolean => words.every((word) => others.some((other) => areWordsAlike(word, other)));

export let SCENARIO_WORDS = new Set(['scenario', 'scenarios', 'case']);

export let SCENARIO_PICKER_WORDS = new Set([
  ...SCENARIO_WORDS,
  'active',
  'selected',
  'current',
  'chosen',
  'live',
  'number',
  'no',
  'id',
  'index',
  'name',
  'select',
  'selector',
  'picker',
  'choice',
  'toggle',
  'switch',
]);

export let SCENARIO_NAME_WORDS = new Set([
  ...SCENARIO_WORDS,
  'base',
  'baseline',
  'bull',
  'bear',
  'best',
  'worst',
  'low',
  'mid',
  'medium',
  'high',
  'upside',
  'downside',
  'conservative',
  'moderate',
  'aggressive',
  'optimistic',
  'pessimistic',
  'realistic',
  'expected',
  'likely',
  'stress',
  'stretch',
]);

export let isScenarioPicker = ({ names, namesPreset }: Pick<ScenarioControl, 'names' | 'namesPreset'>): boolean =>
  namesPreset ||
  names.map(wordsOfName).some((words) => words.some((word) => SCENARIO_WORDS.has(word)) && words.every((word) => SCENARIO_PICKER_WORDS.has(word)));

export let DEFAULT_SCENARIO: Scenario = {
  key: 'defaults',
  name: '',
  isPreset: !1,
  sets: new Map(),
};

export let scenarioValueOf = (scenario: Scenario, index: number, { usual }: Pick<ScenarioControl, 'usual'>): ControlValue | undefined =>
  scenario.sets.get(index)?.value ?? usual;

export let isControlScenarioDriven = (control: ScenarioControl, scenarios: Scenario[]): boolean =>
  isScenarioPicker(control) || scenarios.some(({ name, isPreset }) => !isPreset && (name === control.usual || name === control.now));

export let controlsChangedByScenario = (scenario: Scenario, controls: ScenarioControl[], scenarios: Scenario[]): number[] =>
  controls.flatMap((control, index) => {
    let value = scenarioValueOf(scenario, index, control);
    return value === void 0 || areSameControlValues(value, control.now) || control.isFixed || isControlScenarioDriven(control, scenarios) ? [] : [index];
  });

export let MAX_SCENARIO_ROWS = 200;

export let LABEL_SEARCH_REACH = {
  left: 8,
  up: 2,
};

export let FIXED_INPUT_KINDS = new Set<string>(['number', 'text', 'boolean', 'dropdownOption']);

export let PRESETS_NAME = 'presets';

export let PRESET_NAME = 'preset';

export let BLANK_SCENARIO_CELL: Pick<CellReadByAnInput, 'value' | 'text'> = {
  value: null,
  text: '',
};

export let UNIT_LABEL_PATTERN =
  /^(?:\P{L}+|[A-Z]{3} ?[kmb]?|.{0,6}[/%$€£¥].{0,6}|x|units?|days?|months?|years?|hours?|bps|pts)$/u;

export let CODE_NAME_PATTERN = /^[a-z]\w*$/;

export let CODE_NAME_CHARS_PATTERN = /[_A-Z]/;

export let CODE_LIKE_LABEL_PATTERN = /^[A-Z\p{P}]*\d[A-Z\d\p{P}]*$/u;

export let isPlaceInArea = (area: AreaOnSheet, { sheetId, rowIndex, columnIndex }: PlaceOfCell): boolean =>
  sheetId === area.sheetId &&
  rowIndex >= area.topRowIndex &&
  rowIndex < area.topRowIndex + area.rowCount &&
  columnIndex >= area.leftColumnIndex &&
  columnIndex < area.leftColumnIndex + area.columnCount;

export let keyOfPlace = ({ sheetId, rowIndex, columnIndex }: PlaceOfCell): string => `${sheetId} ${rowIndex} ${columnIndex}`;

export let NO_SCENARIOS: ScenariosOfView = {
  controls: [],
  scenarios: [],
};

export let SCENARIOS_CACHE = new WeakMap<WorkbookReads, Map<string, ScenariosOfView>>();

export let typedCellValueOf = (value: ControlValue): InteractiveValue | null =>
  value === null
    ? null
    : typeof value === 'number'
      ? {
          kind: 'number',
          value,
        }
      : typeof value === 'boolean'
        ? {
            kind: 'boolean',
            value,
          }
        : {
            kind: 'text',
            value,
          };

export let SCENARIO_COUNTS_CACHE = new WeakMap<ScenariosOfView, { by: string; counted: CountedScenarios }>();
/** The bar over an interactive sheet: its view, the sheet's name, its code, and what it may reset, save as defaults or undo. */
export interface InteractiveSheet {
  viewId: string;
  name: string;
  code: ChartOfView;
  countOfCellsToReset: number;
  hasDefaultsToSave: boolean;
  hasChangesToUndo: boolean;
  /** Among the changes to undo, one no scenario lists. */
  hasUnlistedChangeToUndo: boolean;
}
/** What was done last to an interactive as a whole. */
export type InteractiveDone =
  | { what: 'interactiveDefaultsSaved' | 'interactiveChangesUndone' }
  | {
      what: 'changeInInteractiveReset';
      /** The label of the control whose change was reset. */
      label: string;
    };
/** A cell by its sheet and its row and column indexes. */
export type PlaceOfCell = CellPosition & { sheetId: SheetId };
/** Cells of one sheet, by the indexes of their top left one and how many rows and columns they take. */
export type AreaOnSheet = CellArea & { sheetId: SheetId };
/** A value a control of an interactive holds. */
export type ControlValue = CellReadByAnInput['value'];
/** An element of a view that writes to its inputs. */
type InteractiveElement = Extract<ViewElement, { kind: 'interactive' }>;
/** A cell an interactive writes, as a control its scenarios set: where it is, its value now and by default, its bounds, and the names it goes by. */
export interface ScenarioControl {
  at: PlaceOfCell;
  place: Omit<PlaceInInteractive, 'viewId'>;
  text: string;
  now: ControlValue;
  /** The value a reset gives the cell, when it has one. */
  usual: ControlValue | undefined;
  /** The cell holds something other than a number, a text, a checkbox or a dropdown option. */
  isFixed: boolean;
  least: number | undefined;
  most: number | undefined;
  label: string;
  names: string[];
  /** The control picks among the presets the interactive lists. */
  namesPreset: boolean;
}
/** Where the value of a cell in a line of scenarios comes from: typed, worked out from typed cells only, or following other cells. */
export type SourceOfScenarioCell = 'typed' | 'workedOut' | 'follows';
/** A cell in a line of scenarios. */
export interface ScenarioCell {
  value: ControlValue;
  text: string;
  source: SourceOfScenarioCell;
}
/** A table of scenarios read from an interactive's inputs: the names it goes by, its headings, and a named line for each scenario. */
export interface ScenarioTable {
  names: string[];
  arePresets: boolean;
  headings: string[];
  lines: { name: string; cells: ScenarioCell[] }[];
}
/** An input of an interactive that may hold scenarios: its name, its cells, and the rows read of it. */
interface InputOfScenarios {
  name: string;
  area: AreaOnSheet;
  rows: InputRow[];
}
/** A scenario: its name and the cells it sets, by the index of the control. */
export interface Scenario {
  key: string;
  name: string;
  isPreset: boolean;
  sets: Map<number, ScenarioCell>;
}
/** The controls of an interactive and the scenarios read for them. */
export interface ScenariosOfView {
  controls: ScenarioControl[];
  scenarios: Scenario[];
}
/** A control matched with a column of a table of scenarios. */
export interface ControlAtPlace {
  control: number;
  place: number;
}
/** A control matched with a column by their names; `by` scores how well the names match. */
export interface ControlPlacedByName extends ControlAtPlace {
  by: number;
}
/** A scenario, the controls it would change, and how many of the cells it sets those are. */
interface ScenarioCount {
  scenario: Scenario;
  changed: number[];
  off: number;
  of: number;
}
/** The scenario the controls stand at, or the nearest, with the controls it would change. */
export interface CountedScenarios {
  scenario: Scenario;
  changed: number[];
  isOn: boolean;
}
/** The scenario last held in an interactive: its key, the one it is weighed against, and the values of the controls then. */
export interface ScenarioHeld {
  key: string;
  rival: string | null;
  held: ControlValue[];
}
/** How a press in an interactive changes its scenarios: switches between them, or changes a control one of them lists, or one none lists. */
export type PressOnScenarios = 'switch' | 'listed' | 'unlisted';
/** What made an edit of an interactive: the person's sitting at it, and their press in it. */
export type { MadeBy } from '@openartifactsai/sheets-core';
/** The presses in one interactive sheet close together, undone together. */
export interface SittingInInteractive {
  viewId: string;
  id: string;
  press: number;
  editsAsked: number;
  pressesToUndo: number[];
  pressesToRedo: number[];
  /** The sitting switched between scenarios: undo inside it is not offered. */
  isSwitch: boolean;
  /** A press of the sitting changed a control no scenario lists. */
  hasUnlistedChange: boolean;
  /** The sitting before this one, while it has presses left to undo. */
  earlier: SittingInInteractive | null;
  /** The interactive's own number of the press last asked, or null when the page pressed (a reset). */
  pressInFrame: number | null;
  lastAskedAtMs: number;
}
/** When a press of an interactive came, and the id its sitting takes should it start one. */
export interface SittingTiming {
  atMs: number;
  idIfSittingStarts: string;
}
/** The cell under the place last written from an interactive sheet, to be said once more; `nth` tells each saying apart. */
export interface CellBehindToSay {
  place: PlaceInInteractive;
  address: string;
  text: string;
  nth: number;
}
/** The place last written from an interactive sheet: its input and the row and column in it. */
export interface PlaceInInteractive {
  viewId: string;
  input: string;
  row: number;
  column: number;
}
/** The cell under the place last written from an interactive sheet, and what it holds. */
export interface CellOfInteractivePlace {
  sheetId: SheetId;
  sheetName: string;
  address: string;
  text: string;
}
/** The index `offset` lines into a span of two ends; null past its end. */
export function indexInSpan(offset: number, [one, other]: (number | null)[]): number | null {
  if (typeof one !== 'number' || typeof other !== 'number') return null;
  return offset > Math.abs(one - other) ? null : Math.min(one, other) + offset;
}
/** The cell under the place last written from the interactive sheet, and what it holds. */
export function cellOfInteractivePlace(
  { sheetId, placeInInteractive: place }: Pick<PageState, 'sheetId' | 'placeInInteractive'>,
  workbook: WorkbookReads,
): CellOfInteractivePlace | null {
  if (place === null || place.viewId !== interactiveOfSheet(workbook, sheetId)) return null;
  let stored = readsAsStored(workbook);
  let range = stored
    .viewAsItStands(place.viewId)
    ?.view.elements.flatMap((element): InputOfAWidget[] => element.inputs)
    ?.find(({ name }) => name === place.input)?.range;
  if (range === undefined) return null;
  let { sheetId: inputSheetId, topLeft, bottomRight } = range;
  let corners = [topLeft, bottomRight];
  let rowIndex = indexInSpan(
    place.row,
    corners.map(({ r: rowId }) => stored.rowIndexOf(inputSheetId, rowId)),
  );
  let columnIndex = indexInSpan(
    place.column,
    corners.map(({ c: columnId }) => stored.columnIndexOf(inputSheetId, columnId)),
  );
  if (rowIndex === null || columnIndex === null) return null;
  let cellId = stored.cellIdAt(inputSheetId, rowIndex, columnIndex);
  let sheetName = findSheetById(stored, inputSheetId)?.name;
  if (cellId === null || sheetName === undefined) return null;
  return {
    sheetId: inputSheetId,
    sheetName,
    address: `${columnLetters(columnIndex)}${rowIndex + 1}`,
    text: formulaSpilledOverCell(stored, cellId) ?? editTextOfCell(stored, cellId),
  };
}
export function isAreaReadByInteractive(state: PageState, workbook: WorkbookReads, { sheetId, area }: Partial<PlaceAreaChanged> = {}): boolean {
  let viewId = interactiveOfSheet(workbook, state.sheetId);
  if (viewId === null || area === null) return false;
  return (workbook.viewAsItStands(viewId)?.view.elements.flatMap((element): InputOfAWidget[] => element.inputs) ?? []).some(
    ({ range: { sheetId: inputSheetId, topLeft, bottomRight } }) => {
      let corners = [topLeft, bottomRight];
      // A place with no sheet reads no input, so `sheetId` and `area` are there past the first test.
      return (
        inputSheetId === sheetId &&
        spanReachesIndexes(
          area!.topRowIndex,
          area!.rowCount,
          corners.map(({ r: rowId }) => workbook.rowIndexOf(sheetId!, rowId)),
        ) &&
        spanReachesIndexes(
          area!.leftColumnIndex,
          area!.columnCount,
          corners.map(({ c: columnId }) => workbook.columnIndexOf(sheetId!, columnId)),
        )
      );
    },
  );
}
/** A sitting: the presses in one interactive sheet close together, undone together. */
export function sittingAfterPress(
  { sittingInInteractive: sitting }: Pick<PageState, 'sittingInInteractive'>,
  viewId: string,
  pressInFrame: number | null,
  { atMs, idIfSittingStarts }: SittingTiming,
  pressOnScenarios: PressOnScenarios,
): SittingInInteractive {
  let asked = {
    pressInFrame,
    lastAskedAtMs: atMs,
  };
  const isSittingOn = sitting?.viewId === viewId && atMs - sitting.lastAskedAtMs < SITTING_LASTS_MS && sitting.editsAsked < MOST_EDITS_IN_A_SITTING;
  let [isSwitch, isUnlisted] = [pressOnScenarios === 'switch', pressOnScenarios === 'unlisted'];
  let started: Omit<SittingInInteractive, 'editsAsked' | 'earlier'> = {
    viewId,
    id: idIfSittingStarts,
    press: 0,
    pressesToUndo: [],
    pressesToRedo: [],
    isSwitch,
    hasUnlistedChange: isUnlisted,
    ...asked,
  };
  if (!isSittingOn)
    return {
      ...started,
      editsAsked: 1,
      earlier: null,
    };
  let editsAsked = sitting.editsAsked + 1;
  let isSamePress = pressInFrame !== null && pressInFrame === sitting.pressInFrame;
  if (!isSamePress && (isSwitch || sitting.isSwitch))
    return {
      ...started,
      editsAsked,
      earlier: {
        ...sitting,
        pressesToRedo: [],
      },
    };
  let pressNow = isSamePress ? sitting.press : sitting.press + 1;
  let hasUnlistedChange = sitting.hasUnlistedChange || isUnlisted;
  return {
    ...sitting,
    ...asked,
    press: pressNow,
    editsAsked,
    hasUnlistedChange,
  };
}
/** The interactive sheet wrote cells: the edit carries the sitting and press it belongs to. */
export function writeFromInteractivePress(state: PageState, workbook: WorkbookReads, event: InteractiveWrote): PageTransition {
  let { viewId, cells, press } = event;
  if (!workbook.listSheets().some(({ interactive }) => interactive === viewId)) return withNoEffects(state);
  let sitting = sittingAfterPress(state, viewId, press, event, writeScenarioCells(state, workbook, viewId, cells));
  let [firstCell] = cells;
  let placeInInteractive: PlaceInInteractive | null =
    firstCell === undefined
      ? state.placeInInteractive
      : {
          viewId,
          input: firstCell.input,
          row: firstCell.row,
          column: firstCell.column,
        };
  return queueEdit(
    {
      ...state,
      placeInInteractive,
      sittingInInteractive: sitting,
    },
    {
      kind: 'writeFromInteractive',
      viewId,
      cells: [...cells],
      madeBy: madeByOfSitting(sitting),
    },
    {
      ...IF_QUEUED_DEFAULTS,
      select: null,
      done: null,
    },
  );
}
export function saveDefaultsOfInteractive(state: PageState, workbook: WorkbookReads): PageTransition {
  let viewId = interactiveOfSheet(workbook, state.sheetId);
  if (viewId === null) return withNoEffects(state);
  return queueEdit(
    state,
    {
      kind: 'saveDefaultsOfInteractive',
      viewId,
    },
    {
      ...IF_QUEUED_DEFAULTS,
      select: null,
      done: {
        what: 'interactiveDefaultsSaved',
      },
      undoOffer: {
        kind: 'interactiveDefaultsSaved',
        isSaved: false,
      },
    },
  );
}
/** What may be undone or redone inside a sitting; 'undoOfAll' takes back every press of it. */
export type ReversalInInteractive = 'undoOfAPress' | 'undoOfAll' | 'redo';
/** Undo or redo inside the sitting; "undoOfAll" takes back every press of it. */
export function undoInInteractive(state: PageState, workbook: WorkbookReads, reversal: ReversalInInteractive): PageTransition {
  let direction: 'undo' | 'redo' = reversal === 'redo' ? 'redo' : 'undo';
  let sitting = sittingInShownInteractive(state, workbook);
  if (sitting === null)
    return withNoEffects({
      ...state,
      lastDone: {
        what: direction === 'undo' ? 'nothingToUndo' : 'nothingToRedo',
      },
    });
  let { id: sittingId } = direction === 'undo' ? sittingWithPresses(sitting) : sitting;
  return {
    state,
    effects: [
      {
        kind: 'undoOrRedo',
        direction,
        ofSitting: {
          sitting: sittingId,
          isOfAll: reversal === 'undoOfAll',
        },
      },
    ],
  };
}
/** The presses left to undo and redo after the store answered an undo or redo of the sitting. */
export function sittingAfterUndoOrRedo(
  sitting: SittingInInteractive,
  { direction, outcome, ofSitting }: UndoOrRedoAnswered,
): SittingInInteractive | null {
  if (outcome.kind === 'refused' && ofSitting?.isOfAll !== true) return sitting;
  let withPresses = direction === 'undo' ? sittingWithPresses(sitting) : sitting;
  if (outcome.kind === 'nothingLeft' && ofSitting?.sitting !== withPresses.id) return sitting;
  let [from, to] = direction === 'undo' ? [withPresses.pressesToUndo, withPresses.pressesToRedo] : [withPresses.pressesToRedo, withPresses.pressesToUndo];
  let press = from.at(-1);
  if (press === undefined) return outcome.kind === 'made' ? null : sitting;
  let isOfAll = ofSitting?.isOfAll === true;
  let fromNow = outcome.kind === 'refused' ? [press] : isOfAll || outcome.kind === 'nothingLeft' ? [] : from.slice(0, -1);
  let toNow = outcome.kind === 'made' ? [...to, press] : to;
  let [pressesToUndo, pressesToRedo] = direction === 'undo' ? [fromNow, toNow] : [toNow, fromNow];
  return {
    ...withPresses,
    pressInFrame: null,
    pressesToUndo,
    pressesToRedo,
  };
}
/** The sitting after an event; null once it ends (another sheet, edits dropped, a workbook undo). */
export function sittingAfterEvent(state: PageState, event: PageEvent, workbook: WorkbookReads): SittingInInteractive | null {
  let sitting = state.sittingInInteractive;
  if (sitting === null) return null;
  let sittingNow =
    sittingInShownInteractive(state, workbook) === null && sitting.pressInFrame !== null
      ? {
          ...sitting,
          pressInFrame: null,
        }
      : sitting;
  if (event.kind === 'editsDropped') return event.ofPageBefore ? sittingNow : null;
  if (event.kind === 'takeBackAnswered') return event.outcome.kind === 'made' ? null : sittingNow;
  if (event.kind === 'undoOrRedoAnswered') return sittingAfterUndoOrRedo(sittingNow, event);
  if (event.kind !== 'editAnswered' || event.outcome.kind !== 'editQueued') return sittingNow;
  let pressesBefore = ('madeBy' in event.edit ? event.edit.madeBy : null) ?? null;
  return pressesBefore === null ? null : sittingWithoutPress(sittingNow, pressesBefore);
}
export function firstPlaceInSheet(workbook: WorkbookReads, sheetId: SheetId): PlaceAtCell | null {
  let sheet = findSheetById(workbook, sheetId);
  let firstCell = workbook.cellIdAt(
    sheetId,
    leadingRunCount(collapsedIndexRuns(sheet?.rowGroups ?? [])),
    leadingRunCount(collapsedIndexRuns(sheet?.columnGroups ?? [])),
  );
  return firstCell === null
    ? null
    : {
        sheetId,
        ...selectionAtCell(firstCell),
        scrollLeft: 0,
        scrollTop: 0,
      };
}
/** The first place to open on: the first shown sheet not as new, else the first shown, else any. */
export function firstPlaceInWorkbook(workbook: WorkbookReads): PlaceAtCell | null {
  let withPlace = workbook.listSheets().filter(({ sheetId }) => firstPlaceInSheet(workbook, sheetId) !== null);
  let shown = withPlace.filter(({ isHidden }) => !isHidden);
  let sheet = shown.find(({ sheetId }) => !workbook.isSheetAsNew(sheetId)) ?? shown[0] ?? withPlace[0];
  return sheet === undefined ? null : firstPlaceInSheet(workbook, sheet.sheetId);
}
export function fingerprintLineRuns(runs: readonly IdRun[]): string {
  let merged: IdRun[] = [];
  for (let run of runs) {
    let lastRun = merged.at(-1);
    if (lastRun !== undefined && lastRun.base === run.base && lastRun.first + lastRun.count === run.first)
      merged[merged.length - 1] = {
        ...lastRun,
        count: lastRun.count + run.count,
      };
    else merged.push(run);
  }
  let [hash, lineCount]: [number, number] = [2166136261, 0];
  for (let { base, first, count } of merged) {
    lineCount += count;
    let key = `${base}.${first}+${count};`;
    for (let index: number = 0; index < key.length; index += 1) hash = Math.imul(hash ^ key.charCodeAt(index), 16777619);
  }
  return `${lineCount}:${(hash >>> 0).toString(36)}`;
}
export function selectionLinesFingerprint(selectionState: Pick<CellSelection, 'activeCell' | 'selectionCorner'>, workbook: WorkbookReads): string | null {
  if (isSameCell(selectionState.activeCell, selectionState.selectionCorner)) return null;
  let area: CellArea | undefined = selectionAreaAndKind(selectionState, workbook)?.area;
  let lines = workbook.linesOf(selectionState.activeCell.sheetId);
  if (area === undefined || lines === null) return null;
  let rowRuns = lines.rows.runsIn({
    firstIndex: area.topRowIndex,
    count: area.rowCount,
  });
  let columnRuns = lines.columns.runsIn({
    firstIndex: area.leftColumnIndex,
    count: area.columnCount,
  });
  return `${fingerprintLineRuns(rowRuns)} ${fingerprintLineRuns(columnRuns)}`;
}
export function restoredPlace(workbook: WorkbookReads, place: SavedPlace | null): PlaceRestored | null {
  if (place === null) return firstPlaceInWorkbook(workbook);
  let { lines, ...placeWithoutLines } = place;
  if (workbook.positionOfCell(placeWithoutLines.activeCell) === null)
    return firstPlaceInSheet(workbook, placeWithoutLines.sheetId) ?? firstPlaceInWorkbook(workbook);
  return lines !== null && lines === selectionLinesFingerprint(placeWithoutLines, workbook)
    ? placeWithoutLines
    : {
        ...placeWithoutLines,
        ...selectionAtCell(placeWithoutLines.activeCell),
      };
}
/** The sheets an interactive sheet's tables are read from: its own, or those its code reads. */
export function sheetIdsBehindInteractive({ sheetId }: Pick<PageState, 'sheetId'>, workbook: WorkbookReads): SheetId[] {
  let viewId = interactiveOfSheet(workbook, sheetId);
  return viewId === null ? [sheetId] : referencedSheetsOfChart(workbook.viewAsItStands(viewId));
}
/** The code of an interactive sheet, with the cells of its inputs marked as headings of the tables under them. */
export function interactiveCodeWithTableInputs(
  state: Pick<PageState, 'tablesRead'>,
  workbook: WorkbookReads,
  view: ViewWithInputs | null,
): ChartOfView {
  let chart = cachedChartOfView(view);
  if (view === null || chart.kind !== 'code') return chart;
  let ranges = chartRangesUsedByCode(view);
  let tables = ranges.map(({ range }) => placedTablesOfSheet(state, workbook, range.sheetId).certain);
  let cached = interactiveInputCodeCache.get(view);
  if (cached?.tables.every((placed, index) => placed === tables[index]) === true) return cached.code;
  let stored = readsAsStored(workbook);
  let inputs: Record<string, InputRow[]> = {
    ...chart.inputs,
  };
  for (let [index, input] of ranges.entries())
    inputs[input.name] = chartInputRangeRows(inputs[input.name] ?? [], input, tables[index] ?? [], stored);
  let code: ChartOfView = {
    ...chart,
    inputs,
  };
  interactiveInputCodeCache.set(view, {
    tables,
    code,
  });
  return code;
}
/** Says the cell under the place last written from the interactive sheet, once more. */
export function announceCellBehindInteractive(state: PageState, workbook: WorkbookReads): PageState {
  let [place, cell] = [state.placeInInteractive, cellOfInteractivePlace(state, workbook)];
  if (place === null || cell === null) return state;
  let address = `${cell.sheetName}!${cell.address}`;
  let nth = (state.cellBehindToSay?.nth ?? 0) + 1;
  return {
    ...state,
    cellBehindToSay: {
      place,
      address,
      text: cell.text,
      nth,
    },
  };
}

export function areSameControlValues(one: ControlValue, other: ControlValue): boolean {
  if (typeof one === 'number' && typeof other === 'number')
    return Math.abs(one - other) <= Math.max(1e-12, 1e-9 * Math.max(Math.abs(one), Math.abs(other)));
  return one === other || (isBlankValue(one) && isBlankValue(other));
}

export function namesOverlapScore(words: string[], wordsOfNames: string[][]): number {
  let scores = wordsOfNames.map((wordsOfName) => {
    if (words.length === 0 || wordsOfName.length === 0) return 0;
    return Number(doAllWordsMatch(words, wordsOfName)) + Number(doAllWordsMatch(wordsOfName, words));
  });
  return Math.max(0, ...scores);
}

export function doValuesSuitControl(cells: Pick<ScenarioCell, 'value'>[], { now, usual, least, most }: ScenarioControl): boolean {
  let kind = typeof (isBlankValue(usual) || usual === void 0 ? now : usual);
  return cells.every(({ value }) => typeof value === kind && (typeof value !== 'number' || (value >= (least ?? value) && value <= (most ?? value))));
}

export function controlPlacesByNames(
  controls: ScenarioControl[],
  headings: string[],
  canPlace: (control: number, place: number) => boolean,
): ControlPlacedByName[] {
  let wordsOfHeadings = headings.map(wordsOfName),
    matches = controls
      .map(({ names }) => names.map(wordsOfName))
      .flatMap((wordsOfNames, control) =>
        wordsOfHeadings.map((words, place) => ({
          control,
          place,
          by: canPlace(control, place) ? namesOverlapScore(words, wordsOfNames) : 0,
        })),
      )
      .filter(({ by }) => by > 0);
  return matches.filter(
    (match) => !matches.some((other) => other !== match && other.by >= match.by && (other.control === match.control || other.place === match.place)),
  );
}

export function longestCommonRuns(
  controls: number[],
  places: number[],
  isPair: (control: number, place: number) => boolean,
): ControlAtPlace[] {
  let runs = Array.from(
    {
      length: places.length + 1,
    },
    (): ControlAtPlace[] => [],
  );
  for (let control of controls) {
    let runsNow: ControlAtPlace[][] = [[]];
    for (let [index, place] of places.entries()) {
      let [above = [], before = [], aboveBefore = []] = [runs[index + 1], runsNow[index], runs[index]],
        longer = above.length >= before.length ? above : before,
        isLonger = isPair(control, place) && aboveBefore.length + 1 > longer.length;
      runsNow.push(
        isLonger
          ? [
              ...aboveBefore,
              {
                control,
                place,
              },
            ]
          : longer,
      );
    }
    runs = runsNow;
  }
  return runs.at(-1) ?? [];
}

export function inputColumnsOfTable(controls: ScenarioControl[], table: ScenarioTable): ControlAtPlace[] {
  let { headings, lines } = table,
    cellsOfColumns = headings.map((_heading, column) =>
      lines.flatMap(({ cells }) => {
        let cell = cells[column];
        return cell === void 0 || isBlankValue(cell.value) || cell.source === 'follows' ? [] : [cell];
      }),
    ),
    typedColumns = cellsOfColumns.flatMap((cells, column) => (cells.length >= 2 && cells.some(({ source }) => source === 'typed') ? [column] : [])),
    columnsOfControls = controls.map((control) =>
      control.isFixed || isScenarioPicker(control)
        ? new Set<number>()
        : new Set(typedColumns.filter((column) => doValuesSuitControl(cellsOfColumns[column] ?? [], control))),
    ),
    canPlace = (control: number, place: number): boolean => columnsOfControls[control]?.has(place) === !0,
    holdsValueOfControl = (control: number, place: number): boolean =>
      [controls[control]?.usual, controls[control]?.now].some((value) =>
        (cellsOfColumns[place] ?? []).some(({ value: cellValue }) => value !== void 0 && areSameControlValues(value, cellValue)),
      ),
    byNames = controlPlacesByNames(controls, headings, canPlace).filter(({ control, place, by }) => by === 2 || holdsValueOfControl(control, place)),
    controlsLeft = [...controls.keys()].filter((control) => !byNames.some((match) => match.control === control)),
    placesLeft = typedColumns.filter((place) => !byNames.some((match) => match.place === place)),
    byValues: ControlAtPlace[] = [];
  for (let valueKind of ['usual', 'now'] as const)
    for (let { cells } of lines) {
      let isAtValue = (control: number, place: number): boolean => {
        let [value, cell] = [controls[control]?.[valueKind], cells[place]];
        return value !== void 0 && cell !== void 0 && areSameControlValues(value, cell.value);
      };
      if (!byNames.every(({ control, place }) => isAtValue(control, place))) continue;
      let run = longestCommonRuns(controlsLeft, placesLeft, (control, place) => canPlace(control, place) && isAtValue(control, place));
      if (run.length > byValues.length) byValues = run;
    }
  if (byNames.length > 0) return [...byNames, ...byValues];
  let placesForControlsLeft = typedColumns.filter((place) => controlsLeft.some((control) => canPlace(control, place)));
  if (byValues.length < 2 || byValues.length * 3 < placesForControlsLeft.length * 2) return [];
  let controlsPlaced = controlsLeft.filter((control) => placesForControlsLeft.some((place) => canPlace(control, place))),
    inOrder = controlsPlaced.map((control, index) => ({
      control,
      place: placesForControlsLeft[index] ?? -1,
    }));
  return controlsPlaced.length === placesForControlsLeft.length &&
    inOrder.every(({ control, place }) => canPlace(control, place)) &&
    byValues.every(({ control, place }) => inOrder.some((match) => match.control === control && match.place === place))
    ? inOrder
    : byValues;
}

export function scenarioTablesOf(controls: ScenarioControl[], tables: ScenarioTable[]): Scenario[] {
  return tables.flatMap((table, tableIndex) => {
    let names = new Set(table.lines.map(({ name }) => name));
    if (names.size < 2 || names.size < table.lines.length) return [];
    if (names.size > 12) return [];
    let isNamedForScenarios = table.arePresets || table.names.map(wordsOfName).some((words) => /scenario|^cases?$/.test(words.join(' '))),
      scenarioNames = [...names].filter((name) => wordsOfName(name).some((word) => SCENARIO_NAME_WORDS.has(word)));
    if (!isNamedForScenarios && scenarioNames.length < 2) return [];
    let placed = inputColumnsOfTable(controls, table),
      isPreset = table.arePresets && controls.some(({ namesPreset }) => namesPreset),
      leastSet = placed.length === 1 && isNamedForScenarios ? 1 : 2,
      scenarios = table.lines.flatMap(({ name, cells }): Scenario[] => {
        let sets = placed.flatMap(({ control, place }): [number, ScenarioCell][] => {
          let cell = cells[place];
          return cell === void 0 || isBlankValue(cell.value) ? [] : [[control, cell]];
        });
        if (sets.some(([, { source }]) => source === 'follows') || sets.length < leastSet) return [];
        return [
          {
            key: `${tableIndex} ${name}`,
            name,
            isPreset,
            sets: new Map(sets),
          },
        ];
      });
    return scenarios.length < 2 ? [] : scenarios;
  });
}

export function countedScenarios(controls: ScenarioControl[], scenarios: Scenario[], keysHeld: string[]): CountedScenarios {
  let controlsSet = new Set(scenarios.flatMap(({ sets }) => [...sets.keys()])),
    counts = [DEFAULT_SCENARIO, ...scenarios].map((scenario): ScenarioCount => {
      let changed = controlsChangedByScenario(scenario, controls, scenarios),
        sets = scenario === DEFAULT_SCENARIO ? controlsSet : scenario.sets,
        off = changed.filter((index) => sets.has(index)).length;
      return {
        scenario,
        changed,
        off,
        of: sets.size,
      };
    }),
    isEveryUsualKnown = [...controlsSet].every((index) => controls[index]?.usual !== void 0),
    presetControl = controls.find(({ namesPreset }) => namesPreset),
    presetPicked = scenarios.find(({ name, isPreset }) => isPreset && name === presetControl?.text.trim()),
    isPickable = (scenario: Scenario): boolean =>
      presetPicked === void 0 ||
      scenario === presetPicked ||
      (scenario === DEFAULT_SCENARIO && areSameControlValues(presetControl?.usual ?? null, presetControl?.now ?? null)),
    pickable = (isEveryUsualKnown ? counts : counts.slice(1)).filter(({ scenario }) => isPickable(scenario)),
    fewestChanged = (some: ScenarioCount[]): ScenarioCount[] => {
      let fewest = Math.min(...some.map(({ changed }) => changed.length));
      return some.filter(({ changed }) => changed.length === fewest);
    },
    held = keysHeld.flatMap((key) => pickable.filter(({ scenario }) => scenario.key === key)),
    standingAt = fewestChanged(pickable.filter(({ off }) => off === 0)),
    on = held.find((count) => standingAt.includes(count)) ?? standingAt[0];
  if (on !== void 0)
    return {
      ...on,
      isOn: !0,
    };
  let valuesPicked = new Set(controls.filter((control) => isControlScenarioDriven(control, scenarios)).map(({ now }) => now)),
    [nearest, ...alsoNearest] = fewestChanged(pickable),
    isNearEnough = nearest !== void 0 && alsoNearest.length === 0 && nearest.off * 2 <= nearest.of,
    shown =
      (presetPicked === void 0 ? void 0 : (fewestChanged(held)[0] ?? pickable[0])) ??
      pickable.find(({ scenario }) => scenario !== DEFAULT_SCENARIO && valuesPicked.has(scenario.name)) ??
      fewestChanged(held)[0] ??
      (isNearEnough ? nearest : counts[0]);
  return {
    scenario: shown?.scenario ?? DEFAULT_SCENARIO,
    changed: shown?.changed ?? [],
    isOn: !1,
  };
}

export function cellsOfInputRange(reads: WorkbookReads, { range }: Pick<InputOfAWidget, 'range'>): AreaOnSheet | null {
  let { sheetId, topLeft, bottomRight } = range,
    [topRow, bottomRow] = [reads.rowIndexOf(sheetId, topLeft.r), reads.rowIndexOf(sheetId, bottomRight.r)],
    [leftColumn, rightColumn] = [reads.columnIndexOf(sheetId, topLeft.c), reads.columnIndexOf(sheetId, bottomRight.c)];
  if (topRow === null || bottomRow === null || leftColumn === null || rightColumn === null) return null;
  return {
    sheetId,
    topRowIndex: Math.min(topRow, bottomRow),
    leftColumnIndex: Math.min(leftColumn, rightColumn),
    rowCount: Math.abs(topRow - bottomRow) + 1,
    columnCount: Math.abs(leftColumn - rightColumn) + 1,
  };
}

export function cellAtPlace(reads: WorkbookReads, { sheetId, rowIndex, columnIndex }: PlaceOfCell): CellContents | null {
  let cellId = reads.cellIdAt(sheetId, rowIndex, columnIndex);
  return cellId === null ? null : reads.cellOf(cellId);
}

export function labelBesideCell(reads: WorkbookReads, place: PlaceOfCell, side: 'left' | 'up'): string {
  let label = '';
  for (let step = 1; step <= LABEL_SEARCH_REACH[side]; step += 1) {
    let cell = cellAtPlace(
        reads,
        side === 'left'
          ? {
              ...place,
              columnIndex: place.columnIndex - step,
            }
          : {
              ...place,
              rowIndex: place.rowIndex - step,
            },
      ),
      held = cell?.value ?? cell?.input;
    if (held?.kind === 'text' && held.value.trim() !== '') label = held.value.trim().replace(/:$/, '');
    else if (side === 'up' && held?.kind === 'number' && YEAR_NUMBER_PATTERN.test(String(held.value))) label = String(held.value);
    else if (label !== '') break;
    if (label !== '' && (side === 'up' || !UNIT_LABEL_PATTERN.test(label))) break;
  }
  return label;
}

export function controlLabelOf(reads: WorkbookReads, place: PlaceOfCell, left: string): string {
  if (!CODE_NAME_PATTERN.test(left)) return '';
  let frozenColumnCount = findSheetById(reads, place.sheetId)?.frozenColumnCount ?? 0;
  for (let columnIndex = Math.min(frozenColumnCount, place.columnIndex); columnIndex > 0; columnIndex -= 1) {
    let label = labelBesideCell(
      reads,
      {
        ...place,
        columnIndex,
      },
      'left',
    );
    if (label === '' || [CODE_NAME_PATTERN, CODE_LIKE_LABEL_PATTERN, UNIT_LABEL_PATTERN].some((pattern) => pattern.test(label))) continue;
    return [-1, 1].some((rowStep) => {
      let placeBeside = {
          ...place,
          rowIndex: place.rowIndex + rowStep,
        },
        labelBeside = labelBesideCell(
          reads,
          {
            ...placeBeside,
            columnIndex,
          },
          'left',
        );
      return labelBeside === label || (labelBeside === '' && CODE_NAME_PATTERN.test(labelBesideCell(reads, placeBeside, 'left')));
    })
      ? ''
      : label;
  }
  return '';
}

export function controlsOfInteractive(
  reads: WorkbookReads,
  { inputs, writes }: InteractiveElement,
  rowsByInput: Record<string, InputRow[]>,
): ScenarioControl[] {
  let found = writes.flatMap(({ input: inputName, saved }) => {
      let input = inputs.find((one) => one.name === inputName),
        area = input === void 0 ? null : cellsOfInputRange(reads, input);
      if (area === null) return [];
      let { sheetId, topRowIndex, leftColumnIndex, rowCount, columnCount } = area;
      return Array.from(
        {
          length: rowCount * columnCount,
        },
        (_cell, index) => {
          let [row, column] = [Math.floor(index / columnCount), index % columnCount],
            at = {
              sheetId,
              rowIndex: topRowIndex + row,
              columnIndex: leftColumnIndex + column,
            },
            cellRead = rowsByInput[inputName]?.[row]?.[column] ?? BLANK_SCENARIO_CELL,
            cellId = reads.cellIdAt(sheetId, at.rowIndex, at.columnIndex),
            savedValue = saved.find(({ r, c }) => r === cellId?.rowId && c === cellId.columnId)?.value,
            usual = 'default' in cellRead ? cellRead.default : savedValue === null ? null : savedValue !== void 0 && 'value' in savedValue ? savedValue.value : void 0,
            cellInput = cellAtPlace(reads, at)?.input,
            left = labelBesideCell(reads, at, 'left');
          return {
            at,
            place: {
              input: inputName,
              row,
              column,
            },
            isAlone: rowCount * columnCount === 1,
            text: cellRead.text,
            now: typeof usual === 'number' && cellInput?.kind === 'number' ? cellInput.value : cellRead.value,
            usual,
            isFixed: cellInput !== void 0 && !FIXED_INPUT_KINDS.has(cellInput.kind),
            least: 'min' in cellRead && typeof cellRead.min === 'number' ? cellRead.min : void 0,
            most: 'max' in cellRead && typeof cellRead.max === 'number' ? cellRead.max : void 0,
            left,
            named: controlLabelOf(reads, at, left),
            up: labelBesideCell(
              reads,
              {
                ...at,
                rowIndex: topRowIndex,
              },
              'up',
            ),
          };
        },
      );
    }),
    isSheetOfCodeNames = (sheetId: SheetId): boolean => {
      let codeNamed = found.filter(({ at, left }) => at.sheetId === sheetId && CODE_NAME_PATTERN.test(left)),
        [lefts, labels] = [new Set(codeNamed.map(({ left }) => left)), new Set(codeNamed.map(({ named }) => named))];
      return [...lefts].some((left) => CODE_NAME_CHARS_PATTERN.test(left)) && !labels.has('') && labels.size === lefts.size;
    },
    sheetsOfCodeNames = new Set([...new Set(found.map(({ at }) => at.sheetId))].filter(isSheetOfCodeNames));
  return found.map(({ left, up, named, isAlone, ...control }, index): ScenarioControl => {
    let isLeftShared = found.some((other, otherIndex) => otherIndex !== index && other.left === left),
      isUpShared = found.some((other, otherIndex) => otherIndex !== index && other.up === up),
      name = isAlone ? (left !== '' && !isLeftShared ? left : isUpShared ? '' : up) : isLeftShared ? `${left} ${up}`.trim() : left,
      { input } = control.place,
      isOfCodeName = named !== '' && sheetsOfCodeNames.has(control.at.sheetId),
      isFromLeft = name === left || name.startsWith(`${left} `),
      label = isOfCodeName && isFromLeft ? named + name.slice(left.length) : name;
    return Object.assign(control, {
      label: label === '' ? input : label,
      names: isAlone ? [input, name] : [name],
      namesPreset: isAlone && input === PRESET_NAME && inputs.some(({ name: inputName }) => inputName === PRESETS_NAME),
    });
  });
}

export function sourceOfControlCell(reads: WorkbookReads, place: PlaceOfCell, isInInputs: (place: PlaceOfCell) => boolean): SourceOfScenarioCell {
  let input = cellAtPlace(reads, place)?.input;
  if (input === void 0) return 'follows';
  if (input.kind !== 'formula') return 'typed';
  let readsTypedCell = (reference: Reference): boolean => {
    if (reference.kind !== 'cell') return !1;
    let { sheetId, cell } = reference,
      rowIndex = reads.rowIndexOf(sheetId, cell.r),
      columnIndex = reads.columnIndexOf(sheetId, cell.c);
    if (rowIndex === null || columnIndex === null) return !1;
    let placeRead = {
      sheetId,
      rowIndex,
      columnIndex,
    };
    return isInInputs(placeRead) && cellAtPlace(reads, placeRead)?.input.kind !== 'formula';
  };
  return input.formula.references.every(readsTypedCell) ? 'workedOut' : 'follows';
}

export function inputRunsOfAxis(
  reads: WorkbookReads,
  inputs: InputOfScenarios[],
  axis: 'rows' | 'columns',
  isControl: (place: PlaceOfCell) => boolean,
): ScenarioTable | null {
  let isInInputs = (place: PlaceOfCell): boolean => !isControl(place) && inputs.some(({ area }) => isPlaceInArea(area, place)),
    [nameSide, headingSide]: ['left' | 'up', 'left' | 'up'] = axis === 'rows' ? ['left', 'up'] : ['up', 'left'],
    lines = inputs.flatMap(({ area, rows }) => {
      let [rowCount, columnCount] = [rows.length, rows[0]?.length ?? 0],
        [lineCount, lineLength] = axis === 'rows' ? [rowCount, columnCount] : [columnCount, rowCount];
      if (lineCount > MAX_SCENARIO_COLUMNS + 1 || lineLength > MAX_SCENARIO_ROWS) return [];
      return Array.from(
        {
          length: lineCount,
        },
        (_line, lineIndex) =>
          Array.from(
            {
              length: lineLength,
            },
            (_cell, cellIndex) => {
              let [row, column] = axis === 'rows' ? [lineIndex, cellIndex] : [cellIndex, lineIndex];
              return {
                at: {
                  sheetId: area.sheetId,
                  rowIndex: area.topRowIndex + row,
                  columnIndex: area.leftColumnIndex + column,
                },
                cell: rows[row]?.[column] ?? BLANK_SCENARIO_CELL,
              };
            },
          ),
      );
    }),
    [firstLine, secondLine] = lines;
  if (firstLine === void 0 || secondLine === void 0) return null;
  let arePresets = inputs.some(({ name }) => name === PRESETS_NAME),
    isFirstLineOfHeadings = firstLine.every(({ cell }) => typeof cell.value !== 'number' || YEAR_NUMBER_PATTERN.test(cell.text)),
    headings = firstLine.map(({ at, cell }) => (isFirstLineOfHeadings ? cell.text : labelBesideCell(reads, at, headingSide))),
    scenarioLines = isFirstLineOfHeadings ? lines.slice(1) : lines,
    areNamesInFirstCells = (arePresets && isFirstLineOfHeadings) || scenarioLines.every(([firstCell]) => typeof firstCell?.cell.value !== 'number'),
    namedLines = scenarioLines.flatMap((line) => {
      let [firstCell] = line,
        name = firstCell === void 0 ? '' : areNamesInFirstCells ? firstCell.cell.text.trim() : labelBesideCell(reads, firstCell.at, nameSide);
      if (name === '') return [];
      let cells = line.map(
        ({ at, cell }, index): ScenarioCell =>
          areNamesInFirstCells && index === 0
            ? {
                ...BLANK_SCENARIO_CELL,
                source: 'typed',
              }
            : {
                value: cell.value,
                text: cell.text,
                source: isControl(at) ? 'follows' : sourceOfControlCell(reads, at, isInInputs),
              },
      );
      return [
        {
          name,
          cells,
        },
      ];
    }),
    namesOfFirstCells = areNamesInFirstCells ? headings.slice(0, 1) : [];
  return {
    names: [...inputs.map(({ name }) => name), ...namesOfFirstCells],
    arePresets,
    headings,
    lines: namedLines,
  };
}

export function scenarioColumnsOf(
  reads: WorkbookReads,
  { inputs, writes }: InteractiveElement,
  rowsByInput: Record<string, InputRow[]>,
  controls: ScenarioControl[],
): ScenarioTable[] {
  let keysOfControls = new Set(controls.map(({ at }) => keyOfPlace(at))),
    inputsOfScenarios = inputs.flatMap((input): InputOfScenarios[] => {
      let area = writes.some((write) => write.input === input.name) ? null : cellsOfInputRange(reads, input);
      return area === null
        ? []
        : [
            {
              name: input.name,
              area,
              rows: rowsByInput[input.name] ?? [],
            },
          ];
    }),
    isControl = (place: PlaceOfCell): boolean => keysOfControls.has(keyOfPlace(place)),
    presets = inputsOfScenarios.find(({ name }) => name === PRESETS_NAME);
  if (presets !== void 0) return [inputRunsOfAxis(reads, [presets], 'rows', isControl) ?? []].flat();
  return (['rows', 'columns'] as const).flatMap((axis) => {
    let keyOfRun = ({ name, area }: InputOfScenarios): string =>
      axis === 'rows' && area.rowCount === 1
        ? `${area.sheetId} ${area.leftColumnIndex} ${area.columnCount}`
        : axis === 'columns' && area.columnCount === 1
          ? `${area.sheetId} ${area.topRowIndex} ${area.rowCount}`
          : name;
    return [...new Set(inputsOfScenarios.map(keyOfRun))].flatMap((key) => {
      let inputsOfRun = inputsOfScenarios.filter((input) => keyOfRun(input) === key);
      return inputRunsOfAxis(reads, inputsOfRun, axis, isControl) ?? [];
    });
  });
}

export function scenariosOfInteractive(reads: WorkbookReads, view: ViewWithInputs | null): ScenariosOfView {
  let element = view?.view.elements[0];
  if (view === null || element?.kind !== 'interactive' || 'refusal' in view.inputs) return NO_SCENARIOS;
  let rowsByInput = view.inputs.byElement.get(element.elementId) ?? {},
    controls = controlsOfInteractive(reads, element, rowsByInput);
  return {
    controls,
    scenarios: scenarioTablesOf(controls, scenarioColumnsOf(reads, element, rowsByInput, controls)),
  };
}

export function scenariosOfSheetView(workbook: WorkbookReads, viewId: string): ScenariosOfView {
  let reads = readsAsStored(workbook),
    byView = SCENARIOS_CACHE.get(reads) ?? new Map<string, ScenariosOfView>();
  SCENARIOS_CACHE.set(reads, byView);
  let scenarios = byView.get(viewId) ?? scenariosOfInteractive(reads, reads.viewAsItStands(viewId));
  return (byView.set(viewId, scenarios), scenarios);
}

export function writtenValueOfCell(reads: WorkbookReads, value: ControlValue, { at }: Pick<ScenarioControl, 'at'>, scenario: Scenario, index: number): string {
  let cellId = reads.cellIdAt(at.sheetId, at.rowIndex, at.columnIndex);
  if (value === null || cellId === null) return '';
  if (typeof value === 'number') {
    let { pattern } = numberFormatOfCell(reads, cellId);
    return (
      reads.shownWithRoomForAll(
        {
          kind: 'number',
          value,
        },
        pattern,
      ) ?? String(value)
    );
  }
  let defaultText = reads
    .cellsChangedFromDefaultsIn(at.sheetId)
    .find(({ r, c }) => r === cellId.rowId && c === cellId.columnId)?.defaultValue;
  return scenario.sets.get(index)?.text ?? defaultText ?? String(value).replace(/^(?:true|false)$/, (word) => word.toUpperCase());
}

export function scenarioCountsOf(scenarios: ScenariosOfView, held: ScenarioHeld | undefined): CountedScenarios {
  let keysHeld = held === void 0 ? [] : [held.key, held.rival ?? held.key],
    [by, cached] = [JSON.stringify(keysHeld), SCENARIO_COUNTS_CACHE.get(scenarios)];
  if (cached?.by === by) return cached.counted;
  let counted = countedScenarios(scenarios.controls, scenarios.scenarios, keysHeld);
  return (
    SCENARIO_COUNTS_CACHE.set(scenarios, {
      by,
      counted,
    }),
    counted
  );
}

export function sittingToUndo(state: Pick<PageState, 'sheetId' | 'sittingInInteractive'>, reads: WorkbookReads): SittingInInteractive | null {
  let sitting = sittingInShownInteractive(state, reads),
    withPresses = sitting === null ? null : sittingWithPresses(sitting);
  return withPresses === null || withPresses.isSwitch || withPresses.pressesToUndo.length === 0 ? null : withPresses;
}

export function interactiveResetOffer(
  state: Pick<PageState, 'sheetId' | 'sittingInInteractive' | 'tablesRead'>,
  reads: WorkbookReads,
): InteractiveSheet | null {
  let { sheetId } = state,
    sheet = findSheetById(reads, sheetId);
  if (sheet === void 0 || sheet.interactive === null) return null;
  let view = reads.viewAsItStands(sheet.interactive),
    countOfCellsToReset = view?.countOfCellsToReset ?? 0,
    hasDefaultsToSave = view?.hasDefaultsToSave === !0,
    sitting = sittingToUndo(state, reads);
  return {
    viewId: sheet.interactive,
    name: sheet.name,
    code: chartCodeWithPlaces(interactiveCodeWithTableInputs(state, reads, view), interactiveInputsOfSheet(reads, sheetId)),
    countOfCellsToReset,
    hasDefaultsToSave,
    hasChangesToUndo: sitting !== null,
    hasUnlistedChangeToUndo: sitting?.hasUnlistedChange === !0,
  };
}

export function resetChangeInInteractive(
  state: PageState,
  reads: WorkbookReads,
  { keyOfChange, ...timing }: ChangeInInteractiveResetChosen,
): PageTransition {
  let viewId = interactiveOfSheet(reads, state.sheetId),
    change = (viewId === null ? null : sharedRowsOfInteractive(state, reads, viewId))?.all.find(({ key }) => key === keyOfChange);
  if (viewId === null || change === void 0) return withNoEffects(state);
  let pressOnScenarios: PressOnScenarios = sittingToUndo(state, reads) === null ? 'switch' : 'listed',
    sitting = sittingAfterPress(state, viewId, null, timing, pressOnScenarios);
  return queueEdit(
    {
      ...state,
      sittingInInteractive: sitting,
    },
    {
      kind: 'writeFromInteractive',
      viewId,
      cells: [change.putBack],
      madeBy: madeByOfSitting(sitting),
    },
    {
      ...IF_QUEUED_DEFAULTS,
      select: null,
      done: {
        what: 'changeInInteractiveReset',
        label: change.label,
      },
    },
  );
}

export function sittingWithoutPress(sitting: SittingInInteractive, madeBy: MadeBy): SittingInInteractive | null {
  if (madeBy.sitting !== sitting.id) {
    let earlier = sitting.earlier === null ? null : sittingWithoutPress(sitting.earlier, madeBy);
    return earlier === null
      ? null
      : {
          ...sitting,
          earlier,
        };
  }
  let pressesToUndo = sitting.pressesToUndo.filter((press) => press !== madeBy.press);
  return {
    ...sitting,
    pressesToUndo: [...pressesToUndo, madeBy.press],
    pressesToRedo: [],
  };
}
export const interactiveOfSheet = (workbook: WorkbookReads, sheetId: SheetId): string | null =>
  findSheetById(workbook, sheetId)?.interactive ?? null;

export let sittingWithPresses = (sitting: SittingInInteractive): SittingInInteractive =>
  sitting.earlier !== null && sitting.pressesToUndo.length === 0 ? sittingWithPresses(sitting.earlier) : sitting;

export let sittingInShownInteractive = (
  { sheetId, sittingInInteractive }: Pick<PageState, 'sheetId' | 'sittingInInteractive'>,
  reads: WorkbookReads,
): SittingInInteractive | null => (sittingInInteractive?.viewId === interactiveOfSheet(reads, sheetId) ? sittingInInteractive : null);
/** The code of each interactive, kept for as long as the tables its inputs read stay the same. */
export const interactiveInputCodeCache = new WeakMap<ViewWithInputs, { tables: PlacedTable[][]; code: ChartOfView }>();
/** Whether the run of `count` lines from `firstIndex` reaches the span between the indexes, when every index is known. */
export const spanReachesIndexes = (firstIndex: number, count: number, indexes: (number | null)[]): boolean =>
  indexes.every((index): index is number => index !== null) &&
  firstIndex <= Math.max(...indexes) &&
  firstIndex + count > Math.min(...indexes);
export const SITTING_LASTS_MS = 600000;
export const MOST_EDITS_IN_A_SITTING = 400;
export const madeByOfSitting = ({ id, press }: SittingInInteractive): MadeBy => ({
  sitting: id,
  press,
});
/** A hidden sheet still has its tab while it is shown, pointed in or being renamed. */
export const isSheetTabShown = (
  { sheetId, sheetPointedIn, sheetBeingRenamed }: Pick<PageState, 'sheetId' | 'sheetPointedIn' | 'sheetBeingRenamed'>,
  sheet: Pick<SheetSummary, 'sheetId' | 'isHidden'>,
): boolean => !sheet.isHidden || [sheetId, sheetPointedIn, sheetBeingRenamed?.sheetId].includes(sheet.sheetId);
export const shownSheetTabs = (state: Pick<PageState, 'sheetId' | 'sheetPointedIn' | 'sheetBeingRenamed'>, workbook: WorkbookReads): SheetSummary[] =>
  workbook.listSheets().filter((sheet) => isSheetTabShown(state, sheet));
