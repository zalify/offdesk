import type { CellArea } from '../selection/model.ts';
import type { OwnRowOrder } from '../model/line-ids.ts';
import type { SelectionSeen } from '../state/selection-seen.ts';
/** A command as the agent is told of it: its id, and its label, which is its full name. */
export interface CommandForAgent {
  id: string;
  label: string;
}
/** Which number format commands suit the selection: none, the date ones, or all of them. */
export type CommandScope = 'none' | 'forDates' | 'all';
/** The selection as the agent is told of it when it names commands. */
export interface SelectionForCommands extends SelectionSeen {
  areas: CellArea[];
  ownRowOrder: OwnRowOrder | null;
  /** What the "Currency" command shows 1234.5 as. */
  currencyShows: string;
}
