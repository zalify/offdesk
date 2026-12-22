/** What the cursor chat line says while it asks the agent, and how many requests it has sent. */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { boardPointTarget, expandSelectionToGroups, type BoardElement, type ElementId, type ElementMeasures } from '@openartifactsai/whiteboard-core';
import type { Point } from './camera.ts';
import { hintKeyNames } from './item-hints.ts';

/** The items a request typed at the line is about: the selection, else the item at the line with its group. */
export function cursorAskItems(elements: readonly BoardElement[], selection: readonly ElementId[], at: Point, measures?: ElementMeasures): ElementId[] {
  if (selection.length > 0) return [...selection];
  const [hit] = boardPointTarget(at.x, at.y, elements, measures).selected;
  return hit === undefined ? [] : [...expandSelectionToGroups(elements, new Set([hit]))];
}

/** The line's placeholder while asking, by how many items the request is about. */
export function cursorAskPlaceholder(count: number): string {
  return count > 1 ? uiText('Ask about these') : count > 0 ? uiText('Ask about this') : uiText('Point at something and ask');
}

/** Said when a chat line names the agent where the agent cannot be asked. */
export const NOT_SENT_TO_AGENT = uiText('Not sent to the agent. You can\u2019t ask the agent from here.');

/** Said before {@link cursorAskSendHint} while the request is about one item (its name cut to 80 characters). */
export function cursorAskAboutWords(name: string): string {
  return uiFormat`Your comment is about ${[...name].slice(0, 80).join('')}.`;
}

/** Characters that carry a name on ("@Agents", "@Agent's", "@Agent-x" name someone else). */
const NAME_GOES_ON = /[\p{L}\p{M}\p{N}_'\u2019@/-]/u;

/** Whether a chat line names `@name` (any case) as a word of its own; "@Agent." at the end does, "@Agent.io" does not. */
export function mentionsName(line: string, name: string): boolean {
  const text = `${line.toLowerCase()} `;
  const tag = `@${name.toLowerCase()}`;
  for (let at = text.indexOf(tag); at >= 0; at = text.indexOf(tag, at + 1)) {
    if (at > 0 && !/\s/.test(text[at - 1]!)) continue;
    const next = text[at + tag.length] ?? '';
    if (NAME_GOES_ON.test(next)) continue;
    if (next === '.' && /[\p{L}\p{N}_]/u.test(text[at + tag.length + 1] ?? '')) continue;
    return true;
  }
  return false;
}

/** Said under the line while asking: what Return does. */
export function cursorAskSendHint(enter: string = hintKeyNames().enter): string {
  return uiFormat`${enter} sends this to the agent as a comment.`;
}

const ASKS_SENT_KEY = 'open-artifacts-whiteboard-line-asks';

/** How many requests sent from the line show {@link cursorAskSendHint} under it. */
export const ASK_HINT_SHOWINGS = 2;

/** How many requests this browser has sent from the line, counted up to {@link ASK_HINT_SHOWINGS}. */
export function cursorAsksSent(): number {
  try {
    const stored = Math.floor(Number(localStorage.getItem(ASKS_SENT_KEY)));
    return Number.isFinite(stored) ? Math.min(Math.max(stored, 0), ASK_HINT_SHOWINGS) : 0;
  } catch {
    return 0;
  }
}

/** Counts a request sent from the line, up to {@link ASK_HINT_SHOWINGS}. */
export function countCursorAsk(): void {
  const sent = cursorAsksSent();
  if (sent >= ASK_HINT_SHOWINGS) return;
  try {
    localStorage.setItem(ASKS_SENT_KEY, String(sent + 1));
  } catch {
    /* storage may be unavailable */
  }
}
