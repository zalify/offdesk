import { FILE_UPLOAD_ICON, IMPORT_FILE_SOURCES, type ImportFileSource } from '../../import/file-sources.tsx';
import type { IconName } from '../../kit/icon.tsx';
import type { MenuCommand } from './matching.ts';
import type { ImportFileChoice } from '../../import/csv-file.tsx';
import type { ListedSheet, PageView } from '../../view/page-view.ts';
import type {
  KeyPressed,
  ProtectionAsked,
  SheetDeleteChosen,
  SheetDuplicateChosen,
  SheetLinkCopyChosen,
  SheetMoveChosen,
  SheetRenameChosen,
} from '../../state/event-reducer.ts';
/** What the sheet commands of the search menu read of the page. */
export interface SheetSearchState {
  sheet: Pick<ListedSheet, 'sheetId' | 'areAllOthersHidden' | 'isAnotherLeftToShow'>;
  isOnlySheet: boolean;
  placeAmongTabs: { index: number; count: number };
  viewOnlyBecause: PageView['viewOnlyBecause'];
  isVersionHistoryOpen: boolean;
  filesForAgent: readonly ImportFileSource[];
  whyNoToolForCells: string | null;
}
/** An event a sheet command of the search menu sends. */
export type SheetSearchEvent =
  | SheetMoveChosen
  | SheetLinkCopyChosen
  | SheetRenameChosen
  | SheetDuplicateChosen
  | SheetDeleteChosen
  | ProtectionAsked
  | KeyPressed;
/** What the sheet commands of the search menu do when they are taken. */
export interface SheetSearchActions {
  dispatch: (event: SheetSearchEvent) => void;
  onBlankChosen: () => void;
  onImportChosen: (choices: ImportFileChoice[]) => void;
  onFileForAgentChosen: (source: ImportFileSource) => void;
  onVersionHistoryAsked: () => void;
  onAllFunctionsAsked: () => void;
  onAllSheetsAsked: (() => void) | null;
}
/** A fill done by a key, offered in the search menu. */
export interface FillCommand {
  id: string;
  does: 'fillDown' | 'fillRight';
  key: string;
}
