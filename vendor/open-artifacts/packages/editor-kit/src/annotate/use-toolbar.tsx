/**
 * The annotation toolbar's two hooks: its layout on a narrow surface, and keyboard focus in it (the rules are in
 * toolbar-layout.ts).
 *
 * Keyboard focus: one Tab stop (a roving tab index), Left and Right step between its controls and wrap (mirrored right
 * to left), Home and End jump to the ends, and focus is repaired when the focused control goes away (Undo once nothing
 * is left to undo, the tools folding into a menu): it moves to the nearest control that is left, or rests on the
 * toolbar until an arrow picks one. Works in a shadow root (the comments layer): the focused element is read from the
 * toolbar's own root.
 */

import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { chooseLayout, nearestControl, nextControl, relativeSide, type ToolbarLayout } from './toolbar-layout.ts';

/**
 * The layout of a toolbar: `container` is its seat (the room), `bar` the toolbar (its padding is not room), `row` its
 * controls at their natural width. `mode` names what shows (a drawing tool in hand, marks): a change measures again.
 */
export function useToolbarLayout(mode: string): {
  container: RefObject<HTMLDivElement | null>;
  bar: RefObject<HTMLDivElement | null>;
  row: RefObject<HTMLDivElement | null>;
  layout: ToolbarLayout;
} {
  const container = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<ToolbarLayout>('full');
  const full = useRef(0);
  const compact = useRef(0);

  const measure = useCallback(() => {
    const parent = container.current;
    const toolbar = bar.current;
    const content = row.current;
    if (!parent || !toolbar || !content) return;
    if (toolbar.dataset.layout === 'full') full.current = content.offsetWidth;
    else if (toolbar.dataset.layout === 'compact') compact.current = content.offsetWidth;
    const style = toolbar.ownerDocument.defaultView!.getComputedStyle(toolbar);
    const available = parent.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
    setLayout(chooseLayout(full.current, compact.current, available));
  }, []);
  useLayoutEffect(() => {
    const parent = container.current;
    const content = row.current;
    if (!parent || !content) return;
    const observer = new ResizeObserver(measure);
    observer.observe(parent);
    observer.observe(content);
    return () => observer.disconnect();
  }, [measure]);
  useLayoutEffect(() => measure(), [layout, measure]);

  const previous = useRef(mode);
  useLayoutEffect(() => {
    if (previous.current === mode) return;
    previous.current = mode;
    full.current = compact.current = 0;
    measure();
  }, [mode, measure]);
  return { container, bar, row, layout };
}

const CONTROLS = 'button:not([disabled]), [role="button"]';
/** Inside these the arrows are their own (a field, a menu). */
const OWN_KEYS = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="menu"], [role="listbox"], [role="radiogroup"]';

/** The toolbar's controls that can take focus, outermost only (a button in a wrapper counts once). */
function controlsOf(bar: HTMLElement, seen: WeakSet<HTMLElement>): HTMLElement[] {
  const items = [...bar.querySelectorAll<HTMLElement>(`${CONTROLS}, [tabindex]`)].filter((item) => {
    const inert = item.closest('[inert]');
    if (inert && inert !== bar && bar.contains(inert)) return false;
    if (item.getAttribute('aria-hidden') === 'true' || item.matches(':disabled') || item.matches(OWN_KEYS)) return false;
    return item.matches(CONTROLS) || item.tabIndex >= 0 || seen.has(item);
  });
  return items.filter((item) => !items.some((other) => item !== other && item.contains(other)));
}

/** Shown (laid out): a hidden control is skipped by the arrows. */
function visible(element: HTMLElement): boolean {
  return typeof element.checkVisibility !== 'function' || element.checkVisibility({ visibilityProperty: true });
}

