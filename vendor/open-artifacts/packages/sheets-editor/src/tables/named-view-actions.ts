import type { NamedView } from '@openartifactsai/sheets-core';
import { refreshStaleOwnFilters, ownFilterByKey, applyOwnFilter, isOwnFilterSortable, sortOwnFilter, withNamedViewInHand, ownFiltersOfSheet, filterTableOfCellTable } from './own-filters.ts';
import { namedViewsOfOwnFilter, namedViewOnTable, namedViewAskedKey, namedViewSettingsOf, namedViewInHandAfter, isNamedViewAsAsked } from './named-view-model.ts';
import { namedViewsOpeningTables } from './rows-from-words.ts';
import { withNoEffects } from '../state/transitions.ts';
import { IF_QUEUED_DEFAULTS, queueEdit } from '../model/edit-effects.ts';
import { cellTablesOfSheet } from './filtered-rows.ts';
import type { WorkbookReads } from '../model/workbook.ts';
import type { OwnSortIsOverNotice, PageState } from '../state/initial-state.ts';
import type { PageEvent } from '../state/event-reducer.ts';
import type { PageTransition } from '../state/transitions.ts';
import type { ReadsWithTextMeasurer } from '../state/controller.ts';
import type { AskedKindOfEdit } from '../state/edit-answers.ts';
import type { KeptOwnFilter } from '../state/event-reducer.ts';
import type { FilterTableInIds } from './own-filters.ts';
/** What was last done to a named view, told to screen readers. */
export interface NamedViewDone {
  what: 'namedViewPicked' | 'namedViewSaved' | 'namedViewUpdated' | 'namedViewRenamed';
  name: string;
}
/** The offer to undo the delete of a named view. */
export interface NamedViewDeletedOffer {
  kind: 'namedViewDeleted';
  name: string;
  isSaved: boolean;
}
/** A change asked of a table's named views: save the filter and sort as a new one, update, rename or delete one. */
export type NamedViewChange =
  | { kind: 'save'; name: string; asDefault?: boolean }
  | { kind: 'update' | 'delete'; namedViewId: string }
  | { kind: 'rename'; namedViewId: string; name: string }
  | { kind: 'setDefault'; namedViewId: string | null };
