import { isPlainObject, type JsonObject } from '../json.ts';
import { FILM_SCHEMA_VERSION, MAX_FILM_SECONDS } from '../limits.ts';
import { isBase36, isDigits, isLowerHexColor, isShortDecimal } from './text-shapes.ts';
import { matching, normalizeLayerLabel, numberWithin, readPair, readVersionOneRecord } from './common.ts';
import { normalizeRetypedText } from './retyped.ts';

/** A value set by hand on one thing: `v` shows in place of the `was` the film gave it. */
export interface RetouchPair<T> {
  was: T;
  v: T;
}

/** A colour set by hand, maybe naming the palette colours (as the film's code writes them) it came from and went to. */
export interface RetouchColorPair extends RetouchPair<string> {
  from?: string;
  to?: string;
}

/** A text style that, with `all`, shows on every word of the line over a word's own value. */
export type RetouchLinePair<T> = RetouchPair<T> & { all?: 1 };

export const TEXT_ALIGNS = ['left', 'center', 'right', 'justify'] as const;
export type TextAlign = (typeof TEXT_ALIGNS)[number];

/** What the side panel lets a person change on one thing. */
export interface RetouchProperties {
  fill?: RetouchColorPair;
  ink?: RetouchColorPair & { all?: 1 };
  size?: RetouchPair<number>;
  /** Moved by hand: "x y", px across and down (inside an svg, units of what holds the part), from "0 0". */
  move?: { was: typeof RETOUCH_MOVE_ORIGIN; v: string };
  /** Turned by hand, degrees clockwise about its middle. */
  turn?: { was: 0; v: number };
  /** Its height shown this many times as large, on top of `size`. */
  tall?: { was: 1; v: number };
  radius?: RetouchPair<number>;
  hidden?: { was: 0; v: 1 };
  weight?: RetouchLinePair<number>;
  italic?: RetouchLinePair<0 | 1>;
  px?: RetouchLinePair<number>;
  leading?: { was: number | 'normal'; v: number };
  tracking?: RetouchLinePair<number>;
  align?: RetouchPair<TextAlign>;
  face?: { was: string; v: string; all?: 1 };
  svgfill?: RetouchColorPair;
  svgstroke?: RetouchColorPair;
  /** Points of an outline pulled by hand: `was` names the outline, `v` lists "index dx dy" with ";" between. */
  points?: RetouchPair<string>;
  /** Locked by hand: the page leaves it be. */
  lock?: { was: 0; v: 1 };
  /** A duplicate made by hand: the player draws the thing once more with this entry's values. */
  copy?: { was: 0; v: 1 };
  /** Words typed into a duplicate, a line each: "key text", sorted. */
  says?: { was: ''; v: string };
}

export type RetouchProperty = keyof RetouchProperties;

/** One thing on the picture whose look was changed by hand, and how the player finds it again. */
export interface RetouchLayer extends RetouchProperties {
  /** The scene, digits that only name the entry, then the thing's tag: `yard:3.1/h1`. */
  id: string;
  cls: string;
  /** Which it was of how many such elements at `at`, and maybe a hash of its words: `0/2/k3f9a`. */
  kin: string;
  /**
   * What a hide on a `g` inside an svg is also found by once a change inside it ends its print: six hex digits for each
   * named `g` in it (a leading 0), then for each of its shapes, dot-joined (`isRetouchParts`).
   */
  parts?: string;
  /** Which of the film's own elements it was drawn from, when that is not the thing itself. */
  root?: string;
  /** A second of that scene (film seconds) at which it was on the picture. */
  at: number;
  /** Its words when a text style was last changed. */
  label?: string;
}

/** Every entry, duplicates (`copy`) last; the file keeps those apart, under `copies`. */
export interface RetouchedRecord {
  layers: RetouchLayer[];
}

export const EMPTY_RETOUCHED_RECORD: RetouchedRecord = { layers: [] };
export const MAX_RETOUCHED_LAYERS = 64;
export const MAX_RETOUCH_CLASS_CHARS = 200;

