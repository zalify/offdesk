/**
 * Edits of a raw `tokens.json`, as the editor page makes them.
 *
 * The page edits the file the agent wrote, not the normalized model: keys
 * this page does not understand (`meta`, a family's `note`, a token's
 * extra fields) survive every edit. Each function returns a new object and
 * never mutates its input, so the caller can keep the old one for undo.
 */

import { aliasTarget, cleanName, length, storedTokenList, type ThemedValue } from './tokens.ts';

/** A parsed `tokens.json` (any JSON object). */
export type RawTokens = Record<string, unknown>;

/** Families whose tokens are `{name, value, usage}` lists. */
export type ListFamily = string;

/** A token entry as stored. */
export interface RawEntry {
  name: string;
  value?: unknown;
  usage?: string;
  [key: string]: unknown;
}

/** Parses `tokens.json`; an empty or missing file is an empty object. */
export function parseTokensFile(text: string | undefined): { raw: RawTokens; error: string | null } {
  if (text === undefined || !text.trim()) return { raw: {}, error: null };
  try {
    const value = JSON.parse(text) as unknown;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { raw: {}, error: 'tokens.json is not a JSON object.' };
    return { raw: value as RawTokens, error: null };
  } catch (error) {
    return { raw: {}, error: `tokens.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/** Writes `tokens.json` the way agents are asked to: two-space indent, trailing newline. */
export function serializeTokens(raw: RawTokens): string {
  return `${JSON.stringify(raw, null, 2)}\n`;
}

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** The token list of a family (empty when absent or malformed). */
export function familyEntries(raw: RawTokens, family: ListFamily): RawEntry[] {
  const node = raw[family];
  return (storedTokenList(family, node) ?? []).filter((entry): entry is RawEntry => isObject(entry) && typeof entry.name === 'string');
}

/** Replaces a family's token list, keeping the family's other keys. */
function withEntries(raw: RawTokens, family: ListFamily, update: (entries: unknown[]) => unknown[]): RawTokens {
  const node = isObject(raw[family]) ? (raw[family] as Record<string, unknown>) : {};
  const entries = storedTokenList(family, node) ?? [];
  const next = { ...node, tokens: update(entries) };
  if (family === 'color' && Array.isArray(node.groups)) delete (next as Record<string, unknown>).groups;
  return { ...raw, [family]: next };
}

/** The theme ids of the color family, first theme first. */
export function themeIds(raw: RawTokens): string[] {
  const color = raw.color;
  if (!isObject(color) || !Array.isArray(color.themes)) return [];
  return color.themes.flatMap((theme) => {
    const id = cleanName(isObject(theme) ? theme.id : theme)?.toLowerCase();
    return id ? [id] : [];
  });
}

/** Merges fields into one entry. A field set to `undefined` is removed. */
export function updateEntry(raw: RawTokens, family: ListFamily, name: string, fields: Partial<RawEntry>): RawTokens {
  return withEntries(raw, family, (entries) =>
    entries.map((entry) => {
      if (!isObject(entry) || cleanName(entry.name) !== name) return entry;
      const next: Record<string, unknown> = { ...entry, ...fields };
      for (const [key, value] of Object.entries(fields)) if (value === undefined) delete next[key];
      return next;
    }),
  );
}

/**
 * Sets a color or shadow value. With a theme id, only that theme changes:
 * a single value becomes a per-theme map (the old value stays the first
 * theme's), and a map whose themes all agree collapses back to one value.
 */
export function setThemedValue(raw: RawTokens, family: 'color' | 'shadow', name: string, value: string, theme: string | null): RawTokens {
  const entry = familyEntries(raw, family).find((candidate) => cleanName(candidate.name) === name);
  if (!entry) return raw;
  const themes = themeIds(raw);
  const current = entry.value as ThemedValue | undefined;
  if (!theme || (themes.length < 2 && !isObject(current))) return updateEntry(raw, family, name, { value });
  const map: Record<string, string> =
    typeof current === 'string' ? { [themes[0]!]: current } : isObject(current) ? { ...(current as Record<string, string>) } : {};
  // Match the reader: IDs are case-insensitive and the last spelling wins.
  const ids = new Map(Object.keys(map).map((key) => [key.toLowerCase(), key]));
  const id = theme.toLowerCase();
  map[ids.get(id) ?? id] = value;
  const forTheme = (key: string) => map[ids.get(key) ?? key];
  const values = themes.map((key) => forTheme(key) ?? forTheme(themes[0]!));
  const collapsed = values.length > 0 && values[0] !== undefined && values.every((v) => v === values[0])
    && Object.keys(map).every((key) => themes.includes(key.toLowerCase()));
  return updateEntry(raw, family, name, { value: collapsed ? values[0] : map });
}

/** Restores inheritance for one secondary theme, keeping all other overrides. */
export function clearThemeOverride(raw: RawTokens, family: string, name: string, theme: string): RawTokens {
  const themes = themeIds(raw);
  const value = familyEntries(raw, family).find((entry) => cleanName(entry.name) === name)?.value;
  const id = theme.toLowerCase();
  const first = themes[0];
  if (!first || !isObject(value) || !themes.includes(id) || id === first) return raw;
  const keys = new Map(Object.keys(value).map((key) => [key.toLowerCase(), key]));
  if (!keys.has(id)) return raw;
  const copy = Object.fromEntries(Object.entries(value).filter(([key]) => key.toLowerCase() !== id));
  // If the first theme borrowed the value we are clearing, make the inherited value explicit.
  const base = keys.get(first) ?? first;
  copy[base] ??= themes.map((key) => value[keys.get(key) ?? key]).find((v) => v !== undefined);
  return updateEntry(raw, family, name, { value: Object.keys(copy).length === 1 ? copy[base] : copy });
}

/** Find an insertion point without reordering anything, including unread entries.
 * Percentages form their own scale. The editor previews an em at 16px. */
function scalePosition(rows: unknown[], value: unknown): number {
  const target = length(value);
  if (!target) return rows.length;
  const size = (css: string) => parseFloat(css) * (css.endsWith('em') ? 16 : 1);
  const wanted = size(target);
  let previous: number | undefined;
  let ascending = true;
  let descending = true;
  let above: number | undefined;
  let below: number | undefined;
  let end = rows.length;
  for (const [i, row] of rows.entries()) {
    if (!isObject(row)) continue;
    const css = length(row.value);
    if (!css || css.endsWith('%') !== target.endsWith('%')) continue;
    const current = size(css);
    if (previous !== undefined) {
      if (current > previous) descending = false;
      if (current < previous) ascending = false;
      if (!ascending && !descending) return rows.length;
    }
    if (current > wanted) above ??= i;
    if (current < wanted) below ??= i;
    previous = current;
    end = i + 1;
  }
  return (ascending ? above : below) ?? end;
}

/** Adds a token, preserving the direction of ordered spacing and radius scales. */
export function addEntry(raw: RawTokens, family: ListFamily, entry: RawEntry): RawTokens {
  let next = raw;
  if (family === 'color' && !isObject(raw.color)) next = { ...raw, color: { themes: [{ id: 'light', name: 'Light' }], tokens: [] } };
  return withEntries(next, family, (entries) => {
    const at = family === 'spacing' || family === 'radius' ? scalePosition(entries, entry.value) : entries.length;
    return [...entries.slice(0, at), entry, ...entries.slice(at)];
  });
}

/** Removes a token. */
export function removeEntry(raw: RawTokens, family: ListFamily, name: string): RawTokens {
  return withEntries(raw, family, (entries) => entries.filter((entry) => !isObject(entry) || cleanName(entry.name) !== name));
}

/** Renames a token; color and shadow aliases (`{old}`) follow it. */
export function renameEntry(raw: RawTokens, family: ListFamily, from: string, to: string): RawTokens {
  let next = updateEntry(raw, family, from, { name: to });
  if (family !== 'color' && family !== 'shadow') return next;
  const rewrite = (value: unknown): unknown => {
    if (aliasTarget(value) === from) return `{${to}}`;
    if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, rewrite(v)]));
    return value;
  };
  for (const themed of ['color', 'shadow'] as const) {
    if (!isObject(next[themed])) continue;
    next = withEntries(next, themed, (entries) => entries.map((entry) => (isObject(entry) ? { ...entry, value: rewrite(entry.value) } : entry)));
  }
  return next;
}

/** Moves a token to `index` within its family. */
export function moveEntry(raw: RawTokens, family: ListFamily, name: string, index: number): RawTokens {
  return withEntries(raw, family, (entries) => {
    const from = entries.findIndex((entry) => isObject(entry) && cleanName(entry.name) === name);
    if (from < 0) return entries;
    const list = [...entries];
    const [moved] = list.splice(from, 1);
    list.splice(Math.max(0, Math.min(index, list.length)), 0, moved);
    return list;
  });
}

/* -------------------------------------------------------------------------- */
/* Type styles                                                                 */
/* -------------------------------------------------------------------------- */

/** Merges fields into a type style found by name. A field set to `undefined` is removed. */
export function updateStyle(raw: RawTokens, name: string, fields: Record<string, unknown>): RawTokens {
  const type = raw.type;
  if (!isObject(type) || !Array.isArray(type.groups)) return raw;
  const groups = type.groups.map((group) => {
    if (!isObject(group) || !Array.isArray(group.styles)) return group;
    return {
      ...group,
      styles: group.styles.map((style) => {
        if (!isObject(style) || style.name !== name) return style;
        const next: Record<string, unknown> = { ...style, ...fields };
        for (const [key, value] of Object.entries(fields)) if (value === undefined) delete next[key];
        return next;
      }),
    };
  });
  return { ...raw, type: { ...type, groups } };
}

/** Sets a family note (the text above a family's section). */
export function setFamilyNote(raw: RawTokens, family: ListFamily, note: string): RawTokens {
  const node = isObject(raw[family]) ? (raw[family] as Record<string, unknown>) : { tokens: [] };
  const next: Record<string, unknown> = { ...node, note };
  if (!note.trim()) delete next.note;
  return { ...raw, [family]: next };
}

/**
 * All list families share one namespace of CSS properties. An edit in one
 * family must leave names used by other families alone.
 */
export function tokenNames(raw: RawTokens, family?: ListFamily): Set<string> {
  const keys = new Set(Object.keys(raw));
  keys.delete('type');
  if (family) keys.add(family);
  const entries = [...keys].flatMap((key) => familyEntries(raw, key));
  return new Set(entries.map((entry) => cleanName(entry.name)).filter((name) => name !== null));
}

/** A token name not yet used in `family`, built from `stem`. */
export function freeTokenName(raw: RawTokens, family: ListFamily, stem: string): string {
  const taken = tokenNames(raw, family);
  for (let n = 1; ; n++) {
    const name = n === 1 ? stem : `${stem}-${n}`;
    if (!taken.has(name)) return name;
  }
}
