/**
 * The side panel's width presets. A click (or Enter) on the resize grip
 * steps through them: the default width, the widest, the narrowest, then
 * the width last dragged by hand if it is none of those.
 */

export interface PanelWidths {
  default: number;
  min: number;
  max: number;
  /** The width last dragged to, when it was not a preset. */
  custom: number | null;
}

const clampTo = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** The preset widths in the order a click steps through them (duplicates dropped). */
export function panelPresets(widths: PanelWidths): number[] {
  const list = [widths.default, widths.max, widths.min];
  if (widths.custom !== null) list.push(widths.custom);
  return [...new Set(list.map((width) => clampTo(Math.round(width), widths.min, widths.max)))];
}

/** The width after `current`; a width that is no preset goes to the widest. */
export function nextPanelWidth(current: number, widths: PanelWidths): number {
  const presets = panelPresets(widths);
  const at = presets.indexOf(Math.round(current));
  if (at < 0) return clampTo(widths.max, widths.min, widths.max);
  return presets[(at + 1) % presets.length]!;
}

/** Whether a dragged width is one of the fixed presets (and so not kept as the custom one). */
export function isFixedPreset(width: number, widths: Omit<PanelWidths, 'custom'>): boolean {
  const rounded = Math.round(width);
  return rounded === widths.default || rounded === Math.round(widths.max) || rounded === widths.min;
}

/** At this window width and narrower, the panel is a sheet along the bottom of the window. */
export const SHEET_QUERY = '(max-width: 599px)';

export interface SheetHeights {
  /** Where the sheet opens, and where a step comes back to. */
  home: number;
  min: number;
  max: number;
}

/**
 * The bottom sheet's heights in a window `viewport` pixels tall: it opens at
 * half the window (at most 384 pixels of panel), goes down to 160 pixels of
 * panel and up to 85% of the window; `foot` is the room the window keeps
 * under it, `ceiling` the tallest it may be.
 */
export function sheetHeights(viewport: number, foot = 0, ceiling = viewport): SheetHeights {
  const half = viewport / 2;
  const max = Math.round(Math.min(viewport * 0.85, ceiling));
  const min = Math.round(Math.min(half, 160 + foot, max));
  const home = Math.round(clampTo(Math.min(half, 384 + foot, ceiling), min, max));
  return { home, min, max };
}

/** The sheet height after `current` when its grip is clicked: home, then the tallest, then the shortest. */
export function nextSheetHeight(current: number, heights: SheetHeights): number {
  const steps = [...new Set([heights.home, heights.max, heights.min])];
  const at = steps.indexOf(Math.round(current));
  return steps[(at + 1) % steps.length]!;
}
