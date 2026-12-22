import type { CellBlock, CopiedWidgetNode, Edit, SheetId, TextThatNoCellShows } from '@openartifactsai/sheets-core';
import type { CellId, SheetSummary, WorkbookReads } from '../model/workbook.ts';
import type { LineSizes, ScrollPosition } from '../model/line-sizes.ts';
import type { CellArea, CellSelection } from '../selection/model.ts';
import type { EntryLooks, FontMark, PageState } from './initial-state.ts';
import type { ChartNodesCopiedFor, IfQueued, PageContext, PasteChosen } from './event-reducer.ts';
import type { PageEffect, PageTransition, QueueEditEffect } from './transitions.ts';
import type { decodeChartFromClipboard } from '../clipboard/chart-marker.ts';
import { selectedArea, selectionOfArea, isSameCell } from '../selection/model.ts';
import { withNoEffects, clearPassingNotice } from './transitions.ts';
import { refuseWhenSeveralRanges, hasOtherRanges, unionOfRowAlignedRanges, areasOfAllRanges, withoutOtherRanges, allRangesOf, actOnEveryRange } from '../selection/several-ranges.ts';
import { connectedTableColumnsName, refuseConnectedTableEdit } from '../tables/connected-table-refresh.ts';
import { refuseIfRowsOutOfViewInTheWay, noticeRowsOutOfViewInTheWay, actOfEdit } from '../edits/rows-out-of-view.ts';
import { filteredRowRunsIn, shownRowCountIn } from '../tables/filtered-rows.ts';
import { areaToA1AsStored, areasToA1AsStored } from '../formulas/from-words/where.ts';
import { ownRowOrderOfSheet, mergedIndexSpans } from '../model/line-ids.ts';
import { areaRefBetween, cellRefOf, embedRefsOfView } from '../model/workbook.ts';
import { shownCellBlockOfCorners, landingRowsSkippingFilters, unbrokenCellBlockOfCorners, rowCountOfRuns, rowRunsToEndOfSheet } from '../model/cell-blocks.ts';
import { selectedRangeOf, IF_QUEUED_DEFAULTS, enterEntryEdit, queueEdit, withIfQueued } from '../model/edit-effects.ts';
import { plainerPasteOfAnotherProgram, hasPastedRichText, readMarkdownTables, isCopyTooBigForOtherPrograms, MAX_CELLS_FOR_OTHER_PROGRAMS } from '../clipboard/other-programs.ts';
import { isOverByteLimit } from '../agent/prompt-text.ts';
import { parseTsvCells } from '../clipboard/formats.ts';
import { sanitizeTypedCellInput, addTextPrefixQuote } from '../model/cell-text.ts';
import { unescapeClipboardText } from '../clipboard/text-escaping.ts';
import { markEditByPage } from '../editor/unanswered-entries.ts';
import { MAX_TYPED_MARKS, readTypedMarks, linksMarkedInText } from '../editor/entry-looks.ts';
import { doesCellReadMarkSigns } from '../editor/start-entry.ts';
import { fontMarksOfStyle, plainLooks, richTextFromLooks, looksAfterTyping } from '../editor/text-looks.ts';
import { placementById, placementAnchorOf, columnAnchorOf, rowAnchorOf, scrollToPlacedView, selectPlacement } from '../charts/placed-views.ts';
import { layoutOfView, rowsHiddenByOwnFilters } from '../grid/layout.ts';
import { scrollPositionAtPixel, pixelOfScrollPosition } from '../model/line-sizes.ts';
import { editsOfQueued } from '../engine/cause-of-error-cache.ts';
import { MARK_SIGN_CHARS } from '../editor/entry-looks-values.ts';
import type { ReadsWithTextMeasurer } from './controller.ts';
import { recordsOfConnectedTable } from '../tables/sort.ts';
import { recordsShownInViewport } from '../tables/connected-table-view.ts';
import type { RecordRowSpan } from '../tables/connected-table-messages.ts';
/** Copies or cuts the selection; `isOfEveryRange` copies every range selected, when they line up by rows. */
export function copyOrCutSelection(
  state: PageState,
  workbook: ReadsWithTextMeasurer,
  cutToken: string | null,
  isOfEveryRange: boolean = false,
): PageTransition {
  let area = selectedArea(state, workbook);
  if (area === null) return withNoEffects(state);
  let columnsOfTable = connectedTableColumnsName(workbook, state.sheetId, area);
  let copiesEveryRange = isOfEveryRange && hasOtherRanges(state);
  let everyRange = copiesEveryRange ? unionOfRowAlignedRanges(state, workbook) : null;
  let areaCopied = everyRange?.area ?? area;
  let refusal =
    cutToken === null
      ? copiesEveryRange && everyRange === null
        ? refuseWhenSeveralRanges(state, 'copy')
        : null
      : ((columnsOfTable === null ? null : withNoEffects(refuseConnectedTableEdit(state))) ??
        refuseWhenSeveralRanges(state, 'cut') ??
        refuseIfRowsOutOfViewInTheWay(state, workbook, 'cut'));
  if (refusal !== null)
    return {
      ...refusal,
      effects: [
        {
          kind: 'putNothingOnClipboard',
        },
      ],
    };
  let rowsOutOfView = filteredRowRunsIn(state, workbook, areaCopied);
  let rowsLeftOut = mergedIndexSpans([...rowsOutOfView, ...(everyRange?.rowsBetween ?? [])]);
  if (isCopyTooBigForOtherPrograms(workbook, state.sheetId, areaCopied, rowsLeftOut))
    return {
      state: {
        ...state,
        lastDone: null,
        notice: {
          kind: 'tooManyCellsToCopy',
          asked: cutToken === null ? 'copy' : 'cut',
          most: MAX_CELLS_FOR_OTHER_PROGRAMS,
        },
      },
      effects: [
        {
          kind: 'putNothingOnClipboard',
        },
      ],
    };
  if (everyRange !== null) {
    let areas = areasOfAllRanges(state, workbook);
    let leavesRowsOut = areas.some((areaOfRange) => filteredRowRunsIn(state, workbook, areaOfRange).length > 0);
    return {
      state: {
        ...clearPassingNotice(state),
        lastDone: {
          what: leavesRowsOut ? 'copiedWithoutRowsOutOfView' : 'copied',
          cells: areasToA1AsStored(areas, ownRowOrderOfSheet(workbook, state.sheetId)),
          rangeCount: areas.length,
        },
      },
      effects: [
        {
          kind: 'putOnClipboard',
          sheetId: state.sheetId,
          area: areaCopied,
          rowsLeftOut,
          cutToken,
          isOfEveryRange: true,
        },
      ],
    };
  }
  let copiedWhat: CopiedOrCutDone['what'] = rowsLeftOut.length === 0 ? 'copied' : 'copiedWithoutRowsOutOfView';
  let done: CopiedOrCutDone['what'] = cutToken === null ? copiedWhat : 'cut';
  let records = recordsOfConnectedTable(state, workbook);
  let rowsOfTable = records === null ? null : recordsShownInViewport(records, areaCopied);
  return {
    state: {
      ...clearPassingNotice(state),
      lastDone: {
        what: done,
        cells: columnsOfTable ?? areaToA1AsStored(areaCopied, ownRowOrderOfSheet(workbook, state.sheetId)),
        ...(rowsOfTable !== null && {
          rowsOfTable,
        }),
      },
    },
    effects: [
      {
        kind: 'putOnClipboard',
        sheetId: state.sheetId,
        area: areaCopied,
        rowsLeftOut,
        cutToken,
      },
    ],
  };
}
export function blockOfArea(workbook: WorkbookReads, sheetId: SheetId, block: CellArea) {
  let topLeftCell = workbook.cellIdAt(sheetId, block.topRowIndex, block.leftColumnIndex);
  let bottomRightCell = workbook.cellIdAt(sheetId, block.topRowIndex + block.rowCount - 1, block.leftColumnIndex + block.columnCount - 1);
  return topLeftCell !== null && bottomRightCell !== null ? areaRefBetween(topLeftCell, bottomRightCell) : null;
}
export function cutBlockToMove({ copiedCells }: Pick<PageState, 'copiedCells'>, workbook: WorkbookReads, cutToken: string | null) {
  if (copiedCells === null || cutToken === null || copiedCells.cutToken !== cutToken) return null;
  let area = selectedArea(copiedCells, workbook);
  return area === null ? null : blockOfArea(workbook, copiedCells.activeCell.sheetId, area);
}
export function pasteTopLeft(state: PageState, workbook: WorkbookReads): PasteTopLeft | null {
  let area = selectedArea(state, workbook);
  let selection = area === null ? null : selectionOfArea(state, workbook, area);
  let inView = selection === null ? null : shownCellBlockOfCorners(state, workbook, selectedRangeOf(selection));
  if (inView === null) return null;
  let [{ base: rowBase, first: rowFirst }] = inView.rows;
  let topLeft: CellId = {
    sheetId: state.sheetId,
    rowId: `${rowBase}.${rowFirst}`,
    columnId: inView.oneColumn,
  };
  return {
    inView,
    topLeft,
  };
}
export function pasteIntoSelection(
  state: PageState,
  workbook: WorkbookReads,
  paste: PasteChosen,
  shownToThePerson: TextThatNoCellShows[] | undefined,
  isPolishOn: boolean,
): PageTransition {
  let queueEditOf = (edit: Edit, ifQueued: IfQueued, effectAlso?: Pick<QueueEditEffect, 'ownRowOrder'>): PageTransition => ({
    state,
    effects: [
      {
        kind: 'queueEdit',
        edit,
        ifQueued: {
          ...ifQueued,
          pasteChosen: paste,
        },
        ...(shownToThePerson !== undefined && {
          shownToThePerson,
        }),
        ...effectAlso,
      },
    ],
  });
  let { cutToken, copiedCellsAsText, ofAnotherProgram, text, isPlainText, pastedTextIs } = paste;
  let area = state.mode.kind === 'navigating' ? selectedArea(state, workbook) : null;
  let topLeftInView = area === null ? null : pasteTopLeft(state, workbook);
  if (area === null || topLeftInView === null) return withNoEffects(state);
  let { inView, topLeft } = topLeftInView;
  let [{ base: rowBase, first: rowFirst }] = inView.rows;
  let pastesOverSelection = !hasOtherRanges(state) && area.rowCount * area.columnCount > 1;
  let oneCellLanding = {
    ...inView,
    rows: [
      {
        base: rowBase,
        first: rowFirst,
        count: 1,
      },
    ],
    otherColumn: inView.oneColumn,
  };
  let landing: { selected: CellBlock } = {
    selected: pastesOverSelection && paste.landsOnce !== true ? inView : oneCellLanding,
  };
  let queueLandingEdit = (rowCount: number | null, edit: PasteEdit, ifQueued: IfQueued): PageTransition => {
    let rowsToEnd =
      paste.passesRowsOutOfView === true && 'selected' in edit
        ? rowRunsToEndOfSheet(state, workbook, state.sheetId, topLeft.rowId)
        : null;
    if (rowsToEnd !== null)
      return queueEditOf(
        {
          ...edit,
          mayLandIn: rowsToEnd,
        },
        ifQueued,
        {
          ownRowOrder: {
            sheetId: state.sheetId,
            rows: rowsToEnd,
          },
        },
      );
    let landingRows = landingRowsSkippingFilters(state, workbook, state.sheetId, topLeft.rowId, rowCount);
    return landingRows === null
      ? noticeRowsOutOfViewInTheWay(state, actOfEdit(edit))
      : queueEditOf(
          {
            ...edit,
            ...landingRows,
          },
          ifQueued,
        );
  };
  let isOfAllRows = area.rowCount === workbook.linesOf(state.sheetId)?.rows.count;
  let landingAllRows = isOfAllRows
    ? {
        ...landing,
        selected: {
          ...landing.selected,
          rows: oneCellLanding.rows,
        },
      }
    : landing;
  let cutBlock = cutBlockToMove(state, workbook, cutToken);
  if (cutBlock !== null && cutToken !== null) {
    let cellsToMove = unbrokenCellBlockOfCorners(state, workbook, cutBlock);
    if (cellsToMove === null) return noticeRowsOutOfViewInTheWay(state, 'moveCells');
    return queueLandingEdit(
      rowCountOfRuns(cellsToMove.rows),
      {
        kind: 'moveCells',
        cells: cellsToMove,
        toSheetId: state.sheetId,
        toTopLeft: cellRefOf(topLeft),
      },
      {
        ...IF_QUEUED_DEFAULTS,
        select: 'placeChanged',
        done: 'moved',
        movesCut: {
          token: cutToken,
          toTopLeft: topLeft,
        },
      },
    );
  }
  let { cutJustMoved } = state;
  if (cutJustMoved !== null && cutJustMoved.token === cutToken && isSameCell(cutJustMoved.toTopLeft, topLeft))
    return withNoEffects(state);
  if (paste.valuesOfCopiedCells !== null)
    return queueLandingEdit(
      null,
      {
        kind: 'pasteValuesOfCopiedCells',
        ...landing,
        copiedCellsAsText: paste.valuesOfCopiedCells.copiedCellsAsAnswered,
        values: paste.valuesOfCopiedCells.values,
      },
      {
        ...IF_QUEUED_DEFAULTS,
        select: 'placeChanged',
        done: 'pasted',
        pasteOfTextInstead: {
          ...paste,
          valuesOfCopiedCells: null,
          landsOnce: true,
        },
      },
    );
  let ownRowOrder = paste.areFormulasLeftOut ? ownRowOrderOfSheet(workbook, state.sheetId) : null;
  if (ownRowOrder !== null) {
    let firstRow = ownRowOrder.seen.indexOf(topLeft.rowId) ?? area.topRowIndex;
    let pastedRowCount = parseTsvCells(text).length;
    let rowAfter =
      pastedRowCount === 1 && landing.selected === inView
        ? area.topRowIndex + area.rowCount
        : firstRow + pastedRowCount;
    if (firstRow < ownRowOrder.firstIndex + ownRowOrder.count && ownRowOrder.firstIndex < rowAfter)
      return withNoEffects({
        ...state,
        lastDone: null,
        notice: {
          kind: 'ownSortInTheWay',
          act: 'paste',
        },
      });
  }
  if (copiedCellsAsText !== null)
    return queueLandingEdit(
      null,
      {
        kind: 'pasteCopiedCells',
        ...landing,
        copiedCellsAsText,
      },
      {
        ...IF_QUEUED_DEFAULTS,
        select: 'placeChanged',
        done: 'pasted',
        pasteOfTextInstead: {
          ...paste,
          copiedCellsAsText: null,
          landsOnce: true,
        },
        ...(filteredRowRunsIn(state, workbook, area).length > 0 && {
          isMadeAroundRowsOutOfView: true,
        }),
      },
    );
  if (ofAnotherProgram !== null)
    return queueLandingEdit(
      ofAnotherProgram.rows.length,
      {
        kind: 'pasteCellsOfAnotherProgram',
        ...landingAllRows,
        ...ofAnotherProgram,
      },
      {
        ...IF_QUEUED_DEFAULTS,
        select: 'placeChanged',
        done: 'pasted',
        pasteOfTextInstead: {
          ...paste,
          ofAnotherProgram: plainerPasteOfAnotherProgram(ofAnotherProgram),
          ...(!hasPastedRichText(ofAnotherProgram.rows) && {
            landsOnce: true,
          }),
        },
      },
    );
  if (isOverByteLimit(text, workbook.limits.mostBytesOfATableToImport))
    return withNoEffects({
      ...state,
      notice: {
        kind: 'editRefused',
        why: 'tableTooLarge',
        asked: 'paste',
      },
    });
  let markdownTables = paste.markdownIs === undefined ? null : readMarkdownTables(text);
  let rows: string[][] = (markdownTables?.map(({ cells }) => cells) ?? parseTsvCells(text)).map((row) =>
    row.map((cellText) => sanitizeTypedCellInput(isPlainText ? unescapeClipboardText(cellText) : cellText)),
  );
  if (rows.length === 0)
    return withNoEffects(
      isPolishOn && paste.bringsImage === true
        ? {
            ...state,
            lastDone: null,
            notice: {
              kind: 'imageNotPasted',
            },
          }
        : state,
    );
  let isOfAllColumns = area.columnCount === workbook.linesOf(state.sheetId)?.columns.count;
  // One row or one column pasted over a bigger selection is repeated through it; its marks are not read.
  let isRepeatedOverSelection =
    pastesOverSelection &&
    ((rows.length === 1 && area.rowCount > 1 && !isOfAllRows) ||
      (rows.every((row) => row.length <= 1) && area.columnCount > 1 && !isOfAllColumns));
  let rowsOfTables = rows.map((row, index) => (markdownTables?.[index]?.isOfTable === true ? row : []));
  let topLeftPosition = workbook.positionOfCell(topLeft);
  let rowsPassed = paste.passesRowsOutOfView === true ? rowsHiddenByOwnFilters(state, workbook, state.sheetId) : [];
  // The cell a pasted text lands in, past the rows out of view it passes.
  let cellOfPasted = (down: number, across: number): CellId | null => {
    if (topLeftPosition === null) return null;
    let rowIndex = topLeftPosition.rowIndex + down;
    for (let { firstIndex, count } of rowsPassed) {
      if (firstIndex > rowIndex) break;
      if (firstIndex > topLeftPosition.rowIndex) rowIndex += count;
    }
    return workbook.cellIdAt(state.sheetId, rowIndex, topLeftPosition.columnIndex + across);
  };
  let isMarkdownRead = paste.markdownIs === 'read';
  let readMarks = (areLinksRead: boolean): { withSigns: MarkedText[] | null; looksToGive: Edit[] | null } => {
    let withSigns =
      markdownTables === null || isRepeatedOverSelection || isMarkReadingTooMuch(rowsOfTables)
        ? []
        : marksOfPastedTexts(workbook, cellOfPasted, rowsOfTables, isMarkdownRead, areLinksRead);
    let looksToGive = withSigns !== null && isMarkdownRead ? editsOfPastedMarks(state, workbook, withSigns) : [];
    return {
      withSigns,
      looksToGive,
    };
  };
  let marksWithLinks = isPolishOn && isMarkdownRead ? readMarks(true) : null;
  let { withSigns: marked, looksToGive: editsOfMarks } =
    marksWithLinks !== null && marksWithLinks.withSigns !== null && marksWithLinks.looksToGive !== null ? marksWithLinks : readMarks(false);
  let isPastedAsTyped = marked === null || editsOfMarks === null;
  let textsWithoutSigns = new Map(
    marked?.filter((cell) => !hasLinksInLooks(cell)).map((cell): [string, string] => [`${cell.down} ${cell.across}`, cell.text]),
  );
  let edit: Extract<Edit, { kind: 'pasteRowsOfTexts' }> = {
    kind: 'pasteRowsOfTexts',
    ...landingAllRows,
    rows: isPastedAsTyped
      ? rows
      : rows.map((row, down) => row.map((text2, across) => textsWithoutSigns.get(`${down} ${across}`) ?? text2)),
    pastedTextIs,
    ...localeOfTextsOption(workbook, paste.localeOfTexts),
  };
  let ifQueued: IfQueued = {
    ...IF_QUEUED_DEFAULTS,
    select: 'placeChanged',
    done: 'pasted',
  };
  if (isPastedAsTyped || editsOfMarks!.length === 0) return queueLandingEdit(rows.length, edit, ifQueued);
  let editsThatGoAlong = editsOfMarks!.map(markEditByPage);
  let result = queueLandingEdit(rows.length, edit, {
    ...ifQueued,
    select: (rowsPassed.length > 0 ? null : areaOfPastedTexts(workbook, edit)) ?? 'placeChanged',
  });
  let effects = result.effects.map((effect): PageEffect =>
    effect.kind === 'queueEdit'
      ? {
          ...effect,
          editsThatGoAlong,
        }
      : effect,
  );
  return {
    ...result,
    effects,
  };
}
export function isMarkReadingTooMuch(rows: readonly string[][]): boolean {
  let work: number = 0;
  for (let row of rows)
    for (let text of row) {
      let signCount = text.match(MARK_SIGNS_PATTERN)?.length ?? 0;
      work += Math.min(signCount / 2, MAX_TYPED_MARKS) * text.length;
      if (work > MOST_MARK_READING_WORK) return true;
    }
  return false;
}
/** The pasted texts with marks typed in them, read for those marks; `cellOf` tells the cell each lands in, and `areLinksRead` reads links in them too. */
export function marksOfPastedTexts(
  reads: WorkbookReads,
  cellOf: (down: number, across: number) => CellId | null,
  rows: readonly string[][],
  isMarkdownRead: boolean,
  areLinksRead: boolean,
): MarkedText[] | null {
  let marked: MarkedText[] = [],
    mixedCount = 0;
  for (let [down, row] of rows.entries())
    for (let [across, text] of row.entries()) {
      let cellId = cellOf(down, across);
      if (cellId !== null && !doesCellReadMarkSigns(reads, cellId)) continue;
      let marksOfCell = cellId === null ? [] : fontMarksOfStyle(reads.formatOf(cellId)),
        plain = plainLooks(text, marksOfCell),
        withLinks = areLinksRead ? linksMarkedInText(text, plain) : null,
        read = withLinks === null ? readTypedMarks(text, plain, 0, text.length) : (readTypedMarks(withLinks.text, withLinks.looks, 0, withLinks.text.length) ?? withLinks);
      if (read === null) continue;
      if (((mixedCount += isOfOneLook(read) ? 0 : 1), isMarkdownRead && (cellId === null || mixedCount > MOST_MARKED_PASTED_CELLS))) return null;
      marked.push({
        down,
        across,
        cellId: cellId,
        text: read.text,
        looks: read.looks,
      });
    }
  return marked;
}

