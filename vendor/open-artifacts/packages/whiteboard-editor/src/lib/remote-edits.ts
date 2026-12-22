/**
 * What the page says when a change from elsewhere lands on the item someone
 * is in: deleted while they type in it or stand on it, or rewritten while
 * they type (their typing then replaces it).
 */

import { uiText } from '../i18n/locale.ts';
import { tableCellValue, type BoardElement, type ElementId } from '@openartifactsai/whiteboard-core';
import type { TextEditTarget } from '../state/selection.ts';

export const REMOTE_EDIT_MESSAGES = {
  typingGone: uiText('The item you were typing in was deleted by someone else.'),
  onGone: uiText('The item you were on was deleted by someone else.'),
  overwrite: uiText('Someone else or the agent changed this item. If you keep typing, your words will replace theirs. If you leave it now, yours may be lost.'),
} as const;

/** How long the overwrite warning shows, ms. */
export const OVERWRITE_WARNING_MS = 12000;

/** The text being edited in `element` for `target`, or `undefined` when it has none. */
export function editedText(element: BoardElement | undefined, target: TextEditTarget): string | undefined {
  if (element === undefined || element.id !== target.id) return undefined;
  if (target.kind === 'cell') return element.type === 'table' ? tableCellValue(element, target.row, target.col) : undefined;
  if (target.kind === 'arrow-label') return element.type === 'arrow' ? (element.label ?? '') : undefined;
  return 'text' in element && typeof element.text === 'string' ? element.text : undefined;
}

/** Where the person was before a change from elsewhere. */
export interface RemoteEditPlace {
  editing: TextEditTarget | null;
  /** The item that had the keyboard. */
  on: ElementId | undefined;
}

/** How to say it: a notice, or words for screen readers only. */
export type RemoteEditNotice = { kind: 'typing-gone' | 'overwrite' | 'on-gone'; text: string };

/**
 * What to say about a change from elsewhere on the item the person was in, or nothing. `warned`: the edits already
 * told their typing replaces someone else's (told once each).
 */
export function remoteEditNotice(place: RemoteEditPlace, before: ReadonlyMap<ElementId, BoardElement>, now: ReadonlyMap<ElementId, BoardElement>, warned: WeakSet<TextEditTarget>): RemoteEditNotice | undefined {
  const { editing, on } = place;
  if (editing !== null && !now.has(editing.id)) return before.has(editing.id) ? { kind: 'typing-gone', text: REMOTE_EDIT_MESSAGES.typingGone } : undefined;
  if (on !== undefined && on !== editing?.id && before.has(on) && !now.has(on)) return { kind: 'on-gone', text: REMOTE_EDIT_MESSAGES.onGone };
  if (editing === null || warned.has(editing)) return undefined;
  const was = editedText(before.get(editing.id), editing);
  const is = editedText(now.get(editing.id), editing);
  if (was === undefined || is === undefined || was === is) return undefined;
  warned.add(editing);
  return { kind: 'overwrite', text: REMOTE_EDIT_MESSAGES.overwrite };
}
