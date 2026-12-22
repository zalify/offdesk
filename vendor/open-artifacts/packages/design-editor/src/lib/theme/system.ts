/**
 * Installed design systems as looks for the Theme tab: each theme of a
 * system's `tokens.json` read for its colors' roles, and the system's text
 * styles read into a type ladder.
 */

import { DS_FOLDER_PATTERN } from '@openartifactsai/design-core';
import { tokenColor } from './css-color.ts';
import { ORIGINAL_LOOK, type Look, type LookStyle, type LookTheme } from './look.ts';
import { readThemeColors, type Swatch } from './system-colors.ts';
import { readTypeStyles, typeLadder } from './system-type.ts';

/** An installed system's tokens file, as the canvas lists it. */
export interface SystemSource {
  namespace: string;
  title: string;
  /** The text of its `tokens.json`. */
  text: string;
}

const MAX_THEMES = 8;
const MAX_COLORS = 600;
const MAX_NOTE = 300;
const MAX_SHIPPED = 64;
/** References (`{other.token}`) followed at most this deep. */
const MAX_HOPS = 16;
const TOKEN_ID = /^[A-Za-z0-9][\w.-]{0,63}$/;

type Data = Record<string, unknown>;
const isRecord = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value);
const field = (value: unknown, key: string): unknown => (typeof value === 'object' && value !== null ? (value as Data)[key] : undefined);

/** A token name without a leading `--` or `.`. */
const bare = (name: string): string => (name.startsWith('--') ? name.slice(2) : name.startsWith('.') ? name.slice(1) : name);
const tokenId = (name: unknown): string | undefined => {
  if (typeof name !== 'string') return undefined;
  const id = bare(name);
  return TOKEN_ID.test(id) ? id : undefined;
};

interface ThemeId {
  id: string;
  name: string;
}

/** The themes a system declares (eight at most), or one `default` theme. */
function themesOf(color: unknown): ThemeId[] {
  const listed = field(color, 'themes');
  const seen = new Set<string>();
  const out: ThemeId[] = [];
  for (const theme of Array.isArray(listed) ? listed : []) {
    const id = field(theme, 'id');
    if (typeof id !== 'string' || !TOKEN_ID.test(id) || seen.has(id)) continue;
    seen.add(id);
    const name = field(theme, 'name');
    out.push({ id, name: typeof name === 'string' ? name : id });
  }
  return out.length > 0 ? out.slice(0, MAX_THEMES) : [{ id: 'default', name: 'Default' }];
}

/**
 * Each token's written value for one theme: a per-theme value takes the
 * first theme in `order` it has, else its first written value.
 */
function writtenValues(tokens: readonly unknown[], order: readonly string[]): Map<string, string> {
  const place = new Map<string, number>();
  order.forEach((id, i) => {
    const key = id.toLowerCase();
    if (!place.has(key)) place.set(key, i);
  });
  const values = new Map<string, string>();
  for (const token of tokens) {
    const id = tokenId(field(token, 'name'));
    if (id === undefined || values.has(id)) continue;
    const value = field(token, 'value');
    let chosen = typeof value === 'string' ? value : undefined;
    if (isRecord(value)) {
      const byTheme = new Map(Object.entries(value).map(([key, each]) => [key.toLowerCase(), each] as const));
      let best = Infinity;
      for (const [key, each] of byTheme) {
        if (typeof each !== 'string') continue;
        const at = place.get(key);
        if (at === undefined) {
          if (best === Infinity && chosen === undefined) chosen = each;
        } else if (at < best) {
          chosen = each;
          best = at;
        }
      }
    }
    values.set(id, chosen === undefined ? '' : chosen.trim());
  }
  return values;
}

/** The theme's colors, references followed, as `#rrggbb[aa]`; six hundred at most. */
function themeSwatches(tokens: readonly unknown[], order: readonly string[]): Swatch[] {
  const written = writtenValues(tokens, order);
  const resolve = (value: string, hops: number): string | undefined => {
    const ref = value.length > 2 && value.startsWith('{') && value.endsWith('}') ? value.slice(1, -1) : undefined;
    if (ref === undefined) return tokenColor(value);
    const target = written.get(tokenId(ref) ?? '');
    return target !== undefined && hops < MAX_HOPS ? resolve(target, hops + 1) : undefined;
  };
  const out: Swatch[] = [];
  for (const [name, value] of written) {
    const color = resolve(value, 0);
    if (color === undefined || out.length >= MAX_COLORS) continue;
    out.push({ name, value: color });
  }
  return out;
}

/** Usage notes by token name, cut to three hundred characters. */
function usageNotes(tokens: readonly unknown[]): Map<string, string> {
  const notes = new Map<string, string>();
  for (const token of tokens) {
    const name = field(token, 'name');
    const usage = field(token, 'usage');
    if (typeof name === 'string' && typeof usage === 'string') notes.set(bare(name), usage.slice(0, MAX_NOTE));
  }
  return notes;
}

/** A design system's tokens, read as a look. */
export function readSystemLook(data: unknown, key: string, title: string): LookStyle {
  const color = field(data, 'color');
  const listed = field(color, 'tokens');
  const tokens = Array.isArray(listed) ? listed : [];
  const themes = themesOf(color);
  const notes = usageNotes(tokens);
  const read: LookTheme[] = [];
  for (const theme of themes) {
    const order = [theme.id, ...themes.filter((other) => other !== theme).map((other) => other.id)];
    const swatches = themeSwatches(tokens, order);
    if (swatches.length > 0) read.push(readThemeColors(theme.id, theme.name, swatches, notes));
  }
  return { key, title, themes: read, ...typeLadder(readTypeStyles(data), 'screen') };
}

/** A title without a trailing ` – Design System`. */
export function lookTitle(title: string): string {
  const tail = 'design system';
  if (title.slice(-tail.length).toLowerCase() !== tail) return title;
  const head = title.slice(0, -tail.length);
  const dash = /\s+[-–—]\s+$/.exec(head);
  return dash === null ? title : head.slice(0, dash.index);
}

/** Font families a system ships files for. */
function shippedFamilies(data: unknown): string[] {
  const fonts = field(field(data, 'type'), 'fonts');
  const families = (Array.isArray(fonts) ? fonts.slice(0, MAX_SHIPPED) : []).map((font) => field(font, 'family')).filter((family): family is string => typeof family === 'string');
  return [...new Set(families)];
}

/** The looks of a canvas's installed systems: those with at least one theme, once per namespace. */
export function readSystemLooks(sources: readonly SystemSource[]): Look[] {
  const looks: Look[] = [];
  for (const { namespace, title: rawTitle, text } of sources) {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      continue;
    }
    const title = lookTitle(rawTitle);
    const style = readSystemLook(data, namespace, title);
    if (style.themes.length === 0) continue;
    if (!DS_FOLDER_PATTERN.test(namespace) || namespace === ORIGINAL_LOOK || looks.some((look) => look.key === namespace)) continue;
    looks.push({ key: namespace, title, style, shipped: shippedFamilies(data) });
  }
  return looks;
}
