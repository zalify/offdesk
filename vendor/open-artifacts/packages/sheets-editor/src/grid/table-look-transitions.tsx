import * as React from 'react';
import { slideBetween, slideTimingOf, readCssDurationPx, type LinesOnShow } from './lines-slide.ts';
import { useReducedMotion } from '../kit/platform.ts';
import { FilterTableOutlines } from '../tables/filter-buttons-layer.tsx';
import type { FoundTableOutline, TableOutline } from '../tables/table-outlines.ts';
import type { GridOfPage } from '../view/page-view.ts';

/** What of the grid the looks of found tables are drawn from. */
export type GridOfTableLooks = Pick<
  GridOfPage,
  'foundTableOutlines' | 'filteredTableOutlines' | 'areTablesRead' | 'rows' | 'columnHeaders' | 'body' | 'latestRevisionByAgent'
>;
type RowOfGrid = GridOfTableLooks['rows'][number];
type HeaderStyleKey = (typeof TABLE_HEADER_STYLE_KEYS)[number];
/** The computed styles of a header cell that change when a table is found or lost. */
export type HeaderStyles = Record<HeaderStyleKey, string>;
/** The styles of a table's header cells as last drawn, by row and column key. */
export type HeaderLooks = ReadonlyMap<string, HeaderStyles>;
/** How a found table's look changes: it comes (from a filter, settling once read, or fading in) or it goes. */
export type TableLookChange = { kind: 'comes'; way: ComingWay } | { kind: 'goes' };
type ComingWay = 'from-filter' | 'settle' | 'fade';
/** A found table whose look is changing, with the looks of its header before the change. */
export interface TableLookTransition {
  key: string;
  outline: FoundTableOutline;
  change: TableLookChange;
  id: number;
  before: HeaderLooks;
}
/** The grid and the lines last drawn. */
export interface TableLooksDrawn {
  grid: GridOfTableLooks;
  lines: LinesOnShow | null;
}
/** The grid last drawn, where it was scrolled to, and the tables whose look is changing. */
export interface TableLookState {
  drawn: TableLooksDrawn | null;
  view: string | null;
  inMotion: readonly TableLookTransition[];
}
/** The opacity and shadow a table's line shows now. */
export type TableLineStyle = { opacity: string; boxShadow: string };
interface TableLineToAnimate {
  element: Element;
  asNow: TableLineStyle | null;
  comesLater: boolean;
}
interface TableTransitionParts {
  lines: TableLineToAnimate[];
  covers: Element[];
  cells: [string, Element][];
}
interface TableTransitionSnapshot {
  lines: TableLineToAnimate[];
  covers: { element: Element; onHeader: Element[] }[];
  cells: { element: Element; was: HeaderStyles }[];
}
/** The durations and the curve the looks of tables change with. */
export interface TableMotionTiming {
  snap: number;
  base: number;
  slow: number;
  curve: string;
}
interface TableTransitionSteps<Found, Read> {
  find: (transition: TableLookTransition) => Found;
  takeOff: () => void;
  read: (transition: TableLookTransition, found: Found) => Read;
  play: (transition: TableLookTransition, read: Read) => void;
}