export const RETOUCH_ID_PATTERN = /^[a-z][a-z0-9-]{0,31}:\d{1,3}(?:\.\d{1,3}){0,23}\/[a-z][a-z0-9-]{0,31}$/;
export const RETOUCH_KIN_PATTERN = /^\d{1,4}\/\d{1,4}(\/[0-9a-z]{1,7})?$/;
export const RETOUCH_COLOR_PATTERN = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i;
export const RETOUCH_PARTS_PATTERN = /^[0-9a-f]{6}(\.[0-9a-f]{6}){0,31}$/;
/** At most this many of a `parts`' hashes name a `g`; the rest are shapes. */
export const RETOUCH_PARTS_NAMES = 12;
/** No hash stands in a `parts` more often: that many copies mean "that many or more". */
export const RETOUCH_PARTS_MANY = 4;
const SVG_SHAPE_ID_PATTERN = /\/(path|rect|circle|ellipse|line|polyline|polygon)$/;

/** What a text style may be set to by hand (`v`), and what the film may have given (`was`). */
export const TEXT_STYLE_BOUNDS = {
  weight: { was: [1, 1000], v: [100, 900] },
  px: { was: [1, 2000], v: [4, 2000] },
  leading: { was: [0.1, 10], v: [0.5, 4] },
  tracking: { was: [-1, 2], v: [-0.2, 1] },
} as const;

/** What the side panel's controls offer. */
export const TEXT_STYLE_UI_BOUNDS = {
  px: [8, 600],
  leading: [0.6, 3],
  tracking: [-0.15, 0.6],
} as const;

export const SIZE_BOUNDS = [0.1, 4] as const;
export const RADIUS_BOUNDS = [0, 2000] as const;
export const RETOUCH_MOVE_ORIGIN = '0 0';
/** A move as it is kept: across and down, each a whole of up to 4 digits with up to 2 places, a space between. */
export const isRetouchMove = (text: string): boolean => {
  const halves = text.split(' ');
  return halves.length === 2 && halves.every((half) => isShortDecimal(half, 4, 2, true));
};
export const MAX_RETOUCH_MOVE = 9999;
export const TURN_BOUNDS = [-180, 180] as const;
export const TALL_BOUNDS = [0.1, 10] as const;
export const MAX_RETOUCH_POINTS = 120;
export const MAX_RETOUCH_POINT_SETS = 12;
export const MAX_RETOUCH_POINTS_CHARS = 3000;
/** An outline's key, and a kin's root: a short base-36 hash. */
export const isRetouchKey = (text: string): boolean => isBase36(text, 7);
/** A pulled point: its index, then where it went across and down. */
const isRetouchPoint = (text: string): boolean => {
  const [index, ...spot] = text.split(' ');
  return index !== undefined && isDigits(index, 1, 3) && spot.length === 2 && spot.every((value) => isShortDecimal(value, 5, 3, true));
};
/** A line of a duplicate's words is found by its place among the thing's text: "0", "0.2", "0.2.1". */
export const isSaysKey = (text: string): boolean => {
  const [top, ...below] = text.split('.');
  return top === '0' && below.length <= 23 && below.every((step) => isDigits(step, 1, 3));
};
export const MAX_SAYS_CHARS = 3000;
/** The tags whose outline a person may pull: an svg shape, or a painted thing (`i`). */
const POINTS_TAG_PATTERN = /\/(path|rect|circle|ellipse|line|polyline|polygon|i)$/;

