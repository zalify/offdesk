/** What is known of #fx's pixels: a count that moves whenever they may have changed, and whether they are all clear. */
export interface FxTouches {
  /** Something may have changed the pixels or the clip. */
  touch(): void;
  /** The film set a clip: a clear may not reach every pixel. Kept until reset, whatever restores or resets the context. */
  clip(): void;
  /** The stage cleared the canvas; `whole`: the cleared rectangle covers it. */
  cleared(whole: boolean): void;
  /** The canvas was blanked with its state, clip and all. */
  reset(): void;
  /** Moves whenever the pixels may have changed. */
  at(): number;
  /** Nothing has drawn since the canvas was last known to hold no pixels. */
  blank(): boolean;
}

export function fxTouches(): FxTouches {
  let touches = 0;
  let clearedAt = -1;
  let blankAt = -1;
  let emptyAt = -1;
  let clipped = false;
  // The stage's own wipes are touches only where they may change something: a clip the film left on narrows a clear, and a reset drops it.
  return {
    touch() {
      touches++;
    },
    clip() {
      clipped = true;
    },
    cleared(whole) {
      if (touches !== clearedAt) clearedAt = ++touches;
      if (whole && !clipped) emptyAt = touches;
    },
    reset() {
      clipped = false;
      if (touches !== blankAt) blankAt = clearedAt = ++touches;
      emptyAt = touches;
    },
    at: () => touches,
    blank: () => emptyAt === touches,
  };
}