/** The rich text a pasted cell takes: a text with links is kept a text, after the mark that keeps it one. */
export function richTextOfPaste(text: string, looks: EntryLooks): ReturnType<typeof richTextFromLooks> {
  if (
    !hasLinksInLooks({
      looks,
    })
  )
    return richTextFromLooks(text, looks);
  let quoted = addTextPrefixQuote(text);
  return richTextFromLooks(quoted, looksAfterTyping(looks, text, quoted));
}
export function editsOfPastedMarks(state: PageState, reads: WorkbookReads, marked: readonly MarkedText[]): Edit[] | null {
  let cellsInSheet = marked.flatMap(({ cellId, ...rest }): MarkedTextInSheet[] =>
      cellId === null
        ? []
        : [
            {
              cellId,
              ...rest,
            },
          ],
    ),
    mixedCells = cellsInSheet.filter((cell) => !isOfOneLook(cell));
  if (cellsInSheet.length < marked.length || mixedCells.length > MOST_MARKED_PASTED_CELLS) return null;
  let runsByColumnAndMarks = new Map<string, [MarkedTextInSheet, MarkedTextInSheet][]>();
  for (let cell of cellsInSheet.filter(isOfOneLook)) {
    let key = `${cell.cellId.columnId} ${cell.looks.stretches[0]?.marks.join(' ')}`,
      runs = runsByColumnAndMarks.get(key) ?? [],
      lastRun = runs.at(-1);
    if (lastRun?.[1].down === cell.down - 1) lastRun[1] = cell;
    else runs.push([cell, cell]);
    runsByColumnAndMarks.set(key, runs);
  }
  let edits = [
    ...[...runsByColumnAndMarks.values()].flatMap((runs): Edit[] => {
      let [firstBlock, ...otherBlocks] = runs.flatMap(
          ([first, last]) => shownCellBlockOfCorners(state, reads, areaRefBetween(first.cellId, last.cellId)) ?? [],
        ),
        marks = runs[0]?.[0].looks.stretches[0]?.marks.filter((mark: FontMark) => mark !== 'underline') ?? [];
      if (firstBlock === void 0) return [];
      let blockRows = [...firstBlock.rows, ...otherBlocks.flatMap((block) => block.rows)],
        font = Object.fromEntries(marks.map((mark: FontMark): [FontMark, boolean] => [mark, !0]));
      return [
        {
          kind: 'formatCells',
          cells: {
            ...firstBlock,
            rows: blockRows,
          },
          format: {
            font,
          },
        },
      ];
    }),
    ...mixedCells.map(({ cellId, text, looks }) => enterEntryEdit(cellId, richTextOfPaste(text, looks))),
  ];
  return edits.length > MOST_MARKED_PASTED_CELLS ? null : edits;
}
export function areaOfPastedTexts(workbook: WorkbookReads, edit: Edit): CellArea | null {
  if (edit.kind !== 'pasteRowsOfTexts') return null;
  let { selected, rows } = edit;
  let { sheetId } = selected;
  let [{ base: rowBase, first: rowFirst }] = selected.rows;
  let position = workbook.positionOfCell({
    sheetId,
    rowId: `${rowBase}.${rowFirst}`,
    columnId: selected.oneColumn,
  });
  let sheet = workbook.listSheets().find((sheetListed: SheetSummary) => sheetListed.sheetId === sheetId);
  let hasText = rows.some((row: string[]) => row.some((text: string) => text !== ''));
  if (position === null || sheet === undefined || !hasText) return null;
  let columnCount = rows.reduce((most: number, row: string[]) => Math.max(most, row.length), 0);
  return {
    topRowIndex: position.rowIndex,
    leftColumnIndex: position.columnIndex,
    rowCount: Math.min(rows.length, sheet.rowCount - position.rowIndex),
    columnCount: Math.min(columnCount, sheet.columnCount - position.columnIndex),
  };
}
export function copyChartNodesThen(
  state: PageState,
  sources: string[],
  copiedFor: ChartNodesCopiedFor,
  then: (copiedNodes: ChartNodeCopies) => PageTransition,
): PageTransition {
  if (new Set<string>(sources).size < sources.length) return then('never');
  return sources.length === 0
    ? then([])
    : {
        state,
        effects: [
          {
            kind: 'copyChartNodes',
            sources,
            copiedFor,
          },
        ],
      };
}
export function chartPastePosition(state: PageState, workbook: ReadsWithTextMeasurer) {
  let { placementSelected } = state;
  let placement = placementSelected === null ? null : placementById(state, workbook, placementSelected);
  if (placement === null) {
    let landing = pasteTopLeft(state, workbook);
    let position = landing === null ? null : workbook.positionOfCell(landing.topLeft);
    return position === null
      ? null
      : {
          ...position,
          offsetFromAnchorCell: {
            xInPixels: 0,
            yInPixels: 0,
          },
        };
  }
  let { rowEdges, columnEdges } = layoutOfView(state, workbook);
  let offsetAnchor = (edges: LineSizes, anchor: ScrollPosition) =>
    scrollPositionAtPixel(edges, pixelOfScrollPosition(edges, anchor) + CHART_PASTE_OFFSET);
  return placementAnchorOf(offsetAnchor(columnEdges, columnAnchorOf(placement)), offsetAnchor(rowEdges, rowAnchorOf(placement)));
}
export function finishPasteOfChart(
  state: PageState,
  { chart, toSheetId, topLeft, offsetFromAnchorCell }: PasteOfChart,
  copiedNodes: ChartNodeCopies,
): PageTransition {
  if (typeof copiedNodes === 'string')
    return withNoEffects(refusePasteOfChart(state, copiedNodes === 'notNow' ? 'chartsNotCopied' : 'chartNeverCopied'));
  return queueEdit(
    state,
    {
      kind: 'copyPlacedView',
      ...chart,
      toSheetId,
      topLeft,
      offsetFromAnchorCell,
      copiedWidgetNodes: [...copiedNodes],
    },
    {
      ...IF_QUEUED_DEFAULTS,
      select: 'placeChanged',
      done: 'pasted',
    },
  );
}
export function pasteChart(state: PageState, workbook: ReadsWithTextMeasurer, chart: ChartOnClipboard): PageTransition {
  let position = state.mode.kind === 'navigating' ? chartPastePosition(state, workbook) : null;
  let anchorCell = position === null ? null : workbook.cellIdAt(state.sheetId, position.rowIndex, position.columnIndex);
  if (position === null || anchorCell === null) return withNoEffects(state);
  let placement = chart === 'ofAnotherSheet' ? null : placementById(chart, workbook, chart.placementId);
  if (chart === 'ofAnotherSheet' || placement === null) return withNoEffects(refusePasteOfChart(state, 'chartNotInWorkbook'));
  let paste: PasteOfChart = {
    kind: 'pasteOfChart',
    chart,
    toSheetId: state.sheetId,
    topLeft: cellRefOf(anchorCell),
    offsetFromAnchorCell: position.offsetFromAnchorCell,
  };
  let stateWithoutLastDone: PageState = {
    ...state,
    lastDone: null,
  };
  return copyChartNodesThen(
    stateWithoutLastDone,
    embedRefsOfView(workbook.viewAsItStands(placement.viewId)),
    paste,
    (copiedNodes: ChartNodeCopies) => finishPasteOfChart(stateWithoutLastDone, paste, copiedNodes),
  );
}
export function selectPastedChart(state: PageState, workbook: ReadsWithTextMeasurer, placementId: string): PageState | null {
  let placement = placementById(state, workbook, placementId);
  if (placement === null) return null;
  return {
    ...scrollToPlacedView(selectPlacement(state, placementId), workbook, placement),
    lastDone: {
      what: 'chartPasted',
    },
  };
}