/** The properties under Appearance; the others are text styles. */
export const APPEARANCE_RETOUCH_PROPERTIES = [
  'fill',
  'size',
  'move',
  'turn',
  'tall',
  'radius',
  'hidden',
  'svgfill',
  'svgstroke',
  'points',
  'copy',
  'says',
  'lock',
] as const satisfies readonly RetouchProperty[];
export const TEXT_RETOUCH_PROPERTIES = ['ink', 'weight', 'italic', 'px', 'leading', 'tracking', 'align', 'face'] as const satisfies readonly RetouchProperty[];
/** Where a thing stands and how it is drawn there: what Move, Scale, Rotation, Width or Height and Edit points set. */
export const PLACE_RETOUCH_PROPERTIES = ['move', 'size', 'turn', 'tall', 'points'] as const satisfies readonly RetouchProperty[];
/** The colours that may name palette colours. */
export const PALETTE_RETOUCH_PROPERTIES = ['fill', 'ink', 'svgfill', 'svgstroke'] as const satisfies readonly RetouchProperty[];
/** The text styles that may show on every word of the line. */
export const LINE_RETOUCH_PROPERTIES = ['ink', 'weight', 'italic', 'px', 'tracking', 'face'] as const satisfies readonly RetouchProperty[];
export const RETOUCH_PROPERTIES = [
  'copy',
  'says',
  'fill',
  'ink',
  'size',
  'move',
  'turn',
  'tall',
  'radius',
  'hidden',
  'weight',
  'italic',
  'px',
  'leading',
  'tracking',
  'align',
  'face',
  'svgfill',
  'svgstroke',
  'points',
  'lock',
] as const satisfies readonly RetouchProperty[];

export const isRetouchColor = matching(RETOUCH_COLOR_PATTERN);
const isBit = (value: unknown): value is 0 | 1 => value === 0 || value === 1;
const isTextAlign = (value: unknown): value is TextAlign => TEXT_ALIGNS.some((align) => align === value);
const isWeight = (value: unknown): value is number => numberWithin(100, 900)(value) && value % 100 === 0;
const isLeadingWas = (value: unknown): value is number | 'normal' => value === 'normal' || numberWithin(0.1, 10)(value);
const isFaceWas = matching(/^[A-Za-z0-9 _-]{1,64}$/);
const isFaceSlug = matching(/^(?=.{1,48}$)[a-z0-9]+(?:-[a-z0-9]+)*$/);
const isMark = (value: unknown): value is { was: 0; v: 1 } => isPlainObject(value) && value.was === 0 && value.v === 1;

const isPointList = (text: string): boolean => {
  const points = text.split(';');
  return points.length <= MAX_RETOUCH_POINTS && points.every((point) => isRetouchPoint(point));
};

/** Points pulled by hand: one list, or for a painted thing up to 12 outlines as "hash@list" with "|" between. */
export function isRetouchPoints(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > MAX_RETOUCH_POINTS_CHARS) return false;
  if (isPointList(value)) return true;
  const sets = value.split('|');
  return (
    sets.length <= MAX_RETOUCH_POINT_SETS &&
    sets.every((set) => {
      const halves = set.split('@');
      return halves.length === 2 && isRetouchKey(halves[0]!) && isPointList(halves[1]!);
    })
  );
}

/** A duplicate's words by line key; what `says.v` holds. */
export function readSays(layer: Pick<RetouchLayer, 'says'>): Map<string, string> {
  const lines = layer.says?.v.split('\n') ?? [];
  return new Map(lines.map((line): [string, string] => [line.slice(0, line.indexOf(' ')), line.slice(line.indexOf(' ') + 1)]));
}

/** `says.v` for these words, `null` when there are none. */
export function writeSays(says: Iterable<readonly [string, string]>): string | null {
  const text = [...says]
    .map(([key, words]) => `${key} ${words}`)
    .sort()
    .join('\n');
  return text === '' ? null : text;
}

/** Whether the entry names a shape inside an `svg`, the only things `svgfill` and `svgstroke` count on. */
export const isSvgShapeId = (id: string): boolean => SVG_SHAPE_ID_PATTERN.test(id);

/** Whether a thing holds words the player found when the entry was written (a third part of `kin`). */
export const hasWordsHash = (kin: string): boolean => kin.split('/').length === 3;

