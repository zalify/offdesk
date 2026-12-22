/**
 * Keeping focus through undo and redo. A step can take away the row or tile that had focus (a token removed, an asset
 * renamed or moved); focus then goes to the element that took its place instead of falling to the page.
 */

/** The anchored element focus was on before a step, and the anchors of its kind in the same section, in order. */
export interface FocusBeforeStep {
  id: string;
  ids: readonly string[];
}

const ANCHOR = /^ds-(asset|token|style)-/;

/** The last part of an anchored name: an asset's file name without its group. */
function baseName(id: string): string {
  const name = decodeURIComponent(id.replace(ANCHOR, ''));
  return name.slice(name.lastIndexOf('/') + 1);
}

/**
 * Where focus lands after a step, among the anchors now in the section: the same one, else the only new one (renamed,
 * moved back), else for a tile the one with the same file name, else the one now at its place or just before it.
 * `null` when the section has none left.
 */
export function historyLanding(before: FocusBeforeStep, after: readonly string[]): string | null {
  if (after.includes(before.id)) return before.id;
  const earlier = new Set(before.ids);
  const added = after.filter((id) => !earlier.has(id));
  if (added.length === 1) return added[0]!;
  if (before.id.startsWith('ds-asset-')) {
    const sameName = after.filter((id) => baseName(id) === baseName(before.id));
    if (sameName.length === 1) return sameName[0]!;
  }
  const at = Math.max(0, before.ids.indexOf(before.id));
  return after[at] ?? after[at - 1] ?? after[after.length - 1] ?? null;
}

function anchorsIn(section: Element, kind: string): string[] {
  return [...section.querySelectorAll<HTMLElement>(`[id^="ds-${kind}-"]`)].map((element) => element.id);
}

/** Focuses a row or tile: the tile itself, or the row's options button, or else the first control in it. */
function focusAnchor(anchor: HTMLElement, sameControl: boolean): void {
  const control = sameControl ? anchor.querySelector<HTMLElement>('[data-token-options]') : null;
  const target = control ?? (anchor.hasAttribute('tabindex') ? anchor
    : anchor.querySelector<HTMLElement>('button:not(:disabled), [tabindex]:not([tabindex="-1"]), input, textarea, [contenteditable="true"]'));
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: 'nearest' });
}

/**
 * Notes where focus is before an undo or redo; the function it answers, called after the step, puts focus back on the
 * same row or tile, or where it went, when the step took it away. Nothing is done when focus was on no row or tile.
 */
export function keepFocusThroughStep(): () => void {
  const active = document.activeElement;
  const anchor = active instanceof HTMLElement ? active.closest<HTMLElement>('[id^="ds-asset-"], [id^="ds-token-"], [id^="ds-style-"]') : null;
  const section = anchor?.closest<HTMLElement>('[data-system-section]');
  if (!active || !anchor || !section) return () => {};
  const kind = ANCHOR.exec(anchor.id)?.[1] ?? '';
  const before: FocusBeforeStep = { id: anchor.id, ids: anchorsIn(section, kind) };
  const onOptions = active instanceof HTMLElement && active.matches('[data-token-options]');
  return () => {
    requestAnimationFrame(() => {
      if (document.activeElement && document.activeElement !== document.body && document.activeElement.isConnected) return;
      const landing = historyLanding(before, anchorsIn(section, kind));
      const element = landing ? document.getElementById(landing) : null;
      if (element) focusAnchor(element, onOptions);
      else section.focus({ preventScroll: true });
    });
  };
}
