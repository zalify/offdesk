import type { DropdownSelectionSummary } from '../chips/dropdown-editor.ts';
import type { InsertOffer } from '../chips/people-list.ts';
import type { AtMenuOffer } from '../i18n/menu-labels.ts';
import type { DropdownCommand } from '../format/format-commands.ts';
import type { IconName } from '../kit/icon.tsx';
import type { PageEvent } from '../state/event-reducer.ts';
import type { ViewOnlyBecause } from '../view/page-view.ts';
/** What a tool costs the cells it acts on: the values it clears or the formulas it replaces. */
export interface ToolCost {
  kind: 'clears' | 'replaces';
  count: number;
}
/** A tool the search menu offers that puts something into cells. */
export interface InsertTool {
  id: string;
  label: string;
  otherWords: string[];
  icon: IconName;
  actsOn: 'activeCell' | 'cells';
  whyNot: string | null;
  isWeighty: boolean;
  keys?: string;
  cost?: ToolCost;
  run(): void;
}
/** A control the cells can be given, as the insert menu offers it. */
export interface InsertChoiceOfTools {
  what: string;
  fits: boolean;
  whyNotNow?: string;
}
/** What the insert tools depend on about the selection. */
export interface SelectionForInsertTools {
  offers: readonly AtMenuOffer[];
  viewOnlyBecause: ViewOnlyBecause | null;
  whyNoToolForCells: string | null;
  inserts: readonly InsertChoiceOfTools[];
  setMeets: DropdownSelectionSummary | null;
}
export interface InsertToolActions {
  onFormatChosen(command: DropdownCommand): void;
  dispatch(event: PageEvent): void;
  onDayChosen: ((day: string) => void) | null;
}
export type DayOfferKey = 'today' | 'tomorrow' | 'yesterday';
export const flattenOffers = (offers: readonly AtMenuOffer[]): InsertOffer[] =>
  offers.flatMap((offer) => (offer.kind === 'several' ? flattenOffers(offer.offers) : [offer]));