/**
 * Whether the hashes of a `parts` stand as the stage writes them: in order, so the names (which start with 0) come
 * first and are {@link RETOUCH_PARTS_NAMES} at most, and no hash more than {@link RETOUCH_PARTS_MANY} times.
 */
export function partsLaidOut(parts: readonly string[]): boolean {
  return parts.every(
    (hash, i) => !(i > 0 && hash < parts[i - 1]!) && hash !== parts[i - RETOUCH_PARTS_MANY] && (i < RETOUCH_PARTS_NAMES || hash >= '1'),
  );
}

export const isRetouchParts = (value: unknown): value is string =>
  typeof value === 'string' && RETOUCH_PARTS_PATTERN.test(value) && partsLaidOut(value.split('.'));

function readProperties(item: JsonObject, id: string): RetouchProperties {
  const properties: RetouchProperties = {};
  const color = (key: 'fill' | 'ink' | 'svgfill' | 'svgstroke'): void => {
    const pair = readPair(item[key], isRetouchColor, isRetouchColor);
    if (pair !== undefined) properties[key] = pair;
  };
  color('fill');
  color('ink');
  const size = readPair(item.size, numberWithin(...SIZE_BOUNDS), numberWithin(...SIZE_BOUNDS));
  if (size !== undefined) properties.size = size;
  const radius = readPair(item.radius, numberWithin(...RADIUS_BOUNDS), numberWithin(...RADIUS_BOUNDS));
  if (radius !== undefined) properties.radius = radius;
  if (isMark(item.hidden)) properties.hidden = { was: 0, v: 1 };
  const move = item.move;
  if (isPlainObject(move) && move.was === RETOUCH_MOVE_ORIGIN && typeof move.v === 'string' && isRetouchMove(move.v))
    properties.move = { was: RETOUCH_MOVE_ORIGIN, v: move.v };
  const turn = item.turn;
  if (isPlainObject(turn) && turn.was === 0 && numberWithin(...TURN_BOUNDS)(turn.v)) properties.turn = { was: 0, v: turn.v };
  const tall = item.tall;
  if (isPlainObject(tall) && tall.was === 1 && numberWithin(...TALL_BOUNDS)(tall.v)) properties.tall = { was: 1, v: tall.v };
  if (isMark(item.lock)) properties.lock = { was: 0, v: 1 };
  const weight = readPair(item.weight, numberWithin(...TEXT_STYLE_BOUNDS.weight.was), isWeight);
  if (weight !== undefined) properties.weight = weight;
  const italic = readPair(item.italic, isBit, isBit);
  if (italic !== undefined) properties.italic = italic;
  const px = readPair(item.px, numberWithin(...TEXT_STYLE_BOUNDS.px.was), numberWithin(...TEXT_STYLE_BOUNDS.px.v));
  if (px !== undefined) properties.px = px;
  const leading = readPair(item.leading, isLeadingWas, numberWithin(...TEXT_STYLE_BOUNDS.leading.v));
  if (leading !== undefined) properties.leading = leading;
  const tracking = readPair(item.tracking, numberWithin(...TEXT_STYLE_BOUNDS.tracking.was), numberWithin(...TEXT_STYLE_BOUNDS.tracking.v));
  if (tracking !== undefined) properties.tracking = tracking;
  const align = readPair(item.align, isTextAlign, isTextAlign);
  if (align !== undefined) properties.align = align;
  const face = readPair(item.face, isFaceWas, isFaceSlug);
  if (face !== undefined) properties.face = face;
  if (isSvgShapeId(id)) {
    color('svgfill');
    color('svgstroke');
  }
  const points = item.points;
  if (POINTS_TAG_PATTERN.test(id) && isPlainObject(points) && typeof points.was === 'string' && isRetouchKey(points.was) && isRetouchPoints(points.v))
    properties.points = { was: points.was, v: points.v };
  for (const key of PALETTE_RETOUCH_PROPERTIES) {
    const pair = properties[key];
    const read = item[key];
    if (pair === undefined || !isPlainObject(read)) continue;
    for (const end of ['from', 'to'] as const) {
      const named = read[end];
      if (typeof named === 'string' && isLowerHexColor(named)) pair[end] = named;
    }
  }
  for (const key of LINE_RETOUCH_PROPERTIES) {
    const pair = properties[key];
    const read = item[key];
    if (pair !== undefined && isPlainObject(read) && read.all === 1) pair.all = 1;
  }
  return properties;
}

