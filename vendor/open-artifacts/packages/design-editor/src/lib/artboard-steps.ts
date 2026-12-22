/**
 * Stepping through the artboards of a page with N and ⇧N: which one is next
 * from where the person is, in reading order.
 */

import { uiText } from '../i18n/locale.ts';
import { boardsOnPage, type Canvas, type Rect } from '@openartifactsai/design-core';
import { readingOrder } from './prototype-screens.ts';

/** The framed artboards of a page in reading order: the ones a step goes through. */
export function steppableArtboards(canvas: Canvas, page: string | null): string[] {
  return readingOrder(canvas, boardsOnPage(canvas, page).filter((path) => !canvas.boards[path]!.frameless));
}

/** World area of `box` inside `view`. */
function areaInView(box: Rect, view: Rect): number {
  const w = Math.min(box.x + box.w, view.x + view.w) - Math.max(box.x, view.x);
  const h = Math.min(box.y + box.h, view.y + view.h) - Math.max(box.y, view.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** Where a step starts from when nothing on the page is selected. */
export interface StepOrigin {
  /** The selected artboard, if any. */
  selected: string | null;
  /** The artboard selected last, used while some of it is still in view. */
  last: string | null;
}

/**
 * The artboard a step lands on, out of `order` (the page's framed artboards in
 * reading order). It counts from the selected artboard; else from the one
 * selected last while it shows; else from the one taking up more than half of
 * what shows. With none of those, N lands on the first and ⇧N on the last. At
 * either end it stays where it is.
 */
export function artboardStep(order: readonly string[], boxOf: (path: string) => Rect, origin: StepOrigin, dir: 1 | -1, view: Rect): string | undefined {
  if (order.length === 0) return undefined;
  let from = origin.selected === null ? -1 : order.indexOf(origin.selected);
  if (from === -1) {
    const shown = order.map((path) => areaInView(boxOf(path), view));
    const total = shown.reduce((sum, area) => sum + area, 0);
    from = origin.last === null ? -1 : order.findIndex((path, i) => path === origin.last && shown[i]! > 0);
    if (from === -1) from = shown.findIndex((area) => area > total / 2);
  }
  if (from === -1) return dir === 1 ? order[0] : order[order.length - 1];
  return order[Math.min(order.length - 1, Math.max(0, from + dir))];
}

/** What is said when a step cannot go further. */
export function stepEndMessage(count: number, dir: 1 | -1): string {
  if (count === 1) return uiText('This is the only artboard');
  return dir === 1 ? uiText('This is the last artboard') : uiText('This is the first artboard');
}