/** The page with a named view picked, or `null` when it could not be; and the page to tell either way. */
export interface NamedViewPicked {
  picked: PageState | null;
  told: PageState;
}
/** A named view as it is saved, before the cell table it was made for is added. */
type NamedViewToSave = Omit<NamedView, 'cellTableId'>;
export function pickNamedView(
  state: PageState,
  reads: ReadsWithTextMeasurer,
  tableKey: string,
  namedViewId: string,
): NamedViewPicked {
  let refreshed = refreshStaleOwnFilters(state, reads, state.sheetId);
  let ownFilter = ownFilterByKey(refreshed, tableKey);
  let namedView = (ownFilter === null ? null : namedViewsOfOwnFilter(reads, ownFilter))?.find(
    (candidate) => candidate.namedViewId === namedViewId,
  );
  if (ownFilter === null || namedView === undefined)
    return {
      picked: null,
      told: refreshed,
    };
  let { filter, sortBy } = namedViewOnTable(namedView, ownFilter);
  let filtered = applyOwnFilter(
    {
      ...refreshed,
      notice: null,
    },
    reads,
    ownFilter,
    filter,
  );
  let filteredOwnFilter = ownFilterByKey(filtered, tableKey);
  if (filteredOwnFilter?.filter !== filter)
    return {
      picked: null,
      told: filtered,
    };
  let [firstSortKey, ...otherSortKeys] = sortBy;
  let isSortLeftOut = firstSortKey !== undefined && !isOwnFilterSortable(reads, filteredOwnFilter);
  let sortToApply = firstSortKey === undefined || isSortLeftOut ? null : [firstSortKey, ...otherSortKeys];
  let sorted =
    sortToApply === null && filteredOwnFilter.sort === null
      ? filtered
      : sortOwnFilter(filtered, reads, filteredOwnFilter, sortToApply);
  let saysSortLeftOut = isSortLeftOut && ownFilter.table.firstRowOfBody !== ownFilter.table.lastRowOfBody;
  let why: OwnSortIsOverNotice['why'] = filter === null ? 'leftOutOfNamedView' : 'leftOutOfNamedViewWithFilter';
  let picked: PageState = {
    ...withNamedViewInHand(sorted, tableKey, {
      namedViewId,
      asked: namedViewAskedKey(namedView),
      isSortLeftOut,
      ...(namedViewsOpeningTables(reads).some((opening) => opening.namedViewId === namedViewId) && {
        wasDefault: true,
      }),
    }),
    lastDone: {
      what: 'namedViewPicked',
      name: namedView.name,
    },
    notice: saysSortLeftOut
      ? {
          kind: 'ownSortIsOver',
          why,
        }
      : sorted.notice,
  };
  return {
    picked,
    told: picked,
  };
}
export function takeSavedNamedView(state: PageState, reads: WorkbookReads, event: PageEvent): PageState {
  if (event.kind !== 'editAnswered' || event.outcome.kind === 'refused') return state;
  let { edit } = event;
  let { done } = event.ifQueued;
  let isRename = typeof done === 'object' && done?.what === 'namedViewRenamed';
  if (edit.kind !== 'saveNamedView' || isRename) return state;
  return ownFiltersOfSheet(state, edit.sheetId).reduce((current: PageState, ownFilter) => {
    let namedView = namedViewsOfOwnFilter(reads, ownFilter)?.find((candidate) =>
      edit.namedViewId === null ? candidate.name === edit.namedView.name : candidate.namedViewId === edit.namedViewId,
    );
    if (namedView === undefined) return current;
    let isSortLeftOut = ownFilter.sort === null && namedView.sortBy.length > 0;
    let { namedViewId } = namedView;
    let inHandBefore = ownFilter.namedViewInHand;
    return withNamedViewInHand(current, ownFilter.key, {
      namedViewId,
      asked: namedViewAskedKey(namedView),
      isSortLeftOut,
      ...(inHandBefore !== null && {
        beforeSave: inHandBefore,
      }),
    });
  }, state);
}
export function changeNamedView(
  state: PageState,
  reads: ReadsWithTextMeasurer,
  tableKey: string,
  change: NamedViewChange,
): PageTransition {
  let refreshed = refreshStaleOwnFilters(state, reads, state.sheetId);
  let ownFilter = ownFilterByKey(refreshed, tableKey);
  let namedViews = ownFilter === null ? null : namedViewsOfOwnFilter(reads, ownFilter);
  let cellTableId = ownFilter?.cellTableId ?? null;
  if (ownFilter === null || namedViews === null || cellTableId === null) return withNoEffects(refreshed);
  let inHand = namedViewInHandAfter(namedViews, ownFilter);
  let cleared: PageState = {
    ...refreshed,
    lastDone: null,
    notice: null,
  };
  let { sheetId } = ownFilter.table;
  let ifQueued = {
    ...IF_QUEUED_DEFAULTS,
    select: null,
    leavesEntryOpen: true,
  };
  let saveNamedView = (
    namedViewToSave: NamedViewToSave,
    savedNamedViewId: string | null,
    done: Exclude<NamedViewDone['what'], 'namedViewPicked'>,
    asDefault: boolean = false,
  ): PageTransition =>
    queueEdit(
      done === 'namedViewRenamed' ? cleared : withNamedViewInHand(cleared, tableKey, inHand?.as ?? null),
      {
        kind: 'saveNamedView',
        sheetId,
        namedViewId: savedNamedViewId,
        namedView: {
          ...namedViewToSave,
          cellTableId,
        },
        ...(asDefault && {
          asDefault,
        }),
      },
      {
        ...ifQueued,
        done: {
          what: done,
          name: namedViewToSave.name,
        },
        undoOffer:
          done === 'namedViewUpdated'
            ? {
                kind: done,
                name: namedViewToSave.name,
                isSaved: false,
              }
            : null,
      },
    );
  let settings = namedViewSettingsOf(ownFilter);
  if (change.kind === 'save')
    return saveNamedView(
      {
        ...settings,
        name: cleanNamedViewName(change.name),
      },
      null,
      'namedViewSaved',
      change.asDefault,
    );
  if (change.kind === 'setDefault')
    return queueEdit(
      cleared,
      {
        kind: 'setDefaultNamedView',
        sheetId,
        cellTableId,
        namedViewId: change.namedViewId,
      },
      {
        ...ifQueued,
        done: null,
        undoOffer: null,
      },
    );
  let { namedViewId } = change;
  let namedView = namedViews.find((candidate) => candidate.namedViewId === namedViewId);
  if (namedView === undefined) {
    if (change.kind === 'delete') return withNoEffects(cleared);
    let asked: AskedKindOfEdit = change.kind === 'update' ? 'updateOfNamedView' : 'renameOfNamedView';
    return withNoEffects({
      ...cleared,
      notice: {
        kind: 'editRefused',
        why: 'namedViewIsGone',
        asked,
      },
    });
  }
  let { filter, sortBy } = namedView;
  if (change.kind === 'update') {
    if (inHand?.view !== namedView || inHand.isChangedByOthers) return withNoEffects(cleared);
    let keepsSort = ownFilter.sort === null && (inHand.as.isSortLeftOut || !isOwnFilterSortable(reads, ownFilter));
    let updated: NamedViewToSave = {
      ...settings,
      ...(keepsSort && {
        sortBy,
      }),
      name: namedView.name,
    };
    return saveNamedView(updated, namedViewId, 'namedViewUpdated');
  }
  if (change.kind === 'rename') {
    let renamed: NamedViewToSave = {
      filter,
      sortBy,
      name: cleanNamedViewName(change.name),
    };
    return saveNamedView(renamed, namedViewId, 'namedViewRenamed');
  }
  return queueEdit(
    cleared,
    {
      kind: 'removeNamedView',
      sheetId,
      namedViewId,
    },
    {
      ...ifQueued,
      done: null,
      undoOffer: {
        kind: 'namedViewDeleted',
        name: namedView.name,
        isSaved: false,
      },
    },
  );
}

