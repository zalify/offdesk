/**
 * Which panel sections are folded, by name, for as long as the page is open: a section folded once stays folded when
 * the panel shows it again. Asking for something inside a folded section (a new title, a point) unfolds it.
 */

import { create } from 'zustand';

export const useFolds = create<{ folded: ReadonlySet<string> }>()(() => ({ folded: new Set() }));

export function setSectionFolded(id: string, folded: boolean): void {
  const now = useFolds.getState().folded;
  if (now.has(id) === folded) return;
  const next = new Set(now);
  if (folded) next.add(id);
  else next.delete(id);
  useFolds.setState({ folded: next });
}

export const unfoldSection = (id: string): void => setSectionFolded(id, false);

/** The props that keep a section's fold under `id`. */
export function useSectionFold(id: string): { open: boolean; onOpenChange: (open: boolean) => void } {
  const folded = useFolds((s) => s.folded.has(id));
  return { open: !folded, onOpenChange: (open) => setSectionFolded(id, !open) };
}

/**
 * When the focus fell to the page (what held it went away with its section's contents), puts it on the head of the
 * section `element` is in. True when the focus is there.
 */
export function focusSectionHead(element: Element | null): boolean {
  const holder = document.activeElement;
  if (!document.hasFocus() || (holder !== null && holder !== document.body)) return false;
  const head = element?.closest('[data-ui-section]')?.querySelector<HTMLElement>('[data-ui-section-head] button');
  if (!head) return false;
  head.focus({ preventScroll: true });
  if (document.activeElement !== head) return false;
  head.scrollIntoView({ block: 'nearest' });
  return true;
}
