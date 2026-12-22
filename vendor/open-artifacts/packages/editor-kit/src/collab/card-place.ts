/**
 * Where a comment card goes when its comment has marks: beside the marks rather than over them, and never under the
 * editor's bars over the surface (a toolbar at its top or bottom, a zoom bar, the annotation toolbar). Pure, in the
 * comment layer's pixels (from its top-left corner).
 */

/** A box: left, top, width, height. */
export interface CardBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Bars across the surface's top and bottom edges (px), as the pins' tabs keep clear of them. */
export interface CardBands {
  top?: number;
  bottom?: number;
}

/** How much of a card's top its header takes (the author, the thread's menu and its close button). */
export const CARD_HEADER = 44;

export interface CardPlaceInput {
  /** The card's size. */
  card: { width: number; height: number };
  /** The box of the marks as drawn now. */
  marks: CardBox;
  /** The pin's top-left: the card keeps its top (beside) or its left (above, below) level with it where it can. */
  pin: { left: number; top: number };
  /** The visible layer. */
  viewport: { width: number; height: number };
  /** What else the card must not cover (a toolbar over the layer, a zoom bar). */
  avoid?: readonly CardBox[];
  /** Bars across the layer's top and bottom: the card stays between them. */
  bands?: CardBands;
  /** Between the card and the marks. */
  gap: number;
  /** The least room kept to the viewport's edges. */
  edge: number;
}

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), Math.max(min, max));

/** How much area two boxes share. */
export function overlapArea(a: CardBox, b: CardBox): number {
  const w = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  const h = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}

/** The room between the bands: the least and the most a card's top and bottom may be. */
function room(viewport: { height: number }, bands: CardBands | undefined, edge: number): { top: number; bottom: number } {
  return { top: (bands?.top ?? 0) + edge, bottom: viewport.height - (bands?.bottom ?? 0) - edge };
}

/** The bars as boxes: the two bands across the layer and the boxes to avoid. */
export function obstacles(viewport: { width: number; height: number }, bands: CardBands | undefined, avoid: readonly CardBox[] = []): CardBox[] {
  const out = [...avoid];
  if (bands?.top) out.push({ left: 0, top: 0, width: viewport.width, height: bands.top });
  if (bands?.bottom) out.push({ left: 0, top: viewport.height - bands.bottom, width: viewport.width, height: bands.bottom });
  return out;
}

/**
 * The first place beside the marks the card fits whole, trying right of them, left, below, then above; `null` when
 * none does. The card stays between the bands and off every box it must avoid.
 */
export function cardBesideMarks(input: CardPlaceInput): { left: number; top: number } | null {
  const { card, marks, pin, viewport, avoid = [], bands, gap, edge } = input;
  const { top: least, bottom: most } = room(viewport, bands, edge);
  const level = clamp(pin.top, least, most - card.height);
  const across = clamp(pin.left, edge, viewport.width - edge - card.width);
  const tries = [
    { left: marks.left + marks.width + gap, top: level },
    { left: marks.left - gap - card.width, top: level },
    { left: across, top: marks.top + marks.height + gap },
    { left: across, top: marks.top - gap - card.height },
  ];
  return (
    tries.find((at) => {
      const box = { ...at, ...card };
      const inside = at.left >= edge && at.top >= least && at.left + card.width <= viewport.width - edge && at.top + card.height <= most;
      return inside && overlapArea(box, marks) === 0 && avoid.every((other) => overlapArea(box, other) === 0);
    }) ?? null
  );
}

/**
 * Moves a card down until its header is clear of every bar (the bands and the boxes to avoid), then up only as far as
 * keeps it so: a card may run past the bottom, but its header and close button always show.
 */
export function clearHeader(at: { left: number; top: number }, card: { width: number; height: number }, input: Pick<CardPlaceInput, 'viewport' | 'avoid' | 'bands' | 'edge'>): { left: number; top: number } {
  const { viewport, avoid, bands, edge } = input;
  const { top: least, bottom: most } = room(viewport, bands, edge);
  const bars = obstacles(viewport, bands, avoid);
  const header = Math.min(CARD_HEADER, card.height);
  // Kept inside the room when it fits whole, else its top at the room's top.
  let top = clamp(at.top, least, most - card.height);
  for (let i = 0; i <= bars.length; i++) {
    const strip = { left: at.left, top, width: card.width, height: header };
    const under = bars.filter((bar) => overlapArea(strip, bar) > 0);
    if (under.length === 0) break;
    top = Math.max(...under.map((bar) => bar.top + bar.height)) + edge;
  }
  return { left: at.left, top: Math.min(top, Math.max(least, viewport.height - edge - header)) };
}

/** Whether a card placed at `at` has its header clear of every bar. */
export function headerClear(at: { left: number; top: number }, card: { width: number; height: number }, input: Pick<CardPlaceInput, 'viewport' | 'avoid' | 'bands'>): boolean {
  const strip = { left: at.left, top: at.top, width: card.width, height: Math.min(CARD_HEADER, card.height) };
  return obstacles(input.viewport, input.bands, input.avoid).every((bar) => overlapArea(strip, bar) === 0);
}

/**
 * Of the places the card may take anyway, the one that covers the least of the marks (the first on a tie). With
 * `bars`, each place first moves so its header is clear of them, and a place whose header stays covered comes last.
 */
export function leastCovering(
  places: readonly { left: number; top: number }[],
  card: { width: number; height: number },
  marks: CardBox,
  bars?: Pick<CardPlaceInput, 'viewport' | 'avoid' | 'bands' | 'edge'>,
): { left: number; top: number } {
  let best: { left: number; top: number } | null = null;
  let least = Infinity;
  for (const place of places) {
    const at = bars ? clearHeader(place, card, bars) : place;
    const covered = overlapArea({ ...at, ...card }, marks) + (bars && !headerClear(at, card, bars) ? 1e12 : 0);
    if (best === null || covered < least) {
      least = covered;
      best = at;
    }
  }
  return best ?? places[0]!;
}
