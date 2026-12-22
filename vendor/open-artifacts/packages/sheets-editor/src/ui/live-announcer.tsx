import * as React from 'react';
import { namedRangeMessages } from '../messages/named-ranges.ts';
import { autocompleteFunctionsHeading, autocompleteColumnsHeading } from '../messages/formula-autocomplete.ts';
import { askTooLong } from '@openartifactsai/editor-kit';
import { cleanAskWords } from '../agent/ask-words.ts';
import type { ChatWithAgent } from '../agent/chat-with-agent.ts';
import type { SheetController } from '../state/controller.ts';
import type { FunctionListColumn, FunctionListNamedRange, SelectionForAgent } from '../state/initial-state.ts';
/** Asks the agent in the person's words about the cells, with what was pressed; resolves to whether the chat took it. */
export function askAgentInWords(
  controller: Pick<SheetController, 'isEventUnfinished'>,
  chat: Pick<ChatWithAgent, 'openWithWhatWasPressed'>,
  { words, cells, pressed }: { words: string; cells: SelectionForAgent | null; pressed: string },
): Promise<boolean> {
  let request = cleanAskWords(words);
  let isTooSoon = performance.now() - (lastAskInWordsAtMs.get(chat) ?? Number.NEGATIVE_INFINITY) < ASK_IN_WORDS_AGAIN_GAP_MS;
  if (controller.isEventUnfinished() || cells === null || request === '' || isTooSoon || askTooLong(words)) return Promise.resolve(false);
  let shownWords = cleanAskWords(request.slice(0, PRESSED_ASK_WORDS_MAX_CHARS));
  let opening = chat.openWithWhatWasPressed(shownWords, cells, pressed, {
    request,
  });
  let askedAtMs = performance.now();
  lastAskInWordsAtMs.set(chat, askedAtMs);
  return opening.finally(() => {
    if (lastAskInWordsAtMs.get(chat) === askedAtMs) lastAskInWordsAtMs.delete(chat);
  });
}
/** What a live region says: words to say (none when `false`, `null` or empty), and how many times they were said before, so the same words can be said again. */
export interface LiveAnnouncerProps {
  words?: string | false | null;
  timesSaid?: number;
}
/** Words said in the live region, with the key that tells one saying from the next. */
export interface Saying {
  id: number;
  sayingKey: string;
  words: string;
}
/** The words the live region says now, those said just before (kept a moment so they are not cut off), and how many sayings there have been. */
export interface Sayings {
  now: Saying | null;
  before: Saying | null;
  count: number;
}
export function nextSayings(sayings: Sayings, { words, timesSaid = 0 }: LiveAnnouncerProps): Sayings {
  let saying =
    typeof words === 'string' && words !== ''
      ? {
          sayingKey: `${timesSaid} ${words}`,
          words,
        }
      : null;
  if ((sayings.now?.sayingKey ?? null) === (saying?.sayingKey ?? null)) return sayings;
  let count = sayings.count + 1;
  return {
    now:
      saying === null
        ? null
        : {
            id: count,
            ...saying,
          },
    before: sayings.now ?? sayings.before,
    count,
  };
}
export function LiveAnnouncer(announcement: LiveAnnouncerProps) {
  let [sayings, setSayings] = React.useState(() => nextSayings(NO_SAYINGS, announcement));
  let sayingsNow = nextSayings(sayings, announcement);
  if (sayingsNow !== sayings) setSayings(sayingsNow);
  let beforeId = sayings.before?.id;
  React.useEffect(() => {
    if (beforeId === undefined) return;
    let timeoutId = setTimeout(
      () =>
        setSayings(
          (current) =>
            current.before?.id === beforeId
              ? {
                  ...current,
                  before: null,
                }
              : current,
        ),
      OLD_SAYING_KEEP_MS,
    );
    return () => clearTimeout(timeoutId);
  }, [beforeId]);
  return <div role="status" aria-live="polite" aria-atomic="false" className="sr-only">{[sayingsNow.before, sayingsNow.now].map(
      (saying) =>
        saying !== null &&
        <p key={saying.id}>{saying.words}</p>,
    )}</div>;
}

/** A row of the function list other than a function's name. */
export type FunctionListPlaceRow = FunctionListColumn | FunctionListNamedRange;
/** A run of rows of one kind in the function list, under one heading. */
export interface FunctionListGroup {
  key: string;
  heading: string | null;
  from: number;
  to: number;
}
/** Splits the rows into runs of one kind; a kind that comes back gets a key of its own. */
export function functionListGroups(rows: readonly FunctionListPlaceRow[]): FunctionListGroup[] {
  let groups: FunctionListGroup[] = [];
  for (let [index, row] of rows.entries()) {
    let [kind, last] = [functionRowKind(row), groups.at(-1)];
    if (last !== void 0 && kind === functionRowKind(rows[last.from] ?? row)) last.to = index + 1;
    else {
      let key = groups.some((group) => group.key === kind) ? `${kind}-again` : kind;
      groups.push({
        key,
        heading: functionRowHeading(row),
        from: index,
        to: index + 1,
      });
    }
  }
  return groups;
}
export const OLD_SAYING_KEEP_MS = 1000;
export const NO_SAYINGS: Sayings = {
  now: null,
  before: null,
  count: 0,
};

/** The heading over a row: tables offered by name go with the functions, and parts of a table offered by a word have none. */
export const functionRowHeading = (row: FunctionListPlaceRow): string | null =>
  !('columnId' in row)
    ? namedRangeMessages.namedRanges()
    : row.partOfTable === 'byName'
      ? autocompleteFunctionsHeading()
      : row.partOfTable === 'byWord'
        ? null
        : autocompleteColumnsHeading();

export const functionRowKind = (row: FunctionListPlaceRow): string => ('columnId' in row ? (row.partOfTable ?? 'column') : 'namedRange');

/** The cells a row stands for, shown beside its name; none for a table offered by name. */
export const functionRowCells = (row: FunctionListPlaceRow): string | null =>
  !('columnId' in row) ? row.cells : row.partOfTable === 'byName' ? null : (row.table ?? row.cells);
export const PRESSED_ASK_WORDS_MAX_CHARS = 60;
export const lastAskInWordsAtMs = new WeakMap<object, number>();
export const ASK_IN_WORDS_AGAIN_GAP_MS = 4000;
