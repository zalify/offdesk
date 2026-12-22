import type { NumberFormatOrControlChoice } from '../../format/number-format-choices.ts';
import type { SeenKindOfCells, SelectionSeen } from '../../state/selection-seen.ts';
import type { PageView } from '../../view/page-view.ts';
import * as React from 'react';
import { KEPT_TOOL_COUNT } from './fold.tsx';
/** A tool of the part of the toolbar that changes with what is selected. */
export type ContextTool =
  | 'sort'
  | 'insertDropdown'
  | 'insertPerson'
  | 'insertDate'
  | 'insertCheckbox'
  | 'fontSize'
  | 'optionsOfDropdown'
  | 'checkAll'
  | 'uncheckAll'
  | 'fewerDecimalPlaces'
  | 'moreDecimalPlaces'
  | 'currency'
  | 'percent'
  | 'sum'
  | 'insertColumns'
  | 'insertRows'
  | 'wrapText'
  | 'asDropdown'
  | 'asCheckbox'
  | 'mergeCells'
  | 'unmergeCells';
/** A tool of the bar the cells share with the sheet: a context tool, or a tool of the bar's lines given room there. */
export type SharedBarTool = ContextTool | 'sortSheet' | 'borders' | 'conditionalFormatting' | 'italic' | 'underline';
/** The tools put before and after a shape's own tools in the shared bar. */
export interface ToolsAround {
  before?: SharedBarTool[];
  after?: SharedBarTool[];
}
/** Whether a press on the page is going on and when a key was last pressed, which hold the rows of the shared bar as they are. */
interface BarPress {
  isPressing: boolean;
  keyAt: number;
  /** Puts the rows the bar is to show in place, once nothing holds them. */
  settle: () => void;
}
/** What the selection is, as the context tools tell it apart: each has its own tools. */
export type ContextToolsShape =
  | 'empty'
  | 'text'
  | 'trueOrFalse'
  | 'neverWraps'
  | 'date'
  | 'number'
  | 'checkbox'
  | 'person'
  | 'cellOfSeveralPeople'
  | 'dropdown'
  | 'numbers'
  | 'dates'
  | 'dropdowns'
  | 'checkboxes'
  | 'people'
  | 'cellsWithSeveralPeople'
  | 'severalTrueOrFalse'
  | 'emptyCells'
  | 'cells'
  | 'columns'
  | 'rows'
  | 'merged'
  | 'mergedOnly';
