import { clipVisibleText, isFiniteNumber, isPlainObject, parseJsonRecord, type JsonObject } from './json.ts';
import { isFilmName } from './names.ts';
import { contrastRatio, hexToRgb, normalizeHexColor, readableInk, rgbLuminance, rgbToHex } from './recolor/color.ts';
import type { FontModule } from './fonts/film-fonts.ts';
import type { FontSlot } from './fonts/builtin.ts';

const layouts = ['title', 'statement', 'stat', 'screen', 'points', 'quote', 'end'] as const;
export type CardLayout = (typeof layouts)[number];
type Setting = number | string | boolean;
type Control = (value: unknown) => Setting;
export type CardColors = Record<'bg' | 'ink' | 'muted' | 'a1' | 'a2' | 'a3', string>;
export interface CardPage {
  id: string;
  layout: CardLayout;
  text: Record<string, string>;
  body?: string;
}
export interface CardBook {
  id: string;
  palette: CardColors;
  values: Record<string, Setting>;
  dark: boolean;
  frames: CardPage[];
  text: Record<string, string>;
  logo?: string;
  fonts: Partial<Record<FontSlot, string>>;
  design?: JsonObject;
  missing?: string;
}

interface Theme {
  colors: Record<string, string>;
  settings: Record<string, Control>;
  display: string;
  body: string;
}

const scale =
  (initial: number, min: number, max: number, integral = false): Control =>
  (v) => {
    const n = Math.max(min, Math.min(max, isFiniteNumber(v) ? v : initial));
    return integral ? Math.round(n) : n;
  };
const choice =
  (...options: string[]): Control =>
  (v) =>
    typeof v === 'string' && options.includes(v) ? v : options[0]!;
const toggle =
  (initial: boolean): Control =>
  (v) =>
    typeof v === 'boolean' ? v : initial;

// Named swatches contain paper, text and three accents. Derive the secondary ink from the contrast pair.
const themes: Record<string, Theme> = {
  sketch: {
    display: 'shantell-sans',
    body: 'manrope',
    colors: {
      marker: 'fffdf6 202833 2050bf fbc845 ec603e',
      mint: 'e3f8eb 113128 087753 ffa747 d84526',
      night: '172534 f8f4da 64e6b2 f8c459 f68d87',
    },
    settings: {
      seed: scale(0, 0, 20),
      weight: scale(4.5, 3, 7),
      wobble: scale(40, 0, 100),
      paper: choice('plain', 'dots', 'squared', 'board'),
      fill: choice('hatch', 'none', 'wash', 'scribble'),
      stress: choice('highlight', 'underline', 'circle'),
    },
  },
  editorial: {
    display: 'fraunces-display',
    body: 'instrument',
    colors: {
      cobalt: 'fffaf2 151921 2248aa b54c2c e6cdb3',
      evergreen: 'f4f3ea 163525 156049 b35f20 b3cc97',
      plum: 'f7ede6 311f36 782f58 d77e67 f0cda7',
      night: '121c2b f5eee7 f6b657 8ac4e5 d58361',
    },
    settings: {
      size: scale(100, 84, 112),
      cover: choice('color', 'paper', 'ink'),
      rules: choice('hair', 'bold', 'double'),
      stress: choice('italic', 'underline', 'marker'),
    },
  },
  bold: {
    display: 'inter-display',
    body: 'instrument',
    colors: {
      vermilion: 'fff2d7 151515 d83c20 2161a5 f9b930',
      acid: 'edff73 1c1e18 4520b2 ff6c4e 8fba2c',
      ultramarine: 'e2eeff 121638 163db8 f66132 63c6ac',
      night: '191821 f2f5db f77252 9ca8ff cce851',
    },
    settings: {
      grid: toggle(true),
      size: scale(100, 70, 100),
      side: choice('right', 'left'),
      color: choice('mixed', 'calm', 'loud'),
      shape: choice('arcs', 'quarter', 'circle', 'bars'),
    },
  },
  bubbles: {
    display: 'plus-jakarta-sans',
    body: 'manrope',
    colors: {
      ember: '431124 fff7e6 ff906d f44f61 fcc95d',
      lagoon: '072e3b f6fbfb 46dfdf 37ac9b a2ee72',
      cobalt: '101d51 f5fbff a6c9ff 477dff f577ac',
    },
    settings: {
      seed: scale(1, 1, 6),
      ground: choice('deep', 'light'),
      count: scale(4, 1, 5),
      angle: scale(52, 0, 360),
      fade: scale(50, 0, 100),
      size: scale(100, 60, 125),
    },
  },
  midnight: {
    display: 'space',
    body: 'manrope',
    colors: {
      aurora: '081527 f2fdfd 73efca 2683b1 975dcc',
      ice: '071b2b ebfbff aceafa 4398ff 9dd1ed',
      sodium: '241511 fff6e4 ffb942 f27638 e54c42',
    },
    settings: {
      seed: scale(0, 0, 99),
      grid: choice('dots', 'pixels', 'plus'),
      waves: scale(55, 0, 100),
      glow: scale(70, 20, 100),
      light: scale(135, 0, 360),
    },
  },
  showcase: {
    display: 'inter-display',
    body: 'plus-jakarta-sans',
    colors: {
      lagoon: 'effaf6 0b3439 066e6c 67b9a3 c9eb9b',
      blossom: 'fff4f7 362438 b02b5e f39093 ffdf82',
      meadow: 'f6fbe8 233d25 286823 81bb55 fec369',
      apricot: 'fff0de 43261c c24719 f59855 f6d16f',
    },
    settings: {
      emphasis: choice('chip', 'color', 'line'),
      backdrop: choice('tint', 'plain', 'color', 'dark'),
      corners: scale(34, 0, 48),
      fade: scale(35, 0, 360),
      shadow: scale(55, 0, 100),
    },
  },
};