export function cancelTableLookAnimations(animations: Iterable<Animation>) {
  for (let animation of animations) {
    pausedTableAnimations.delete(animation);
    animation.cancel();
  }
}
export function finishPausedTableAnimations(animations: Iterable<Animation>) {
  for (let animation of animations) if (pausedTableAnimations.delete(animation)) animation.finish();
}
/** Holds an animation until the frames come steadily, then starts it from that frame; finishes it at once in a hidden page. */
export function queueTableLookAnimation(animation: Animation, win: Window) {
  if (win.document.hidden) return animation.finish();
  animation.pause();
  pausedTableAnimations.add(animation);
  win.setTimeout(() => finishPausedTableAnimations([animation]), 1600);
  let queued = animationsWaitingForFrames.get(win);
  if (queued !== undefined) return void queued.push(animation);
  animationsWaitingForFrames.set(win, [animation]);
  let firstFrameAt: number | null = null;
  let lastFrameAt = 0;
  let onFrame = (frameAt: number) => {
    if (firstFrameAt !== null && (frameAt - lastFrameAt <= 36 || frameAt - firstFrameAt >= 250)) {
      for (let waiting of animationsWaitingForFrames.get(win) ?? [])
        if (pausedTableAnimations.delete(waiting)) waiting.startTime = waiting.timeline?.currentTime ?? null;
      return void animationsWaitingForFrames.delete(win);
    }
    firstFrameAt ??= frameAt;
    lastFrameAt = frameAt;
    win.requestAnimationFrame(onFrame);
  };
  win.requestAnimationFrame(onFrame);
}
/** Whether none of the outline's rows, or none of its columns, in `gridOfOutline` were drawn in `otherGrid`. */
export function areOutlineLinesUnseenIn(
  otherGrid: Pick<GridOfTableLooks, 'rows' | 'columnHeaders'>,
  { cells }: Pick<FoundTableOutline, 'cells'>,
  gridOfOutline: Pick<GridOfTableLooks, 'rows' | 'columnHeaders'>,
): boolean {
  let rowKeys = new Set(otherGrid.rows.map(({ key }) => key));
  let columnKeys = new Set(otherGrid.columnHeaders.map(({ key }) => key));
  return (
    !gridOfOutline.rows.some(
      ({ key, rowNumber }) => isInTableSpan(rowNumber - 1, cells.topRowIndex, cells.rowCount) && rowKeys.has(key),
    ) ||
    !gridOfOutline.columnHeaders.some(
      ({ key, columnNumber }) =>
        isInTableSpan(columnNumber - 1, cells.leftColumnIndex, cells.columnCount) && columnKeys.has(key),
    )
  );
}
/** The state after `drawn`: the found tables that came or went since the grid before it, unless the grid scrolled or slid. */
export function compareTableLooks(
  state: TableLookState,
  drawn: TableLooksDrawn,
  headerLooksOf: (outline: FoundTableOutline) => HeaderLooks,
): TableLookState {
  let drawnBefore = state.drawn;
  let outlinesNow = drawn.grid.foundTableOutlines;
  let view = gridScrollPositionKey(drawn);
  if (drawnBefore?.grid.foundTableOutlines === outlinesNow && view === state.view && state.inMotion.length === 0)
    return { ...state, drawn };
  let stateNow: TableLookState = { drawn, view, inMotion: NO_TABLE_TRANSITIONS };
  let [linesBefore, linesNow] = [drawnBefore?.lines ?? null, drawn.lines];
  if (view !== state.view || drawnBefore === null || linesBefore === null || linesNow === null) return stateNow;
  if (linesBefore.rows.order !== linesNow.rows.order || linesBefore.columns.order !== linesNow.columns.order) return stateNow;
  if (slideBetween({ grid: drawnBefore.grid, lines: linesBefore }, { grid: drawn.grid, lines: linesNow }) !== null)
    return stateNow;
  let outlinesBefore = drawnBefore.grid.foundTableOutlines;
  let comingOutlines = outlinesNow.filter(isOutlineNotIn(outlinesBefore));
  let goingOutlines = outlinesBefore.filter(isOutlineNotIn(outlinesNow));
  let transitionOf = (outline: FoundTableOutline, change: TableLookChange): TableLookTransition => ({
    key: outline.tableKey,
    outline,
    change,
    id: (tableTransitionSequence += 1),
    before: headerLooksOf(outline),
  });
  let inMotion: TableLookTransition[] = [
    ...state.inMotion.flatMap((transition) => {
      let outline = outlinesNow.find(({ tableKey }) => tableKey === transition.key);
      if (transition.change.kind === 'goes') return outline === undefined ? [transition] : [];
      return outline === undefined ? [] : [{ ...transition, outline }];
    }),
    ...comingOutlines.flatMap((outline) => {
      if (
        goingOutlines.some((going) => areOutlinesOverlapping(going, outline)) ||
        areOutlineLinesUnseenIn(drawnBefore.grid, outline, drawn.grid)
      )
        return [];
      let way: ComingWay = drawnBefore.grid.filteredTableOutlines.some((filtered) => isSameOutlineOrigin(filtered, outline))
        ? 'from-filter'
        : drawnBefore.grid.areTablesRead
          ? 'settle'
          : 'fade';
      return [transitionOf(outline, { kind: 'comes', way })];
    }),
    ...goingOutlines.flatMap((outline) =>
      comingOutlines.some((coming) => areOutlinesOverlapping(coming, outline)) ||
      drawn.grid.filteredTableOutlines.some((filtered) => isSameOutlineOrigin(filtered, outline)) ||
      areOutlineLinesUnseenIn(drawn.grid, outline, drawnBefore.grid)
        ? []
        : [transitionOf(outline, { kind: 'goes' })],
    ),
  ];
  return inMotion.length === 0 ? stateNow : { ...stateNow, inMotion };
}
/** The header cells of a table in sight, by row and column key. */
export function visibleTableHeaderElements(
  root: ParentNode,
  { rows, columnHeaders }: Pick<GridOfTableLooks, 'rows' | 'columnHeaders'>,
  { cells, rowCountOfHeader }: Pick<FoundTableOutline, 'cells' | 'rowCountOfHeader'>,
): [string, Element][] {
  let columnKeys = new Map(columnHeaders.map(({ key, columnNumber }) => [columnNumber - 1, key]));
  return rows.flatMap(({ key, rowNumber }) => {
    if (!isInTableSpan(rowNumber - 1, cells.topRowIndex, rowCountOfHeader)) return [];
    let row = root.querySelector(`.sheet-rows > [data-row="${CSS.escape(key)}"]`);
    return [...(row?.children ?? [])].flatMap((element): [string, Element][] => {
      let columnIndex = Number(element.getAttribute('aria-colindex')) - 2;
      return isInTableSpan(columnIndex, cells.leftColumnIndex, cells.columnCount)
        ? [[`${key} ${columnKeys.get(columnIndex) ?? ''}`, element]]
        : [];
    });
  });
}
export function animateTableTransition(
  change: TableLookChange,
  { lines, covers, cells }: TableTransitionSnapshot,
  { snap, base, slow, curve: easing }: TableMotionTiming,
): Animation[] {
  let timingOf = (duration: number, fill: FillMode = 'backwards'): KeyframeAnimationOptions => ({
    id: TABLE_LOOK_ANIMATION,
    duration,
    easing,
    fill,
  });
  let duration = change.kind === 'goes' || hasRemainingTableLine({ lines }) ? base : change.way === 'settle' ? slow
        : snap;
  return [
    ...lines.flatMap(({ element, asNow, comesLater }) => {
      if (change.kind === 'goes') return [element.animate([asNow ?? {}, { opacity: 0 }], timingOf(duration, 'both'))];
      if (asNow !== null) return [element.animate([asNow, {}], timingOf(duration))];
      if (comesLater) return [];
      if (change.way === 'from-filter')
        return [element.animate([{ boxShadow: `var(${FILTERED_TABLE_TRANSITION_LINE})` }, {}], timingOf(duration))];
      return [
        element.animate(
          [{ opacity: 0, ...(change.way === 'settle' && { boxShadow: `var(${FOUND_TABLE_TRANSITION_LINE})` }) }, {}],
          timingOf(duration),
        ),
      ];
    }),
    ...covers.flatMap(({ element, onHeader }) => [
      element.animate([{}, { opacity: 0 }], timingOf(duration, 'both')),
      ...onHeader.map((seam) => seam.animate([{ backgroundColor: 'var(--sheet-found-table-header)' }, {}], timingOf(base))),
    ]),
    ...cells.map(({ element, was }) => element.animate([was, {}], timingOf(duration))),
  ];
}
export function getTableTransitionParts(
  { key, outline, id }: TableLookTransition,
  root: ParentNode,
  grid: Pick<GridOfTableLooks, 'rows' | 'columnHeaders'>,
): TableTransitionParts {
  return {
    lines: [...root.querySelectorAll(`.sheet-own-filter-outline[data-of-table="${CSS.escape(key)}"]`)].map((element) => ({
      element,
      asNow: hasTableLookAnimation(element) ? readTableLineStyle(element) : null,
      comesLater: element.hasAttribute('data-comes-later'),
    })),
    covers: [...root.querySelectorAll(`.sheet-what-look-replaced[data-of-look="${id}"]`)],
    cells: visibleTableHeaderElements(root, grid, outline),
  };
}
/** Finds every transition's elements, takes off the animations no longer wanted, reads them all, then plays them all. */
export function measureTableTransitions<Found, Read>(
  transitions: readonly TableLookTransition[],
  steps: TableTransitionSteps<Found, Read>,
) {
  let found = transitions.map((transition): [TableLookTransition, Found] => [transition, steps.find(transition)]);
  steps.takeOff();
  let read = found.map(([transition, parts]): [TableLookTransition, Read] => [transition, steps.read(transition, parts)]);
  for (let [transition, snapshot] of read) steps.play(transition, snapshot);
}
export function readTableMotionTiming(element: Element): TableMotionTiming {
  let { duration, easing } = slideTimingOf(element);
  return (tableMotionTiming ??= {
    snap: readCssDurationPx(computedTableStyle(element), '--ui-dur-snap', 120),
    base: duration,
    slow: readCssDurationPx(computedTableStyle(element), '--ui-dur-slow', 450),
    curve: easing,
  });
}
/** The found tables whose look is changing in the grid drawn now; none while motion is reduced. */
export function useTableTransitions(
  grid: GridOfTableLooks,
  lines: LinesOnShow | null,
  isMotionReduced: boolean,
  zoomed: Element | null,
): readonly TableLookTransition[] {
  let isMoving = !isMotionReduced;
  let [state, setState] = React.useState<TableLookState>(INITIAL_TABLE_LOOK_STATE);
  if (isMoving && state.drawn?.grid !== grid) setState(tableLookChangesOf(state, { grid, lines }, zoomed));
  if (!isMoving && state !== INITIAL_TABLE_LOOK_STATE) setState(INITIAL_TABLE_LOOK_STATE);
  let { inMotion } = state;
  let endTransition = React.useCallback(
    (id: number) =>
      setState((stateNow) =>
        stateNow.inMotion.some((transition) => transition.id === id)
          ? { ...stateNow, inMotion: stateNow.inMotion.filter((transition) => transition.id !== id) }
          : stateNow,
      ),
    [],
  );
  let lastPlayedIdRef = React.useRef(0);
  let animationsRef = React.useRef(new Map<number, Animation[]>());
  React.useLayoutEffect(() => {
    let win = zoomed?.ownerDocument.defaultView ?? null;
    if (zoomed === null || win === null) return;
    zoomed.toggleAttribute('data-table-look-plays', inMotion.length > 0);
    zoomed.toggleAttribute(
      'data-table-look-comes',
      inMotion.some(({ change }) => change.kind === 'comes' && change.way === 'settle'),
    );
    measureTableTransitions(
      inMotion.filter(({ id }) => id > lastPlayedIdRef.current),
      {
        find: (transition) => getTableTransitionParts(transition, zoomed, grid),
        takeOff: () => {
          for (let [id, animations] of animationsRef.current) {
            if (inMotion.some((transition) => transition.id === id)) continue;
            cancelTableLookAnimations(animations);
            animationsRef.current.delete(id);
          }
        },
        read: snapshotTableTransitionParts,
        play: (transition, snapshot) => {
          lastPlayedIdRef.current = transition.id;
          let animations = animateTableTransition(transition.change, snapshot, readTableMotionTiming(zoomed));
          animationsRef.current.set(transition.id, animations);
          let isFadingIn = transition.change.kind === 'comes' && transition.change.way === 'fade';
          if (!hasRemainingTableLine(snapshot) && !isFadingIn) for (let animation of animations) queueTableLookAnimation(animation, win);
          void Promise.allSettled(animations.map(({ finished }) => finished)).then(() => endTransition(transition.id));
        },
      },
    );
  }, [inMotion, grid, zoomed, endTransition]);
  React.useLayoutEffect(
    () => () => {
      for (let animations of animationsRef.current.values()) finishPausedTableAnimations(animations);
      for (let attribute of ['data-table-look-plays', 'data-table-look-comes']) zoomed?.removeAttribute(attribute);
    },
    [zoomed],
  );
  return isMoving ? inMotion : NO_TABLE_TRANSITIONS;
}
export interface TableTransitionCoversProps {
  inMotion: readonly TableLookTransition[];
  grid: Pick<GridOfTableLooks, 'body' | 'columnHeaders' | 'rows'>;
}
/** Covers over a table whose look changes, standing for the look it is leaving, split at the foot of its header. */
export function TableTransitionCovers({ inMotion, grid: { body, columnHeaders, rows } }: TableTransitionCoversProps) {
  return <>{inMotion.flatMap(({ id, outline, change }) => {
      if ((change.kind === 'comes' && change.way === 'from-filter') || hasPaintedTableCells(outline, rows)) return [];
      let { leftColumnIndex, columnCount } = outline.cells;
      let seams = columnHeaders
        .filter(({ columnNumber }) => isInTableSpan(columnNumber - 1, leftColumnIndex, columnCount - 1))
        .map(({ left, width }) => left + width - 1)
        .filter((seam) => seam >= outline.left && seam < outline.left + outline.width - 1);
      let headerHeight = tableHeaderHeight(outline, rows);
      return [
        { isOnHeader: true, top: outline.top, height: headerHeight },
        { isOnHeader: false, top: outline.top + headerHeight, height: outline.height - headerHeight },
      ].flatMap(({ isOnHeader, top, height }) =>
        height <= 0
          ? []
          : [
              (<div key={`${id} ${isOnHeader}`} aria-hidden className="sheet-what-look-replaced" data-of-look={id} data-lines={change.kind === 'comes' ? 'go' : 'come'} data-is-on-header={isOnHeader || undefined} style={{
                    left: body.left + outline.left,
                    top: body.top + top,
                    width: outline.width - 1,
                    height: height - 1,
                  }}>{seams.map((seam) => <i key={seam} style={{ left: seam - outline.left }} />)}</div>),
            ],
      );
    })}</>;
}
/** The found outlines with those of tables that are going still drawn, until they have faded. */
export function remainingTableOutlines(
  outlines: readonly FoundTableOutline[],
  inMotion: readonly TableLookTransition[],
): readonly FoundTableOutline[] {
  let going = inMotion.flatMap(({ change, outline }) => (change.kind === 'goes' ? [outline] : []));
  return going.length === 0 ? outlines : [...outlines, ...going];
}
export interface TableLookTransitionsProps {
  grid: GridOfTableLooks;
  lines: LinesOnShow | null;
}
/** The outlines of the tables found in sight, fading in as a table is found and out as it is lost. */
export function TableLookTransitions({ grid, lines }: TableLookTransitionsProps) {
  let [marker, setMarker] = React.useState<HTMLElement | null>(null);
  let inMotion = useTableTransitions(grid, lines, useReducedMotion(), marker?.closest('.sheet-grid-zoomed') ?? null);
  let outlines = React.useMemo(
    () => remainingTableOutlines(grid.foundTableOutlines, inMotion),
    [grid.foundTableOutlines, inMotion],
  );
  return <><i ref={setMarker} hidden /><TableTransitionCovers inMotion={inMotion} grid={grid} /><FilterTableOutlines outlines={outlines} body={grid.body} areOfFoundTables latestRevisionByAgent={grid.latestRevisionByAgent} /></>;
}

