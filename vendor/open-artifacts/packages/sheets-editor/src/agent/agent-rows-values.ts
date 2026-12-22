/** How much the page's root font is scaled up from 16px; 1 when it is not. */
export function rootFontScaleOf(win: Window): number {
  let root = win.document.documentElement,
    fontSize = Number.parseFloat(win.getComputedStyle(root).fontSize);
  return fontSize > 16 ? fontSize / 16 : 1;
}
export const rootFontScale = (): number => (typeof window > 'u' ? 1 : rootFontScaleOf(window));
