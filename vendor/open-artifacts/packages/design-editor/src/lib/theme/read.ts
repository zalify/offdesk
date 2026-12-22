/**
 * Reading an artboard's colors and type as slots: which role each color plays
 * (background, text, accent, …) and each piece of text (h1, body, …), named
 * the way a look names them, so a look can be applied slot by slot.
 */

import { alphaOf, chroma, contrast, hasAlpha, hueBand, hueCount, isChromatic, isDark, isPale, labDistance, lightness, mix, oklab, sameFamily, solid } from './color.ts';
import type { ColorUse, FontFamily, TypeLook, TypeUse } from './analyze.ts';
import {
  COLOR_ROLES,
  INVERSE_FAMILY,
  isAlt,
  isHeadingRole,
  pickTheme,
  primaryAccents,
  PROP_ROLES,
  slotRole,
  statusSlot,
  textSlotRole,
  TYPE_ROLES,
  withRole,
  OWN_SLOT,
  type ColorRole,
  type LookRecord,
  type LookStyle,
  type LookTheme,
  type TextValue,
  type TypeRole,
} from './look.ts';

export interface ReadingColor {
  id: string;
  role: ColorRole;
  value: string;
  count: number;
  token?: string;
  /** Sits between two other slots. */
  mix?: { a: string; b: string; t: number };
}

export interface GroupedUse extends ColorUse {
  key: string;
  slot: string;
  count: number;
  /** Its color is not the one its remembered slot has. */
  stray?: boolean;
}

export interface TextSlot extends TypeLook {
  id: string;
  role: TypeRole;
  count: number;
}

export interface RoledTypeUse extends TypeUse {
  role?: TypeRole;
}

export interface ReadStyle {
  dark: boolean;
  colors: ReadingColor[];
  uses: GroupedUse[];
  strays: number;
  text: TextSlot[];
  textAssign: Record<string, string>;
  textStrays: string[];
  textOwn: Record<string, string[]>;
  families: { heading?: FontFamily; body?: FontFamily };
  memory?: LookRecord[];
  over?: boolean;
}

/** An artboard with more colors than this is not read. */
export const MAX_COLORS = 512;

export function useKey(use: ColorUse): string {
  return `${use.mark !== undefined ? use.mark + '!' : ''}${use.keep ? '=' : ''}${use.prop}${use.small ? '-s' : ''}:${solid(use.value)}${use.on !== undefined ? '@' + use.on : ''}`;
}

export const familyKey = (family: FontFamily | undefined): string => (family === undefined ? 'inherit' : family.name.toLowerCase() || family.generic);

export function lookKey(look: TypeLook | TextValue): string {
  return [familyKey(look.family), look.fontSize, look.fontWeight, look.italic ? 'i' : '', look.lineHeight, look.letterSpacing, look.textTransform ?? ''].join('|');
}

const textUseKey = (use: TypeUse): string => (use.mark !== undefined ? use.mark + '!' : '') + lookKey(use);

function group(uses: readonly ColorUse[]): GroupedUse[] {
  const byKey = new Map<string, GroupedUse>();
  for (const use of uses) {
    const key = useKey(use);
    const was = byKey.get(key);
    if (was) was.count += 1;
    else byKey.set(key, { ...use, key, slot: '', count: 1 });
  }
  return [...byKey.values()];
}

const groundUnder = (use: ColorUse, page: string): string => use.on ?? page;

/** The ground most of the artboard sits on. */
function dominantGround(groups: readonly GroupedUse[]): string {
  const weights = new Map<string, number>();
  for (const g of groups) if (g.prop === 'ground') weights.set(solid(g.value), 0);
  if (!weights.size) return '#ffffff';
  for (const g of groups) {
    const under = g.prop === 'ground' ? solid(g.value) : g.on;
    if (under !== undefined && weights.has(under)) weights.set(under, weights.get(under)! + g.count);
  }
  return [...weights.entries()]
    .map(([hex, weight]) => [hex, isChromatic(hex) ? weight * 0.5 : weight] as const)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1))[0]![0];
}

