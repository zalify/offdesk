import { cleanSheetName } from '../state/sheet-tabs.ts';
import { sanitizeCellText } from '../model/cell-text.ts';
import { unescapeLoneCellText, unescapeFirstCsvCellText, unescapeCsvCellText } from '../clipboard/text-escaping.ts';
import { filledCellCountOfLine } from './file-profile.ts';
import { withNoEffects } from '../state/transitions.ts';
import { closeImportOfAFile } from './bring-in.ts';
import { awaitFileAgain } from './file-awaited.ts';
import { turnRuleOfEvent } from '../state/drag-events.ts';
import { isFormulaUnfinishedInEntry } from '../editor/formula-closing.ts';
import { switchSheetWhileEditing } from '../formulas/sheet-pointed-in.ts';
import type { WorkbookReads } from '../model/workbook.ts';
import type { EditRefusedOnPage, PageState } from '../state/initial-state.ts';
import type { PageTransition } from '../state/transitions.ts';
import type { FileToImportRead, PageContext, PageEvent, WhatIsLeftFirst } from '../state/event-reducer.ts';
import { profiledImportFile } from './profiled-import-file.ts';
export function sheetNameOfFileName(fileName: string) {
  let stem = cleanSheetName(sanitizeCellText(fileName.replace(/\.[^.]*$/, '')));
  return stem === '' ? cleanSheetName(sanitizeCellText(fileName)) : stem;
}
export function unescapedImportLines(rows: string[][], isCsv: boolean): string[][] {
  let lines =
    unescapedLinesCache.get(rows) ??
    rows.map(
      (row, rowIndex) =>
        row.map(
          (text, columnIndex) =>
            !isCsv ? unescapeLoneCellText(text) : rowIndex === 0 && columnIndex === 0 ? unescapeFirstCsvCellText(text) : unescapeCsvCellText(text),
        ),
    );
  unescapedLinesCache.set(rows, lines);
  return lines;
}
export function importReadFile(
  state: PageState,
  workbook: WorkbookReads,
  { filename, delimiter, rows, words }: Pick<FileToImportRead, 'filename' | 'delimiter' | 'rows' | 'words'>,
): PageTransition {
  let lines = unescapedImportLines(rows, delimiter === ',');
  let columnCount = lines.reduce((widest, line) => Math.max(widest, filledCellCountOfLine(line)), 0);
  if (columnCount === 0)
    return withNoEffects({
      ...state,
      notice: {
        kind: 'fileNotImported',
        why: 'empty',
      },
    });
  let longTexts = lines.flatMap(
    (line) => line.filter((text) => text.length > LONG_IMPORTED_TEXT_LENGTH),
  );
  let [fit] =
    longTexts.length > 0
      ? (workbook.fitOfColumnReadings(
          [
            {
              kind: 'text',
            },
          ],
          longTexts,
        ) ?? [])
      : [];
  if (fit !== undefined && fit.notFitting > 0)
    return withNoEffects({
      ...state,
      notice: {
        kind: 'editRefused',
        why: 'textTooLong',
        asked: 'import',
      },
    });
  let filledCount = 0;
  for (let line of lines) for (let text of line) if (text.trim() !== '') filledCount += 1;
  if (filledCount > workbook.limits.mostCells) {
    let refusal: EditRefusedOnPage = {
      kind: 'editRefused',
      why: 'noRoomInWorkbook',
      asked: 'import',
    };
    let closed = closeImportOfAFile(state);
    return {
      ...closed,
      state: awaitFileAgain(closed.state, state.fileAwaited, refusal),
    };
  }
  let nameStem = sheetNameOfFileName(filename);
  let sheetName = nameStem === '' ? words.names.sheet : nameStem;
  let file = {
    fileName: filename,
    delimiter,
    lines,
    columnCount,
  };
  let wordsWithName = {
    ...words,
    names: {
      ...words.names,
      sheet: sheetName,
    },
  };
  return profiledImportFile(state, workbook, file, wordsWithName);
}
export function leaveEntryFirst(state: PageState, event: PageEvent, context: PageContext, reduce: (event: PageEvent) => PageTransition): PageTransition {
  let turnRule = turnRuleOfEvent(event);
  if (turnRule.leavesFirst === 'nothing' || isSheetSwitchWhileEditing(state, event, context)) return reduce(event);
  let { leavesFirst, goesOnIfLeavingIsRefused } = turnRule,
    { onceLeft } = event,
    leaveFirst = (left: WhatIsLeftFirst, leavingEvent: PageEvent): PageTransition => {
      let afterLeaving = reduce(leavingEvent);
      return {
        ...afterLeaving,
        effects: [
          {
            kind: 'actOnceLeft',
            left,
            by: leavingEvent,
            thenEvent: event,
          },
          ...afterLeaving.effects,
        ],
      };
    },
    leavingRefused = () => (goesOnIfLeavingIsRefused === !0 ? reduce(event) : withNoEffects(state)),
    isEditing = state.mode.kind === 'editing';
  if ((leavesFirst === 'nameAndFinishedEntry' && isFormulaUnfinishedInEntry(state)) || (isEditing && onceLeft !== void 0)) return leavingRefused();
  if (onceLeft === 'entryAndSheetPointedIn' && leavesFirst === 'entryInSheetOnShow') return leavingRefused();
  let isEntryOpen = isEditing || state.dropdown !== null || state.peopleList !== null;
  if (onceLeft === void 0 && isEntryOpen)
    return leaveFirst(state.sheetPointedIn === null ? 'entry' : 'entryAndSheetPointedIn', {
      kind: 'entryLeft',
    });
  if ((leavesFirst === 'nameAndEntry' || leavesFirst === 'nameAndFinishedEntry') && state.sheetBeingRenamed !== null)
    return onceLeft === 'sheetName'
      ? leavingRefused()
      : leaveFirst('sheetName', {
          kind: 'sheetNameLeft',
        });
  return reduce(event);
}
export const LONG_IMPORTED_TEXT_LENGTH = 1e4;
export const unescapedLinesCache = new WeakMap<string[][], string[][]>();
export const isSheetSwitchWhileEditing = (state: PageState, event: PageEvent, { reads, refusalOfEveryEdit }: Pick<PageContext, 'reads' | 'refusalOfEveryEdit'>): boolean =>
  event.kind === 'sheetChosen' &&
  event.isByLink !== !0 &&
  switchSheetWhileEditing(state, reads, event.sheetId, event.caretInEntry, event.canPoint !== !1 && refusalOfEveryEdit === null) !== null;
