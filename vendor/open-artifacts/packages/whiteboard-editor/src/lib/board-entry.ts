/**
 * What the board's entry stop says. The stop is where the page's tab order
 * reaches the board: Tab passes it by, Return goes onto the board, places
 * with a placing tool, or picks an item to comment on. Its description says
 * which, while there is something to say (`boardEntryDescribed`).
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { hintKeyNames, placementHint, type PlacementHint, type HintKeyNames } from './item-hints.ts';
import type { ToolName } from './tools.ts';

/** The sentence the entry stop is described by. */
export type BoardEntryHint = 'edit' | PlacementHint | 'read' | 'comment' | 'commentEmpty';

/** What decides the entry stop's sentence. */
export interface BoardEntryFacts {
  readOnly: boolean;
  tool: ToolName;
  commenting: boolean;
  /** Nothing on the open page. */
  empty: boolean;
}

/** The sentence for the board as it is. */
export function boardEntryHint({ readOnly, tool, commenting, empty }: BoardEntryFacts): BoardEntryHint {
  if (commenting) return empty ? 'commentEmpty' : 'comment';
  if (readOnly) return 'read';
  return placementHint(tool) ?? 'edit';
}

/** The words of an entry sentence with these key names. */
export function boardEntryHintText(hint: BoardEntryHint, names: HintKeyNames = hintKeyNames()): string {
  const key = names.enter;
  switch (hint) {
    case 'edit':
      return uiFormat`Press ${key} to go onto the board, or Tab to skip it.`;
    case 'block':
      return uiFormat`Press ${key} to add a block here, or Tab to skip the board.`;
    case 'section':
      return uiFormat`Press ${key} to add a section here, or Tab to skip the board.`;
    case 'note':
      return uiFormat`Press ${key} to add a sticky note here, or Tab to skip the board.`;
    case 'table':
      return uiFormat`Press ${key} to add a table here, or Tab to skip the board.`;
    case 'sticker':
      return uiFormat`Press ${key} to add the sticker, or Tab to skip the board.`;
    case 'read':
      return uiFormat`Press ${key} to read the board\u2019s items, or Tab to skip it.`;
    case 'comment':
      return uiFormat`Press ${key} to pick an item to comment on, Shift+${key} to comment on an empty spot, or Tab to skip the board.`;
    case 'commentEmpty':
      return uiText('Press Return to comment on the board, or Tab to skip it.');
  }
}

/** The sentence added in comment mode: the keys that choose an area to comment on. */
export function areaCommentHintText(names: HintKeyNames = hintKeyNames()): string {
  return uiFormat`Press ${names.alt} ${names.enter} to comment on an area.`;
}

/**
 * Whether the stop is described: in comment mode, with a placing tool, or
 * while the board has items and Return has not yet gone onto it this time.
 */
export function boardEntryDescribed({ commenting, placing, entered, empty }: { commenting: boolean; placing: boolean; entered: boolean; empty: boolean }): boolean {
  return commenting || placing || (!entered && !empty);
}

/**
 * Where the keyboard's place moves when the item it was on is gone: the
 * first item still there that came after it in the reading order it had
 * (`before`), else the last one still there; `undefined` when it had no
 * place in `before` or nothing is left.
 */
export function itemAfterRemoval<T>(removed: T, before: readonly T[], after: readonly T[]): T | undefined {
  const was = before.indexOf(removed);
  if (was < 0) return undefined;
  const later = new Set(before.slice(was + 1));
  let last: T | undefined;
  for (const id of after) {
    if (id === removed) continue;
    if (later.has(id)) return id;
    last = id;
  }
  return last;
}