/** The shape the context tools show, and the selection they last followed. */
export interface ContextToolsState {
  shown: ContextToolsShape;
  hasSortAndFilter: boolean;
  /** The selection the person left, while the tools are held on it; `null` once they follow the selection again. */
  actSeen: SelectionSeen | null;
}
/** Whether the context tools stay as they are for now. */
export interface ContextToolsHold {
  isHeld: boolean;
  isRestedOn: boolean;
}
/** How many context tools the bar has room for, or all of them on a row that swipes. */
export type ContextToolSlots = number | 'all';
/** What else decides which context tools are shown. */
export interface ContextToolFitOptions {
  hasSortAndFilter?: boolean;
  formatsThatFit?: NumberFormatOrControlChoice[];
  isByFinger?: boolean;
}
export function contextToolsShapeOf({
  cellsAre,
  isSoOfEveryCell,
  areAllRead,
  hasCellOfSeveralPeople,
  shape,
}: SelectionSeen): ContextToolsShape {
  if (shape === 'cells') {
    let severalShape = SEVERAL_CELLS_SHAPE_OF_KIND[cellsAre];
    if (severalShape === undefined || !(isSoOfEveryCell || severalShape === 'numbers' || (severalShape === 'checkboxes' && areAllRead))) return 'cells';
    return severalShape === 'people' && hasCellOfSeveralPeople ? 'cellsWithSeveralPeople' : severalShape;
  }
  if (shape !== 'cell') return shape;
  if (cellsAre === 'person' && hasCellOfSeveralPeople) return 'cellOfSeveralPeople';
  if (cellsAre === 'trueOrFalse' && !isSoOfEveryCell) return 'neverWraps';
  return cellsAre === 'mixed' ? 'text' : cellsAre;
}
export function nextContextToolsState(
  state: ContextToolsState,
  selection: Pick<PageView, 'selectionSeen' | 'selectionLeftByPerson' | 'isSortAndFilterOnBar'>,
  { isHeld, isRestedOn }: ContextToolsHold,
): ContextToolsState {
  let isFirstSeen = state.actSeen === null;
  if (isHeld && !isFirstSeen) return state;
  let actSeen = isHeld || isRestedOn ? selection.selectionLeftByPerson : null;
  if (actSeen === state.actSeen && !isFirstSeen) return state;
  let shown = contextToolsShapeOf(isFirstSeen || actSeen === null ? selection.selectionSeen : actSeen);
  let isSortAndFilterOnBar2 = selection.isSortAndFilterOnBar;
  return shown === state.shown && isSortAndFilterOnBar2 === state.hasSortAndFilter && actSeen === state.actSeen
    ? state
    : {
        shown,
        hasSortAndFilter: isSortAndFilterOnBar2,
        actSeen,
      };
}
export function contextToolSlotCount(toolsOffBar: string[], isSwipedRow: boolean): ContextToolSlots {
  if (isSwipedRow) return 'all';
  return toolsOffBar.includes('section') ? 0 : 4;
}
export function contextToolsOfShape(shape: ContextToolsShape, { hasSortAndFilter = false, formatsThatFit }: ContextToolFitOptions): ContextTool[] {
  let tools =
    (formatsThatFit?.includes('dropdown') ?? true)
      ? CONTEXT_TOOLS_OF_SHAPE[shape]
      : CONTEXT_TOOLS_OF_SHAPE[shape].filter((tool) => tool !== 'asDropdown');
  if (!hasSortAndFilter || tools.includes('sort')) return tools;
  return shape === 'merged' || shape === 'mergedOnly' ? [...tools, 'sort'] : ['sort', ...tools];
}
export function contextToolsThatFit(shape: ContextToolsShape, slots: ContextToolSlots, options: ContextToolFitOptions = {}): ContextTool[] {
  let roomLeft = slots === 'all' ? 1 / 0 : slots * (CONTEXT_TOOL_WIDTH + CONTEXT_TOOL_GAP);
  let toolsThatFit = new Set(
    contextToolsOfShape(shape, options).filter((tool) => {
      if (tool === 'mergeCells' && shape === 'dates' && options.hasSortAndFilter === true && slots !== 'all') return false;
      let widthWithGap =
        (tool === 'wrapText' && options.isByFinger === true ? CONTEXT_TOOL_WIDTH : (CONTEXT_TOOL_WIDTHS[tool] ?? CONTEXT_TOOL_WIDTH)) +
        CONTEXT_TOOL_GAP;
      if (widthWithGap > roomLeft) return false;
      roomLeft -= widthWithGap;
      return true;
    }),
  );
  return CONTEXT_TOOLS_IN_ORDER.filter((tool) => toolsThatFit.has(tool));
}

export function contextToolsFolded(shape: ContextToolsShape, slots: ContextToolSlots, options: ContextToolFitOptions = {}): ContextTool[] {
  let thatFit = contextToolsThatFit(shape, slots, options),
    ofShape = contextToolsOfShape(shape, options),
    folded = CONTEXT_TOOLS_IN_ORDER.filter((tool) => ofShape.includes(tool) && !thatFit.includes(tool));
  return folded.includes('sort') ? ['sort', ...folded.filter((tool) => tool !== 'sort')] : folded;
}

