import { useSyncExternalStore } from 'react';

/** A phone: a bar with only the tab instead of the page's cards and its foot toolbar, and comments rise from the foot of the screen. */
export const PHONE_QUERY = '(max-width: 480px) and (pointer: coarse)';

/** A page as narrow as a phone's, touch or not: the text has 20 px margins (styles.css), too little for the page-edge marks. */
export const NARROW_QUERY = 'screen and (max-width: 599px)';

export function useMedia(query: string, serverValue = false): boolean {
  return useSyncExternalStore(
    change => {
      const list = window.matchMedia(query);
      list.addEventListener('change', change);
      return () => list.removeEventListener('change', change);
    },
    () => window.matchMedia(query).matches,
    () => serverValue,
  );
}
