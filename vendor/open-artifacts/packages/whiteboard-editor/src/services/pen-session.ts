/**
 * The pen in hand, the eraser's way, the marker's see-through choice and
 * the arrow's shape, kept for this board in this tab so a reload picks them
 * up again (each pen's color and size live in the browser, `pen-prefs.ts`).
 */

import { ARROW_ROUTES, type ArrowRoute } from '@openartifactsai/whiteboard-core';
import { readSlot, type PenSlot } from '../lib/pen-kit.ts';
import { useTool } from '../state/tool.ts';

/** What the tab keeps. */
export interface PenSession {
  pen: PenSlot;
  rubs: boolean;
  sheer: boolean;
  route: ArrowRoute;
}

/** The tab storage key for a board. */
export function penSessionKey(scope: string): string {
  return `wb-pens:${scope}`;
}

/** What `text` kept, or `undefined` when it is missing or unreadable. */
export function readPenSession(text: string | null): PenSession | undefined {
  let stored: unknown;
  try {
    stored = text === null ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return undefined;
  const fields = new Map<string, unknown>(Object.entries(stored));
  const pen = readSlot(fields.get('pen'));
  if (pen === undefined) return undefined;
  return { pen, rubs: fields.get('rubs') !== false, sheer: fields.get('sheer') === true, route: ARROW_ROUTES.find((route) => route === fields.get('route')) ?? 'elbow' };
}

/** The tab's copy of the drawing tools now. */
function currentSession(): PenSession {
  const { kit, arrowRoute } = useTool.getState();
  return { pen: kit.pen, rubs: kit.rubs, sheer: kit.sheer, route: arrowRoute };
}

/** Takes up what the tab kept for this board, then keeps it as it changes; returns a function that stops. */
export function keepPensForTab(scope: string): () => void {
  const key = penSessionKey(scope);
  let kept: PenSession | undefined;
  try {
    kept = readPenSession(sessionStorage.getItem(key));
  } catch {
    kept = undefined;
  }
  if (kept !== undefined) {
    const { kit } = useTool.getState();
    useTool.setState({ kit: { ...kit, pen: kept.pen, rubs: kept.rubs, sheer: kept.sheer }, arrowRoute: kept.route });
  }
  let last = JSON.stringify(currentSession());
  return useTool.subscribe(() => {
    const text = JSON.stringify(currentSession());
    if (text === last) return;
    last = text;
    try {
      sessionStorage.setItem(key, text);
    } catch {
      /* storage may be unavailable */
    }
  });
}
