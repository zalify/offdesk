/**
 * A typeface a person picks for one line of words (`retouched.json` `face`): what the line's Font offers, what keeps a
 * choice greyed out, and which picked typefaces a film loads beside its own.
 */

import { RETOUCHED_MODULE } from '../names.ts';
import { MAX_STORED_FONT_FAMILIES } from '../records/fetched-fonts.ts';
import { parseRetouchedRecord, type RetouchLayer } from '../records/retouched.ts';
import { availableBuiltinFonts, isFontSlot, type BuiltinFont, type FontSlot } from './builtin.ts';
import { filmFontRequests } from './capabilities.ts';
import { fontFamilySlug, mergeFontRequests, parseCatalogFontRequest, resolveRequestedFont } from './catalog.ts';
import { getFontRowLabel, type FontRowKind } from './choices.ts';
import { builtinFontsCoverText, readFilmFontSlots, usedFontSlots, type FontModule } from './film-fonts.ts';
import { GOOGLE_FONT_LIMITS, type FontRequest } from './google.ts';
import { hideGenericFontFamily } from './variants.ts';
import { LINE_FONT_WORDS } from './words.ts';

/** The most typefaces a film may have picked for its lines, whatever the setting allows. */
export const MAX_LINE_TYPEFACES = 8;

/** Weights a picked Google family loads in besides those its lines are set in, first ones first. */
const PICKED_FAMILY_WEIGHTS: readonly number[] = [400, 700, 800, 600];

/** A typeface picked for lines (a built-in id or a Google family's slug) and the weights laid on those lines. */
export interface LineTypefaceRequest {
  id: string;
  weights: number[];
}

/** A typeface as a line names it: a built-in one, or a Google family. */
export type LineTypeface = BuiltinFont | string;

const typefaceName = (typeface: LineTypeface): string => (typeof typeface === 'string' ? typeface : typeface.name);
const builtinOf = (typeface: LineTypeface | null): BuiltinFont | null => (typeface === null || typeof typeface === 'string' ? null : typeface);
const asSlot = (value: string | undefined): FontSlot | undefined => (value !== undefined && isFontSlot(value) ? value : undefined);

/**
 * The typefaces lines are picked in, each once, in the order of the lines' ids, with the weights those lines are set
 * in; a slot or a name nothing resolves is no typeface. At most {@link MAX_LINE_TYPEFACES}.
 */
export function lineTypefaceRequests(layers: readonly RetouchLayer[]): LineTypefaceRequest[] {
  const picked = new Map<string, number[]>();
  const byId = [...layers].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const { face, weight } of byId) {
    if (face === undefined || isFontSlot(face.v) || resolveRequestedFont(face.v) === null) continue;
    picked.set(face.v, [...(picked.get(face.v) ?? []), ...(weight === undefined ? [] : [weight.v])]);
  }
  return [...picked].slice(0, MAX_LINE_TYPEFACES).map(([id, weights]) => ({ id, weights }));
}

/** The typefaces a film's lines are picked in, read from its `retouched.json`. */
export const filmLineTypefaces = (modules: readonly FontModule[]): LineTypefaceRequest[] =>
  lineTypefaceRequests(parseRetouchedRecord(modules.find((module) => module.name === RETOUCHED_MODULE)?.text).layers);

/**
 * The Google families a film loads: its own slots' first, then the families picked for lines that it does not already
 * ask for, each of those in a few more weights. At most {@link MAX_STORED_FONT_FAMILIES}.
 */
export function familiesWithLineTypefaces(own: readonly FontRequest[], lines: readonly LineTypefaceRequest[]): FontRequest[] {
  const asked = mergeFontRequests(own);
  const added = new Map<string, number[]>();
  for (const line of lines) {
    const family = resolveRequestedFont(line.id);
    if (typeof family !== 'string' || asked.some((request) => request.family === family)) continue;
    added.set(family, [...(added.get(family) ?? []), ...line.weights]);
  }
  const extra = [...added].map(([family, weights]): FontRequest => {
    const loaded = [...new Set([...weights, ...PICKED_FAMILY_WEIGHTS])].slice(0, GOOGLE_FONT_LIMITS.weights);
    return { family, weights: loaded.sort((a, b) => a - b) };
  });
  return [...asked, ...extra].slice(0, MAX_STORED_FONT_FAMILIES);
}

