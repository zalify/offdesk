import type { ColumnId, NamedView } from '@openartifactsai/sheets-core';
import { keepFilterClausesWhereColumns } from './filter-model.ts';
import type { FilterTerm } from './filter-model.ts';
import { isSameJsonValue } from '../model/same-json.ts';
import type { LimitsOfNamedViews, WorkbookReads } from '../model/workbook.ts';
import type { FilterTable, OwnFilter } from './own-filters.ts';
import { sheetLanguageTag } from '../i18n/messages.ts';
import { declaredCellTableIdOf } from './sort.ts';
/** The filter and the sort a named view asks for. */
export type NamedViewSettings = Pick<NamedView, 'filter' | 'sortBy'>;
/** A named view of a table, with its id. */
export interface NamedViewOfTable extends NamedView {
  namedViewId: string;
}
/** The id and the name of a named view, as names are checked against the other views of the sheet. */
export type NamedViewName = Pick<NamedViewOfTable, 'namedViewId' | 'name'>;
/** The named view a table shows: whether its filter or sort was changed since it was picked, and whether others changed the view since. */
export interface NamedViewShown extends NamedViewName {
  isEdited: boolean;
  isChangedByOthers: boolean;
}
/** A named view a table was set to: its id, the filter and sort it asked for then, and whether its sort was left out. */
export interface NamedViewAsAsked {
  namedViewId: string;
  asked: string;
  isSortLeftOut: boolean;
  /** Whether the view was the one its table opens with. */
  wasDefault?: boolean;
}
/** The named view a table was last set to, and the one it was set to before a save, while that save is not seen yet. */
export interface NamedViewInHand extends NamedViewAsAsked {
  beforeSave?: NamedViewAsAsked;
}
/** A named view the table was set to, as found now: the view, how it was asked for, and whether others changed it since. */
export interface NamedViewFound {
  view: NamedViewOfTable;
  as: NamedViewAsAsked;
  isChangedByOthers: boolean;
}
/** The named views the filter bar offers for one table. */
export interface NamedViewsOfTable {
  tableKey: string;
  /** The view the table opens with, when one does. */
  idOfDefault: string | null;
  /** Views that belong to other tables of the sheet, though offered here. */
  idsOfOtherTables: string[];
  all: NamedViewOfTable[];
  allInSheet: NamedViewName[];
  inHand: NamedViewShown | null;
  isAnythingAsked: boolean;
  limits: LimitsOfNamedViews;
}
export function namedViewsOfOwnFilter(
  reads: WorkbookReads,
  ownFilter: Pick<FilterTable, 'cellTableId' | 'cellTable' | 'table' | 'columns'>,
): NamedViewOfTable[] | null {
  let { sheetId } = ownFilter.table;
  let { columns } = ownFilter;
  let cellTableId = declaredCellTableIdOf(reads, ownFilter);
  let tableIds = new Set(
    reads
      .cellTablesDeclaredIn(sheetId)
      .map((cellTable) => cellTable.cellTableId),
  );
  if (cellTableId === null) return null;
  let belongsHere = (namedView: NamedView): boolean => {
      if (tableIds.has(namedView.cellTableId))
        return namedView.cellTableId === cellTableId;
      let usedColumns = [
        ...(namedView.filter?.allOf.flatMap(
          ({ anyOf }) => anyOf,
        ) ?? []),
        ...namedView.sortBy,
      ];
      return (
        usedColumns.length === 0 ||
        usedColumns.some(({ c: columnId }) =>
          columns.some((tableColumn) => tableColumn.c === columnId),
        )
      );
    };
  let namedViews: NamedViewOfTable[] = reads
      .namedViewsIn(sheetId)
      .filter(({ namedView }) => belongsHere(namedView))
      .map(({ namedViewId, namedView: settings }) =>
        Object.assign(
          {
            namedViewId,
          },
          settings,
        ),
      );
    namedViews.sort((namedView, other) =>
      namedView.name.localeCompare(other.name, sheetLanguageTag(), {
        numeric: true,
      }),
  );
  return namedViews;
}
export function namedViewOnTable(
  { filter, sortBy }: NamedViewSettings,
  { columns }: Pick<FilterTable, 'columns'>,
): NamedViewSettings {
  let isColumnOfTable = (columnId: ColumnId): boolean =>
    columns.some((column) => column.c === columnId);
  return {
    filter:
      filter === null
        ? null
        : keepFilterClausesWhereColumns(
            filter,
            isColumnOfTable,
          ),
    sortBy: sortBy.filter(({ c: columnId }) =>
      isColumnOfTable(columnId),
    ),
  };
}

/** The named view a table is set to, as found among its views now: the one last set, or the one before a save others since changed. */
export function namedViewInHandAfter(
  namedViews: readonly NamedViewOfTable[],
  { namedViewInHand }: Pick<OwnFilter, 'namedViewInHand'>,
): NamedViewFound | null {
  if (namedViewInHand === null) return null;
  let { beforeSave, ...lastSet } = namedViewInHand,
    found = [lastSet, ...(beforeSave === void 0 ? [] : [beforeSave])].flatMap((asAsked) => {
      let view = namedViews.find(({ namedViewId }) => namedViewId === asAsked.namedViewId);
      return view === void 0
        ? []
        : [
            {
              view,
              as: asAsked,
              isChangedByOthers: namedViewAskedKey(view) !== asAsked.asked,
            },
          ];
    }),
    [last = null, before] = found;
  return last?.isChangedByOthers === !0 && before?.view === last.view && !before.isChangedByOthers ? before : last;
}

