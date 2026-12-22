import * as React from 'react';
import { prefersReducedMotion, useReducedMotion } from '../kit/platform.ts';
import { clipBoxToShown } from '../grid/view-boxes.ts';
import { frozenOverlayEdges } from '../view/frozen-cell-coverage.ts';
import { frameSchedulerOf } from '../grid/frame-scheduler.ts';
import { CHANGE_HOLD_BASE_MS, CHANGE_HOLD_MAX_GROWTH_MS, CHANGE_HOLD_PER_CELL_MS, CHANGE_HOLD_TAIL_MS } from './changes-by-agent.ts';
import { ariaIndex } from '../grid/cell-drawing.tsx';
import { NO_CELLS_AS_BEFORE, boxInBody } from '../grid/grid-drawing.tsx';
import type { CellAsBefore, DrawnCell, DrawnRow } from '../grid/grid-drawing.tsx';
import { LINES_SLIDE_ANIMATION_ID } from '../grid/lines-slide.ts';
import { DEFAULT_CELL_FORMAT } from '../model/cell-format.ts';
import { cellColorsOfFormat } from '../format/cell-colors.ts';
import type { PaneRect } from '../grid/geometry.ts';
import type { DrawnBox } from '../grid/view-boxes.ts';
import type { CellArea } from '../selection/model.ts';
import type { ShiftOfView } from '../state/controller.ts';
import type { GridView } from '../grid/grid-view.ts';
import type { WaitOnPerson } from './activity.ts';
/** Of the drawn grid, what the light of the agent's work is drawn over. */
export type GridOfChangesLit = Pick<
  GridView,
  | 'rows'
  | 'marksOnChangesByAgent'
  | 'marksOfFixes'
  | 'latestRevisionByAgent'
  | 'changesAskedFor'
  | 'selectionBox'
  | 'body'
  | 'widthUnderSideCard'
  | 'roomOfAgentAtWork'
  | 'areGridlinesHidden'
  | 'endOfFrozenColumns'
  | 'endOfFrozenRows'
