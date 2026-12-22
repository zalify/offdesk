/**
 * The drawing tools in hand: which pen is picked, each pen's color and size
 * step, whether the eraser rubs out or takes whole lines, and the last
 * marker colors. Pure values and the rules that change them.
 */

import { uiText } from '../i18n/locale.ts';
import { HEX_COLOR_PATTERN, INK_COLOR_NAMES, type HexColor, type InkColor, type StrokeBrush } from '@openartifactsai/whiteboard-core';

/** Every pen the kit holds. `highlighter` is the marker made see-through. */
export const PEN_SLOTS = ['pen', 'pencil', 'marker', 'highlighter', 'watercolor', 'eraser'] as const;
export type PenSlot = (typeof PEN_SLOTS)[number];

/** The pens that lay down ink. */
export type InkSlot = Exclude<PenSlot, 'eraser'>;

/** The slots the drawing tools show, in order (the marker's slot also holds the see-through marker). */
export const CASE_SLOTS: readonly PenSlot[] = ['pen', 'pencil', 'marker', 'watercolor', 'eraser'];

/** A size step: thin, medium or thick. */
export type SizeStep = 0 | 1 | 2;
export const SIZE_STEPS: readonly SizeStep[] = [0, 1, 2];

/** Each pen's width at each step, px. */
export const SLOT_WIDTHS: Readonly<Record<PenSlot, readonly [number, number, number]>> = {
  pen: [5, 10, 20],
  marker: [14, 24, 40],
  watercolor: [22, 32, 40],
  pencil: [8, 14, 24],
  eraser: [16, 28, 48],
  highlighter: [20, 30, 40],
};

/** How wide the eraser reaches while it takes whole lines, px. */
export const WHOLE_LINE_ERASER_PX = 20;

/** How many marker colors are kept. */
export const MARKERS_KEPT = 2;

/** A marker color picked before, and whether it was see-through. */
export interface MarkerInk {
  color: HexColor;
  sheer: boolean;
}

/** The drawing tools in hand. */
export interface PenKit {
  pen: PenSlot;
  color: Readonly<Record<InkSlot, InkColor>>;
  size: Readonly<Record<PenSlot, SizeStep>>;
  /** The eraser rubs out what it passes (else it takes whole lines). */
  rubs: boolean;
  /** The marker's slot holds the see-through marker. */
  sheer: boolean;
  /** Last marker colors, oldest first. */
  markers: readonly MarkerInk[];
}

const HIGHLIGHTER_YELLOW: HexColor = '#ffe45c';

export const DEFAULT_PEN_KIT: PenKit = {
  pen: 'pen',
  color: { pen: 'ink', pencil: 'green', marker: 'purple', highlighter: HIGHLIGHTER_YELLOW, watercolor: 'blue' },
  size: { pen: 1, pencil: 1, marker: 1, highlighter: 1, watercolor: 1, eraser: 1 },
  rubs: true,
  sheer: false,
  markers: [{ color: HIGHLIGHTER_YELLOW, sheer: true }],
};

const INK_SLOTS: readonly InkSlot[] = ['pen', 'pencil', 'marker', 'highlighter', 'watercolor'];

/** What each pen is called. */
export const SLOT_NAMES: Readonly<Record<PenSlot, string>> = {
  pen: uiText('Pen'),
  pencil: uiText('Crayon'),
  marker: uiText('Marker'),
  highlighter: uiText('See-through marker'),
  watercolor: uiText('Brush'),
  eraser: uiText('Eraser'),
};

/** What each size step is called. */
export const SIZE_NAMES: Readonly<Record<SizeStep, string>> = { 0: uiText('Thin'), 1: uiText('Medium'), 2: uiText('Thick') };

/** The undo name of what each pen does. */
export const SLOT_ACTIONS: Readonly<Record<PenSlot, string>> = {
  pen: uiText('Draw'),
  pencil: uiText('Draw crayon'),
  marker: uiText('Draw marker'),
  highlighter: uiText('Draw see-through'),
  watercolor: uiText('Draw brush'),
  eraser: uiText('Rub out'),
};

/** The slot of the drawing tools a pen sits in. */
export function caseSlotOf(pen: PenSlot): PenSlot {
  return pen === 'highlighter' ? 'marker' : pen;
}

/** Whether a pen is one of the marker's two. */
export function isMarkerSlot(pen: PenSlot): pen is 'marker' | 'highlighter' {
  return pen === 'marker' || pen === 'highlighter';
}

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>)[key] : undefined;
}

/** A stored ink: a named ink or a `#rrggbb` (lower-cased), else `undefined`. */
export function readInk(value: unknown): InkColor | undefined {
  if (typeof value !== 'string') return undefined;
  const named = INK_COLOR_NAMES.find((name) => name === value);
  if (named !== undefined) return named;
  return HEX_COLOR_PATTERN.test(value) ? (value.toLowerCase() as HexColor) : undefined;
}

/** Stored per-pen colors; the defaults for what is missing or unreadable. */
export function readSlotColors(value: unknown): Record<InkSlot, InkColor> {
  const colors = { ...DEFAULT_PEN_KIT.color };
  for (const slot of INK_SLOTS) colors[slot] = readInk(field(value, slot)) ?? colors[slot];
  return colors;
}

