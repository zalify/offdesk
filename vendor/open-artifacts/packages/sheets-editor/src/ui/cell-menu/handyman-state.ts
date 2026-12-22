import type { MenuCommand } from '../search-menu/matching.ts';
/** The rule the agent writes from the words typed, when the words ask for one. */
export type HandymanRule = { is: 'awaited' } | { is: 'notWritten' } | { is: 'written'; landedAtMs: number };
/** The agent's answer to the words typed in the menu: the commands it named, and those the words find. */
export interface HandymanAnswered {
  is: 'answered';
  words: string;
  commands: MenuCommand[];
  makesRule: boolean;
  foundByWords: MenuCommand[];
  landedAtMs: number;
  /** Whether the pointer may take rows yet; not until it moves, when the answer lands under it. */
  heedsPointer: boolean;
  /** Ids of the commands taken from the answer. */
  taken: Set<string>;
  rule: HandymanRule;
}
/** Where the agent stands on finding the tools for the words typed in the menu. */
export type HandymanState =
  | { is: 'resting' }
  | { is: 'asking'; words: string; ask: number }
  | HandymanAnswered
  | { is: 'failed'; words: string };
export type HandymanAction =
  | { kind: 'asked'; words: string; ask: number }
  | { kind: 'answered'; ask: number; atMs: number; isUnderMouse: boolean; commands: MenuCommand[]; makesRule: boolean; foundByWords: MenuCommand[] }
  | { kind: 'gaveNoAnswer'; ask: number }
  | { kind: 'stopped' }
  | { kind: 'typed'; typed: string }
  | { kind: 'pointerMoved' }
  | { kind: 'ruleStands'; as: HandymanRule }
  | { kind: 'ruleLetGo' }
  | { kind: 'rowTaken'; id: string };
/** What Enter does among the agent's answer. */
export type HandymanEnterAction = { does: 'askAgain' | 'nothing' | 'keepRule' | 'finish' } | { does: 'take'; command: MenuCommand };
/** A command entered from what was typed, to tell whether Enter is pressed on it again. */
export interface EnteredCommand {
  commandId: string;
  label: string;
  words: string;
  isWeighty: boolean;
  isItsLabelAlone: boolean;
}
export type CommandAskedAgain = Pick<EnteredCommand, 'commandId' | 'label' | 'words'>;
/** What Enter means for the words typed: a command, an ask, or nothing. */
export type EnterMeaningKind = 'none' | 'command' | 'ask';
/** What Enter means now, since when, and what it meant before. */
export interface EnterMeaning {
  kind: EnterMeaningKind;
  sinceMs: number;
  inPlaceOf: EnterMeaningKind;
}