>;
/** A mark on the cells the agent changed, as the grid draws it. */
export interface ChangeMarkDrawn {
  key: string;
  revision: number;
  box: DrawnBox;
  area: CellArea;
  /** The box of the change's own cells, when the mark took in changes close by. */
  ownBox: PaneRect | null;
  /** The box the mark had before it grew to take this change in. */
  grewFrom: PaneRect | null;
  joinedRevisions: number[];
}
/** Of the drawn grid, what the changes of the agent come in over. */
export interface GridOfChangesComingIn {
  rows: readonly DrawnRow[];
  marksOnChangesByAgent: readonly ChangeMarkDrawn[];
  yetToGlide: ShiftOfView | null;
  latestRevisionByAgent: number;
  changesAskedFor: number;
}
/** How far the room of a mark is to reach, and by when. */
export interface ReachNeeded {
  size: number;
  neededAfterMs: number;
}
/** A step the room of a mark opens by: how far, from when, and for how long. */
export interface OpeningStep {
  opensBy: number;
  beginsAfterMs: number;
  takesMs: number;
}
/** A cell whose new text comes in, and when. */
export interface CellComingIn {
  rowNumber: number;
  columnNumber: number;
  comesAfterMs: number;
}
/** How a change of the agent comes in: the steps its room opens by, the cells as their text comes, and the cells kept as before until then. */
export interface ComingInPlan {
  stepsRight: OpeningStep[];
  stepsDown: OpeningStep[];
  cells: CellComingIn[];
  cellsAsBefore: CellAsBefore[];
}
/** The cells kept as before, and the grid they were worked out for. */
interface CellsAsBeforeHeld {
  drawn: GridOfChangesComingIn;
  cellsAsBefore: readonly CellAsBefore[];
}
/** A padding of a mark's room that opens, and the steps it opens by. */
type OpeningPart = [padding: 'paddingRight' | 'paddingBottom', steps: OpeningStep[]];
export function openingSteps(reaches: ReachNeeded[], wholeSize: number): OpeningStep[] {
  return reaches.flatMap((reach, index) => {
    let nextReach = reaches[index + 1];
    if (nextReach === undefined) return [];
    let gapMs = nextReach.neededAfterMs - reach.neededAfterMs;
    let takesMs = Math.min(nextReach.neededAfterMs, Math.max(CHANGE_HOLD_BASE_MS, STEP_DURATION_SHARE * gapMs));
    return [
      {
        opensBy: (index + 2 === reaches.length ? wholeSize : nextReach.size) - reach.size,
        beginsAfterMs: nextReach.neededAfterMs - takesMs,
        takesMs,
      },
    ];
  });
}
export function comingInPlan(mark: ChangeMarkDrawn, rows: readonly DrawnRow[], cellsBefore: Map<string, DrawnCell>): ComingInPlan | null {
  let { revision, box, area, grewFrom } = mark;
  let ownBox = mark.ownBox ?? box;
  let rowsInChange = rows
    .filter((row) => isInChangeSpan(row.rowNumber, area.topRowIndex, area.rowCount))
    .map(
      (row) => ({
        row,
        cells: row.cells.filter((cell) => isInChangeSpan(cell.columnNumber, area.leftColumnIndex, area.columnCount)),
      }),
    );
  let firstRow = rowsInChange[0];
  if (firstRow === undefined || firstRow.cells.length === 0) return null;
  let cellCount = rowsInChange.reduce((count, { cells }) => count + cells.length, 0);
  let msPerRow = Math.min(CHANGE_HOLD_MAX_GROWTH_MS, cellCount * CHANGE_HOLD_PER_CELL_MS) / rowsInChange.length;
  let growsFromSameCorner = grewFrom === null || (grewFrom.left === box.left && grewFrom.top === box.top);
  let growthHoldMs =
    grewFrom !== null && growsFromSameCorner && (grewFrom.width < box.width || grewFrom.height < box.height) ? CHANGE_HOLD_BASE_MS : 0;
  let comesAfterMs = (rowInChange: number, cell: Pick<DrawnCell, 'left'>) =>
    growthHoldMs + msPerRow * (rowInChange + clampToSize(cell.left - ownBox.left, ownBox.width) / ownBox.width);
  return {
    stepsRight: !growsFromSameCorner
      ? []
      : openingSteps(
          withGrownFrom(
            grewFrom?.width,
            firstRow.cells.map(
              (cell) => ({
                size: clampToSize(cell.left + cell.width - box.left, box.width),
                neededAfterMs: comesAfterMs(0, cell),
              }),
            ),
          ),
          box.width,
        ),
    stepsDown: !growsFromSameCorner
      ? []
      : openingSteps(
          withGrownFrom(
            grewFrom?.height,
            rowsInChange.map(
              ({ row }, rowInChange) => ({
                size: clampToSize(row.top + row.height - box.top, box.height),
                neededAfterMs: growthHoldMs + msPerRow * rowInChange,
              }),
            ),
          ),
          box.height,
        ),
    cells: rowsInChange.flatMap(
      ({ row, cells }, rowInChange) =>
        cells
          .filter((cell) => cell.text !== '' && cellsBefore.get(cellKeyInRow(row, cell))?.text !== cell.text)
          .map(
            (cell) => ({
              rowNumber: row.rowNumber,
              columnNumber: cell.columnNumber,
              comesAfterMs: comesAfterMs(rowInChange, cell),
            }),
          ),
    ),
    cellsAsBefore: rowsInChange.flatMap(
      ({ row, cells }, rowInChange) =>
        cells.flatMap((cell) => {
          let cellBefore = cellsBefore.get(cellKeyInRow(row, cell)) ?? blankDrawnCell(cell);
          if (!(cellBefore.text !== '' && cellBefore.text !== cell.text) && cellLooksKey(cellBefore) === cellLooksKey(cell)) return [];
          let goesAfterMs = comesAfterMs(rowInChange, cell);
          return [
            {
              keyOfMark: mark.key,
              revision,
              rowKey: row.key,
              cell: cellBefore,
              goesAfterMs,
            },
          ];
        }),
    ),
  };
}
export function scrollKeyOfRows({ rows }: Pick<GridOfChangesComingIn, 'rows'>): string {
  let frozenBottom = Math.max(0, ...rows.flatMap((row) => (row.isFrozen ? row.top + row.height : [])));
  let firstRowScrolled = rows.find(({ isFrozen, top, height }) => !isFrozen && top + height > frozenBottom);
  let cells = firstRowScrolled?.cells ?? [];
  let frozenRight = Math.max(
    0,
    ...cells.flatMap((cell) => (cell.frozenBy === 'column' ? cell.left + cell.width : [])),
  );
  let firstCellScrolled = cells.find(
    ({ left, width, frozenBy }) => frozenBy !== 'column' && left + width > frozenRight,
  );
  return [firstRowScrolled?.rowNumber, firstRowScrolled?.top, firstCellScrolled?.columnNumber, firstCellScrolled?.left].join();
}
export function movedByGlideAlone(drawn: GridOfChangesComingIn, before: GridOfChangesComingIn): boolean {
  let [{ x: glideX, y: glideY }, { x: glideXBefore, y: glideYBefore }] = [drawn.yetToGlide ?? NO_GLIDE, before.yetToGlide ?? NO_GLIDE];
  let rowsBefore = new Map(before.rows.map((row): [string, DrawnRow] => [row.key, row]));
  let row = drawn.rows.find(({ key, isFrozen }) => !isFrozen && rowsBefore.get(key)?.isFrozen === false);
  let rowBefore = row === undefined ? undefined : rowsBefore.get(row.key);
  if (row === undefined || rowBefore === undefined) return false;
  let cellsBefore = new Map(rowBefore.cells.map((cell): [string, DrawnCell] => [cell.key, cell]));
  let cell = row.cells.find(
    ({ key, frozenBy }) =>
      frozenBy !== 'column' && cellsBefore.has(key) && cellsBefore.get(key)?.frozenBy !== 'column',
  );
  let cellBefore = cell === undefined ? undefined : cellsBefore.get(cell.key);
  return (
    cell !== undefined &&
    cellBefore !== undefined &&
    row.rowNumber === rowBefore.rowNumber &&
    cell.columnNumber === cellBefore.columnNumber &&
    isWithinHalfPixel(row.top - glideY, rowBefore.top - glideYBefore) &&
    isWithinHalfPixel(cell.left - glideX, cellBefore.left - glideXBefore)
  );
}
export function marksMovedOrResized(drawn: GridOfChangesComingIn, before: GridOfChangesComingIn): ChangeMarkDrawn[] {
  let isGlideAlone = (drawn.yetToGlide !== null || before.yetToGlide !== null) && movedByGlideAlone(drawn, before);
  let hasScrolled = !isGlideAlone && scrollKeyOfRows(drawn) !== scrollKeyOfRows(before);
  let [glide, glideBefore] = [drawn.yetToGlide ?? NO_GLIDE, before.yetToGlide ?? NO_GLIDE];
  let staysPut = (edge: number, edgeBefore: number, axis: keyof ShiftOfView, shownEdge: number) =>
    isWithinHalfPixel(edge - glide[axis], edgeBefore - glideBefore[axis]) || (isWithinHalfPixel(edge, edgeBefore) && edge <= shownEdge);
  return drawn.marksOnChangesByAgent.filter(({ key, box }) => {
    let boxBefore = before.marksOnChangesByAgent.find((markBefore) => markBefore.key === key)?.box;
    if (boxBefore === undefined) return false;
    if (!isGlideAlone) return hasScrolled || boxBefore.width !== box.width || boxBefore.height !== box.height;
    let { showsIn } = box;
    return (
      !staysPut(box.left + box.width, boxBefore.left + boxBefore.width, 'x', showsIn.left + showsIn.width) ||
      !staysPut(box.top + box.height, boxBefore.top + boxBefore.height, 'y', showsIn.top + showsIn.height)
    );
  });
}
export function animateComingIn(
  container: ParentNode,
  markKey: string,
  plan: ComingInPlan,
  cellsComing: Set<Element>,
  runningByCell: Map<Element, Animation[]>,
): void {
  let animatedParts: OpeningPart[] = [
    ['paddingRight', plan.stepsRight],
    ['paddingBottom', plan.stepsDown],
  ];
  for (let room of roomsOfChangeMark(container, markKey))
    for (let [padding, steps] of animatedParts)
      for (let { opensBy, beginsAfterMs, takesMs } of steps)
        room.animate(
          {
            [padding]: [`${opensBy}px`, '0px'],
          },
          {
            delay: beginsAfterMs,
            duration: takesMs,
            fill: 'backwards',
            easing: CHANGE_STEP_EASING,
            composite: 'add',
          },
        );
  let cellsByRowNumber = new Map<number, Element[]>();
  for (let { rowNumber, columnNumber, comesAfterMs } of plan.cells) {
    if (!cellsByRowNumber.has(rowNumber)) {
      let rowElement = container.querySelector(`.sheet-rows > .sheet-row[aria-rowindex="${ariaIndex(rowNumber)}"]`);
      cellsByRowNumber.set(rowNumber, [...(rowElement?.children ?? [])]);
    }
    let cellElement = cellsByRowNumber
      .get(rowNumber)
      ?.find((element) => element.getAttribute('aria-colindex') === `${ariaIndex(columnNumber)}`);
    if (cellElement === undefined || cellsComing.has(cellElement)) continue;
    cellsComing.add(cellElement);
    for (let running of runningByCell.get(cellElement) ?? []) running.finish();
    let linksAmongText = cellElement.querySelectorAll('.sheet-text-that-runs-on .sheet-link-among-text');
    let animations = [cellElement, ...cellElement.children, ...linksAmongText].map(
      (part) =>
        part.animate(
          part === cellElement || part.matches('.sheet-text-that-runs-on')
            ? [
                {
                  color: 'transparent',
                },
                {},
              ]
            : {
                opacity: [0, 1],
              },
          {
            delay: comesAfterMs,
            duration: CHANGE_HOLD_TAIL_MS,
            fill: 'backwards',
            easing: 'ease-out',
          },
        ),
    );
    runningByCell.set(cellElement, animations);
  }
  for (let cellAsBefore of container.querySelectorAll<HTMLElement>(`.sheet-cell-as-before[data-mark="${markKey}"]`))
    cellAsBefore.animate(
      {
        visibility: ['visible', 'visible'],
      },
      Number(cellAsBefore.dataset.goesAfterMs),
    );
}
export function cellsAsBeforeOf(drawn: GridOfChangesComingIn, held: CellsAsBeforeHeld): readonly CellAsBefore[] {
  let marksOnChangesByAgent = drawn.marksOnChangesByAgent;
  let newMarks = marksOnChangesByAgent.filter((mark) => mark.revision > held.drawn.latestRevisionByAgent);
  if (held.cellsAsBefore.length === 0 && newMarks.length === 0) return NO_CELLS_AS_BEFORE;
  let cellsNow = drawnCellsByKey(drawn.rows);
  let keptCellsAsBefore =
    drawn.changesAskedFor === held.drawn.changesAskedFor
      ? held.cellsAsBefore.filter(
          (cellAsBefore) =>
            marksOnChangesByAgent.some(
              ({ revision, joinedRevisions }) =>
                revision === cellAsBefore.revision || joinedRevisions.includes(cellAsBefore.revision),
            ) && cellsNow.has(cellAsBeforeKey(cellAsBefore)),
        )
      : [];
  if (newMarks.length === 0) return keptCellsAsBefore.length === 0 ? NO_CELLS_AS_BEFORE : keptCellsAsBefore;
  let cellsBefore = drawnCellsByKey(held.drawn.rows);
  let newCellsAsBefore = newMarks.flatMap((mark) => comingInPlan(mark, drawn.rows, cellsBefore)?.cellsAsBefore ?? []);
  return [
    ...new Map(
      [...keptCellsAsBefore, ...newCellsAsBefore].map((cellAsBefore): [string, CellAsBefore] => [cellAsBeforeKey(cellAsBefore), cellAsBefore]),
    ).values(),
  ];
}
export function useCellsAsBefore(drawn: GridOfChangesComingIn): readonly CellAsBefore[] {
  let [held, setHeld] = React.useState<CellsAsBeforeHeld>({
    drawn,
    cellsAsBefore: NO_CELLS_AS_BEFORE,
  });
  if (held.drawn !== drawn)
    setHeld({
      drawn,
      cellsAsBefore: cellsAsBeforeOf(drawn, held),
    });
  return held.cellsAsBefore;
}
export function useChangesComingIn(containerRef: React.RefObject<HTMLElement | null>, drawn: GridOfChangesComingIn): void {
  let previousDrawnRef = React.useRef(drawn);
  let runningByCell = React.useRef(new Map<Element, Animation[]>());
  React.useLayoutEffect(() => {
    let drawnBefore = previousDrawnRef.current;
    previousDrawnRef.current = drawn;
    let container = containerRef.current;
    if (container === null) return;
    try {
      let isAskedAnew = drawn.changesAskedFor !== drawnBefore.changesAskedFor;
      let animationsToFinish = (isAskedAnew ? drawn.marksOnChangesByAgent : marksMovedOrResized(drawn, drawnBefore))
        .flatMap(({ key }) => roomsOfChangeMark(container, key))
        .flatMap((room) => room.getAnimations().filter(({ id }) => id !== LINES_SLIDE_ANIMATION_ID));
      for (let animation of animationsToFinish) animation.finish();
      let cellsDone = [...runningByCell.current].filter(
        ([, animations]) => isAskedAnew || animations.every((animation) => animation.playState === 'finished'),
      );
      for (let [cellElement, animations] of cellsDone) {
        for (let animation of animations) animation.finish();
        runningByCell.current.delete(cellElement);
      }
      let newMarks = drawn.marksOnChangesByAgent.filter((mark) => mark.revision > drawnBefore.latestRevisionByAgent);
      if (newMarks.length === 0 || container.ownerDocument.hidden || prefersReducedMotion()) return;
      let cellsBefore = drawnCellsByKey(drawnBefore.rows);
      let cellsComing = new Set<Element>();
      newMarks.reverse();
      for (let mark of newMarks) {
        let plan = comingInPlan(mark, drawn.rows, cellsBefore);
        if (plan !== null) animateComingIn(container, mark.key, plan, cellsComing, runningByCell.current);
      }
    } catch (fault) {
      Promise.reject(fault);
    }
  });
}

