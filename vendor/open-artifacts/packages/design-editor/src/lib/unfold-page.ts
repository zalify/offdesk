/**
 * Lays an artboard's page out at its full length before a capture taller
 * than its frame: pictures load at once, closed `<details>` open (when that
 * shows something), the main area that scrolls inside a window-high layout
 * stops scrolling so the page grows to hold it, and bars pinned to the
 * bottom of the window move after the content instead of covering it.
 * Only for a page in a throwaway capture frame: nothing is put back.
 */

/** The share of the window an area must cover to be the page's main scrolling area. */
const MAIN_AREA = 0.5;

const scrolls = (style: CSSStyleDeclaration): boolean => style.overflowY === 'auto' || style.overflowY === 'scroll';

function force(element: HTMLElement, property: string, value: string): void {
  element.style.setProperty(property, value, 'important');
}

/** True when the element (not counting a `<summary>` when `skipSummary`) shows any text, picture or box. */
function showsSomething(element: Element, skipSummary: boolean): boolean {
  const view = element.ownerDocument.defaultView!;
  for (const child of element.childNodes) {
    if (child.nodeType === 3) {
      if (/\S/.test(child.textContent ?? '')) return true;
      continue;
    }
    if (!(child instanceof view.HTMLElement || child instanceof view.SVGElement)) continue;
    if (skipSummary && child.localName === 'summary') continue;
    const style = view.getComputedStyle(child);
    if (style.display === 'none' || style.position === 'absolute' || style.position === 'fixed') continue;
    if (child.localName === 'img' || child.localName === 'svg' || child.shadowRoot) return true;
    if (child instanceof view.HTMLElement && child.offsetHeight > 0) return true;
    if (showsSomething(child, false)) return true;
  }
  return false;
}

function openDetails(doc: Document): void {
  const view = doc.defaultView!;
  // The page's own toggle handlers (accordions closing the others) stay out of it.
  view.addEventListener('toggle', (event) => event.stopImmediatePropagation(), true);
  for (const details of doc.querySelectorAll('details')) {
    if (details.open) continue;
    // An exclusive group (`name`) would close the others as each one opens.
    details.removeAttribute('name');
    details.open = true;
    if (!showsSomething(details, true)) details.open = false;
  }
}

/** The largest area that scrolls its own content and covers at least half the window. */
function mainScroller(doc: Document): HTMLElement | null {
  const view = doc.defaultView!;
  const windowArea = view.innerWidth * view.innerHeight;
  let best: HTMLElement | null = null;
  let bestArea = 0;
  for (const element of doc.body?.querySelectorAll<HTMLElement>('*') ?? []) {
    if (element.scrollHeight <= element.clientHeight + 1) continue;
    if (!scrolls(view.getComputedStyle(element))) continue;
    const area = element.clientWidth * element.clientHeight;
    if (area >= windowArea * MAIN_AREA && area > bestArea) {
      best = element;
      bestArea = area;
    }
  }
  return best;
}

/** Lets `scroller` and every box around it that is held to the window's height grow with their content. */
function unroll(scroller: HTMLElement): void {
  const view = scroller.ownerDocument.defaultView!;
  for (let element: HTMLElement | null = scroller; element; element = element.parentElement) {
    const style = view.getComputedStyle(element);
    const held = element === scroller || scrolls(style) || style.overflowY === 'hidden' || element.scrollHeight > element.clientHeight + 1;
    if (!held) continue;
    if (element !== scroller) force(element, 'min-height', `${element.clientHeight}px`);
    force(element, 'height', 'auto');
    force(element, 'max-height', 'none');
    force(element, 'overflow-y', 'visible');
  }
}

/** Bars fixed to the foot of the window, laid out with no positioned box around them. */
function bottomBars(doc: Document): HTMLElement[] {
  const view = doc.defaultView!;
  const bars: HTMLElement[] = [];
  for (const element of doc.body?.querySelectorAll<HTMLElement>('*') ?? []) {
    if (view.getComputedStyle(element).position !== 'fixed') continue;
    const rect = element.getBoundingClientRect();
    if (!rect.height || rect.top <= view.innerHeight / 2 || rect.bottom <= view.innerHeight - 100) continue;
    let free = true;
    for (let parent = element.parentElement; parent && parent !== doc.body; parent = parent.parentElement) {
      const style = view.getComputedStyle(parent);
      if (style.position !== 'static' || style.transform !== 'none' || style.filter !== 'none') free = false;
    }
    if (free) bars.push(element);
  }
  return bars;
}

export function unfoldPage(doc: Document): void {
  for (const image of doc.querySelectorAll('img[loading="lazy"]')) image.setAttribute('loading', 'eager');
  openDetails(doc);
  const bars = bottomBars(doc);
  const scroller = mainScroller(doc);
  if (scroller) unroll(scroller);
  if (!bars.length) return;
  const view = doc.defaultView!;
  const places = bars.map((bar) => ({ bar, rect: bar.getBoundingClientRect() }));
  for (const { bar } of places) force(bar, 'visibility', 'hidden');
  let top = Math.max(doc.documentElement.scrollHeight, doc.body?.scrollHeight ?? 0);
  for (const { bar, rect } of places.sort((a, b) => a.rect.top - b.rect.top)) {
    force(bar, 'position', 'absolute');
    force(bar, 'top', `${top + view.scrollY}px`);
    force(bar, 'bottom', 'auto');
    force(bar, 'left', `${rect.left}px`);
    force(bar, 'width', `${rect.width}px`);
    force(bar, 'visibility', 'visible');
    top += rect.height;
  }
}