function blend(a: string, b: string, ratio: number): string {
  const end = hexToRgb(b);
  return rgbToHex(hexToRgb(a).map((value, i) => value + (end[i]! - value) * ratio));
}

const object = (input: unknown): JsonObject => (isPlainObject(input) ? input : {});
const identifier = (key: unknown): key is string =>
  typeof key === 'string' && /^[a-z0-9][a-z0-9_-]{0,31}$/i.test(key) && !(key in Object.prototype);
const color = (v: unknown): string | null =>
  typeof v === 'string' && /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(v) ? normalizeHexColor(v) : null;
const itemName = (v: unknown): string | undefined => (isFilmName(v) && /\.(?:png|jpe?g|webp|svg|gif|html)$/i.test(v) ? v : undefined);
const chips = ['ink', 'bg', 'a1', 'a2', 'a3', 'muted'] as const;

function colors(value: unknown): Partial<CardColors> {
  const partial: Partial<CardColors> = {};
  const table = object(value);
  for (const k of chips) {
    const found = color(table[k]);
    if (found) partial[k] = found;
  }
  return partial;
}

const complete = (v: Partial<CardColors>): v is CardColors => chips.every((key) => v[key]);

function swatch(theme: Theme, name: unknown): CardColors {
  const recipe = typeof name === 'string' && Object.hasOwn(theme.colors, name) ? theme.colors[name]! : Object.values(theme.colors)[0]!;
  const [bg, ink, a1, a2, a3] = recipe.split(' ').map((hex) => '#' + hex);
  return { bg: bg!, ink: ink!, muted: blend(ink!, bg!, 0.4), a1: a1!, a2: a2!, a3: a3! };
}

function swatches(list: unknown[]): string[] {
  const picked = new Set<string>();
  for (const x of list) {
    const c = color(x);
    if (c) picked.add(c);
    if (picked.size === 8) break;
  }
  return [...picked];
}