/** How the cells light up while the agent works: not at all, on, held while it waits on the person, or stopped. */
export type LightOfAgentWork = 'off' | 'on' | 'held' | 'stopped';
/** Whether the cells light up for the agent's work, following its wait on the person. */
export function useChangesComingInClock(isOn: boolean, waitOnPerson: Pick<WaitOnPerson, 'now' | 'wasStopped' | 'onChanged'>): LightOfAgentWork {
  let isWaiting = React.useSyncExternalStore(waitOnPerson.onChanged, waitOnPerson.now, waitOnPerson.now),
    wasStopped = React.useSyncExternalStore(waitOnPerson.onChanged, waitOnPerson.wasStopped, waitOnPerson.wasStopped),
    areColorsForced = React.useSyncExternalStore(
      isOn ? onForcedColorsChanged : onNothingChanged,
      () => isOn && matchMedia(FORCED_COLORS_QUERY).matches,
      () => !1,
    ),
    isMotionReduced = useReducedMotion();
  if (!isOn || isMotionReduced || areColorsForced) return 'off';
  return wasStopped ? 'stopped' : isWaiting ? 'held' : 'on';
}

/** How bright the wave that rises from the foot of the cells is at a point, `secondsWaited` into the agent's work. */
export function changesComingWaveAt(x: number, y: number, { width, height }: Pick<PaneRect, 'width' | 'height'>, secondsWaited: number): number {
  let distance = Math.hypot((x - width / 2) * 0.62, y - height - 40) / 1.55,
    reach = smoothStep((secondsWaited * 260 - distance) / 165) * (1 - 0.42 * smoothStep(distance / 530));
  return softPulse(FULL_TURN * (distance / 420 - secondsWaited * 0.24) + 1.6) * reach;
}