/** The value of JSON text, or `null` when it is not JSON. */
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Whether a table still asks for the filter and sort of the named view it was set to. */
export function isNamedViewAsAsked({
  namedViewInHand,
  filter,
  sortBy,
}: {
  namedViewInHand?: NamedViewInHand | null;
  filter: NamedViewSettings['filter'];
  sortBy?: NamedViewSettings['sortBy'] | null;
}): boolean {
  let parsed = parseJson(namedViewInHand?.asked ?? ''),
    asked = Array.isArray(parsed) ? parsed : [],
    [filterAsked, sortAsked] = asked;
  return isSameJsonValue([filterAsked, namedViewInHand?.isSortLeftOut === !0 ? [] : sortAsked], [filter, sortBy ?? []]);
}

/** Whether a table's filter or sort was changed since its named view was set, from what the view asked for then. */
export function isNamedViewEdited({ view, as, isChangedByOthers }: NamedViewFound, ownFilter: Pick<OwnFilter, 'filter' | 'sort' | 'columns'>): boolean {
  let settings = namedViewSettingsOf(ownFilter),
    onTable = namedViewOnTable(view, ownFilter),
    askedThen = isChangedByOthers ? parseJson(as.asked) : [onTable.filter, onTable.sortBy],
    asked = Array.isArray(askedThen) ? askedThen : [],
    [filterAsked, sortAsked] = asked;
  return !isSameJsonValue([filterAsked, as.isSortLeftOut ? [] : sortAsked], [settings.filter, settings.sortBy]);
}
export function namedViewsOfFilterBar(reads: WorkbookReads, ownFilters: readonly OwnFilter[]): NamedViewsOfTable | null {
  let viewsOfTables = ownFilters.flatMap((ownFilter): NamedViewsOfTable | NamedViewsOfTable[] => {
    let namedViews = namedViewsOfOwnFilter(reads, ownFilter),
      cellTableId = declaredCellTableIdOf(reads, ownFilter);
    if (namedViews === null || cellTableId === null) return [];
    let settings = namedViewSettingsOf(ownFilter),
      inHand = namedViewInHandAfter(namedViews, ownFilter);
    return {
      tableKey: ownFilter.key,
      idOfDefault:
        reads
          .namedViewsIn(ownFilter.table.sheetId)
          .find((namedView) => namedView.opensItsTable === !0 && namedView.namedView.cellTableId === cellTableId)?.namedViewId ?? null,
      idsOfOtherTables: namedViews.flatMap((namedView) => (namedView.cellTableId === cellTableId ? [] : namedView.namedViewId)),
      all: namedViews,
      allInSheet: reads.namedViewsIn(ownFilter.table.sheetId).map(({ namedViewId, namedView: { name } }) => ({
        namedViewId,
        name,
      })),
      inHand:
        inHand === null
          ? null
          : {
              namedViewId: inHand.view.namedViewId,
              name: inHand.view.name,
              isEdited: isNamedViewEdited(inHand, ownFilter),
              isChangedByOthers: inHand.isChangedByOthers,
            },
      isAnythingAsked: settings.filter !== null || settings.sortBy.length > 0,
      limits: reads.limits,
    };
  });
  return viewsOfTables.find(({ inHand }) => inHand !== null) ?? viewsOfTables.find(({ isAnythingAsked }) => isAnythingAsked) ?? viewsOfTables[0] ?? null;
}
export const namedViewAskedKey = ({ filter, sortBy }: NamedViewSettings): string =>
  JSON.stringify([filter, sortBy]);
export const withoutRepeatedBlank = (line: FilterTerm): FilterTerm => {
  if (line.asked.kind === 'meets') return line;
  let [first, ...rest] = line.asked.values.filter(
    (value, index, values) =>
      value !== null || values.indexOf(null) === index,
  );
  return first === undefined
    ? line
    : {
        ...line,
        asked: {
          ...line.asked,
          values: [first, ...rest],
        },
      };
};
export const mapFirstAndRest = <Item, Mapped>([first, ...rest]: readonly Item[], mapItem: (item: Item) => Mapped): Mapped[] => [
  mapItem(first),
  ...rest.map(mapItem),
];

/** The view a table shows when others changed it and the person did not, which the bar tells of. */
export const namedViewChangedByOthers = (namedViews: NamedViewsOfTable | null): NamedViewShown | null =>
  namedViews?.inHand?.isChangedByOthers === true && !namedViews.inHand.isEdited ? namedViews.inHand : null;
export const namedViewSettingsOf = ({ filter, sort }: Pick<OwnFilter, 'filter' | 'sort'>): NamedViewSettings => ({
  filter:
    filter === null
      ? null
      : {
          allOf: mapFirstAndRest(
            filter.allOf,
            ({ anyOf }) => ({
              anyOf: mapFirstAndRest(anyOf, withoutRepeatedBlank),
            }),
          ),
        },
  sortBy: [...(sort?.by ?? [])],
});
