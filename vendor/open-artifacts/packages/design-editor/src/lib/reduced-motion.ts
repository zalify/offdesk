/**
 * Artboards honour Reduce Motion: when the reader asks for it, every CSS
 * animation runs once and jumps between its keyframes. A page's own scripted
 * motion is its own to slow (`matchMedia('(prefers-reduced-motion: reduce)')`).
 */

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** In a layer of its own, so any rule the page writes wins over it. */
export const REDUCED_MOTION_CSS = `@layer{@media ${REDUCED_MOTION_QUERY}{*,*::before,*::after{animation-iteration-count:1!important;animation-timing-function:step-start!important;animation-timing-function:linear(0, 1 0.01%, 1)!important}}}`;

export const REDUCED_MOTION_STYLE = `<style data-reduced-motion>${REDUCED_MOTION_CSS}</style>`;

/**
 * Jumps every CSS animation that ends to its end, so an export shows where it
 * settles. One that only ends because of Reduce Motion (it loops otherwise)
 * stays where it is.
 */
export function finishAnimations(doc: Document): void {
  const reduced = doc.defaultView?.matchMedia?.(REDUCED_MOTION_QUERY).matches ? doc.querySelector<HTMLStyleElement>('style[data-reduced-motion]') : null;
  if (reduced) reduced.disabled = true;
  let ending: Animation[];
  try {
    ending = doc.getAnimations().filter((animation) => Number.isFinite(Number(animation.effect?.getComputedTiming().endTime)));
  } finally {
    if (reduced) reduced.disabled = false;
  }
  for (const animation of ending) {
    try {
      animation.finish();
    } catch {
      // A newer animation replaced it.
    }
  }
}