/** What the grid tells the light of the agent's work: the drawn cells, and whether the agent works. */
export interface ChangesComingInProps {
  grid: GridOfChangesLit;
  isAgentWorking: boolean;
}
/** The cells due to light up: when each change lands, and the cells the person asked the agent about. */
export interface ChangesComingDue {
  /** By the cell's key, the second the change lands in it. */
  landsAt: Map<string, number>;
  asked: Set<string>;
}
/** Brings the cells due to light up to the grid as now drawn, from the grid as drawn before. */
export function nextChangesComingState(
  due: ChangesComingDue,
  before: ChangesComingInProps,
  { grid, isAgentWorking }: ChangesComingInProps,
  nowSeconds: number | null,
): void {
  let newMarks = grid.marksOnChangesByAgent.filter(({ revision }) => revision > before.grid.latestRevisionByAgent),
    isAskedAgain = grid.changesAskedFor !== before.grid.changesAskedFor;
  if (isAskedAgain) due.landsAt.clear();
  let hasAgentChangedMore = grid.latestRevisionByAgent > before.grid.latestRevisionByAgent;
  if (isAskedAgain || hasAgentChangedMore || !isAgentWorking) due.asked.clear();
  if (isAgentWorking && !before.isAgentWorking && grid.selectionBox !== null) {
    for (let row of grid.rows) for (let cell of row.cells) if (cell.isSelected) due.asked.add(keyOfCellInGrid(row, cell));
  }
  if (newMarks.length === 0 || nowSeconds === null) return;
  let cellsBefore = drawnCellsByKey(before.grid.rows),
    keysByPlace = new Map(
    grid.rows.flatMap((row) => row.cells.map((cell): [string, string] => [`${row.rowNumber} ${cell.columnNumber}`, keyOfCellInGrid(row, cell)])),
  );
  for (let mark of newMarks) {
    let plan = comingInPlan(mark, grid.rows, cellsBefore);
    for (let { rowKey, cell, goesAfterMs } of plan?.cellsAsBefore ?? [])
      due.landsAt.set(`${rowKey} ${cell.key}`, nowSeconds + goesAfterMs / 1000);
    for (let { rowNumber, columnNumber, comesAfterMs } of plan?.cells ?? [])
      due.landsAt.set(keysByPlace.get(`${rowNumber} ${columnNumber}`) ?? '', nowSeconds + comesAfterMs / 1000);
  }
}

