/**
 * The screen's pixels per CSS pixel, followed as it changes without the page's boxes changing: the window moved to a
 * sharper screen, or the browser zoomed in a way that leaves a box the same size in CSS pixels. A canvas sized only
 * when its box resizes would stay at the old ratio and look blurry.
 */

type Listen = (type: string, listener: () => void) => void;

/** What is read from the window (a stand-in in tests). */
export interface RatioWindow {
  readonly devicePixelRatio?: number;
  matchMedia?(query: string): { addEventListener: Listen; removeEventListener: Listen };
  addEventListener?: Listen;
  removeEventListener?: Listen;
}

/** The ratio now: 1 when the window does not say. */
export function pixelRatioOf(win: RatioWindow): number {
  const ratio = win.devicePixelRatio;
  return typeof ratio === 'number' && Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
}

/**
 * Calls `changed` with the new ratio each time it changes. A media query matches one ratio only, so it is armed again
 * for the new ratio after each change. The window's `resize` is heard too: a page in a frame is told of a new ratio
 * that way where its media queries are not (Chrome's device emulation). Returns the function that stops watching.
 */
export function watchPixelRatio(win: RatioWindow, changed: (ratio: number) => void): () => void {
  let last = pixelRatioOf(win);
  let query: ReturnType<NonNullable<RatioWindow['matchMedia']>> | null = null;
  const arm = (): void => {
    query?.removeEventListener('change', check);
    query = typeof win.matchMedia === 'function' ? win.matchMedia(`(resolution: ${last}dppx)`) : null;
    query?.addEventListener('change', check);
  };
  function check(): void {
    const ratio = pixelRatioOf(win);
    if (ratio === last) return;
    last = ratio;
    arm();
    changed(ratio);
  }
  arm();
  win.addEventListener?.('resize', check);
  return () => {
    query?.removeEventListener('change', check);
    query = null;
    win.removeEventListener?.('resize', check);
  };
}
