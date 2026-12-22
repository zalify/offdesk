/**
 * Printing shows the board at the width it had on screen, scaled down to the
 * paper. The width is the one the window settled on: a print dialog that
 * narrows the window first does not count.
 */

/** How long a width must hold before it counts as the one on screen, ms. */
const SETTLED_MS = 500;

/** Starts printing the board as shown; returns a function that stops. */
export function printAsShown(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
  const root = document.documentElement;
  let shown = window.innerWidth;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settle = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      shown = window.innerWidth;
    }, SETTLED_MS);
  };
  const beforePrint = (): void => {
    clearTimeout(timer);
    root.style.setProperty('--wb-shown-width', `${shown}px`);
  };
  root.setAttribute('data-wb-print-as-shown', '');
  window.addEventListener('resize', settle);
  window.addEventListener('beforeprint', beforePrint);
  return () => {
    clearTimeout(timer);
    window.removeEventListener('resize', settle);
    window.removeEventListener('beforeprint', beforePrint);
    root.removeAttribute('data-wb-print-as-shown');
    root.style.removeProperty('--wb-shown-width');
  };
}