/** What the canvas keeps between frames. */
interface LitCanvasState {
  was: ChangesComingInProps;
  due: ChangesComingDue;
  /** By the cell's key, how far its shimmer has come in (0 to 1). */
  waves: Map<string, number>;
  /** By the mark's key, the cells a stopped turn's changes are outlined on. */
  stoppedOn: Map<string, Set<string>>;
  stoppedAt: number;
  /** Whether the person has acted since the turn stopped, which takes the outlines away. */
  isUsed: boolean;
  /** How far the wave from the foot has come in (0 to 1). */
  rings: number;
  waitedS: number;
  lastS: number;
  wake: () => void;
}
/** A cell's frozen part, given what the overlay at the frozen lines covers. */
type FrozenBy = DrawnCell['frozenBy'];

/** Lights the cells as the agent works: a wave from the foot, a shimmer on the cells asked about, a flash as a change lands. */
export function ChangesComingInLayer({ light, ...props }: ChangesComingInProps & { light: LightOfAgentWork }) {
  let { grid } = props,
    [isHeld, isStopped] = [light === 'held', light === 'stopped'],
    isStoppedWhileWorking = isStopped && props.isAgentWorking,
    width = grid.body.width + grid.widthUnderSideCard,
    { height } = grid.body,
    areRingsShown = grid.roomOfAgentAtWork !== null && !isHeld && !isStoppedWhileWorking,
    boxesLit = [
      ...grid.marksOfFixes.flatMap(({ box, isAwaited }) => (isAwaited ? [box] : [])),
      ...grid.marksOnChangesByAgent.flatMap((mark) =>
        mark.fadeBeginsAtMs === null && !mark.isOfWholeLines && !mark.isOfPlaceShown ? [mark.box] : [],
      ),
    ].map(clipBoxToShown),
    canvasRef = React.useRef<HTMLCanvasElement>(null),
    stateRef = React.useRef<LitCanvasState>({
      was: props,
      due: {
        landsAt: new Map(),
        asked: new Set(),
      },
      waves: new Map(),
      stoppedOn: new Map(),
      stoppedAt: -1,
      isUsed: !1,
      rings: 0,
      waitedS: 0,
      lastS: 0,
      wake: () => {},
    }),
    // Draws a frame; true while there is more to draw.
    drawFrame = React.useEffectEvent((canvas: HTMLCanvasElement, nowS: number): boolean => {
      let state = stateRef.current,
        { due, waves } = state,
        stepS = Math.min(0.05, Math.max(0, nowS - state.lastS));
      if (
        ((state.lastS = nowS),
        (state.rings = stepToward(state.rings, areRingsShown ? 1 : 0, stepS / 0.5)),
        (state.waitedS = state.rings === 0 ? 0.5 : state.waitedS + stepS),
        width <= 0 || height <= 0)
      )
        return !1;
      let scale = (canvas.getBoundingClientRect().width / width) * Math.min(2, devicePixelRatio),
        [canvasWidth, canvasHeight] = [Math.round(width * scale), Math.round(height * scale)];
      if (canvas.width !== canvasWidth || canvas.height !== canvasHeight) [canvas.width, canvas.height] = [canvasWidth, canvasHeight];
      let context = canvas.getContext('2d');
      if (context === null) return !1;
      (context.setTransform(scale, 0, 0, scale, 0, 0), context.clearRect(0, 0, width, height), (context.fillStyle = getComputedStyle(canvas).color));
      let wavesDrawn = new Set<string>(),
        isSelectionLit = !1,
        frozenEdges = frozenOverlayEdges(grid);
      // Frozen cells draw over the others, so they are drawn last.
      for (let frozenBy of [null, 'column', 'row', 'both'] satisfies FrozenBy[])
        for (let row of grid.rows)
          for (let cell of row.cells) {
            if (cell.frozenBy !== frozenBy) continue;
            let [key, top] = [keyOfCellInGrid(row, cell), row.top + cell.top],
              [middleX, middleY] = [cell.left + cell.width / 2, top + cell.height / 2],
              sinceLandedS = nowS - (due.landsAt.get(key) ?? -1 / 0),
              isComing = sinceLandedS < 0 || due.asked.has(key),
              isInLitBox = boxesLit.some((box) =>
                isPointInsideBox(
                  box,
                  Math.max(cell.left, frozenBy === null || frozenBy === 'row' ? frozenEdges.left : 0) + 1,
                  Math.max(top, frozenBy === null || frozenBy === 'column' ? frozenEdges.top : 0) + 1,
                ),
              ),
              waveWanted = isHeld || isStoppedWhileWorking ? 0 : isComing ? 0.8 : isInLitBox ? 0.35 : 0,
              wave = stepToward(waves.get(key) ?? 0, waveWanted, stepS / 0.4);
            if (wave > 0 || waveWanted > 0) (waves.set(key, wave), wavesDrawn.add(key));
            isSelectionLit ||= !isHeld && cell.isSelected && (isComing || sinceLandedS < CHANGE_LANDED_FRACTION);
            let glow = Math.min(
              1,
              (state.rings > 0 ? smoothStep(state.rings) * changesComingWaveAt(middleX, middleY, grid.body, state.waitedS) : 0) +
                (wave > 0 ? wave * changesShimmerAt(middleX, middleY, nowS) : 0) +
                0.85 * changeFlashAt(sinceLandedS),
            );
            if (frozenBy !== null) context.clearRect(cell.left, top, cell.width, cell.height);
            if (glow < 0.008) continue;
            if (
              ((context.globalAlpha = glow * CHANGES_COMING_GLOW_ALPHA),
              context.fillRect(cell.left, top, cell.width, cell.height),
              grid.areGridlinesHidden)
            )
              continue;
            if (
              ((context.globalAlpha = smoothStep(glow / 0.3) * (0.1 + 0.2 * glow)),
              context.fillRect(cell.left, top + cell.height - 1, cell.width, 1),
              cell.hasLineAtRight)
            )
              context.fillRect(cell.left + cell.width - 1, top, 1, cell.height - 1);
          }
      ((context.globalAlpha = 1), (context.strokeStyle = getComputedStyle(canvas).outlineColor));
      let isOutlineDrawn = !1;
      for (let cellKeys of state.isUsed ? [] : state.stoppedOn.values()) {
        let [left, top, right, bottom] = [1 / 0, 1 / 0, 0, 0];
        for (let row of grid.rows)
          for (let cell of row.cells) {
            if (!cellKeys.has(keyOfCellInGrid(row, cell))) continue;
            let isFrozenOnlyBy = (line: 'row' | 'column') => (cell.frozenBy ?? line) === line;
            ((left = Math.min(left, Math.max(cell.left, isFrozenOnlyBy('row') ? frozenEdges.left : 0))),
              (top = Math.min(top, Math.max(row.top + cell.top, isFrozenOnlyBy('column') ? frozenEdges.top : 0))),
              (right = Math.max(right, cell.left + cell.width)),
              (bottom = Math.max(bottom, row.top + cell.top + cell.height)));
          }
        if (right <= left || bottom <= top) continue;
        (context.strokeRect(left + 0.5, top + 0.5, right - left - 1, bottom - top - 1), (isOutlineDrawn = !0));
      }
      canvas.toggleAttribute('data-is-in-selection', isSelectionLit);
      for (let key of waves.keys()) if (!wavesDrawn.has(key)) waves.delete(key);
      for (let [key, landsAt] of due.landsAt) if (nowS - landsAt > CHANGE_LANDED_FRACTION) due.landsAt.delete(key);
      let isMoving = areRingsShown || state.rings > 0 || waves.size > 0 || due.landsAt.size > 0;
      if (!isMoving && !isOutlineDrawn) canvas.width = 0;
      return isMoving;
    });
  return (
    React.useEffect(() => {
      let [canvas, state] = [canvasRef.current, stateRef.current],
        frames = frameSchedulerOf(canvas);
      if (canvas === null || frames === null) return;
      let frameAsked: number | null = null,
        onFrame = (timeMs: number) => {
          frameAsked = timeMs / 1000 === state.lastS || drawFrame(canvas, timeMs / 1000) ? frames.requestAnimationFrame(onFrame) : null;
        };
      return (
        (state.wake = () => void (frameAsked ??= frames.requestAnimationFrame(onFrame))),
        state.wake(),
        () => {
          if (((state.wake = () => {}), frameAsked !== null)) frames.cancelAnimationFrame(frameAsked);
        }
      );
    }, []),
    React.useEffect(() => {
      if (!isStopped) return;
      let [state, listening] = [stateRef.current, new AbortController()],
        noteUsed = () => {
          (listening.abort(), (state.isUsed = !0), state.wake());
        };
      for (let type of ['pointerdown', 'keydown', 'wheel'])
        addEventListener(type, noteUsed, {
          capture: !0,
          passive: !0,
          signal: listening.signal,
        });
      return () => {
        (listening.abort(), (state.isUsed = !1), state.stoppedOn.clear(), (state.stoppedAt = -1), state.wake());
      };
    }, [isStopped]),
    React.useLayoutEffect(() => {
      let state = stateRef.current,
        { due } = state;
      if (
        (nextChangesComingState(due, state.was, props, document.hidden ? null : performance.now() / 1000),
        (state.was = props),
        isStoppedWhileWorking)
      ) {
        ((state.stoppedOn = boxesOfChangesByAgent(grid)), (state.stoppedAt = grid.latestRevisionByAgent), (state.rings = 0));
        for (let lit of [due.landsAt, due.asked, state.waves]) lit.clear();
      } else if (isStopped && !state.isUsed && state.stoppedAt === grid.latestRevisionByAgent)
        for (let [markKey, cellKeys] of boxesOfChangesByAgent(grid)) state.stoppedOn.set(markKey, cellKeys);
      canvasRef.current?.toggleAttribute(
        'data-is-stopped',
        isStopped && grid.marksOnChangesByAgent.every(({ key }) => state.stoppedOn.has(key)),
      );
      let hasOutlines = !state.isUsed && [...state.stoppedOn.values()].some(({ size }) => size > 0),
        litCount = boxesLit.length + due.asked.size + due.landsAt.size;
      if (areRingsShown || isStoppedWhileWorking || hasOutlines || litCount > 0) state.wake();
    }),
    (
      <canvas
        ref={canvasRef}
        aria-hidden={!0}
        className="sheet-cells-lit-by-agent"
        style={boxInBody(
          {
            left: 0,
            top: 0,
            width,
            height,
          },
          grid.body,
        )}
      />
    )
  );
}
export const STEP_DURATION_SHARE = 0.8;
export const CHANGE_STEP_EASING = 'cubic-bezier(0.65, 0, 0.35, 1)';
export const isInChangeSpan = (lineNumber: number, startIndex: number, count: number): boolean =>
  lineNumber > startIndex && lineNumber <= startIndex + count;
