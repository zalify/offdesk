/** A cell colour of one's own: the panel the colour menus' Custom opens, and the shade that keeps the cell's text readable. */
import { contrastRatio, formatHex, toRgba } from '@openartifactsai/ui/color';
import { create } from 'zustand';

/** What text needs against its fill to read well. */
export const READABLE = 4.5;

export interface FillAsk {
  /** The cell the panel sits by. */
  /** The cell the panel sits by, found again each time (the editor may draw it anew once its colour changes). */
  anchor: () => Element | null;
  /** The cells' fill now (`#rrggbb`), if they share one. */
  current: string | null;
  /** The colour of the cells' text, to weigh the fill against. */
  ground: string | null;
  pick(value: string): void;
}

export const useCustomFill = create<{ ask: FillAsk | null }>(() => ({ ask: null }));

export function askCustomFill(ask: FillAsk): void {
  useCustomFill.setState({ ask });
}

export function closeCustomFill(): void {
  useCustomFill.setState({ ask: null });
}

/** A colour as the doc keeps a fill: `#rrggbb`, or null when it can't be read. */
export function fillHex(value: string): string | null {
  const rgba = toRgba(value);
  return rgba ? formatHex({ ...rgba, a: 1 }) : null;
}

/** Whether `text` reads well on `fill`; null when either can't be read. */
export function readsWell(fill: string, text: string): boolean | null {
  const ratio = contrastRatio(text, fill);
  return ratio === null ? null : ratio >= READABLE;
}

/**
 * The fill moved toward white (under dark text) or black (under light text), a step at a time, until the text reads
 * well on it; the furthest step when none does.
 */
export function readableFill(fill: string, text: string): string | null {
  const from = toRgba(fill);
  const ink = toRgba(text);
  if (!from || !ink) return null;
  const darkInk = (contrastRatio(text, '#ffffff') ?? 0) >= (contrastRatio(text, '#000000') ?? 0);
  const toward = darkInk ? 255 : 0;
  let shade = formatHex({ ...from, a: 1 });
  for (let step = 1; step <= 100 && (contrastRatio(text, shade) ?? 0) < READABLE; step++) {
    const mix = (channel: number) => channel + (toward - channel) * (step / 100);
    shade = formatHex({ r: mix(from.r), g: mix(from.g), b: mix(from.b), a: 1 });
  }
  return shade;
}