/** The film a line's Font is offered in: its code, its modules, its assets, and the typefaces it is drawn with. */
export interface LineFontFilm {
  script: string;
  modules: readonly FontModule[];
  assets: ReadonlyArray<{ mime: string }>;
  faces: {
    slots: Partial<Record<FontSlot, string>>;
    fonts: ReadonlyArray<{ family: string; sample?: string }>;
    /** The typefaces picked for lines that came, by id, to the family the stage declares them as. */
    picks?: Readonly<Record<string, string>>;
  } | null;
}

/** What a film gives every line's Font: its slots, the typefaces on the shelf, and the picks that did not load. */
export interface LineFontGround {
  /** Each slot's typeface as it shows: a built-in, a Google family by name, or null for none of its own. */
  fills: Record<FontSlot, LineTypeface | null>;
  /** The slots the film's words wear, each with its Font panel name. */
  worn: ReadonlyArray<{ slot: FontSlot; name: string }>;
  /** The built-in typefaces a line may take. */
  shelf: readonly BuiltinFont[];
  /** The Google families the film's own slots ask for. */
  films: readonly FontRequest[];
  /** Typefaces picked for lines that did not load. */
  lost: ReadonlySet<string>;
}

/** Why a film offers lines no typeface: it ships none of the built-in ones, or they lack a letter it shows. */
export type LineFontRefusal = 'own' | 'letters';

/** A slot's typeface as the film shows it; a Google family when the slot's faces were fetched. */
function slotTypeface(film: LineFontFilm, slot: FontSlot): LineTypeface | null {
  const family = film.faces?.slots[slot];
  if (family === undefined) return null;
  const fetched = film.faces?.fonts.some((face) => face.family === family && face.sample !== undefined) ?? false;
  if (fetched) return parseCatalogFontRequest(readFilmFontSlots(film.modules, 'asked').other[slot])?.family ?? null;
  return readFilmFontSlots(film.modules).faces[slot] ?? null;
}

/** The film's ground for line typefaces, or why it has none. */
export function lineFontGround(film: LineFontFilm, layers: readonly RetouchLayer[]): LineFontGround | LineFontRefusal {
  const shelf = availableBuiltinFonts(film.assets);
  const code: FontModule[] = [{ name: '', kind: 'js', text: film.script }, ...film.modules];
  if (shelf.length === 0) return 'own';
  if (!builtinFontsCoverText(code)) return 'letters';
  const slots = readFilmFontSlots(film.modules);
  const used = usedFontSlots(code, { ...slots.other, ...slots.faces });
  const body = used.find((slot) => slot !== 'display');
  const rows = used.map((slot): { row: FontRowKind } => ({ row: slot === 'display' ? 'head' : slot === body ? 'body' : slot }));
  const came = new Set(Object.keys(film.faces?.picks ?? {}));
  const sans = slotTypeface(film, 'sans');
  return {
    fills: { sans, serif: slotTypeface(film, 'serif'), mono: slotTypeface(film, 'mono'), display: slotTypeface(film, 'display') ?? sans },
    worn: used.map((slot, index) => ({ slot, name: getFontRowLabel(rows[index]!, rows) })),
    shelf,
    films: filmFontRequests(film.modules),
    lost: new Set(layers.flatMap((layer) => (layer.face === undefined || came.has(layer.face.v) ? [] : [layer.face.v]))),
  };
}

/** One choice in a line's Font. */
export interface LineFontOption {
  /** `''`: the line's own typeface; a slot; a built-in's or a Google family's slug. */
  value: string;
  name: string;
  face: BuiltinFont | null;
  google: boolean;
  /** "In this animation": the film's own typefaces. */
  group?: string;
  /** Said beside the name: "Original", or the typeface a slot shows. */
  hint?: string;
  /** Why the choice is greyed out. */
  off?: string;
}

/** The line a Font is for. */
export interface LineFontLine {
  /** The typeface the line shows now: a slot, or a family's name. */
  was: string;
  /** The slot the line's own code names, when it names one. */
  named: string | null;
  /** The typeface picked for the line, as saved. */
  face: string | undefined;
  /** Every other line's saved changes. */
  others: readonly RetouchLayer[];
  /** The most typefaces lines may be picked in. */
  most: number;
  /** The Google families offered. */
  families: readonly string[];
}

/** A line's Font: the choice on show (null: none of them), the choices, and what to show in place of a choice. */
export interface LineFontChoices {
  value: string | null;
  options: LineFontOption[];
  says?: string;
}