export const clampToSize = (offset: number, size: number): number => Math.max(0, Math.min(offset, size));
export const cellKeyInRow = (row: Pick<DrawnRow, 'key'>, cell: Pick<DrawnCell, 'key'>): string => `${row.key} ${cell.key}`;
export const cellLooksKey = (cell: DrawnCell): string =>
  JSON.stringify([
    cell.textColor,
    {
      ...cell.format,
      border: null,
    },
    cell.pill,
    cell.opensDropdownList,
    cell.opensPeopleList,
    cell.checkbox,
    cell.isPerson,
    cell.avatarUrl,
    cell.otherPeople,
    cell.otherOptions,
    cell.hasChipForEachOption,
    cell.linkUrl,
    cell.linkDrawnAs,
    cell.mergedRowCount,
    cell.mergedColumnCount,
  ]);
export const blankDrawnCell = (cell: DrawnCell): DrawnCell => ({
  ...cell,
  text: '',
  spokenText: null,
  textColor: null,
  isError: false,
  looksLikeError: false,
  isErrorMuted: false,
  format: DEFAULT_CELL_FORMAT,
  paints: cellColorsOfFormat(DEFAULT_CELL_FORMAT),
  pill: null,
  opensDropdownList: false,
  opensPeopleList: false,
  opensCalendar: false,
  checkbox: null,
  isPerson: false,
  avatarUrl: null,
  otherPeople: [],
  otherOptions: [],
  hasChipForEachOption: false,
  linkUrl: null,
  linkDrawnAs: null,
  linkCellKey: null,
  partsWithLinks: [],
  listLines: [],
});
export const drawnCellsByKey = (rows: readonly DrawnRow[]): Map<string, DrawnCell> =>
  new Map(
    rows.flatMap((row) => row.cells.map((cell): [string, DrawnCell] => [cellKeyInRow(row, cell), cell])),
  );