/** A duplicate's words as the file holds them: an object of line key to words, each line as retyped text keeps it. */
function readSaysObject(value: unknown): string | null {
  if (!isPlainObject(value)) return null;
  let length = 0;
  const lines = Object.entries(value).filter(
    (line): line is [string, string] =>
      isSaysKey(line[0]) &&
      typeof line[1] === 'string' &&
      line[1] !== '' &&
      line[1] === normalizeRetypedText(line[1]) &&
      (length += line[0].length + line[1].length + 2) <= MAX_SAYS_CHARS,
  );
  return writeSays(lines);
}

const hasAny = (properties: RetouchProperties, keys: readonly RetouchProperty[]): boolean => keys.some((key) => properties[key] !== undefined);

/**
 * One entry as the player reads it, or `null` when it names nothing it could find or holds no value it would show.
 * A duplicate (`copy`, an entry of `copies`) also reads the words typed into it.
 */
export function parseRetouchLayer(value: unknown, copy = false): RetouchLayer | null {
  if (!isPlainObject(value)) return null;
  const { id, cls, kin, parts, root, at, label } = value;
  if (typeof id !== 'string' || !RETOUCH_ID_PATTERN.test(id)) return null;
  if (typeof cls !== 'string' || cls.length > MAX_RETOUCH_CLASS_CHARS || !/^[\x20-\x7e]*$/.test(cls)) return null;
  if (typeof kin !== 'string' || !RETOUCH_KIN_PATTERN.test(kin)) return null;
  if (typeof at !== 'number' || !Number.isFinite(at) || at < 0 || at > MAX_FILM_SECONDS) return null;
  const properties = readProperties(value, id);
  if (copy) {
    properties.copy = { was: 0, v: 1 };
    const says = readSaysObject(value.says);
    if (says !== null) properties.says = { was: '', v: says };
  }
  if (!hasAny(properties, RETOUCH_PROPERTIES)) return null;
  // A label is only for a text style: it keeps the words of what was styled, not of what was only moved or hidden.
  const keepsLabel = typeof label === 'string' && label !== '' && label === normalizeLayerLabel(label) && hasAny(properties, TEXT_RETOUCH_PROPERTIES);
  return {
    id,
    cls,
    kin,
    ...(isRetouchParts(parts) ? { parts } : {}),
    ...(typeof root === 'string' && isRetouchKey(root) ? { root } : {}),
    at,
    ...(keepsLabel ? { label } : {}),
    ...properties,
  };
}

/** The entries of `retouched.json` the player keeps: at most 64 in all, duplicates after the rest, each id once. */
export function parseRetouchedRecord(input: unknown): RetouchedRecord {
  const record = readVersionOneRecord(input, 'layers');
  if (record === null) return { layers: [] };
  const own = record.layers as unknown[];
  const copies = Array.isArray(record.copies) ? (record.copies as unknown[]) : [];
  const seen = new Set<string>();
  const layers: RetouchLayer[] = [];
  for (const [index, item] of [...own, ...copies].slice(0, MAX_RETOUCHED_LAYERS).entries()) {
    const layer = parseRetouchLayer(item, index >= own.length);
    if (layer === null || seen.has(layer.id)) continue;
    seen.add(layer.id);
    layers.push(layer);
  }
  return { layers };
}

export type RetouchChange = { [K in RetouchProperty]: { property: K; value: RetouchProperties[K] | null } }[RetouchProperty];

