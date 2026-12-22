/** How high the margin's cards may go: below the card over the page's top right, which stays put while the text scrolls. */
import { CARD_GAP } from './stack.ts';

/** The floor, measured from the top of the scrolled text; none while that card is not shown. */
export function marginFloor(scroller: Element): number {
  const card = scroller.parentElement?.querySelector('[data-doc-page-card="view"]');
  const box = card?.getBoundingClientRect();
  if (!box?.height) return -Infinity;
  return box.bottom - scroller.getBoundingClientRect().top + CARD_GAP;
}
