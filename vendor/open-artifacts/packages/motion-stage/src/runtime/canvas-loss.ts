/**
 * When the computer's graphics restart, the browser empties every 2D canvas, and a hidden page gets none back until
 * it is shown. A small canvas of the stage's own says when that happened: `now` asks whether canvases are gone at
 * this moment, `ever` whether they have been since the stage came up (what was drawn only once is blank then).
 */

export type CanvasLoss = 'ever' | 'now';

/** A canvas that tells when it is lost. */
export interface LossProbe {
  lostNow(): boolean;
  onLost(listener: () => void): void;
}

export function canvasLossWatch(probe: LossProbe | null, drawsOnCanvas: () => boolean): (how: CanvasLoss | undefined) => boolean {
  let ever = false;
  probe?.onLost(() => {
    ever = true;
  });
  return (how) => {
    if (how === undefined) return false;
    const gone = probe?.lostNow() ?? false;
    if (gone) ever = true;
    return (how === 'now' ? gone : ever) && drawsOnCanvas();
  };
}

/** A one-pixel canvas of the stage's own; null where the browser gives none. */
export function makeLossProbe(): LossProbe | null {
  try {
    const context = document.createElement('canvas').getContext('2d');
    if (context === null) return null;
    context.fillRect(0, 0, 1, 1);
    return {
      lostNow: () => (typeof context.isContextLost === 'function' ? context.isContextLost() : false),
      onLost: (listener) => context.canvas.addEventListener('contextlost', listener),
    };
  } catch {
    return null;
  }
}