/** Whether what is pasted fits in every range selected, as rows in view and columns. */
export function isPasteShapeOfSelection(
  state: PageState,
  reads: WorkbookReads,
  { text, ofAnotherProgram, markdownIs }: Pick<PasteChosen, 'text' | 'ofAnotherProgram' | 'markdownIs'>,
): boolean {
  let pastedRows = [(markdownIs === void 0 ? null : readMarkdownTables(text))?.map(({ cells }) => cells) ?? parseTsvCells(text), ofAnotherProgram?.rows ?? []],
    rowCount = Math.max(...pastedRows.map((rows) => rows.length)),
    columnCount = pastedRows.flat().reduce((most: number, row) => Math.max(most, row.length), 0);
  return areasOfAllRanges(state, reads).every((area) => rowCount <= shownRowCountIn(state, reads, area) && columnCount <= area.columnCount);
}

/** Pastes into every range selected, the same in each; refused when it does not fit them all. */
export function pasteIntoEachRange(
  state: PageState,
  reads: WorkbookReads,
  paste: PasteChosen,
  shownToThePerson?: TextThatNoCellShows[],
): PageTransition {
  let pasteIntoRange = (range: PageState): PageTransition => pasteIntoSelection(withoutOtherRanges(range), reads, paste, shownToThePerson, !0),
    pastes = allRangesOf(state).map((range: Omit<CellSelection, 'rangeWalked'>) =>
      pasteIntoRange({
        ...state,
        rangeWalked: null,
        ...range,
      }),
    ),
    notQueued = pastes.find(({ effects }) => !effects.some(({ kind }) => kind === 'queueEdit')),
    editCount = pastes
      .flatMap(({ effects }) => effects)
      .reduce((count, effect) => count + (effect.kind === 'queueEdit' ? editsOfQueued(effect).length : 0), 0);
  if (pastes.every((one) => one.effects.length === 0 && one.state.notice === state.notice)) return withNoEffects(state);
  if (
    cutBlockToMove(state, reads, paste.cutToken) !== null ||
    !isPasteShapeOfSelection(state, reads, paste) ||
    editCount > reads.limits.mostEditsInAStep ||
    (notQueued !== void 0 && notQueued.state.notice === state.notice)
  )
    return refuseWhenSeveralRanges(state, 'paste') ?? withNoEffects(state);
  if (notQueued !== void 0)
    return withNoEffects({
      ...state,
      lastDone: null,
      notice: notQueued.state.notice,
    });
  let { effects } = actOnEveryRange(state, pasteIntoRange),
    ifQueued: Partial<IfQueued> = {
      select: null,
      isPastedInEveryRange: !0,
    };
  return {
    state,
    effects: effects.map((effect) => withIfQueued(effect, ifQueued)),
  };
}
export const localeOfTextsOption = (workbook: WorkbookReads, locale: string | null): { localeOfTexts?: string } =>
  locale !== null && workbook.locales()?.includes(locale) === true
    ? {
        localeOfTexts: locale,
      }
    : {};

