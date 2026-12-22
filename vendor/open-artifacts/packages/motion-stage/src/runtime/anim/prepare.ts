/**
 * An animation file of the person's (a vector animation in JSON, with `layers`) made safe and small enough for the
 * stage's player: the file is copied value by value within fixed budgets, the kinds of layer the player cannot draw
 * become empty layers that keep their place in the hierarchy, and everything dropped is named so the agent can say so.
 */

export const ANIMATION_BUDGET = {
  bytes: 8 * 1024 * 1024,
  values: 3_000_000,
  depth: 64,
  layers: 4000,
  cost: 1_000_000,
  mattes: 64,
  masks: 256,
  /** How deep compositions may hold one another. */
  nesting: 16,
} as const;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type AnimationData = { [key: string]: Json };

export interface AnimationFile {
  data: AnimationData;
  width: number;
  height: number;
  fps: number;
  frames: number;
  /** Layers that a track matte reads: each needs an offscreen buffer the size of the canvas. */
  mattes: number;
  /** What the file holds that is not drawn, in words. */
  leftOut: string[];
}

export class RefusedAnimation extends Error {}

const refuse = (why: string): never => {
  throw new RefusedAnimation(why);
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const has = (record: Record<string, unknown>, key: string): boolean => Object.prototype.hasOwnProperty.call(record, key);

/** The top-level keys the player needs; anything else in the file is never read. */
const TOP_LEVEL = ['v', 'fr', 'ip', 'op', 'w', 'h', 'layers', 'assets', 'chars', 'fonts'] as const;

/** Layer kinds the player draws: a composition, a solid, an empty (null) layer and shapes. Text needs its letters as shapes. */
const DRAWN_KINDS = new Set([0, 1, 3, 4]);
const TEXT_KIND = 5;
const UNDRAWN_KINDS: Readonly<Record<number, string>> = {
  2: 'pictures',
  5: 'text whose letters are not in the file as shapes',
  6: 'sound',
  13: 'a 3D camera',
};
/** Kept on a layer the player cannot draw, so what hangs from it still moves. */
const PLACE_KEYS = ['ind', 'parent', 'ks', 'ip', 'op', 'st', 'sr', 'ao', 'td'] as const;
/** SVG class and id names: meaningless on a canvas, kept only as flags. */
const NAME_KEYS = new Set(['cl', 'ln', 'tg']);

interface Reading {
  values: number;
  leftOut: Set<string>;
}

function copyValue(value: unknown, depth: number, reading: Reading): Json {
  if (++reading.values > ANIMATION_BUDGET.values) refuse('it holds too many values');
  if (depth > ANIMATION_BUDGET.depth) refuse('it is nested too deep');
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') return value.slice(0, 2000);
  if (typeof value === 'boolean' || value === null) return value;
  if (Array.isArray(value)) return value.map((item) => copyValue(item, depth + 1, reading));
  if (!isRecord(value)) return null;
  const out: { [key: string]: Json } = {};
  for (const key of Object.keys(value)) {
    const item = value[key];
    if (key.startsWith('__') || key === 'constructor' || key === 'prototype') continue;
    if (NAME_KEYS.has(key) && typeof item !== 'boolean') continue;
    if (key === 'x' && typeof item === 'string') {
      reading.leftOut.add('expressions');
      continue;
    }
    out[key] = copyValue(item, depth + 1, reading);
  }
  return out;
}

/** The largest number an animatable property reaches, at any of its keys. */
function peak(property: unknown): number {
  let most = 0;
  const visit = (value: unknown): void => {
    if (typeof value === 'number') most = Math.max(most, Math.abs(value));
    else if (Array.isArray(value)) value.forEach(visit);
  };
  const keyed = isRecord(property) ? property['k'] : property;
  for (const key of Array.isArray(keyed) ? keyed : [keyed]) {
    if (isRecord(key)) {
      visit(key['s']);
      visit(key['e']);
    } else visit(key);
  }
  return Math.ceil(most);
}

/** How many corners a path has at its busiest key. */
function corners(path: unknown): number {
  const keyed = isRecord(path) ? path['k'] : null;
  const count = (shape: unknown): number => (isRecord(shape) && Array.isArray(shape['v']) ? shape['v'].length : 0);
  if (!Array.isArray(keyed)) return count(keyed);
  return keyed.reduce<number>((most, key) => (isRecord(key) && Array.isArray(key['s']) ? Math.max(most, count(key['s'][0])) : most), 0);
}

/** A rough count of the points a list of shape items draws each frame, repeaters and zig-zags multiplying it. */
function shapeCost(items: unknown): number {
  let sum = 0;
  let times = 1;
  for (const item of Array.isArray(items) ? items : []) {
    if (!isRecord(item)) refuse('a shape is not an object');
    const shape = item as Record<string, unknown>;
    switch (shape['ty']) {
      case 'gr':
        sum += 1 + shapeCost(shape['it']);
        break;
      case 'sh':
        sum += 1 + corners(shape['ks']);
        break;
      case 'sr':
        sum += 1 + 2 * peak(shape['pt']);
        break;
      case 'rp':
        times *= Math.max(1, peak(shape['c']));
        sum += 1;
        break;
      case 'zz':
        times *= 1 + peak(shape['r']);
        break;
      default:
        sum += 8;
    }
  }
  return (sum + 1) * times;
}

function textLength(layer: Record<string, unknown>): number {
  const keys = isRecord(layer['t']) && isRecord(layer['t']['d']) ? layer['t']['d']['k'] : null;
  if (!Array.isArray(keys)) return 0;
  return keys.reduce<number>((total, key) => {
    const said = isRecord(key) && isRecord(key['s']) ? key['s']['t'] : null;
    return total + (typeof said === 'string' ? said.length : 0);
  }, 0);
}

/** Layers the player can't draw become empty layers in the same place; what each layer loses is noted. */
function keepDrawable(layers: unknown, withLetters: boolean, reading: Reading): void {
  if (!Array.isArray(layers)) return refuse('it has no layers');
  const parentOf = new Map<string, string>();
  layers.forEach((given: unknown, index) => {
    if (!isRecord(given) || !isRecord(given['ks'])) refuse('a layer is not a layer');
    let layer = given as Record<string, unknown>;
    const kind = Number(layer['ty']);
    if (!DRAWN_KINDS.has(kind) && !(kind === TEXT_KIND && withLetters)) {
      reading.leftOut.add(UNDRAWN_KINDS[kind] ?? 'layers of other kinds');
      const empty: Record<string, unknown> = { ty: 3 };
      for (const key of PLACE_KEYS) if (has(layer, key)) empty[key] = layer[key];
      layers[index] = layer = empty;
    }
    if (Array.isArray(layer['ef']) && layer['ef'].some((effect) => isRecord(effect) && effect['ty'] !== 5 && effect['en'] !== 0)) reading.leftOut.add('effects');
    if (Array.isArray(layer['sy']) && layer['sy'].length > 0) reading.leftOut.add('layer styles');
    if (layer['ddd'] === 1) reading.leftOut.add('3D');
    for (const key of ['ef', 'sy', 'xt', 'completed', 'layers']) delete layer[key];
    layer['ddd'] = 0;
    if (layer['parent'] !== undefined && layer['parent'] !== null) parentOf.set(String(layer['ind']), String(layer['parent']));
  });
  for (const start of parentOf.keys()) {
    let steps = 0;
    for (let at = parentOf.get(start); at !== undefined; at = parentOf.get(at)) if (++steps > ANIMATION_BUDGET.depth) refuse('its layers follow each other in a circle');
  }
}

function numberIn(data: AnimationData, key: string, lowest: number, highest: number): number {
  const value = data[key];
  if (typeof value !== 'number' || !(value >= lowest && value <= highest)) refuse(`its "${key}" is missing or out of range`);
  return value as number;
}

/** The file read, checked and trimmed to what the player draws; throws {@link RefusedAnimation} when it can't play at all. */
export function readAnimationFile(text: string): AnimationFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    refuse('it is not JSON');
  }
  if (!isRecord(raw) || !Array.isArray(raw['layers'])) refuse('it is not an animation file (no layers)');
  const given = raw as Record<string, unknown>;
  const reading: Reading = { values: 0, leftOut: new Set() };
  const data: AnimationData = {};
  for (const key of TOP_LEVEL) if (has(given, key)) data[key] = copyValue(given[key], 0, reading);

  const width = numberIn(data, 'w', 1, 16384);
  const height = numberIn(data, 'h', 1, 16384);
  const fps = numberIn(data, 'fr', 0.1, 240);
  const first = numberIn(data, 'ip', -1e6, 1e6);
  const last = numberIn(data, 'op', first + 1, 1e6);
  if (typeof data['v'] !== 'string') data['v'] = '5.7.0';

  const fonts = data['fonts'];
  const withLetters = Array.isArray(data['chars']) && data['chars'].length > 0 && isRecord(fonts) && Array.isArray(fonts['list']);
  if (withLetters && isRecord(fonts) && Array.isArray(fonts['list']))
    data['fonts'] = {
      list: fonts['list'].filter((font): font is { [key: string]: Json } => isRecord(font)).map((font) => ({
        fName: String(font['fName']),
        fFamily: String(font['fFamily']),
        fStyle: String(font['fStyle']),
        ascent: Number(font['ascent']) || 0,
      })),
    };
  else {
    delete data['chars'];
    delete data['fonts'];
  }

  const compositions = new Map<string, AnimationData>();
  const assets = Array.isArray(data['assets']) ? data['assets'] : [];
  data['assets'] = [];
  for (const asset of assets) {
    if (!isRecord(asset) || !Array.isArray(asset['layers'])) continue;
    const id = String(asset['id']);
    if (compositions.has(id)) continue;
    const composition: AnimationData = { id: asset['id'] ?? null, layers: asset['layers'] };
    compositions.set(id, composition);
    data['assets'].push(composition);
  }
  keepDrawable(data['layers'], withLetters, reading);
  for (const composition of compositions.values()) keepDrawable(composition['layers'], withLetters, reading);

  let letterCost = 0;
  if (withLetters && Array.isArray(data['chars']))
    for (const letter of data['chars']) {
      if (!isRecord(letter)) refuse('a letter is not a letter');
      const glyph = letter as { [key: string]: Json };
      if (glyph['t'] === 1) {
        reading.leftOut.add('letters made of layers');
        glyph['t'] = 0;
        glyph['data'] = {};
      } else if (isRecord(glyph['data'])) letterCost = Math.max(letterCost, shapeCost(glyph['data']['shapes']));
    }

  const budget = { layers: 0, cost: 0, mattes: 0, masks: 0 };
  const costOf = new Map<Record<string, unknown>, number>();
  const tally = (layers: Json, depth: number): void => {
    if (depth > ANIMATION_BUDGET.nesting) refuse('its compositions hold each other too deep, or in a circle');
    for (const item of Array.isArray(layers) ? layers : []) {
      const layer = item as Record<string, unknown>;
      let cost = costOf.get(layer);
      if (cost === undefined) {
        cost = layer['ty'] === 4 ? shapeCost(layer['shapes']) : 1 + (layer['ty'] === TEXT_KIND ? textLength(layer) * letterCost : 0);
        costOf.set(layer, cost);
      }
      if (++budget.layers > ANIMATION_BUDGET.layers) refuse('it has too many layers');
      if (!((budget.cost += cost) <= ANIMATION_BUDGET.cost)) refuse('it has too many points to draw');
      if (layer['tt'] && ++budget.mattes > ANIMATION_BUDGET.mattes) refuse('it has too many mattes');
      const masks = layer['masksProperties'];
      if (Array.isArray(masks) && (budget.masks += masks.length) > ANIMATION_BUDGET.masks) refuse('it has too many masks');
      if (layer['ty'] !== 0) continue;
      const held = compositions.get(String(layer['refId']));
      if (!held) return refuse('a composition is missing');
      tally(held['layers'] ?? null, depth + 1);
    }
  };
  tally(data['layers'] ?? null, 0);

  return { data, width, height, fps, frames: Math.floor(last - first), mattes: budget.mattes, leftOut: [...reading.leftOut] };
}
