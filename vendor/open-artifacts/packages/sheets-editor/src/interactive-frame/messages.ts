import type { ChartInputs, ChartLook, FrameToPage } from '../chart-frame/messages.ts';
import type { SheetLocale } from '../i18n/messages.ts';

/** A value an interactive writes to a cell: a number, a text, a checkbox's state, or `null` to empty it. */
export type InteractiveWrittenValue = number | string | boolean | null;

/** One cell an interactive writes: the input's name, the row and column within its range (from 0), and the value. */
export type InteractiveRawWrite = [input: string, row: number, column: number, value: InteractiveWrittenValue];

/**
 * The keys an interactive hands back to the page: Escape leaves it, F6 and Shift+F6 go to the next or last part, and
 * Ctrl or Cmd with Z, Shift+Z or Y undo or redo on the sheet.
 */
export type PageKeyFromInteractive = 'leave' | 'nextPart' | 'previousPart' | 'undo' | 'redo';

/**
 * What the page tells an interactive's frame over its port. `answered` is the number of the last write the page has
 * taken (written or turned down): the frame shows the writes after it over the inputs until they are answered too.
 */
export type PageToInteractive =
  | { kind: 'draw'; artifact: string; inputs: ChartInputs; look: ChartLook; canWrite: boolean; locale?: string; language?: SheetLocale | null }
  | { kind: 'areYouThere' }
  | { kind: 'inputsChanged'; inputs: ChartInputs; answered: number }
  | { kind: 'lookChanged'; look: ChartLook }
  | { kind: 'canWriteChanged'; canWrite: boolean }
  | { kind: 'enteredByKey' }
  | { kind: 'left' };

/**
 * What an interactive's frame tells the page. `pressed` comes at once on the person's own press, before the write it
 * may cause; `nth` counts the frame's writes from 1, and `press` counts the person's presses in the frame, so writes
 * of one press are undone together. `cellsOffered` comes once the interactive shows a cell that can be shown in the
 * formula bar, and `cellShown` when the person asks to see one.
 */
export type InteractiveToPage =
  | { kind: 'here' }
  | { kind: 'keyboardLost' }
  | { kind: 'pressed'; at: number }
  | { kind: 'keyForPage'; key: PageKeyFromInteractive }
  | { kind: 'cellsOffered' }
  | { kind: 'cellShown'; input: string; row: number; column: number }
  | { kind: 'write'; cells: InteractiveRawWrite[]; nth: number; press: number }
  | FrameToPage;
