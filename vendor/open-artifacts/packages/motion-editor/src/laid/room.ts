import { useSyncExternalStore } from 'react';

/** The narrowest window the Properties panel can open beside (or over) the stage for a laid item. */
export const LAID_PANEL_BREAKPOINT = 600;

const QUERY = `(min-width: ${LAID_PANEL_BREAKPOINT}px)`;

function subscribe(changed: () => void): () => void {
  if (typeof matchMedia !== 'function') return () => undefined;
  const list = matchMedia(QUERY);
  list.addEventListener('change', changed);
  return () => list.removeEventListener('change', changed);
}

export const laidPanelRoomNow = (): boolean => typeof matchMedia !== 'function' || matchMedia(QUERY).matches;

/** Whether the window has room for a laid item's fields in the panel; without it they stay on the item's card. */
export function useLaidPanelRoom(): boolean {
  return useSyncExternalStore(subscribe, laidPanelRoomNow, () => true);
}