/**
 * The state after `drawn`, with the header looks of the found tables as they were read from the page. A table coming
 * from a filter does not move while the own filter bar rests over it.
 */
export function tableLookChangesOf(state: TableLookState, drawn: TableLooksDrawn, zoomed: Element | null): TableLookState {
  let changes = compareTableLooks(state, drawn, (outline) =>
    zoomed === null || state.drawn === null
      ? EMPTY_HEADER_LOOKS
      : new Map(visibleTableHeaderElements(zoomed, state.drawn.grid, outline).map(([cellKey, element]) => [cellKey, readTableHeaderStyles(element)])),
  );
  if (
    !(
      changes.inMotion.some(isComingFromFilter) &&
      (zoomed?.ownerDocument.querySelector(RESTING_OWN_FILTER_BAR_SELECTOR) ?? null) !== null
    )
  )
    return changes;
  return {
    ...changes,
    inMotion: changes.inMotion.filter((transition) => !isComingFromFilter(transition)),
  };
}
const animationsWaitingForFrames = new WeakMap<Window, Animation[]>();
const pausedTableAnimations = new WeakSet<Animation>();
const EMPTY_HEADER_LOOKS: HeaderLooks = new Map();
export const NO_TABLE_TRANSITIONS: readonly TableLookTransition[] = [];
export const INITIAL_TABLE_LOOK_STATE: TableLookState = {
  drawn: null,
  view: null,
  inMotion: NO_TABLE_TRANSITIONS,
};
export const gridScrollPositionKey = ({ lines }: Pick<TableLooksDrawn, 'lines'>): string | null =>
  lines === null ? null : `${lines.sheetId} ${lines.rows.scroll} ${lines.columns.scroll}`;
