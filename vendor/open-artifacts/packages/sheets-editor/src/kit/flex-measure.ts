/** Whether a node is an element of an HTML page, from any window. */
export function isHtmlElement(node: unknown): node is HTMLElement {
  return typeof node === 'object' && node !== null && 'namespaceURI' in node && node.namespaceURI === 'http://www.w3.org/1999/xhtml';
}
/** The window's ResizeObserver for an element, from the element's own page. */
export function getResizeObserver(element: Element | null | undefined): typeof ResizeObserver | undefined {
  return element?.ownerDocument.defaultView?.ResizeObserver;
}
/** Whether an element lays its children out in one flex row that does not wrap. */
export function isSingleRowFlex(element: Element): boolean {
  let style = getComputedStyle(element);
  return style.display.endsWith('flex') && !style.flexDirection.startsWith('column') && !style.flexWrap.startsWith('wrap');
}
/** An element's width inside its padding and border. */
export function elementInnerWidth(element: Element): number {
  let style = getComputedStyle(element);
  return (
    element.getBoundingClientRect().width -
    (Number.parseFloat(style.paddingLeft) || 0) -
    (Number.parseFloat(style.paddingRight) || 0) -
    (Number.parseFloat(style.borderLeftWidth) || 0) -
    (Number.parseFloat(style.borderRightWidth) || 0)
  );
}
/** The width a flex row needs: `ownWidth` for `own`, and its siblings at their smallest content width, with the gaps between. */
export function flexRowWidth(row: Element, own: Element, ownWidth: number): number {
  return ownWidth + flexSiblingWidth(row, own, Number.parseFloat(getComputedStyle(row).columnGap) || 0);
}
function flexSiblingWidth(row: Element, own: Element, gap: number): number {
  let width = 0;
  for (let child of Array.from(row.children)) {
    if (child === own || !isHtmlElement(child)) continue;
    let style = getComputedStyle(child);
    if (style.position === 'absolute' || style.position === 'fixed' || style.display === 'none') continue;
    if (style.display === 'contents') {
      width += flexSiblingWidth(child, own, gap);
      continue;
    }
    if (style.flexShrink === '0' && style.flexGrow === '0') {
      width += child.getBoundingClientRect().width + gap;
      continue;
    }
    let basis = parsePixelLength(style.flexBasis),
      styleAttribute = child.getAttribute('style'),
      cssText = child.style.cssText;
    child.style.flex = '0 0 auto';
    child.style.width = 'min-content';
    let smallest = child.getBoundingClientRect().width;
    if (styleAttribute === null) child.removeAttribute('style');
    else child.style.cssText = cssText;
    width += Math.max(smallest, basis) + gap;
  }
  return width;
}
function parsePixelLength(length: string): number {
  return /^\d*\.?\d+px$/.test(length) ? Number.parseFloat(length) : 0;
}