export let pasteIntoRanges = (
  state: PageState,
  { reads, isPolishOn }: Pick<PageContext, 'reads' | 'isPolishOn'>,
  paste: PasteChosen,
  shownToThePerson?: TextThatNoCellShows[],
): PageTransition =>
  isPolishOn && hasOtherRanges(state) && state.mode.kind === 'navigating'
    ? pasteIntoEachRange(state, reads, paste, shownToThePerson)
    : pasteIntoSelection(state, reads, paste, shownToThePerson, isPolishOn);
export const MOST_MARKED_PASTED_CELLS = 30;
export const MOST_MARK_READING_WORK = 5e6;
export const MARK_SIGNS_PATTERN = new RegExp(`[${MARK_SIGN_CHARS}]`, 'g');
export const isOfOneLook = ({ looks }: Pick<MarkedText, 'looks'>): boolean => looks.stretches.length === 1 && looks.stretches[0]?.link === null;

export let hasLinksInLooks = ({ looks }: Pick<MarkedText, 'looks'>): boolean => looks.stretches.some(({ link }) => link !== null);
export const CHART_PASTE_OFFSET = 28;
export const refusePasteOfChart = (state: PageState, why: ChartPasteRefusal): PageState => ({
  ...state,
  lastDone: null,
  notice: {
    kind: 'editRefused',
    why,
    asked: 'paste',
  },
});
/** Where a paste lands: the cells in view from the selection's first cell, and that first cell. */
export interface PasteTopLeft {
  inView: CellBlock;
  topLeft: CellId;
}
/** The edits a paste or a move makes, that may land past rows filtered out of view. */
export type PasteEdit = Extract<
  Edit,
  { kind: 'moveCells' | 'pasteValuesOfCopiedCells' | 'pasteCopiedCells' | 'pasteCellsOfAnotherProgram' | 'pasteRowsOfTexts' }