export const withGrownFrom = (grownFromSize: number | undefined, reaches: ReachNeeded[]): ReachNeeded[] =>
  grownFromSize === undefined
    ? reaches
    : [
        {
          size: grownFromSize,
          neededAfterMs: 0,
        },
        ...reaches.filter(({ size }) => size > grownFromSize),
      ];
export const roomsOfChangeMark = (container: ParentNode, markKey: string): Element[] => [
  ...container.querySelectorAll(`.sheet-room-of-change-by-agent[data-mark="${markKey}"]`),
];
export const cellAsBeforeKey = (cellAsBefore: Pick<CellAsBefore, 'rowKey' | 'cell'>): string => `${cellAsBefore.rowKey} ${cellAsBefore.cell.key}`;
export const isWithinHalfPixel = (value: number, other: number): boolean => Math.abs(value - other) < 0.5;
export const NO_GLIDE: ShiftOfView = {
  x: 0,
  y: 0,
};

export const FORCED_COLORS_QUERY = '(forced-colors:active)';

export const onForcedColorsChanged = (listener: () => void): (() => void) => {
  let query = matchMedia(FORCED_COLORS_QUERY);
  return (query.addEventListener('change', listener), () => query.removeEventListener('change', listener));
};

export const onNothingChanged = (): (() => void) => () => {};

