/** Focus on the annotation toolbar from the keyboard: into its one Tab stop, and back to where it came from. */

/** Where the keyboard came to each toolbar from: F6 on the toolbar goes back there. */
const cameFrom = new WeakMap<HTMLElement, HTMLElement>();

/** Notes where the keyboard came to `toolbar` from (Tab, a click elsewhere). */
export function rememberCameFrom(toolbar: HTMLElement, from: HTMLElement): void {
  cameFrom.set(toolbar, from);
}

/** F6 on the toolbar: back to where the keyboard came from when it can still take focus, else to the page. */
export function leaveToolbar(toolbar: HTMLElement): void {
  const doc = toolbar.ownerDocument;
  const to = cameFrom.get(toolbar);
  if (to?.isConnected && !to.closest('[inert]')) {
    to.focus({ preventScroll: true });
    if (deepActive(doc) === to) return;
  }
  const body = doc.body;
  if (!body.hasAttribute('tabindex')) body.tabIndex = -1;
  body.focus({ preventScroll: true });
}

/** Focuses a toolbar's Tab stop (its roving control), else the toolbar. */
export function enterToolbar(toolbar: HTMLElement): boolean {
  const from = deepActive(toolbar.ownerDocument);
  if (from && !toolbar.contains(from)) cameFrom.set(toolbar, from);
  // The roving Tab stop: the one control at tab index 0 (the toolbar keeps it so).
  const stop = [...toolbar.querySelectorAll<HTMLElement>('[tabindex="0"]')].find((each) => each !== toolbar && !each.closest('[inert]') && each.getClientRects().length > 0);
  const target = stop ?? toolbar;
  if (target === toolbar && !toolbar.hasAttribute('tabindex')) toolbar.tabIndex = -1;
  target.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
  return (toolbar.getRootNode() as ShadowRoot).activeElement === target;
}

/**
 * Puts focus on the annotation toolbar under `root` (the page by default), on its one Tab stop: what an editor's F6
 * does when it reaches the region the toolbar sits in. False when there is none.
 */
export function focusAnnotateToolbar(root: ParentNode = document): boolean {
  const host = root.querySelector<HTMLElement>('[data-annotate-toolbar]');
  const toolbar = host?.shadowRoot?.querySelector<HTMLElement>('[data-annotate-tools]');
  return toolbar ? enterToolbar(toolbar) : false;
}

/** What has focus in `doc`, through open shadow roots; null for the page itself. */
export function deepActive(doc: Document): HTMLElement | null {
  let active: Element | null = doc.activeElement;
  for (;;) {
    const inner: Element | null | undefined = active?.shadowRoot?.activeElement;
    if (!inner) break;
    active = inner;
  }
  return active instanceof HTMLElement && active !== doc.body ? active : null;
}