/** What a line's Font offers and shows. */
export function lineFontChoices(ground: LineFontGround, line: LineFontLine): LineFontChoices {
  const ownSlot = asSlot(line.was);
  const own = ownSlot === undefined ? null : ground.fills[ownSlot];
  // Slots that show one typeface are offered once.
  const shownAs = (slot: FontSlot): LineTypeface => ground.fills[slot] ?? 'system ' + (slot === 'display' ? 'sans' : slot);
  const offered = new Set<LineTypeface>(ownSlot === undefined ? [] : [shownAs(ownSlot)]);
  const slots = ground.worn.filter(({ slot }) => {
    if (slot === line.named || offered.has(shownAs(slot))) return false;
    offered.add(shownAs(slot));
    return true;
  });
  const picked = lineTypefaceRequests(line.others);
  const families = familiesWithLineTypefaces(ground.films, picked);
  const current = line.face === undefined || asSlot(line.face) !== undefined ? null : resolveRequestedFont(line.face);
  const currentLost = line.face !== undefined && ground.lost.has(line.face);
  const offOf = (typeface: LineTypeface): { off?: string } => {
    if (typeface === current && !currentLost) return {};
    if (typeof typeface === 'string' && families.length >= MAX_STORED_FONT_FAMILIES && !families.some((request) => request.family === typeface))
      return { off: LINE_FONT_WORDS.familiesFull(MAX_STORED_FONT_FAMILIES) };
    const alreadyPicked = picked.some((request) => resolveRequestedFont(request.id) === typeface);
    return picked.length < line.most || alreadyPicked ? {} : { off: LINE_FONT_WORDS.pickLimit(line.most) };
  };
  const ownName = own !== null ? typefaceName(own) : ownSlot === undefined ? hideGenericFontFamily(line.was) : '';
  const options: LineFontOption[] = [
    { value: '', name: ownName, face: builtinOf(own), google: false, hint: ownName === '' ? '' : LINE_FONT_WORDS.original },
    ...slots.map(({ slot, name }): LineFontOption => {
      const fill = ground.fills[slot];
      return { value: slot, name, face: builtinOf(fill), google: false, group: LINE_FONT_WORDS.inAnimation, hint: fill === null ? '' : typefaceName(fill) };
    }),
    ...ground.shelf.filter((font) => font !== own).map((font): LineFontOption => ({ value: fontFamilySlug(font), name: font.name, face: font, google: false, ...offOf(font) })),
    ...line.families.filter((family) => family !== own).map((family): LineFontOption => ({ value: fontFamilySlug(family), name: family, face: null, google: true, ...offOf(family) })),
  ];
  if (current !== null && current !== own && currentLost) return { value: null, options, says: LINE_FONT_WORDS.couldNotLoad(typefaceName(current)) };
  let value: string | null;
  if (line.face === undefined) value = '';
  else if (asSlot(line.face) !== undefined) value = line.face;
  else value = current === null || current === own ? null : fontFamilySlug(current);
  if (value === null || options.some((option) => option.value === value)) return { value, options };
  const slot = asSlot(value);
  const extra: LineFontOption =
    slot !== undefined
      ? { value, name: LINE_FONT_WORDS.slots[slot], face: builtinOf(ground.fills[slot]), google: false, group: LINE_FONT_WORDS.inAnimation }
      : { value, name: current === null ? value : typefaceName(current), face: builtinOf(current), google: false };
  return { value, options: [...options, extra] };
}

/** A line's Font menu: the line's own typeface and the film's under "In this animation", the choice on show again there, then every other typeface by name under "All fonts". */
export interface LineFontMenuItem extends LineFontOption {
  /** The name shown; a slot's row shows the typeface it shows, with the slot's name as its hint. */
  label: string;
  group: string;
}

export function lineFontMenu(options: readonly LineFontOption[], value: string | null): LineFontMenuItem[] {
  const isPlain = (option: LineFontOption): boolean => option.value !== '' && option.group === undefined;
  const film = options.filter((option) => !isPlain(option));
  const rest = options.filter(isPlain);
  const filmItems = film.map(({ hint: said, ...option }): LineFontMenuItem => {
    const label = option.value === '' && option.name === '' ? LINE_FONT_WORDS.original : option.name;
    const group = LINE_FONT_WORDS.inAnimation;
    if (said === undefined || said === '') return { ...option, label, group };
    return option.value === '' ? { ...option, label, hint: said, group } : { ...option, label: said, hint: label, group };
  });
  const again = rest.filter((option) => option.value === value).map((option): LineFontMenuItem => ({ ...option, label: option.name, group: LINE_FONT_WORDS.inAnimation }));
  const all = rest
    .map((option): LineFontMenuItem => ({ ...option, label: option.name, group: LINE_FONT_WORDS.allFonts }))
    .sort((a, b) => a.label.localeCompare(b.label));
  return [...filmItems, ...again, ...all];
}