/**
 * Where a layer is found: what a change by hand needs besides the value. `twin`: the change is to a duplicate, which
 * takes a look only once it exists.
 */
export type RetouchTarget = Pick<RetouchLayer, 'id' | 'cls' | 'kin' | 'at'> & { parts?: string; root?: string; label?: string; twin?: boolean };

/**
 * The record with one value set by hand on a thing, or taken back (`value: null`). A hide also takes the target's
 * way of finding the thing (`cls`, `kin`, `parts`, `at`), so one made again on a thing found loosely is found by it.
 */
export function setRetouchProperty(record: RetouchedRecord, target: RetouchTarget, change: RetouchChange): RetouchedRecord {
  const index = record.layers.findIndex((layer) => layer.id === target.id);
  if (target.twin === true && change.property !== 'copy' && change.value !== null && record.layers[index]?.copy === undefined) return record;
  const root = target.root !== undefined && isRetouchKey(target.root) ? { root: target.root } : {};
  const found = { cls: target.cls, kin: target.kin, ...(isRetouchParts(target.parts) ? { parts: target.parts } : {}), ...root, at: target.at };
  const current: RetouchLayer = index >= 0 ? { ...root, ...record.layers[index]! } : { id: target.id, ...found };
  const next: RetouchLayer = { ...current };
  if (index >= 0 && change.property === 'hidden') {
    delete next.parts;
    Object.assign(next, found);
  }
  if (change.value === null) delete next[change.property];
  else Object.assign(next, { [change.property]: change.value });
  if (target.label !== undefined && TEXT_RETOUCH_PROPERTIES.some((key) => key === change.property)) {
    const label = normalizeLayerLabel(target.label);
    if (label === '') delete next.label;
    else next.label = label;
  }
  if (!hasAny(next, TEXT_RETOUCH_PROPERTIES)) delete next.label;
  const keep = hasAny(next, RETOUCH_PROPERTIES);
  const layers = record.layers.slice();
  if (index >= 0) {
    layers.splice(index, 1);
    // A duplicate keeps its place; anything else changed goes last.
    if (keep) layers.splice(current.copy !== undefined && next.copy !== undefined ? index : layers.length, 0, next);
  } else if (keep) {
    if (layers.length >= MAX_RETOUCHED_LAYERS) return record;
    layers.push(next);
  }
  return { layers };
}

/** The record without every value set by hand on the thing `id` names. */
export function clearRetouchLayer(record: RetouchedRecord, id: string): RetouchedRecord {
  return { layers: record.layers.filter((layer) => layer.id !== id) };
}

function layerJson(layer: RetouchLayer): Record<string, unknown> {
  const json: Record<string, unknown> = { id: layer.id, cls: layer.cls, kin: layer.kin };
  if (layer.parts !== undefined) json.parts = layer.parts;
  if (layer.root !== undefined) json.root = layer.root;
  json.at = layer.at;
  if (layer.label !== undefined) json.label = layer.label;
  for (const key of RETOUCH_PROPERTIES) if (key !== 'copy' && key !== 'says' && layer[key] !== undefined) json[key] = layer[key];
  if (layer.says !== undefined) json.says = Object.fromEntries(readSays(layer));
  return json;
}

/** `retouched.json`'s text, or `null` when no look is changed by hand. Duplicates go under `copies`. */
export function serializeRetouchedRecord(record: RetouchedRecord): string | null {
  if (record.layers.length === 0) return null;
  const copies = record.layers.filter((layer) => layer.copy !== undefined).map(layerJson);
  return JSON.stringify({
    v: FILM_SCHEMA_VERSION,
    layers: record.layers.filter((layer) => layer.copy === undefined).map(layerJson),
    ...(copies.length > 0 ? { copies } : {}),
  });
}