export function useContextBarRows(
  rows: SharedBarTool[] | null,
  isHeld: boolean,
  barRef: React.RefObject<HTMLElement | null>,
  moreButtonRef: React.RefObject<HTMLElement | null>,
): SharedBarTool[] | null {
  let [shownRows, setShownRows] = React.useState(rows);
  if ((shownRows === null) !== (rows === null)) setShownRows(rows);
  let isToChange = shownRows !== null && rows !== null && !isHeld && shownRows.join() !== rows.join(),
    toolWithCaretRef = React.useRef<string | undefined>(void 0),
    pressRef = React.useRef<BarPress>({
      isPressing: !1,
      keyAt: -1 / 0,
      settle: () => {
        return;
      },
    }),
    hasRows = rows !== null;
  return (
    React.useEffect(() => {
      let ownerDocument = hasRows ? barRef.current?.ownerDocument : void 0;
      if (ownerDocument === void 0) return;
      let aborter = new AbortController(),
        listenOptions = {
          capture: !0,
          signal: aborter.signal,
        },
        notePressing = (isPressing: boolean) => {
          if (isPressing === pressRef.current.isPressing) return;
          ((pressRef.current.isPressing = isPressing), pressRef.current.settle());
        };
      ownerDocument.addEventListener('pointerdown', () => notePressing(!0), listenOptions);
      for (let type of ['click', 'pointercancel'])
        ownerDocument.addEventListener(type, () => notePressing(!1), {
          signal: aborter.signal,
        });
      return (
        ownerDocument.addEventListener(
          'pointerup',
          ({ target }: PointerEvent) => void ((target instanceof Element && target.closest('[data-bar-tools]') !== null) || notePressing(!1)),
          listenOptions,
        ),
        ownerDocument.addEventListener('pointermove', ({ buttons }: PointerEvent) => void (buttons === 0 && notePressing(!1)), listenOptions),
        ownerDocument.addEventListener('keydown', () => void (pressRef.current.keyAt = performance.now()), listenOptions),
        () => aborter.abort()
      );
    }, [hasRows, barRef]),
    React.useEffect(() => {
      if (!isToChange) return;
      let press = pressRef.current,
        settleTimer: ReturnType<typeof setTimeout> | undefined;
      return (
        (press.settle = () => {
          if ((clearTimeout(settleTimer), press.isPressing)) return;
          let waitMs = press.keyAt + CONTEXT_TOOLS_KEY_HOLD_MS - performance.now();
          if (waitMs > 0) {
            settleTimer = setTimeout(press.settle, waitMs);
            return;
          }
          let { activeElement }: Partial<Pick<Document, 'activeElement'>> = barRef.current?.ownerDocument ?? {};
          ((toolWithCaretRef.current =
            barRef.current?.contains(activeElement ?? null) === !0 ? activeElement?.closest<HTMLElement>('[data-tool]')?.dataset.tool : void 0),
            setShownRows(rows));
        }),
        press.settle(),
        () => {
          (clearTimeout(settleTimer),
            (press.settle = () => {
              return;
            }));
        }
      );
    }, [isToChange, rows, barRef]),
    React.useLayoutEffect(() => {
      let toolWithCaret = toolWithCaretRef.current;
      if (((toolWithCaretRef.current = void 0), toolWithCaret !== void 0 && shownRows?.some((tool) => tool === toolWithCaret) === !1))
        moreButtonRef.current?.focus({
          preventScroll: !0,
        });
    }, [shownRows, moreButtonRef]),
    shownRows === null || rows === null ? rows : shownRows
  );
}

