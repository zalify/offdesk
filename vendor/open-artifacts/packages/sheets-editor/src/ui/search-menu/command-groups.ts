import type { CommandCost, CommandHome, MenuCommand, SearchableCommand } from './matching.ts';
/** Commands listed under one heading of the search menu (no heading when it is `null`). */
export interface CommandsUnderHeading<Command> {
  heading: string | null;
  commands: Command[];
}
/** A group of found commands, as the search menu lists it. */
export interface CommandGroup extends CommandsUnderHeading<MenuCommand> {
  isOfWhatOpens: boolean;
}
/** Which commands a group of the search menu holds, and how it names them. */
export interface CommandGroupRule {
  heading: () => string;
  holds: (command: SearchableCommand) => boolean;
  /** The name of the tool, taken off the labels of the commands in the group. */
  toolInNames?: () => string;
  isOfWhatOpens?: boolean;
}
/** Where the hint of a command shows: the active cell's address, and how many cells are selected. */
export interface CommandHintPlace {
  activeCell: string | null;
  cellCount: number;
}