/* ------------------------------- color roles ------------------------------ */

const TEXTISH_CONTEXT = new Set<ColorRole>(['accent', 'inverse', 'status', 'other']);

/** The slot each group plays, without memory: by the look's tokens, then by how the color is used. */
function assignRoles(groups: GroupedUse[], page: string, look: LookStyle | undefined): void {
  const dark = isDark(page);
  const theme = look ? pickTheme(look, dark) : undefined;
  const other = look?.themes.find((each) => each.dark !== dark);
  const statusColors = [...(theme?.colors ?? []), ...(other?.colors ?? [])].filter((color) => color.role === 'status');
  const statusName = (use: GroupedUse, role: ColorRole): string => {
    if (role !== 'status') return role;
    const color = statusColors.find((each) => solid(each.value) === solid(use.value));
    return (color && statusSlot(color)) ?? 'other';
  };

  const tokenRole = (use: GroupedUse, context?: ColorRole): ColorRole | undefined => {
    const hex = solid(use.value);
    const fits = PROP_ROLES[use.prop];
    const found = (theme?.colors ?? []).filter(
      (color) => solid(color.value) === hex && fits.includes(color.role) && !(color.role === 'other' && hasAlpha(use.value) && alphaOf(color.value) !== alphaOf(use.value)),
    );
    if (!found.length) {
      const under = use.prop === 'ground' ? hex : groundUnder(use, page);
      if (isDark(under) === dark || !other) return undefined;
      const flipped = other.colors.find((color) => solid(color.value) === hex);
      if (!flipped) return undefined;
      if (use.prop === 'fill' || use.prop === 'ground') return 'inverse';
      if (flipped.role === 'accent') return 'inverse-accent';
      if (flipped.role === 'text' || flipped.role === 'on-accent') return 'on-inverse';
      if (flipped.role === 'status') return 'status';
      if (flipped.role === 'other' && isChromatic(hex)) return 'other';
      return 'on-inverse-muted';
    }
    const order: readonly ColorRole[] =
      use.prop === 'text' && context === 'accent'
        ? ['on-accent', ...fits]
        : use.prop === 'text' && context === 'inverse'
          ? ['on-inverse', 'on-inverse-muted', 'inverse-accent', ...fits]
          : hex === page
            ? ['background', ...fits]
            : fits;
    const best = [...found].sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role) || a.rank - b.rank)[0]!.role;
    if (use.prop === 'text') {
      if (context === 'inverse' && (best === 'background' || best === 'surface' || best === 'on-accent')) return 'on-inverse';
      if (best === 'background' || best === 'surface') return 'on-accent';
      if (context === 'accent' && !isChromatic(hex) && (best === 'text' || (best === 'other' && !hasAlpha(use.value)))) return 'on-accent';
    }
    if (use.prop === 'fill' && (best === 'text' || best === 'muted')) return 'inverse';
    return best;
  };

  // The accent's hue family: the most used vivid color, a primary accent of the look first.
  const tally = new Map<string, number>();
  for (const g of groups) {
    const hex = solid(g.value);
    if (g.keep || !isChromatic(hex) || isPale(hex)) continue;
    tally.set(hex, (tally.get(hex) ?? 0) + g.count * (g.prop === 'fill' || g.prop === 'ground' ? 3 : 1));
  }
  const vivid = [...tally.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([hex]) => hex);
  const primaries = new Set(primaryAccents(theme).map((color) => solid(color.value)));
  const lead = vivid.find((hex) => primaries.has(hex)) ?? vivid[0];
  const strays = vivid.filter((hex) => !sameFamily(hex, lead) && hueBand(hex) < 0);
  const few = hueCount(strays) <= 1 || hueCount(vivid.filter((hex) => !sameFamily(hex, lead))) <= 2;
  const inFamily = (hex: string): boolean => sameFamily(hex, lead) || (few && strays.some((each) => each === hex || sameFamily(hex, each)));

  const fillRole = (use: GroupedUse): ColorRole => {
    const hex = solid(use.value);
    if (hex === page) return 'background';
    if (isChromatic(hex)) return inFamily(hex) ? (contrast(hex, page) < 1.3 && chroma(hex) < 0.09 ? 'accent-soft' : 'accent') : 'other';
    if (isDark(hex) !== dark && contrast(hex, page) >= 4.5) return 'inverse';
    if (use.prop === 'ground' || contrast(hex, groundUnder(use, page)) < 1.25) return 'surface';
    return 'border';
  };

  const groundRole = new Map<string, ColorRole>();
  const fills = groups.filter((g) => g.prop === 'ground' || g.prop === 'fill').sort((a, b) => (a.prop === 'ground' ? 0 : 1) - (b.prop === 'ground' ? 0 : 1));
  for (const use of fills) {
    const role = tokenRole(use) ?? (use.keep ? 'other' : fillRole(use));
    use.slot = statusName(use, role);
    const hex = solid(use.value);
    if (!groundRole.has(hex) || use.prop === 'ground') groundRole.set(hex, role);
  }
  const contextOf = (use: GroupedUse): ColorRole => groundRole.get(groundUnder(use, page)) ?? 'background';

  const plain = groups.filter((g) => g.prop === 'text' && !isChromatic(solid(g.value)));
  const mainText = (pick: (context: ColorRole) => boolean): GroupedUse | undefined => {
    const list = plain.filter((g) => pick(contextOf(g))).sort((a, b) => b.count - a.count);
    return list.find((g) => contrast(solid(g.value), groundUnder(g, page)) >= 7) ?? list[0];
  };
  const pageText = mainText((context) => !TEXTISH_CONTEXT.has(context));
  const inverseText = mainText((context) => context === 'inverse');
  const closeTo = (use: GroupedUse, ref: GroupedUse | undefined): boolean => {
    if (!ref) return true;
    const under = groundUnder(use, page);
    return contrast(solid(use.value), under) >= 0.8 * contrast(solid(ref.value), under);
  };
  const inkRole = (use: GroupedUse, context: ColorRole): ColorRole => {
    const hex = solid(use.value);
    const c = contrast(hex, groundUnder(use, page));
    if (use.prop === 'text' && c < 1.5) return 'other';
    if (context === 'accent') return 'on-accent';
    if (context === 'status' || context === 'other') return 'other';
    if (isChromatic(hex) && !isPale(hex)) return inFamily(hex) ? (context === 'inverse' ? 'inverse-accent' : 'accent') : 'other';
    if (context === 'inverse') return closeTo(use, inverseText) ? 'on-inverse' : 'on-inverse-muted';
    if (use.prop === 'line') return c >= 7 ? 'text' : 'border';
    return closeTo(use, pageText) ? 'text' : 'muted';
  };
  for (const use of groups) {
    if (use.prop === 'ground' || use.prop === 'fill') continue;
    const context = contextOf(use);
    use.slot = statusName(use, tokenRole(use, context) ?? (use.keep ? 'other' : inkRole(use, context)));
  }

  // Name the slots: the most used of a role is the role, the next role-2, …
  const buckets = new Map<string, { role: string; hex: string; value: string; weight: number; key: string; uses: GroupedUse[] }>();
  for (const use of groups) {
    const hex = solid(use.value);
    const key = `${use.slot} ${hex}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { role: use.slot, hex, value: use.value, weight: 0, key, uses: [] };
      buckets.set(key, bucket);
    }
    bucket.weight += use.count * (use.slot === 'accent' && (use.prop === 'fill' || use.prop === 'ground') ? 3 : 1);
    bucket.uses.push(use);
  }
  const ordered = [...buckets.values()].sort(
    (a, b) => (primaries.has(b.hex) ? 1 : 0) - (primaries.has(a.hex) ? 1 : 0) || b.weight - a.weight || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  );
  const seen = new Map<string, number>();
  for (const bucket of ordered) {
    const n = (seen.get(bucket.role) ?? 0) + 1;
    seen.set(bucket.role, n);
    const id = n === 1 ? bucket.role : `${bucket.role}-${n}`;
    for (const use of bucket.uses) use.slot = id;
  }
}

/* ---------------------------------- mixes --------------------------------- */

const MIX_ANCHORS = new Set(['background', 'surface', 'text', 'accent', 'inverse', 'on-accent', 'on-inverse', 'page-inverse', 'page-on-inverse']);

const rgb255 = (hex: string): number[] => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));

/** Marks colors that sit between two anchor colors (a muted text between the ground and the text, say). */
function findMixes(colors: ReadingColor[]): void {
  const accents = colors.filter((c) => c.role === 'accent' && !isAlt(c.id)).slice(0, 16);
  const anchors = colors.filter((c) => MIX_ANCHORS.has(c.id) || accents.includes(c));
  const inverseOf = (c: ReadingColor): boolean => INVERSE_FAMILY.has(c.role);
  const pageOf = (c: ReadingColor): boolean => c.id.startsWith('page-');
  for (const c of colors) {
    if ((anchors.includes(c) && c.id !== 'surface') || ['inverse', 'accent', 'inverse-accent', 'other', 'status'].includes(c.role) || isAlt(c.id)) continue;
    const soft = c.role === 'accent-soft';
    const hex = solid(c.value);
    let best: { a: string; b: string; t: number; d: number } | undefined;
    for (const a of anchors)
      for (const b of anchors) {
        if (a === b || a === c || b === c) continue;
        const [ha, hb] = [solid(a.value), solid(b.value)];
        if (labDistance(ha, hb) < 20) continue;
        if ([a, b].some((x) => x.role !== 'accent' && (inverseOf(x) !== inverseOf(c) || pageOf(x) !== pageOf(c)))) continue;
        const hasAccent = a.role === 'accent' || b.role === 'accent';
        if (soft ? !hasAccent : hasAccent && !isChromatic(hex) && c.role !== 'on-accent') continue;
        const [pa, pb, pc] = [rgb255(ha), rgb255(hb), rgb255(hex)];
        const ab = pb.map((v, i) => v - pa[i]!);
        const len = ab.reduce((sum, v) => sum + v * v, 0);
        if (!len) continue;
        const t = ab.reduce((sum, v, i) => sum + v * (pc[i]! - pa[i]!), 0) / len;
        if (!(t > 0.04 && t < 0.96)) continue;
        const d = labDistance(hex, mix(ha, hb, t));
        if (d < (soft ? 7 : 2.5) && (!best || d < best.d)) best = { a: a.id, b: b.id, t, d };
      }
    if (best) c.mix = { a: best.a, b: best.b, t: Math.round(best.t * 1000) / 1000 };
  }
}

/* ------------------------------- color slots ------------------------------ */

export function colorSlotFor(record: LookRecord, prop: ColorUse['prop'], hex: string): string | undefined {
  const fits = PROP_ROLES[prop];
  return Object.keys(record.colors)
    .filter((slot) => solid(record.colors[slot]!) === hex && fits.includes(slotRole(slot)) && !slot.startsWith('page-'))
    .sort((a, b) => fits.indexOf(slotRole(a)) - fits.indexOf(slotRole(b)) || (a < b ? -1 : a > b ? 1 : 0))[0];
}

function readColorSlots(groups: GroupedUse[], look: LookStyle | undefined, memory: LookRecord[] | undefined): { dark: boolean; colors: ReadingColor[]; strays: number } {
  const page = dominantGround(groups);
  const dark = isDark(page);
  let strays = 0;
  const slots = new Map<string, string>();
  const [latest, older] = memory ?? [];
  if (latest) {
    for (const use of groups) {
      const hex = solid(use.value);
      let slot: string | undefined;
      if (use.mark !== undefined && use.mark !== OWN_SLOT) slot = latest.colors[use.mark] !== undefined && solid(latest.colors[use.mark]!) === hex ? use.mark : undefined;
      slot ??= use.mark === OWN_SLOT ? undefined : colorSlotFor(latest, use.prop, hex);
      if (slot === undefined && older && use.mark !== OWN_SLOT) {
        const was = colorSlotFor(older, use.prop, hex);
        if (was !== undefined && latest.colors[was] !== undefined) slot = was;
      }
      if (slot !== undefined) {
        use.slot = slot;
        if (solid(latest.colors[slot]!) !== hex) {
          use.stray = true;
          strays += use.count;
        }
      }
    }
    for (const [slot, value] of Object.entries(latest.colors)) slots.set(slot, value);
  } else {
    assignRoles(groups, page, look);
    for (const use of groups) if (use.slot && !slots.has(use.slot)) slots.set(use.slot, use.value);
  }
  // Colors without a slot keep their own.
  const own = new Map<string, number>();
  for (const use of groups) if (!use.slot) own.set(solid(use.value), (own.get(solid(use.value)) ?? 0) + use.count);
  [...own.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .forEach(([hex], i) => {
      const id = i === 0 ? OWN_SLOT : `${OWN_SLOT}-${i + 1}`;
      slots.set(id, hex);
      for (const use of groups) if (!use.slot && solid(use.value) === hex) use.slot = id;
    });
  const theme = look ? pickTheme(look, dark, latest?.look.split('/')[1]) : undefined;
  const colors: ReadingColor[] = [...slots.entries()].map(([id, value]) => {
    const role = slotRole(id);
    const token = theme?.colors.find((color) => color.role === role && solid(color.value) === solid(value))?.name;
    const count = groups.filter((use) => use.slot === id).reduce((sum, use) => sum + use.count, 0);
    return { id, role, value, count, ...(token !== undefined ? { token } : {}) };
  });
  colors.sort((a, b) => COLOR_ROLES.indexOf(a.role) - COLOR_ROLES.indexOf(b.role) || a.id.length - b.id.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  findMixes(colors);
  return { dark, colors, strays };
}

/* ------------------------------- text slots ------------------------------- */

const emphatic = (look: TypeLook | TextValue): boolean => look.fontWeight >= 600 || look.textTransform === 'uppercase' || look.letterSpacing > 0;

function guessTextRole(look: TypeLook, assigned: readonly { look: TypeLook; role: TypeRole }[]): TypeRole {
  let best: { role: TypeRole; d: number } | undefined;
  for (const each of assigned) {
    const d = Math.abs(Math.log(look.fontSize / each.look.fontSize)) + (emphatic(look) !== emphatic(each.look) ? 0.3 : 0);
    if (!best || d < best.d) best = { role: each.role, d };
  }
  if (best && best.d <= 0.35) return best.role;
  const size = look.fontSize;
  return size >= 96 ? 'display' : size >= 64 ? 'h1' : size >= 48 ? 'h2' : size >= 36 ? (emphatic(look) ? 'h3' : 'lead') : size >= 28 ? 'body' : emphatic(look) ? 'eyebrow' : 'caption';
}

const TEXT_FIELDS = ['family', 'fontSize', 'fontWeight', 'italic', 'lineHeight', 'letterSpacing', 'textTransform'] as const;

function fieldDiffs(a: TypeLook, b: TextValue): string[] {
  return TEXT_FIELDS.filter((field) => (field === 'family' ? familyKey(a.family) !== familyKey(b.family) : (a[field] ?? '') !== (b[field] ?? '')));
}

export function textSlotFor(record: LookRecord, look: TypeLook | TextValue): string | undefined {
  const key = lookKey(look);
  return Object.keys(record.text)
    .filter((id) => lookKey(record.text[id]!) === key)
    .sort((a, b) => TYPE_ROLES.indexOf(textSlotRole(a)) - TYPE_ROLES.indexOf(textSlotRole(b)) || (a < b ? -1 : a > b ? 1 : 0))[0];
}

/** Compares two rankings entry by entry: numbers by size, text by code points. */
function compareRanks(a: readonly (number | string)[], b: readonly (number | string)[]): number {
  for (let i = 0; i < a.length; i++) {
    const [x, y] = [a[i]!, b[i]!];
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

function readTextSlots(
  uses: readonly RoledTypeUse[],
  memory: LookRecord[] | undefined,
): Pick<ReadStyle, 'text' | 'textAssign' | 'textStrays' | 'textOwn' | 'families'> & { strays: number } {
  interface Group {
    key: string;
    look: TypeLook;
    mark?: string;
    count: number;
    roles: Map<TypeRole, number>;
  }
  const groups = new Map<string, Group>();
  const groupOf = (use: RoledTypeUse): Group => {
    const key = textUseKey(use);
    const known = groups.get(key);
    if (known !== undefined) return known;
    const { mark, role: _role, ...look } = use;
    const made: Group = mark === undefined ? { key, look, count: 0, roles: new Map() } : { key, look, mark, count: 0, roles: new Map() };
    groups.set(key, made);
    return made;
  };
  for (const use of uses) {
    const group = groupOf(use);
    group.count += 1;
    if (use.role) group.roles.set(use.role, 1 + (group.roles.get(use.role) ?? 0));
  }
  // Most used first, then the larger type, then by key so the order never depends on the page's order.
  const rank = (g: Group): [number, number, string] => [-g.count, -g.look.fontSize, g.key];
  const ordered = [...groups.values()].sort((a, b) => compareRanks(rank(a), rank(b)));
  const assign: Record<string, string> = {};
  const own: Record<string, string[]> = {};
  const strayKeys: string[] = [];
  let strays = 0;
  const slots = new Map<string, { look: TextValue; role: TypeRole }>();
  const majority = (g: Group): TypeRole | undefined => {
    let best: [TypeRole, number] | undefined;
    for (const entry of g.roles) if (!best || entry[1] > best[1]) best = entry;
    return best?.[0];
  };
  const [latest, older] = memory ?? [];
  if (latest) {
    for (const g of ordered) {
      let id: string | undefined;
      if (g.mark !== undefined && latest.text[g.mark] && lookKey(latest.text[g.mark]!) === lookKey(g.look)) id = g.mark;
      id ??= textSlotFor(latest, g.look);
      if (id === undefined && older) {
        const was = textSlotFor(older, g.look);
        if (was !== undefined && latest.text[was]) id = was;
      }
      let exact = id !== undefined && lookKey(latest.text[id]!) === lookKey(g.look);
      if (id === undefined) {
        let near: { id: string; diffs: string[] } | undefined;
        for (const slot of Object.keys(latest.text)) {
          const diffs = fieldDiffs(g.look, latest.text[slot]!);
          if (diffs.length > 2) continue;
          if (!near || diffs.length < near.diffs.length || (diffs.length === near.diffs.length && (slot === g.mark) > (near.id === g.mark)) || (diffs.length === near.diffs.length && (slot === g.mark) === (near.id === g.mark) && slot < near.id)) near = { id: slot, diffs };
        }
        if (near) {
          id = near.id;
          own[g.key] = near.diffs;
          exact = true;
        }
      }
      if (id === undefined) continue;
      assign[g.key] = id;
      if (!exact) {
        strays += g.count;
        strayKeys.push(g.key);
      }
    }
    for (const [id, look] of Object.entries(latest.text)) slots.set(id, { look, role: textSlotRole(id) });
  } else {
    const counts = new Map<TypeRole, number>();
    const assigned: { look: TypeLook; role: TypeRole }[] = [];
    const name = (g: Group, role: TypeRole): void => {
      const n = (counts.get(role) ?? 0) + 1;
      counts.set(role, n);
      const id = n === 1 ? role : `${role}-${n}`;
      assign[g.key] = id;
      slots.set(id, { look: g.look, role });
      assigned.push({ look: g.look, role });
    };
    for (const g of ordered) {
      let role = majority(g);
      if (role === undefined) continue;
      if (!isHeadingRole(role) && g.look.fontSize >= 64) role = g.look.fontSize >= 96 ? 'display' : 'h1';
      name(g, role);
    }
    for (const g of ordered) if (majority(g) === undefined) name(g, guessTextRole(g.look, assigned));
  }
  const text: TextSlot[] = [...slots.entries()].map(([id, { look, role }]) => {
    const count = ordered.filter((g) => assign[g.key] === id).reduce((sum, g) => sum + g.count, 0);
    return { ...(look as TypeLook), id, role, count };
  });
  text.sort((a, b) => TYPE_ROLES.indexOf(a.role) - TYPE_ROLES.indexOf(b.role) || b.count - a.count);

  // The heading and body families: by how much text each sets, and in which roles.
  const families = new Map<string, { family: FontFamily; n: number; logSize: number; titles: number }>();
  let total = 0;
  for (const g of ordered) {
    total += g.count;
    const family = g.look.family;
    if (!family || family.generic === 'mono') continue;
    const key = familyKey(family);
    const f = families.get(key) ?? { family: { name: family.name, generic: family.generic }, n: 0, logSize: 0, titles: 0 };
    f.n += g.count;
    f.logSize += g.count * Math.log(g.look.fontSize);
    const role = assign[g.key] !== undefined ? slots.get(assign[g.key]!)?.role : undefined;
    if (role === 'display' || role === 'h1' || role === 'h2') f.titles += g.count;
    families.set(key, f);
  }
  const kept = [...families.values()].filter((f) => f.n >= 0.04 * total);
  const heading = [...kept].sort((a, b) => b.titles - a.titles || b.logSize / b.n - a.logSize / a.n)[0];
  const body = [...(kept.length > 1 ? kept.filter((f) => f !== heading) : kept)].sort((a, b) => b.n - a.n)[0];
  return {
    text,
    textAssign: assign,
    textStrays: strayKeys,
    textOwn: own,
    families: { ...(heading ? { heading: heading.family } : {}), ...(body ? { body: body.family } : {}) },
    strays,
  };
}

/* --------------------------------- reading -------------------------------- */

/** Records whose colors at least half the uses still show. */
function memoryHolds(groups: readonly GroupedUse[], memory: LookRecord[]): boolean {
  const known = new Set(memory.flatMap((record) => Object.values(record.colors).map(solid)));
  const total = groups.reduce((sum, g) => sum + g.count, 0);
  const matching = groups.filter((g) => known.has(solid(g.value))).reduce((sum, g) => sum + g.count, 0);
  return matching * 2 >= total;
}

export function readStyle(colorUses: readonly ColorUse[], textUses: readonly RoledTypeUse[], look: LookStyle | undefined, memory: LookRecord[] | undefined): ReadStyle {
  const groups = group(colorUses);
  if (new Set(groups.map((g) => solid(g.value))).size > MAX_COLORS)
    return { dark: false, colors: [], uses: [], strays: 0, text: [], textAssign: {}, textStrays: [], textOwn: {}, families: {}, over: true };
  const kept = memory && memory.length && memoryHolds(groups, memory) ? memory : undefined;
  const colors = readColorSlots(groups, look, kept);
  const text = readTextSlots(textUses, kept);
  const { strays: textStrays, ...rest } = text;
  return {
    dark: colors.dark,
    colors: colors.colors,
    uses: groups,
    strays: colors.strays + textStrays,
    ...rest,
    ...(kept ? { memory: kept } : {}),
  };
}

export { lightness, oklab, withRole, type LookTheme };