function chooseColors(theme: Theme, palette: unknown, custom: JsonObject | undefined): CardColors {
  let base = swatch(theme, palette);
  if (Array.isArray(custom?.palettes)) {
    const available = custom.palettes.filter(isPlainObject).filter((p) => complete(colors(p.roles)));
    const chosen = available.find((p) => p.id === palette) ?? available[0];
    if (chosen) base = { ...base, ...colors(chosen.roles) };
  }
  if (!Array.isArray(palette)) return { ...base, ...colors(palette) };
  const all = swatches(palette);
  if (!all.length) return base;
  const bright = (hex: string) => rgbLuminance(hexToRgb(hex));
  const order = [...all].sort((a, b) => bright(a) - bright(b));
  const onDark = bright(base.bg) < 0.22;
  if (onDark) order.reverse();
  const first = order[0]!,
    end = order.at(-1)!;
  if (contrastRatio(first, end) >= 4.5) {
    base.bg = end;
    base.ink = first;
    base.muted = blend(first, end, 0.4);
  }
  const accents = all.filter((t) => t !== base.ink && t !== base.bg);
  return { ...base, a1: accents[0] ?? base.a1, a2: accents[1] ?? base.a2, a3: accents[2] ?? base.a3 };
}

function samePalette(a: unknown, b: unknown): boolean {
  const canonical = (value: unknown) =>
    Array.isArray(value) ? swatches(value).sort() : isPlainObject(value) ? colors(value) : (value ?? null);
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

function settings(custom: JsonObject): Record<string, Control> {
  const out: Record<string, Control> = {};
  for (const [key, spec] of Object.entries(object(custom.controls)).slice(0, 64)) {
    if (!identifier(key) || !isPlainObject(spec)) continue;
    if (spec.editor === 'boolean') out[key] = toggle(spec.default === true);
    else if (spec.editor === 'enum' && Array.isArray(spec.options)) {
      const options = spec.options.map((x) => object(x).value).filter(identifier);
      if (options.length)
        out[key] = choice(typeof spec.default === 'string' && options.includes(spec.default) ? spec.default : options[0]!, ...options);
    } else if (isFiniteNumber(spec.min) && isFiniteNumber(spec.max) && spec.max > spec.min) {
      out[key] = scale(isFiniteNumber(spec.default) ? spec.default : spec.min, spec.min, spec.max, spec.editor === 'int');
    }
  }
  return out;
}

interface CardModule {
  name: string;
  text: string;
}

function designFor(files: readonly CardModule[], id: string): JsonObject | undefined {
  if (!id.startsWith('own-') || id.length > 31) return;
  const slug = id.slice(4);
  if (!slug || slug.startsWith('-') || /[^a-z0-9-]/.test(slug)) return;
  const sheets = files.filter((f) => /^styles-\d+\.json$/.test(f.name));
  for (const module of sheets.sort((a, b) => parseInt(a.name.slice(7)) - parseInt(b.name.slice(7)))) {
    const content = parseJsonRecord(module.text);
    if (content?.v !== 1 || !Array.isArray(content.styles)) continue;
    for (const entry of content.styles) {
      if (!isPlainObject(entry) || entry.id !== id || entry.base !== 1) continue;
      const fonts = object(entry.fonts);
      if (typeof fonts.body !== 'string' || typeof fonts.head !== 'string') continue;
      if (Array.isArray(entry.palettes) && entry.palettes.some((p) => complete(colors(object(p).roles)))) return entry;
    }
  }
}

const isLayout = (value: unknown): value is CardLayout => layouts.some((candidate) => candidate === value);

export function readCardBook(files: readonly CardModule[]): CardBook | null {
  const source = parseJsonRecord(files.find((f) => f.name === 'look.json')?.text);
  if (source?.v !== 1 || !Array.isArray(source.frames)) return null;
  const edits = parseJsonRecord(files.find((f) => f.name === 'tweaks.json')?.text);
  const change: JsonObject = edits?.v === 1 ? edits : {};
  const words = (data: unknown, prefix = '') => {
    const result: Record<string, string> = {};
    for (const [key, val] of Object.entries(object(data))) {
      if (!identifier(key) || typeof val !== 'string') continue;
      const written = clipVisibleText(val, 300).trim();
      if (!written) continue;
      const edit = object(object(change.text)[prefix + key]);
      result[key] = clipVisibleText(edit.was, 300) === written && typeof edit.v === 'string' ? clipVisibleText(edit.v, 300) : written;
      if (Object.keys(result).length >= 48) break;
    }
    return result;
  };
  const text = words(source.text);
  const frames: CardPage[] = [];
  for (const row of source.frames) {
    if (!isPlainObject(row) || !identifier(row.id) || !isLayout(row.layout) || frames.some((f) => f.id === row.id)) continue;
    const { id, layout } = row;
    const page: CardPage = { id, layout, text: words(row.text, id + '.') };
    const body = itemName(row.body);
    if (body && (layout === 'screen' || (layout === 'quote' && !/\.html$/i.test(body)))) page.body = body;
    delete text[id];
    frames.push(page);
    if (frames.length === 24) break;
  }
  const pick = object(change.look);
  const original = identifier(source.look) ? source.look : '';
  const requested =
    pick.was === original && identifier(pick.v) && (Object.hasOwn(themes, pick.v) || pick.v.startsWith('own-')) ? pick.v : original;
  const design = designFor(files, requested);
  const builtin = Object.hasOwn(themes, requested);
  const id = builtin || requested.startsWith('own-') ? requested : 'sketch';
  const theme = themes[id] ?? themes.sketch!;
  const override = object(object(change.palette)[id]);
  const chosen = colors(override.v);
  const palette = complete(chosen) && samePalette(override.was, source.palette) ? chosen : chooseColors(theme, source.palette, design);
  const values: CardBook['values'] = {};
  const changes = object(object(change.values)[id]);
  const authored = original === id ? object(source.values) : {};
  for (const [key, normalize] of Object.entries(design ? settings(design) : theme.settings)) {
    const edit = object(changes[key]);
    const value = authored[key] ?? null;
    values[key] = normalize(edit.was === value && edit.v != null ? edit.v : value);
  }
  if (id === 'bubbles' && values.ground === 'light' && rgbLuminance(hexToRgb(palette.bg)) < 0.22) {
    [palette.bg, palette.ink] = [palette.ink, palette.bg];
    palette.muted = blend(palette.ink, palette.bg, 0.4);
    palette.a1 = blend(palette.a1, palette.ink, 0.52);
  }
  const dark = rgbLuminance(hexToRgb(palette.bg)) < 0.22;
  const names = object(source.logo);
  const logo = itemName(source.logo) ?? itemName(dark ? names.dark : names.light) ?? itemName(names.light) ?? itemName(names.dark);
  const family = (role: string, fallback: string) => {
    const name = object(design?.fonts)[role];
    if (typeof name !== 'string') return fallback;
    const stem = name.replace(/-(?:[1-9]00|italic)$/, '');
    return stem === 'inter' ? 'inter-display' : stem;
  };
  const fonts = {
    display: family('head', theme.display),
    sans: family('body', theme.body),
    mono: family('mono', 'dm-mono'),
    serif: family('alt', 'fraunces'),
  };
  return {
    id,
    dark,
    text,
    palette,
    frames,
    values,
    fonts,
    logo,
    design,
    missing: !design && !builtin && requested ? requested : undefined,
  };
}

export function cardColors(book: CardBook): Record<string, string> {
  const { bg, ink, a1, a2, a3 } = book.palette;
  return {
    ...book.palette,
    line: blend(bg, ink, book.dark ? 0.2 : 0.13),
    surface: blend(bg, '#ffffff', book.dark ? 0.08 : 0.85),
    'on-a1': readableInk(a1),
    'on-a2': readableInk(a2),
    'on-a3': readableInk(a3),
  };
}

// A script can show a snippet of example code or keep a previous cut in a comment.
export function usesCardBook(script: string): boolean {
  if (!script.includes('kit')) return false;
  const code = script.replace(/\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, ' ');
  return /\bkit\s*\.\s*(?:stills|look)\s*\(/.test(code);
}

/** Supply font defaults to the font loader without changing the film's scene list or its files. */
export function cardFontModules(script: string, modules: readonly FontModule[]): readonly FontModule[] {
  if (!usesCardBook(script)) return modules;
  const book = readCardBook(modules);
  if (!book) return modules;
  const scenes = parseJsonRecord(modules.find((m) => m.name === 'scenes.json')?.text);
  const fonts = { ...book.fonts, ...object(scenes?.fonts) };
  return [{ name: 'scenes.json', kind: 'json', text: JSON.stringify({ v: 1, fonts }) }, ...modules.filter((m) => m.name !== 'scenes.json')];
}