/** Takes a table off its named view: no filter, no sort, no view in hand. */
export function applyNamedViewOfTable(state: PageState, reads: ReadsWithTextMeasurer, tableKey: string): PageState {
  let ownFilter = ownFilterByKey(state, tableKey);
  if (ownFilter === null) return state;
  let unfiltered = applyOwnFilter(
      {
        ...state,
        notice: null,
      },
      reads,
      ownFilter,
      null,
    ),
    unfilteredOwnFilter = ownFilterByKey(unfiltered, tableKey),
    unsorted = unfilteredOwnFilter === null || unfilteredOwnFilter.sort === null ? unfiltered : sortOwnFilter(unfiltered, reads, unfilteredOwnFilter, null);
  return withNamedViewInHand(unsorted, tableKey, null);
}

/**
 * The kept filters to bring back, with the views tables open with: a kept filter still as its view asks stays only
 * while its table is not read yet, and each table a view opens with that no kept filter holds gets one.
 */
export function namedViewsInHandKept(kept: readonly KeptOwnFilter[], reads: ReadsWithTextMeasurer): KeptOwnFilter[] {
  let opening = namedViewsOpeningTables(reads),
    keptStill = kept.filter((keptFilter) => {
      let { namedViewId, wasDefault = !1, beforeSave } = keptFilter.namedViewInHand ?? {};
      if (beforeSave !== void 0) return !0;
      let opensItsTable = opening.some((view) => view.namedViewId === namedViewId);
      if (!(wasDefault || opensItsTable) || !isNamedViewAsAsked(keptFilter)) return !0;
      return opensItsTable && !Array.isArray(cellTablesOfSheet(reads, keptFilter.table.sheetId));
    }),
    openedByViews = opening.flatMap(({ sheetId, namedViewId, namedView }): KeptOwnFilter | KeptOwnFilter[] => {
      let { cellTableId } = namedView;
      if (keptStill.some((keptFilter) => keptFilter.cellTableId === cellTableId)) return [];
      let cellTables = cellTablesOfSheet(reads, sheetId),
        cellTable = cellTables === null || cellTables === 'tookTooLong' ? void 0 : cellTables.find((found) => found.cellTableId === cellTableId),
        filterTable = filterTableOfCellTable(cellTable ?? null);
      if (filterTable === null) return [];
      if (keptStill.some((keptFilter) => isSameTablePlace(keptFilter.table, filterTable.table))) return [];
      let {
          filter,
          sortBy: [firstSortKey, ...otherSortKeys],
        } = namedViewOnTable(namedView, filterTable),
        isSortable = firstSortKey !== void 0 && isOwnFilterSortable(reads, filterTable),
        sortBy = isSortable ? [firstSortKey, ...otherSortKeys] : null;
      return Object.assign({}, filterTable, {
        filter,
        sortBy,
        namedViewInHand: {
          namedViewId,
          asked: namedViewAskedKey(namedView),
          isSortLeftOut: firstSortKey !== void 0 && !isSortable,
          wasDefault: !0,
        },
      });
    });
  return [...keptStill, ...openedByViews];
}

/** Whether two tables start at the same place: sheet, first column and header row. */
export const isSameTablePlace = (
  table: Pick<FilterTableInIds, 'sheetId' | 'firstColumn' | 'header'>,
  other: Pick<FilterTableInIds, 'sheetId' | 'firstColumn' | 'header'>,
): boolean => table.sheetId === other.sheetId && table.firstColumn === other.firstColumn && table.header.firstRow === other.header.firstRow;
export const cleanNamedViewName = (name: string): string =>
  name.replaceAll(/\p{Cc}/gu, ' ').trim();

/** Drops the offer to undo an update of a named view. */
export const dropNamedViewUndo = (state: PageState): PageState =>
  state.undoOffer?.kind === 'namedViewUpdated'
    ? {
        ...state,
        undoOffer: null,
      }
    : state;
