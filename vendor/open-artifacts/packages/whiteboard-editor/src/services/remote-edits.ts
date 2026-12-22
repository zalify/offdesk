/** Shows what {@link remoteEditNotice} says about a change from elsewhere on the item in use. */

import type { BoardElement, ElementId } from '@openartifactsai/whiteboard-core';
import { toast } from '@openartifactsai/ui';
import { focusBoardHome } from '../elements/embed-control.ts';
import { OVERWRITE_WARNING_MS, remoteEditNotice, type RemoteEditPlace } from '../lib/remote-edits.ts';
import type { TextEditTarget } from '../state/selection.ts';

/** The board item that has the keyboard (an item on the board, not its editor), if any. */
export function focusedItemId(): ElementId | undefined {
  if (typeof document === 'undefined' || !document.hasFocus()) return undefined;
  return document.activeElement?.closest('.wb-surface [data-wb-id]')?.getAttribute('data-wb-id') ?? undefined;
}

const warned = new WeakSet<TextEditTarget>();

/** Says what a change from elsewhere did to the item the person was in. */
export function tellRemoteEdit(place: RemoteEditPlace, before: ReadonlyMap<ElementId, BoardElement>, now: ReadonlyMap<ElementId, BoardElement>, announce: (message: string) => void): void {
  const notice = remoteEditNotice(place, before, now, warned);
  if (notice === undefined) return;
  if (notice.kind === 'on-gone') return announce(notice.text);
  if (notice.kind === 'overwrite') {
    toast.add({ title: notice.text, timeout: OVERWRITE_WARNING_MS });
    return;
  }
  if (typeof document === 'undefined' || !document.hasFocus()) return;
  toast.add({ title: notice.text });
  if (document.activeElement === null || document.activeElement === document.body) focusBoardHome();
}