export const isSameOutlineOrigin = (outline: Pick<TableOutline, 'left' | 'top'>, other: Pick<TableOutline, 'left' | 'top'>): boolean =>
  outline.left === other.left && outline.top === other.top;
type OutlineWithCells = Pick<FoundTableOutline, 'left' | 'top' | 'width' | 'height' | 'cells'>;
export const areOutlinesOverlapping = (outline: OutlineWithCells, other: OutlineWithCells): boolean =>
  (outline.left < other.left + other.width &&
    other.left < outline.left + outline.width &&
    outline.top < other.top + other.height &&
    other.top < outline.top + outline.height) ||
  (outline.cells.rowCount === other.cells.rowCount && outline.cells.columnCount === other.cells.columnCount);
export const isInTableSpan = (index: number, first: number, count: number): boolean => index >= first && index < first + count;
const isOutlineNotIn =
  (outlines: readonly Pick<TableOutline, 'tableKey'>[]) =>
  (outline: Pick<TableOutline, 'tableKey'>): boolean =>
    outlines.every(({ tableKey }) => tableKey !== outline.tableKey);
let tableTransitionSequence = 0;
const TABLE_HEADER_STYLE_KEYS = ['backgroundColor', 'color', 'borderBottomColor', 'boxShadow'] as const;
const computedTableStyle = (element: Element): CSSStyleDeclaration =>
  (element.ownerDocument.defaultView ?? window).getComputedStyle(element);
