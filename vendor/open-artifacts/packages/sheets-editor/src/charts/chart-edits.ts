import { CHART_ROWS_INPUT } from './chart-kind-fit.ts';
export { CHART_ROWS_INPUT };
import type { Edit, SheetId } from '@openartifactsai/sheets-core';
import { areaOfHeld } from './cells-held.ts';
import { placeChartForArea, DEFAULT_CHART_SIZE, roomForChartIn, chartSourceOfArea } from './placement.ts';
import { areaOfPosition } from '../selection/model.ts';
import { layoutOfView, findSheetById } from '../grid/layout.ts';
import { parseA1AreaAsSeen } from '../model/a1-references.ts';
import { nodeRefOf } from './placed-views.ts';
import { cellRefOf } from '../model/workbook.ts';
import { doesCommentModePick } from '../comments/comment-state.ts';
import { withNoEffects, type PageTransition } from '../state/transitions.ts';
import { queueEdit, IF_QUEUED_DEFAULTS } from '../model/edit-effects.ts';
import { refusalMessageKey, isEditRefusalReason } from '../model/refusals.ts';
import type { PageState } from '../state/initial-state.ts';
import type { ChartEditAsked, EditOfChartAsked, PageContext } from '../state/event-reducer.ts';
/** A chart asked to be added, and the sheet it goes on where that is not the one its cells are in. */
type AddChartAsked = Extract<ChartEditAsked, { kind: 'add' }>;
import type { ChartEditOutcome, ReadsWithTextMeasurer } from '../state/controller.ts';
import type { EditOutcome } from '../store/workbook-sync.ts';
import type { WorkbookReads } from '../model/workbook.ts';
/** The edit that adds a chart of the cells held, on the sheet asked for (the cells' own by default), or null where it has no room. */
export function editToAddChart(
  state: PageState,
  reads: ReadsWithTextMeasurer,
  { nodeId, name, cells, onSheet, at }: AddChartAsked,
): Edit | null {
  let chartSheetId = onSheet ?? cells.sheetId;
  let [chartSheet, cellsSheet] = [chartSheetId, cells.sheetId].map((candidate) => findSheetById(reads, candidate));
  let area = areaOfHeld(reads, cells);
  let placed = area === null ? null : chartSourceOfArea(reads, cells.sheetId, area);
  if (chartSheet === undefined || cellsSheet === undefined || placed === null) return null;
  let activePosition = state.activeCell.sheetId === chartSheetId ? reads.positionOfCell(state.activeCell) : null;
  let areaToPlaceBy =
    chartSheetId === cells.sheetId
      ? placed.selected
      : areaOfPosition(
          activePosition ?? {
            rowIndex: 0,
            columnIndex: 0,
          },
        );
  let topLeft = placeChartForArea(reads, chartSheetId, areaToPlaceBy);
  if (topLeft === null) return null;
  let [rangeArea, topLeftArea] = [
    parseA1AreaAsSeen(placed.range, cellsSheet),
    parseA1AreaAsSeen(topLeft, {
      ...chartSheet,
      ownRowOrder: null,
    }),
  ];
  if (rangeArea === null || topLeftArea === null) return null;
  let cellAsked = state.sheetId === chartSheetId ? (at ?? null) : null;
  let positionAsked = cellAsked === null ? null : reads.positionOfCell(cellAsked);
  let isRoomAtAsked =
    positionAsked !== null &&
    roomForChartIn(reads, chartSheetId, layoutOfView(state, reads))?.isRoomAt(
      positionAsked.rowIndex,
      positionAsked.columnIndex,
      false,
    ) === true;
  let [firstCell, lastCell, topLeftCell] = [
    reads.cellIdAt(cells.sheetId, rangeArea.topRowIndex, rangeArea.leftColumnIndex),
    reads.cellIdAt(
      cells.sheetId,
      rangeArea.topRowIndex + rangeArea.rowCount - 1,
      rangeArea.leftColumnIndex + rangeArea.columnCount - 1,
    ),
    isRoomAtAsked ? cellAsked : reads.cellIdAt(chartSheetId, topLeftArea.topRowIndex, topLeftArea.leftColumnIndex),
  ];
  if (firstCell === null || lastCell === null || topLeftCell === null) return null;
  return {
    kind: 'addPlacedView',
    sheetId: chartSheetId,
    name,
    embed: {
      ref: nodeRefOf(nodeId),
      caption: '',
    },
    inputs: [
      {
        name: CHART_ROWS_INPUT,
        range: {
          sheetId: cells.sheetId,
          topLeft: cellRefOf(firstCell),
          bottomRight: cellRefOf(lastCell),
        },
      },
    ],
    topLeft: cellRefOf(topLeftCell),
    ...DEFAULT_CHART_SIZE,
  };
}
export function editToPointChartAt(
  reads: WorkbookReads,
  { viewId, from, to, renaming }: Extract<ChartEditAsked, { kind: 'pointAtOtherNode' }>,
): Edit | null {
  const [placed] = reads.listSheets().flatMap(
    ({ sheetId }) =>
      reads
        .placementsIn(sheetId)
        .filter((placement) => placement.viewId === viewId)
        .map(
          ({ placementId }) => ({
            sheetId,
            placementId,
          }),
        ),
  );
  if (placed === undefined) return null;
  const isNameOfKind = renaming !== null && reads.viewAsItStands(viewId)?.view.name === renaming.from;
  return {
    kind: 'replaceWidgetNodeOfPlacedView',
    ...placed,
    oldNode: nodeRefOf(from),
    newNode: nodeRefOf(to),
    ...(isNameOfKind && {
      newName: renaming.to,
    }),
  };
}
export function reduceEditOfChartAsked(
  state: PageState,
  { reads, refusalOfEveryEdit }: Pick<PageContext, 'reads' | 'refusalOfEveryEdit'>,
  { asked, askId }: Pick<EditOfChartAsked, 'asked' | 'askId'>,
): PageTransition {
  if (refusalOfEveryEdit !== null || doesCommentModePick(state)) return withNoEffects(state);
  const edit = asked.kind === 'add' ? editToAddChart(state, reads, asked) : editToPointChartAt(reads, asked);
  return edit === null
    ? withNoEffects(state)
    : queueEdit(state, edit, {
        ...IF_QUEUED_DEFAULTS,
        select: null,
        done: null,
        leavesEntryOpen: true,
        askOfChart: askId,
      });
}
export function chartEditOutcome(answer: EditOutcome): ChartEditOutcome {
  if (answer.kind === 'editQueued')
    return {
      step: answer.step ?? null,
    };
  if (answer.kind === 'nothingToChange')
    return {
      step: null,
    };
  if (answer.kind === 'toBeShownFirst') return 'notMade';
  const messageKey = refusalMessageKey(answer.refusal);
  if (messageKey === 'tooManyCharts') return 'full';
  if (answer.refusal === 'widgetNodeNotShownByTheView') return 'showsAnother';
  return isEditRefusalReason(messageKey) || answer.refusal === 'widgetNodeOfAnotherView' ? 'unsure' : 'notMade';
}
