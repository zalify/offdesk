/**
 * A menu whose rows are drawn again (a row checked, a list filtered) can drop the focus to the page. The focus then
 * goes back into the menu: to its checked row, else its first.
 */

const ROW = '[role^="menuitem"]';

/** The row the focus goes back to: the checked one, else the first. */
export function rowToRefocus(menu: Pick<ParentNode, 'querySelector'>): HTMLElement | null {
  return menu.querySelector<HTMLElement>(`${ROW}[aria-checked="true"]`) ?? menu.querySelector<HTMLElement>(ROW);
}

/** Keeps the focus in `menu` while it is open; the returned function stops it. */
export function keepMenuFocus(menu: HTMLElement): () => void {
  const document = menu.ownerDocument;
  let last: HTMLElement | null = null;
  const seen = (event: FocusEvent): void => {
    const row = event.target instanceof Element ? event.target.closest<HTMLElement>(ROW) : null;
    if (row !== null) last = row;
  };
  const redrawn = new MutationObserver(() => {
    if (last === null || last.isConnected) return;
    last = null;
    if (document.activeElement !== document.body || !document.hasFocus()) return;
    rowToRefocus(menu)?.focus({ preventScroll: menu.matches(':hover') });
  });
  menu.addEventListener('focusin', seen);
  redrawn.observe(menu, { childList: true, subtree: true });
  return () => {
    menu.removeEventListener('focusin', seen);
    redrawn.disconnect();
  };
}