const readTableHeaderStyles = (element: Element): HeaderStyles => {
  let style = computedTableStyle(element);
  return {
    backgroundColor: style.backgroundColor,
    color: style.color,
    borderBottomColor: style.borderBottomColor,
    boxShadow: style.boxShadow,
  };
};
const TABLE_LOOK_ANIMATION = 'table-look';
const hasTableLookAnimation = (element: Element): boolean =>
  element.getAnimations().some((animation) => animation.id === TABLE_LOOK_ANIMATION);
const FOUND_TABLE_TRANSITION_LINE = '--sheet-line-of-found-table-before-it-settles';
const FILTERED_TABLE_TRANSITION_LINE = '--sheet-line-and-shadow-of-filtered-table';
const hasRemainingTableLine = ({ lines }: { lines: readonly Pick<TableLineToAnimate, 'asNow'>[] }): boolean =>
  lines.some(({ asNow }) => asNow !== null);
const readTableLineStyle = (element: Element): TableLineStyle => {
  let { opacity, boxShadow } = computedTableStyle(element);
  return { opacity, boxShadow };
};
const snapshotTableTransitionParts = (
  { before }: Pick<TableLookTransition, 'before'>,
  { lines, covers, cells }: TableTransitionParts,
): TableTransitionSnapshot => ({
  lines,
  covers: covers.map((element) => ({
    element,
    onHeader: element.matches('[data-is-on-header][data-lines="come"]') ? [...element.children] : [],
  })),
  cells: cells.flatMap(([cellKey, element]) => {
    let was = before.get(cellKey);
    let now = readTableHeaderStyles(element);
    return was !== undefined && TABLE_HEADER_STYLE_KEYS.some((styleKey) => was[styleKey] !== now[styleKey]) ? [{ element, was }] : [];
  }),
});
let tableMotionTiming: TableMotionTiming | null = null;