export const FULL_TURN = 2 * Math.PI;

export const CHANGES_COMING_GLOW_ALPHA = 0.17;

/** Eases 0 to 1 in and out, flat outside it. */
export const smoothStep = (fraction: number): number =>
  fraction <= 0 ? 0 : fraction >= 1 ? 1 : fraction * fraction * (3 - 2 * fraction);

/** A pulse from 0 to 1 that lingers low between its peaks. */
export const softPulse = (angle: number): number => (0.5 + 0.5 * Math.sin(angle)) ** 2.1;

export const isPointInsideBox = (box: PaneRect, x: number, y: number): boolean =>
  x >= box.left && x < box.left + box.width && y >= box.top && y < box.top + box.height;

export const keyOfCellInGrid = (row: Pick<DrawnRow, 'key'>, cell: Pick<DrawnCell, 'key'>): string => `${row.key} ${cell.key}`;

/** How bright the shimmer on a cell asked about is at a point and a time. */
export const changesShimmerAt = (x: number, y: number, nowS: number): number =>
  softPulse(FULL_TURN * ((y + x * 0.3) / 400 - nowS * 0.55));

/** How long after a change lands, in seconds, its cell stops being lit as one coming in. */
export const CHANGE_LANDED_FRACTION = 0.95;

/** How bright a cell flashes, the seconds after its change landed. */
export const changeFlashAt = (sinceLandedS: number): number =>
  smoothStep(sinceLandedS / 0.16) * (1 - smoothStep((sinceLandedS - 0.2) / 0.75));

/** By the mark's key, the cells shown in the mark of each change of the agent's (none for whole lines or a place shown). */
export const boxesOfChangesByAgent = (
  grid: Pick<GridOfChangesLit, 'marksOnChangesByAgent' | 'rows' | 'endOfFrozenColumns' | 'endOfFrozenRows'>,
): Map<string, Set<string>> =>
  new Map(
    grid.marksOnChangesByAgent.map(({ key, isOfWholeLines, isOfPlaceShown, box }) => {
      let [shownBox, frozenEdges] = [clipBoxToShown(box), frozenOverlayEdges(grid)],
        cellKeys = grid.rows.flatMap((row) =>
          row.cells.flatMap((cell) => {
            let isFrozenOnlyBy = (line: 'row' | 'column') => (cell.frozenBy ?? line) === line,
              top = row.top + cell.top,
              x = Math.max(cell.left, isFrozenOnlyBy('row') ? frozenEdges.left : 0) + 1,
              y = Math.max(top, isFrozenOnlyBy('column') ? frozenEdges.top : 0) + 1;
            return x < cell.left + cell.width && y < top + cell.height && isPointInsideBox(shownBox, x, y) ? keyOfCellInGrid(row, cell) : [];
          }),
        );
      return [key, new Set(isOfWholeLines || isOfPlaceShown ? [] : cellKeys)];
    }),
  );

/** Moves `value` toward `target` by no more than `step`. */
export const stepToward = (value: number, target: number, step: number): number =>
  value < target ? Math.min(target, value + step) : Math.max(target, value - step);