/** Roving focus for a toolbar element; returns the key handler to put on it. */
export function useToolbarNavigation(root: RefObject<HTMLElement | null>): (event: KeyboardEvent<HTMLElement>) => void {
  const move = useRef<((event: KeyboardEvent<HTMLElement>) => void) | null>(null);
  useLayoutEffect(() => {
    const bar = root.current;
    if (!bar) return;
    const seen = new WeakSet<HTMLElement>();
    const scope = (): Document | ShadowRoot => {
      const node = bar.getRootNode();
      return node instanceof ShadowRoot ? node : bar.ownerDocument;
    };
    const active = (): Element | null => scope().activeElement;
    let previous: HTMLElement[] = [];
    let current: HTMLElement | undefined;
    /** Focus rests on the toolbar after its control went; `side`: where the heir was. */
    let rest: { heir: HTMLElement; side: number } | null = null;
    let focused = false;
    let visited = false;
    const select = (items: HTMLElement[], item?: HTMLElement): void => {
      previous = items;
      current = item;
      for (const control of items) {
        seen.add(control);
        const tabIndex = control === item ? 0 : -1;
        if (control.tabIndex !== tabIndex) control.tabIndex = tabIndex;
      }
    };
    const refresh = (): void => {
      const items = controlsOf(bar, seen);
      const shown = items.filter(visible);
      const now = active();
      const lost = current !== undefined && !shown.includes(current);
      const focusedItem = shown.find((item) => item === now);
      const next = focusedItem ?? (current && visited ? (lost ? nearestControl(previous, current, shown) : current) : undefined) ?? shown[0] ?? items[0];
      const old = current;
      const prior = previous;
      select(items, next);
      // The focused control went: focus rests on the toolbar, and the next arrow picks up from its heir.
      if (lost && old && focused && (now === old || now === null || now === bar.ownerDocument.body || now === bar)) {
        bar.tabIndex = -1;
        bar.focus({ preventScroll: true });
        rest = next ? { heir: next, side: relativeSide(prior, old, next) } : null;
      }
      focused = bar.contains(active());
    };
    const focusIn = (event: FocusEvent): void => {
      focused = visited = true;
      if (event.target === bar) return;
      rest = null;
      const items = controlsOf(bar, seen);
      if (items.includes(event.target as HTMLElement)) select(items, event.target as HTMLElement);
    };
    const focusOut = (event: FocusEvent): void => {
      if (event.relatedTarget instanceof Node) focused = bar.contains(event.relatedTarget);
      else queueMicrotask(refresh);
    };
    move.current = (event) => {
      const target = event.target;
      if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey || !(target instanceof Element) || !bar.contains(target) || target.closest(OWN_KEYS)) return;
      const items = controlsOf(bar, seen);
      const shown = items.filter(visible);
      const direction = getComputedStyle(bar).direction === 'rtl' ? -1 : 1;
      const step = event.key === 'ArrowRight' ? direction : -direction;
      const onBar = target === bar;
      // On the toolbar itself an arrow lands on the heir, unless the heir lies the other way (it was just passed).
      const resting = onBar && !(rest !== null && rest.heir === current && rest.side === step);
      const from = onBar && current ? shown.indexOf(current) : shown.indexOf(active() as HTMLElement);
      const index = nextControl(event.key, from, shown.length, step, resting);
      const next = index === null ? undefined : shown[index];
      if (!next) return;
      event.preventDefault();
      select(items, next);
      next.focus({ focusVisible: true } as FocusOptions);
    };
    bar.addEventListener('focusin', focusIn);
    bar.addEventListener('focusout', focusOut);
    const changes = new MutationObserver(refresh);
    changes.observe(bar, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'disabled', 'inert', 'aria-hidden'] });
    const size = new ResizeObserver(refresh);
    size.observe(bar);
    refresh();
    return () => {
      move.current = null;
      changes.disconnect();
      size.disconnect();
      bar.removeEventListener('focusin', focusIn);
      bar.removeEventListener('focusout', focusOut);
    };
  }, [root]);
  return (event) => move.current?.(event);
}
