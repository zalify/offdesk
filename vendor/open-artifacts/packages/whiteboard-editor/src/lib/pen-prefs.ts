/**
 * The viewer's own pens, kept in this browser between visits: each pen's
 * color and size step, the last marker colors, the arrow's color and
 * weight, and the last colors of one's own. Only what differs from the
 * defaults is written; anything unreadable reads as the default. The pen
 * in hand and how the eraser erases are kept per tab instead.
 */

import { HEX_COLOR_PATTERN, MAX_ARROW_WEIGHT, type HexColor, type InkColor } from '@openartifactsai/whiteboard-core';
import { DEFAULT_PEN_KIT, readInk, readMarkers, readSlotColors, readSlotSizes, type InkSlot, type MarkerInk, type PenSlot, type SizeStep } from './pen-kit.ts';

/** The browser storage key. */
export const PEN_PREFS_KEY = 'open-artifacts-whiteboard-pens';

/** How many colors of one's own are kept. */
export const OWN_INKS_KEPT = 3;

/** The viewer's pens. */
export interface PenPrefs {
  /** Each pen's color: a named ink or a `#rrggbb`. */
  colors: Readonly<Record<InkSlot, InkColor>>;
  /** Each pen's size step. */
  sizes: Readonly<Record<PenSlot, SizeStep>>;
  /** Last marker colors, oldest first. */
  markers: readonly MarkerInk[];
  /** Weight of new arrows, px (`undefined`: the arrows' own default). */
  arrowWeight: number | undefined;
  /** Color of new arrows: a named ink or a `#rrggbb`. */
  arrowInk: InkColor;
  /** Colors of one's own, oldest first (at most {@link OWN_INKS_KEPT}). */
  ownInks: readonly HexColor[];
}

export const DEFAULT_PEN_PREFS: PenPrefs = { colors: DEFAULT_PEN_KIT.color, sizes: DEFAULT_PEN_KIT.size, markers: DEFAULT_PEN_KIT.markers, arrowWeight: undefined, arrowInk: 'ink', ownInks: [] };

/** A stored size within 1…`max`, else `undefined`. */
function sizeWithin(value: unknown, max: number): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1 && value <= max ? value : undefined;
}

/** Stored colors of one's own: the `#rrggbb` among them (lower-cased, once each), the last {@link OWN_INKS_KEPT}. */
function storedOwnInks(value: unknown): HexColor[] {
  if (!Array.isArray(value)) return [];
  const inks: HexColor[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string' || !HEX_COLOR_PATTERN.test(entry)) continue;
    const hex = entry.toLowerCase() as HexColor;
    if (!inks.includes(hex)) inks.push(hex);
  }
  return inks.slice(-OWN_INKS_KEPT);
}

/** `inks` with `hex` last (moved there when it was already in), the last {@link OWN_INKS_KEPT}. */
export function withOwnInk(inks: readonly HexColor[], hex: HexColor): HexColor[] {
  return [...inks.filter((entry) => entry !== hex), hex].slice(-OWN_INKS_KEPT);
}

/** The pen stored as `text` (what {@link penPrefsText} wrote); the defaults for what is missing or unreadable. */
export function readPenPrefs(text: string | null): PenPrefs {
  let stored: unknown;
  try {
    stored = text === null ? undefined : JSON.parse(text);
  } catch {
    return DEFAULT_PEN_PREFS;
  }
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return DEFAULT_PEN_PREFS;
  const fields = new Map<string, unknown>(Object.entries(stored));
  const color: unknown = fields.get('color');
  const colors = readSlotColors(color);
  // Before each pen had its own color, `ink` was the pen's.
  const pen = readInk(typeof color === 'object' && color !== null ? new Map<string, unknown>(Object.entries(color)).get('pen') : undefined) ?? readInk(fields.get('ink'));
  return {
    colors: pen === undefined ? colors : { ...colors, pen },
    sizes: readSlotSizes(fields.get('size')),
    markers: readMarkers(fields.get('markers')),
    arrowWeight: sizeWithin(fields.get('arrowPx'), MAX_ARROW_WEIGHT),
    arrowInk: readInk(fields.get('arrowInk')) ?? DEFAULT_PEN_PREFS.arrowInk,
    ownInks: storedOwnInks(fields.get('ownInks')),
  };
}

/** The entries of `record` whose value differs from `defaults`. */
function changed<T extends string, V>(record: Readonly<Record<T, V>>, defaults: Readonly<Record<T, V>>): Partial<Record<T, V>> {
  const out: Partial<Record<T, V>> = {};
  for (const key of Object.keys(record) as T[]) if (record[key] !== defaults[key]) out[key] = record[key];
  return out;
}

/** What to store for `prefs`: only the fields that differ from the defaults; `null` when none do (nothing to keep). */
export function penPrefsText(prefs: PenPrefs): string | null {
  const kept: Record<string, unknown> = {};
  const colors = changed(prefs.colors, DEFAULT_PEN_PREFS.colors);
  if (Object.keys(colors).length > 0) kept.color = colors;
  const sizes = changed(prefs.sizes, DEFAULT_PEN_PREFS.sizes);
  if (Object.keys(sizes).length > 0) kept.size = sizes;
  if (JSON.stringify(prefs.markers) !== JSON.stringify(DEFAULT_PEN_PREFS.markers)) kept.markers = prefs.markers;
  if (prefs.arrowWeight !== undefined) kept.arrowPx = prefs.arrowWeight;
  if (prefs.arrowInk !== DEFAULT_PEN_PREFS.arrowInk) kept.arrowInk = prefs.arrowInk;
  if (prefs.ownInks.length > 0) kept.ownInks = prefs.ownInks;
  return Object.keys(kept).length === 0 ? null : JSON.stringify(kept);
}

/** The pen kept in this browser (the defaults where storage is unavailable). */
export function loadPenPrefs(): PenPrefs {
  try {
    return readPenPrefs(globalThis.localStorage?.getItem(PEN_PREFS_KEY) ?? null);
  } catch {
    return DEFAULT_PEN_PREFS;
  }
}

/** Keeps `prefs` in this browser (drops the key when all are defaults). */
export function savePenPrefs(prefs: PenPrefs): void {
  try {
    const text = penPrefsText(prefs);
    if (text === null) globalThis.localStorage?.removeItem(PEN_PREFS_KEY);
    else globalThis.localStorage?.setItem(PEN_PREFS_KEY, text);
  } catch {
    /* storage may be unavailable */
  }
}
