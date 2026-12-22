/** The zoom tool held on Z (see `lib/zoom-tool.ts` and `services/zoom-tool.ts`). */

import { create } from 'zustand';
import type { Point } from '../lib/camera.ts';

/** A drag with the zoom tool: board points where it started and where it is. */
export interface ZoomToolDrag {
  pointerId: number;
  from: Point;
  to: Point;
}

export interface ZoomToolState {
  /** Z is down. */
  held: boolean;
  /** ⌥ is down: a click zooms out. */
  out: boolean;
  drag: ZoomToolDrag | null;
  hold(held: boolean): void;
  setOut(out: boolean): void;
  setDrag(drag: ZoomToolDrag | null): void;
  /** Lets go of everything (the window lost focus or the tab was hidden). */
  reset(): void;
}

export const useZoomTool = create<ZoomToolState>()((set) => ({
  held: false,
  out: false,
  drag: null,
  hold(held) {
    set({ held });
  },
  setOut(out) {
    set({ out });
  },
  setDrag(drag) {
    set({ drag });
  },
  reset() {
    set({ held: false, drag: null });
  },
}));
