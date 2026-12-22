import type { SheetSizeAndOrder } from '../model/a1-references.ts';
import type { ColumnToGoTo } from '../formulas/column-offers.ts';
import type { SheetController } from '../state/controller.ts';
import type { PageEvent } from '../state/event-reducer.ts';
import type { ListedSheet } from '../view/page-view.ts';
import type { MenuCommand } from './search-menu/matching.ts';
import { parseA1AreaAsSeen, columnLabelEnds } from '../model/a1-references.ts';
import { areaToA1AsStored } from '../formulas/from-words/where.ts';
import { translateMessage } from '../i18n/messages.ts';
import { truncateGraphemes } from '../i18n/grid-action-labels.ts';
/** The places a typed name can go to: the sheet shown, the other sheets, and the columns of tables in sight. */
export interface PlacesToGoTo {
  sheet: SheetSizeAndOrder;
  listedSheets: readonly Pick<ListedSheet, 'sheetId' | 'name' | 'isShown'>[];
  columnsToGoTo: readonly ColumnToGoTo[];
}
export type GoToActions = Pick<SheetController, 'dispatch'>;