export function contextToolsWithRoom(shape: ContextToolsShape, places: number, options: ContextToolFitOptions = {}): SharedBarTool[] {
  let { before = [], after = [] }: ToolsAround = CONTEXT_TOOLS_AROUND[shape] ?? {},
    ofShape = contextToolsOfShape(shape, options),
    wrapTools = ofShape.filter((tool) => tool === 'wrapText'),
    unitsLeft = places - KEPT_TOOL_COUNT - CONTEXT_TOOLS_SLACK,
    withRoom = new Set(
      [...wrapTools, ...before, ...ofShape.filter((tool) => tool !== 'wrapText'), ...after].filter((tool) => {
        if (tool === 'currency' || tool === 'percent') return !1;
        let units = CONTEXT_TOOL_WIDTH_UNITS[tool] ?? 1;
        if (units > unitsLeft) return !1;
        return ((unitsLeft -= units), !0);
      }),
    );
  return CONTEXT_TOOLS_ORDER.filter((tool) => withRoom.has(tool));
}
export const SEVERAL_CELLS_SHAPE_OF_KIND: Partial<Record<SeenKindOfCells, ContextToolsShape>> = {
  number: 'numbers',
  date: 'dates',
  dropdown: 'dropdowns',
  checkbox: 'checkboxes',
  person: 'people',
  trueOrFalse: 'severalTrueOrFalse',
  empty: 'emptyCells',
};
export const CONTEXT_TOOLS_IN_ORDER: ContextTool[] = [
  'insertDropdown',
  'insertPerson',
  'insertDate',
  'insertCheckbox',
  'fontSize',
  'optionsOfDropdown',
  'checkAll',
  'uncheckAll',
  'fewerDecimalPlaces',
  'moreDecimalPlaces',
  'currency',
  'percent',
  'sum',
  'insertColumns',
  'insertRows',
  'wrapText',
  'asDropdown',
  'asCheckbox',
  'mergeCells',
  'unmergeCells',
  'sort',
];
export const CONTEXT_TOOLS_OF_SHAPE: Record<ContextToolsShape, ContextTool[]> = {
  empty: ['insertDropdown', 'insertPerson', 'insertDate', 'insertCheckbox'],
  text: ['fontSize', 'wrapText', 'asDropdown'],
  trueOrFalse: ['fontSize', 'asCheckbox'],
  neverWraps: ['fontSize'],
  date: ['fontSize'],
  number: ['fewerDecimalPlaces', 'moreDecimalPlaces', 'currency', 'percent'],
  checkbox: [],
  person: [],
  cellOfSeveralPeople: ['wrapText'],
  dropdown: ['optionsOfDropdown'],
  numbers: ['fewerDecimalPlaces', 'moreDecimalPlaces', 'sum'],
  dates: ['fontSize', 'mergeCells'],
  dropdowns: ['optionsOfDropdown'],
  checkboxes: ['checkAll', 'uncheckAll'],
  people: [],
  cellsWithSeveralPeople: ['wrapText'],
  severalTrueOrFalse: ['fontSize', 'asCheckbox', 'mergeCells'],
  emptyCells: ['insertDropdown', 'insertPerson', 'insertDate', 'insertCheckbox'],
  cells: ['fontSize', 'wrapText', 'mergeCells'],
  columns: ['sort', 'insertColumns', 'wrapText'],
  rows: ['insertRows', 'wrapText'],
  merged: ['unmergeCells', 'fontSize', 'wrapText'],
  mergedOnly: ['unmergeCells', 'fontSize', 'wrapText'],
};
export const CONTEXT_TOOL_WIDTHS: Partial<Record<ContextTool, number>> = {
  fontSize: 41,
  optionsOfDropdown: 92,
  sum: 44,
  insertColumns: 44,
  insertRows: 44,
  wrapText: 44,
};
export const CONTEXT_TOOL_WIDTH = 28;
export const CONTEXT_TOOL_GAP = 4;

export const CONTEXT_TOOLS_KEY_HOLD_MS = 300;

export const TEXT_TOOLS_AROUND: ToolsAround = {
  before: ['italic', 'underline'],
  after: ['borders'],
};

export const CONTEXT_TOOLS_AROUND: Partial<Record<ContextToolsShape, ToolsAround>> = {
  text: TEXT_TOOLS_AROUND,
  date: TEXT_TOOLS_AROUND,
  dates: TEXT_TOOLS_AROUND,
  neverWraps: TEXT_TOOLS_AROUND,
  merged: TEXT_TOOLS_AROUND,
  mergedOnly: TEXT_TOOLS_AROUND,
  cells: {
    before: ['italic', 'underline'],
    after: ['borders'],
  },
  number: {
    after: ['italic', 'underline', 'conditionalFormatting'],
  },
  numbers: {
    after: ['conditionalFormatting', 'borders'],
  },
  emptyCells: {
    after: ['borders'],
  },
  columns: {
    before: ['sortSheet'],
    after: ['conditionalFormatting'],
  },
  rows: {
    after: ['borders', 'italic'],
  },
};

export const CONTEXT_TOOLS_ORDER: SharedBarTool[] = [
  'sortSheet',
  ...CONTEXT_TOOLS_IN_ORDER,
  'borders',
  'conditionalFormatting',
  'italic',
  'underline',
];

export const CONTEXT_TOOL_WIDTH_UNITS: Partial<Record<SharedBarTool, number>> = {
  underline: 1.5,
  fontSize: 1.5,
  sum: 1.5,
  insertColumns: 1.5,
  insertRows: 1.5,
  optionsOfDropdown: 3,
};

export const CONTEXT_TOOLS_SLACK = 0.5;

export const contextToolRoomOf = (places: number): number =>
  places - KEPT_TOOL_COUNT < 1 + CONTEXT_TOOLS_SLACK ? 0 : places - KEPT_TOOL_COUNT;
