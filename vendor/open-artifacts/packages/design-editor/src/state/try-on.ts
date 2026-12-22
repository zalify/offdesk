/**
 * A change shown on an artboard for a look and not written: a tweak the
 * person points at before taking it. The artboard draws `source` while its
 * own source is still `base`; any edit, or the pointer leaving, ends it.
 */

import { create } from 'zustand';

export interface TryOn {
  board: string;
  /** The artboard's source the change was made on. */
  base: string;
  /** The artboard's source with the change. */
  source: string;
}

export const useTryOn = create<{ tryOn: TryOn | null }>()(() => ({ tryOn: null }));

/** Stops showing what was tried on. */
export function endTryOn(): void {
  if (useTryOn.getState().tryOn) useTryOn.setState({ tryOn: null });
}