/** Whether an entry names palette colours or the element it was drawn from: the page writes those, never the agent. */
export const hasRetouchColorLink = (layer: RetouchLayer): boolean =>
  layer.root !== undefined || PALETTE_RETOUCH_PROPERTIES.some((key) => layer[key]?.from !== undefined || layer[key]?.to !== undefined);

/**
 * Each colour pair as the palette now shows it: a pair naming palette colours takes their colour as `recolored.json`
 * swaps them (`swaps`), keeping any alpha the pair gave.
 */
export function withPaletteLinks(layers: readonly RetouchLayer[], swaps: readonly { was: string; v: string }[], isPalette: (color: string) => boolean): RetouchLayer[] {
  const shown = (named: string | undefined, color: string): string => {
    const swapped = swaps.find((swap) => swap.was === named)?.v ?? (named !== undefined && isPalette(named) ? named : undefined);
    return swapped === undefined ? color : swapped + color.slice(7);
  };
  return layers.map((layer) => {
    const next: RetouchLayer = { ...layer };
    for (const key of PALETTE_RETOUCH_PROPERTIES) {
      const pair = layer[key];
      if (pair !== undefined) next[key] = { ...pair, was: shown(pair.from, pair.was), v: shown(pair.to, pair.v) };
    }
    return next;
  });
}

/**
 * The palette colours a colour change came from and went to, each only when exactly one palette colour (as now
 * swapped) is that colour; a change to pure white or black names none it went to.
 */
export function paletteLink(was: string, color: string, palette: Iterable<string>, swaps: readonly { was: string; v: string }[]): { from?: string; to?: string } {
  const named = (value: string): string | undefined => {
    const found = [...palette].filter((entry) => (swaps.find((swap) => swap.was === entry)?.v ?? entry) === value.slice(0, 7).toLowerCase());
    return found.length === 1 ? found[0] : undefined;
  };
  const from = named(was);
  const lower = color.toLowerCase();
  const plainWhiteOrBlack = lower.startsWith('#ffffff') || lower.startsWith('#000000');
  const to = color !== was && plainWhiteOrBlack ? undefined : named(color);
  return { ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }) };
}

/** The record as the film shows it: its colours that name palette colours follow those colours as the palette swaps them. */
export function retouchedWithPaletteLinks(record: RetouchedRecord | null, swaps: readonly { was: string; v: string }[], written: ReadonlySet<string>): RetouchedRecord | null {
  if (record === null || !record.layers.some((layer) => PALETTE_RETOUCH_PROPERTIES.some((key) => layer[key]?.from !== undefined || layer[key]?.to !== undefined))) return record;
  return { ...record, layers: withPaletteLinks(record.layers, swaps, (color) => written.has(color.toLowerCase())) };
}

/** `retouched.json` as an export carries it: without the words each entry noted for the page. */
export function exportedRetouchedText(record: RetouchedRecord): string | null {
  return serializeRetouchedRecord({ layers: record.layers.map(({ label: _label, ...layer }) => layer) });
}

/**
 * The record with these words for lines of duplicates (`''` gives a line back the words of what it copies). null when
 * a duplicate would hold more than it may; a duplicate not in the record is passed over.
 */
export function withCopySays(record: RetouchedRecord, lines: ReadonlyArray<{ id: string; key: string; text: string }>): RetouchedRecord | null {
  let layers = record.layers;
  for (const { id, key, text } of lines) {
    const at = layers.findIndex((layer) => layer.id === id && layer.copy !== undefined);
    if (at < 0 || !isSaysKey(key)) continue;
    const layer = layers[at]!;
    const says = readSays(layer);
    const words = normalizeRetypedText(text);
    if (words === '') says.delete(key);
    else says.set(key, words);
    const v = writeSays(says);
    if (v !== null && v.length > MAX_SAYS_CHARS) return null;
    const { says: _was, ...rest } = layer;
    layers = layers.map((each, index) => (index === at ? (v === null ? rest : { ...rest, says: { was: '' as const, v } }) : each));
  }
  return layers === record.layers ? record : { ...record, layers };
}