/** Stored per-pen size steps; the defaults for what is missing or unreadable. */
export function readSlotSizes(value: unknown): Record<PenSlot, SizeStep> {
  const sizes = { ...DEFAULT_PEN_KIT.size };
  for (const slot of PEN_SLOTS) sizes[slot] = SIZE_STEPS.find((step) => step === field(value, slot)) ?? sizes[slot];
  return sizes;
}

/** Stored marker colors (the last {@link MARKERS_KEPT}); the default list when there is none. */
export function readMarkers(value: unknown): MarkerInk[] {
  if (!Array.isArray(value)) return [...DEFAULT_PEN_KIT.markers];
  const markers: MarkerInk[] = [];
  for (const entry of value) {
    const color = field(entry, 'color');
    if (typeof color === 'string' && HEX_COLOR_PATTERN.test(color)) markers.push({ color: color.toLowerCase() as HexColor, sheer: field(entry, 'sheer') === true });
  }
  return markers.slice(-MARKERS_KEPT);
}

/** A pen named by a stored value, else `undefined`. */
export function readSlot(value: unknown): PenSlot | undefined {
  return PEN_SLOTS.find((slot) => slot === value);
}

/** A kit read from stored values; the defaults for what is missing or unreadable. */
export function readPenKit(value: unknown): PenKit {
  return {
    pen: readSlot(field(value, 'pen')) ?? DEFAULT_PEN_KIT.pen,
    color: readSlotColors(field(value, 'color')),
    size: readSlotSizes(field(value, 'size')),
    rubs: field(value, 'rubs') !== false,
    sheer: field(value, 'sheer') === true,
    markers: readMarkers(field(value, 'markers')),
  };
}

/** The kit with `pen` picked; picking either marker says whether the marker's slot is see-through. */
export function withPen(kit: PenKit, pen: PenSlot): PenKit {
  if (kit.pen === pen && (!isMarkerSlot(pen) || kit.sheer === (pen === 'highlighter'))) return kit;
  return { ...kit, pen, ...(isMarkerSlot(pen) ? { sheer: pen === 'highlighter' } : {}) };
}

/** The kit with `pen`'s color set. */
export function withSlotColor(kit: PenKit, pen: InkSlot, color: InkColor): PenKit {
  return kit.color[pen] === color ? kit : { ...kit, color: { ...kit.color, [pen]: color } };
}

/** The kit with `pen`'s size set: the two markers share one; sizing the eraser makes it rub out. */
export function withSlotSize(kit: PenKit, pen: PenSlot, step: SizeStep): PenKit {
  const size = isMarkerSlot(pen) ? { ...kit.size, marker: step, highlighter: step } : { ...kit.size, [pen]: step };
  return { ...kit, size, ...(pen === 'eraser' ? { rubs: true } : {}) };
}

/** Whether the pen in hand has sizes to step through (the eraser taking whole lines has none). */
export function stepsSize(kit: PenKit): boolean {
  return kit.pen !== 'eraser' || kit.rubs;
}

/** The kit with the pen in hand one size thicker (`+1`) or thinner (`-1`), held at the ends; unchanged when it has no sizes. */
export function steppedSize(kit: PenKit, direction: 1 | -1): PenKit {
  if (!stepsSize(kit)) return kit;
  const step = SIZE_STEPS.find((each) => each === kit.size[kit.pen] + direction);
  return step === undefined ? kit : withSlotSize(kit, kit.pen, step);
}

/** The kit with a marker color kept (last, once), the last {@link MARKERS_KEPT}. */
export function withMarker(kit: PenKit, marker: MarkerInk): PenKit {
  return { ...kit, markers: [...kit.markers.filter((entry) => entry.color !== marker.color || entry.sheer !== marker.sheer), marker].slice(-MARKERS_KEPT) };
}

/** The kit after a color left the board: every pen holding it goes back to its own default. */
export function withoutKitInk(kit: PenKit, hex: HexColor): PenKit {
  if (!INK_SLOTS.some((slot) => kit.color[slot] === hex)) return kit;
  const color = { ...kit.color };
  for (const slot of INK_SLOTS) if (color[slot] === hex) color[slot] = DEFAULT_PEN_KIT.color[slot];
  return { ...kit, color };
}

/** What a press with the pen in hand does: lay ink, rub out, or take whole lines. */
export type PenNib = { kind: 'ink'; color: InkColor; width: number; brush?: StrokeBrush } | { kind: 'rub'; px: number } | { kind: 'erase'; px: number };

/** The nib of the pen in hand. */
export function penNib(kit: PenKit): PenNib {
  const { pen } = kit;
  if (pen === 'eraser') return kit.rubs ? { kind: 'rub', px: SLOT_WIDTHS.eraser[kit.size.eraser] } : { kind: 'erase', px: WHOLE_LINE_ERASER_PX };
  return { kind: 'ink', color: kit.color[pen], width: SLOT_WIDTHS[pen][kit.size[pen]], ...(pen === 'pen' ? {} : { brush: pen }) };
}

/** A nib at a zoom: zoomed in, ink is thinned so it looks as wide on screen (to a tenth of a pixel, at least 1). */
export function nibAtZoom(nib: PenNib, zoom: number): PenNib {
  return nib.kind === 'ink' && zoom > 1 ? { ...nib, width: Math.max(1, Math.round((nib.width / zoom) * 10) / 10) } : nib;
}
