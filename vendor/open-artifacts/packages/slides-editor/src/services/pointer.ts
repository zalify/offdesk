/**
 * Whether the main pointer is a finger. Touch screens present with one Play
 * button and a show's Exit drops its word.
 */

import { useSyncExternalStore } from 'react';

const QUERY = '(pointer: coarse)';

/** True when the main pointer is coarse (a finger) right now. */
export function isCoarsePointer(): boolean {
  return typeof matchMedia === 'function' && matchMedia(QUERY).matches;
}

function subscribe(listener: () => void): () => void {
  if (typeof matchMedia !== 'function') return () => {};
  const list = matchMedia(QUERY);
  list.addEventListener('change', listener);
  return () => list.removeEventListener('change', listener);
}

/** {@link isCoarsePointer}, re-rendering when it changes. */
export function useCoarsePointer(): boolean {
  return useSyncExternalStore(subscribe, isCoarsePointer, () => false);
}