export const RESTING_OWN_FILTER_BAR_SELECTOR = '.sheet-own-filter-bar[data-is-at-rest]';

export const isComingFromFilter = ({ change }: Pick<TableLookTransition, 'change'>): boolean =>
  change.kind === 'comes' && change.way === 'from-filter';
export const tableHeaderHeight = (
  { cells, rowCountOfHeader }: Pick<FoundTableOutline, 'cells' | 'rowCountOfHeader'>,
  rows: readonly Pick<RowOfGrid, 'rowNumber' | 'height'>[],
): number =>
  rows.reduce(
    (height, { rowNumber, height: rowHeight }) =>
      isInTableSpan(rowNumber - 1, cells.topRowIndex, rowCountOfHeader) ? height + rowHeight : height,
    0,
  );
export const hasPaintedTableCells = (
  { cells }: Pick<FoundTableOutline, 'cells'>,
  rows: readonly Pick<RowOfGrid, 'rowNumber' | 'cells'>[],
): boolean =>
  rows.some(
    (row) =>
      isInTableSpan(row.rowNumber - 1, cells.topRowIndex, cells.rowCount) &&
      row.cells.some(
        ({ columnNumber, paints }) =>
          paints.fill !== null && isInTableSpan(columnNumber - 1, cells.leftColumnIndex, cells.columnCount),
      ),
  );
