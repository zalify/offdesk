import { tablesInSightOf, hasTableHeadings, isTableCertain } from '../tables/finding.ts';
import { headingTextAt } from '../ui/sort-menu.ts';
import { trimAreaToShownRows } from '../tables/filtered-rows.ts';
import type { PageState } from '../state/initial-state.ts';
import type { ReadsWithTextMeasurer } from '../state/controller.ts';
import type { CellArea } from '../selection/model.ts';
/** A column of a table in sight that one can go to: its heading and its body cells on show. */
export interface ColumnToGoTo {
  heading: string;
  cells: CellArea;
}