>;
/** A pasted text read for the marks typed in it (`**bold**`), at its place among the pasted rows. */
export interface MarkedText {
  down: number;
  across: number;
  cellId: CellId | null;
  text: string;
  looks: EntryLooks;
}
/** A pasted text read for its marks, landing in a cell of the sheet. */
export interface MarkedTextInSheet extends MarkedText {
  cellId: CellId;
}
/** The widget nodes of charts copied, or why they were not: not now (try again), or never. */
export type ChartNodeCopies = readonly CopiedWidgetNode[] | 'notNow' | 'never';
/** A chart read from the clipboard, or word that it was copied from another sheet's page. */
export type ChartOnClipboard = NonNullable<ReturnType<typeof decodeChartFromClipboard>>;
/** A chart pasted, waiting on its widget nodes being copied. */
export type PasteOfChart = Extract<ChartNodesCopiedFor, { kind: 'pasteOfChart' }>;
/** Why a chart is not pasted. */
export type ChartPasteRefusal = 'chartsNotCopied' | 'chartNeverCopied' | 'chartNotInWorkbook';
/** The notice that a paste is refused. */
export interface PasteRefusedNotice {
  kind: 'editRefused';
  why: ChartPasteRefusal | 'tableTooLarge';
  asked: 'paste';
}
/** What the page last did when it copied or cut cells, and which. */
export interface CopiedOrCutDone {
  what: 'copied' | 'copiedWithoutRowsOutOfView' | 'cut';
  cells: ReturnType<typeof areaToA1AsStored>;
  /** Copied from every range selected: how many there were. */
  rangeCount?: number;
  /** On a connected table, the records copied, told with the columns. */
  rowsOfTable?: RecordRowSpan;
}
/** What the page last did when a chart it pasted is selected. */
export interface ChartPastedDone {
  what: 'chartPasted';
}
