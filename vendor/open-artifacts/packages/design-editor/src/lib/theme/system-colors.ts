/**
 * Gives each color of one design-system theme a role (background, text,
 * accent, status …) and a rank within it, from its token name, its usage
 * note and how it reads against the theme's background. Lower ranks are
 * the more fitting colors for a role.
 */

import { chroma, contrast, hasAlpha, hueBand, hueGap, isChromatic, isDark, isVivid, lightness, luminance, over, solid, splitHex } from './color.ts';
import { DEMOTED_RANK, MAX_PRIMARY_RANK, type ColorRole, type LookColor, type LookTheme, type StatusMeaning } from './look.ts';
import {
  BORDER_NAME,
  CHART_FURNITURE,
  DATA_SERIES,
  DISABLED,
  EMPHASIS,
  MUTED,
  PART_SUFFIX,
  PLAIN,
  RAISED,
  SHADE,
  SOFT,
  STATE,
  SURFACE_NAME,
  TEXT_NAME,
  TRAFFIC,
  accentRank,
  asPart,
  asTail,
  exactly,
  hasOwnWord,
  hasStep,
  isAccentName,
  isBorderName,
  isSurfaceName,
  isTextName,
  madeOf,
  saysAsText,
  saysPageGround,
  statusMeaning,
  statusPart,
  stepOf,
  usageRole,
  withoutStep,
} from './token-words.ts';

/** A resolved color token of one theme. */
export interface Swatch {
  name: string;
  value: string;
}

/** Past this rank a background is only a fallback. */
const GROUND_RANK_LIMIT = 2.6;

const words = (text: string): string => text.split(' ').join('|');
const isHex = (value: string): boolean => splitHex(value) !== undefined && /^#[\da-f]+$/.test(value);
const nearTint = (color: string, ground: string): boolean => contrast(color, ground) < 1.35 && chroma(color) < 0.09;
const readsOnBlackOrWhite = (color: string): boolean => Math.max(contrast(color, '#ffffff'), contrast(color, '#000000')) >= 7;
const showing = (color: string, ground: string): number => contrast(over(color, ground), ground);
const byChroma = (a: { value: string }, b: { value: string }): number => chroma(solid(b.value)) - chroma(solid(a.value));
const byRank = (a: LookColor, b: LookColor): number => a.rank - b.rank;

function demote(color: LookColor, role: ColorRole): void {
  color.role = role;
  color.rank = color.rank + DEMOTED_RANK + 1;
}

/* ---------------------------------- names --------------------------------- */

const GLUED = new RegExp(`(^|-)(${words('text fg foreground label surface bg background layer border stroke line brand primary accent')})(\\d+)(?=-|$)`, 'g');
const GLUED_ON = new RegExp(`(^|-)on(${words('brand accent primary secondary danger success warning error info inverse surface background')})(?=-|$)`, 'g');
const UPPER_RUN = new RegExp('([A-Z]+)' + '([A-Z][a-z])', 'g');
const CASE_STEP = new RegExp('([a-z\\d])' + '([A-Z])', 'g');

/** A token name as dash-separated lower-case words, with numbers split from the word they follow. */
function dashed(name: string): string {
  return name
    .replace(UPPER_RUN, '$1-$2')
    .replace(CASE_STEP, '$1-$2')
    .toLowerCase()
    .replace(/[_.]/g, '-')
    .replace(GLUED, '$1$2-$3')
    .replace(GLUED_ON, '$1on-$2');
}

const PREFIX_WORDS = new RegExp(`^((${words('semantic alias global core sys ref theme token tokens')})-)+(?=[a-z])`);
const NOISE_WORDS = new Set(['color', 'colors', 'colour', 'colours', 'system']);
const LIGHT_DARK = 'lightest lighter light dark darker darkest'.split(' ');
const PLAIN_ENDINGS = asTail(['base', 'default', 'main', 'rest']);
const CONTRAST_WORDS = new Set(['high', 'higher', 'highest', 'low', 'lower', 'max', 'more', 'less']);
const NOT_ON_CONTRAST = new Set(['bg', 'background', 'surface', 'border']);
const PART_BEFORE_ON = new RegExp(`^(?:(?:${words('text fg foreground content icon label')})-)+((?:${words('brand- accent- primary-')})?on-.+)$`);
const SWAPPED_PAIR = new RegExp(`^(${words('secondary tertiary quaternary placeholder helper hint disabled supporting')})-(${words('label text copy ink background bg surface fill')})\\b`);
const isPartWord = (word: string): boolean => isTextName(word) || isSurfaceName(word) || isBorderName(word);

/** `x-contrast` reads as a color on `x`, unless it is a contrast level (`high-contrast`) or a ground's own. */
function contrastPair(name: string): string {
  if (!name.endsWith('-contrast')) return name;
  const stem = name.slice(0, -'-contrast'.length);
  if (stem === '') return name;
  // The longest leading word run: `\b` follows it by definition.
  if (NOT_ON_CONTRAST.has(/^\w*/.exec(stem)![0])) return name;
  const last = stem.slice(stem.lastIndexOf('-') + 1);
  if (CONTRAST_WORDS.has(last)) return name;
  return isTextName(stem) ? name : 'on-' + stem;
}

/** A name with naming noise taken off: shared prefixes, `color`, `base`, `default`, ordering quirks. */
function trimmed(name: string, keepNeutral: boolean): string {
  let out = name
    .split('-')
    .filter((word, i, all) => !(NOISE_WORDS.has(word) && all[i - 1] !== 'on'))
    .join('-');
  if (out.startsWith('-')) out = out.slice(1);
  out = out.replace(PREFIX_WORDS, '');
  if (!keepNeutral && out.startsWith('neutral-') && isPartWord(out.slice('neutral-'.length))) out = out.slice('neutral-'.length);
  if (out.startsWith('base-') && /^[a-z]/.test(out.slice(5)) && !LIGHT_DARK.includes(out.slice(5))) out = out.slice(5);
  out = out.replace(PLAIN_ENDINGS, '');
  if (out.length > 3 && out.endsWith('-on')) out = 'on-' + out.slice(0, -3);
  out = contrastPair(out);
  out = out.replace(PART_BEFORE_ON, '$1');
  return out.replace(SWAPPED_PAIR, '$2-$1');
}

/**
 * Short names for a theme's tokens: words every name shares up front are
 * dropped, and so is naming noise. A name that comes out empty reads as
 * `text`, or keeps its whole form when the color is vivid.
 */
export function shortNames(swatches: readonly Swatch[]): Map<string, string> {
  const split = swatches.map((swatch) => dashed(swatch.name).split('-'));
  let shared = 0;
  const sharesWord = (at: number): boolean => {
    const word = split[0]![at]!;
    if (!split.every((words) => words.length > at + 1 && words[at] === word)) return false;
    if (isPartWord(word)) return false;
    return !(isAccentName(word) && split.some((words) => /^\d+$/.test(words.slice(at + 1).join(''))));
  };
  while (split.length > 1 && sharesWord(shared)) shared++;
  const plain = (name: string): string => dashed(name).split('-').slice(shared).join('-');
  const short = (name: string, keepNeutral = false): string => trimmed(plain(name), keepNeutral);
  const settled = new Set(swatches.filter((swatch) => short(swatch.name) === short(swatch.name, true)).map((swatch) => short(swatch.name)));
  const pick = (name: string): string => {
    const loose = short(name);
    const kept = short(name, true);
    return loose !== kept && isSurfaceName(loose) && settled.has(loose) ? kept : loose;
  };
  return new Map(swatches.map((swatch) => [swatch.name, pick(swatch.name) || (isVivid(solid(swatch.value)) ? dashed(swatch.name) : 'text')]));
}

/* ------------------------------- the ledger ------------------------------- */

const INVERSE_END = '-inverse';
const toneLead = (short: string): boolean => short.startsWith('light-') || short.startsWith('dark-');
const DRAWN_ON = new RegExp(`^(.+)-(?:${words('foreground fg text ink content invert')})$`);

/** One theme's colors while their roles are worked out. */
class Ledger {
  readonly placed: LookColor[] = [];
  /** A placed color and the short name of the color it sits on. */
  readonly onTop = new Map<LookColor, string>();
  readonly shorts: Set<string>;
  private readonly shortByName: Map<string, string>;
  private readonly solidByShort = new Map<string, string>();
  private readonly offset = new Map<string, number>();
  private readonly firstByShort = new Map<string, LookColor>();
  private readonly meaningByShort = new Map<string, StatusMeaning>();
  private readonly saidByName = new Map<string, string | undefined>();

  readonly swatches: readonly Swatch[];
  private readonly notes: ReadonlyMap<string, string>;

  constructor(swatches: readonly Swatch[], notes: ReadonlyMap<string, string>) {
    this.swatches = swatches;
    this.notes = notes;
    this.shortByName = shortNames(swatches);
    this.shorts = new Set(swatches.map((swatch) => this.short(swatch.name)));
    for (let i = swatches.length - 1; i >= 0; i--) {
      const swatch = swatches[i]!;
      if (isHex(swatch.value)) this.solidByShort.set(this.short(swatch.name), solid(swatch.value));
    }
    swatches.forEach((swatch, i) => this.offset.set(swatch.name, i / Math.max(1000, swatches.length * 10)));
    for (const [name, note] of notes) this.saidByName.set(name, usageRole(note));
  }

  short(name: string): string {
    return this.shortByName.get(name)!;
  }
  family(name: string): string {
    return withoutStep(this.short(name));
  }
  note(name: string): string | undefined {
    return this.notes.get(name);
  }
  /** The role the color's usage note gives it. */
  said(name: string): string | undefined {
    return this.saidByName.get(name);
  }
  /** The first color placed under a short name. */
  at(short: string | undefined): LookColor | undefined {
    return short === undefined ? undefined : this.firstByShort.get(short);
  }
  meaningAt(short: string): StatusMeaning | undefined {
    return this.meaningByShort.get(short);
  }

  place(swatch: Swatch, role: ColorRole, rank: number): LookColor | undefined {
    if (!isHex(swatch.value)) return undefined;
    const note = this.notes.get(swatch.name) ?? '';
    const color: LookColor = { name: swatch.name, value: swatch.value, role, rank: rank + this.offset.get(swatch.name)!, ...(saysAsText(note) ? { asText: true } : {}) };
    const short = this.short(swatch.name);
    if (!this.firstByShort.has(short)) this.firstByShort.set(short, color);
    this.placed.push(color);
    return color;
  }

  placeStatus(swatch: Swatch, meaning: StatusMeaning | undefined): void {
    const short = this.short(swatch.name);
    const color = this.place(swatch, 'status', asPart(['neutral']).test(short) ? 0.5 : 0);
    if (color === undefined || meaning === undefined) return;
    this.meaningByShort.set(short, meaning);
    color.status = { meaning, part: statusPart(short) };
  }

  /** The short name of the color this one is drawn on (`on-x`, `x-foreground`, `x-inverse`), when the theme has it. */
  under(swatch: Swatch): string | undefined {
    const short = this.short(swatch.name);
    const own = solid(swatch.value);
    const stem = DRAWN_ON.exec(short)?.[1];
    const stemColor = stem === undefined ? undefined : this.solidByShort.get(stem);
    const standsAlone = isVivid(own) && !(stemColor !== undefined && isVivid(stemColor) && contrast(own, stemColor) >= 3);
    let base: string | undefined;
    if (short.startsWith('on-') && short.length > 3) base = short.slice(3);
    else if (!standsAlone) {
      const inverseOf = short.length > INVERSE_END.length && short.endsWith(INVERSE_END) ? short.slice(0, -INVERSE_END.length) : undefined;
      base = stem ?? (inverseOf !== undefined && isAccentName(inverseOf) ? inverseOf : undefined);
    }
    const tries: string[] = [];
    if (base !== undefined) tries.push(base, base + '-bg', base + '-background');
    if (!standsAlone && !['primary', 'brand', 'accent'].includes(short)) tries.push(short + '-bg', short + '-background');
    return tries.find((each) => this.shorts.has(each));
  }
}

/* ---------------------------- placing by name ----------------------------- */

const ON_ACCENT_WORDS = asPart(['brand', 'accent', 'primary']);
const isInverseName = (short: string): boolean => short.includes('invers') || short.includes('inverted') || asPart(['inv']).test(short);
const LEADING_ACCENT = asPart(words('primary brand accent secondary tertiary link focus').split('|'));
const FOREGROUND_END = asTail(words('text foreground fg ink label').split('|'));
const STATE_LEAD = new RegExp(`^(${words('hover hovered pressed active selected focus focused visited disabled')})-`);
const ACCENT_FAMILY = asPart(['accent', 'brand']);
const ACCENT_STRONG = new RegExp(`(^|-)(accent|brand|primary)(-(${words('emphasis bold strong solid primary')}))?$`);
const ACCENT_SOFT = new RegExp(`(^|-)(accent|brand|primary)-(${words('muted subtle subtler subtlest soft wash tint weak light lighter')})$`);
const CTA_FILL = new RegExp(`^(${words('button btn cta')})(-primary)?(-(${words('background bg fill')}))?$`);
const RING = new RegExp(`(^|-)(${words('focus ring')})\\d*(-|$)`);
const ON_ITSELF = new RegExp(`^(on-?colou?r|${words('always-white always-black')})\\b`);
const ACCENT_ON = new RegExp(`^(${words('brand accent primary')})-on-`);
const primaryPart = (parts: string, end: string): RegExp => new RegExp(`^primary-(${words(parts)})${end}`);
const PRIMARY_TEXT = primaryPart('text copy ink label', '\\b');
const PRIMARY_LABEL = primaryPart('copy label', '$');
const PRIMARY_GROUND = primaryPart('background bg surface', '$');
const ON_TONE = new RegExp(`^on-(${words('light dark white black')})(-|$)`);
const MUTED_LEAD = new RegExp(`^(${words('muted subtle comment comments')})\\b`);
const DARK_WORD = exactly(['dark', 'darker']);
const REVERSED = (short: string): boolean => ['invers', 'inverted', 'reverse'].some((part) => short.includes(part));
const HEADING_PART = asPart(['heading', 'headline', 'title', 'label']);
const GROUND_END = asTail(['body', 'page', 'app', 'window', 'canvas']);
const ACTION_PART = asPart(words('primary brand accent cta action button btn').split('|'));
const LINE_END = asTail(words('border divider outline stroke hairline separator').split('|'));
const INK_END = asTail(words('text foreground fg ink copy').split('|'));
const ACCENT_INK = asTail(['fg', 'foreground', 'text']);
const GROUND_WORD_END = (short: string): boolean => short.endsWith('bg') || short.endsWith('background');
const GROUND_PART_END = asTail(['background', 'bg', 'surface', 'canvas']);
const PICKED = asPart(words('selection selected hover hovered pressed active highlight').split('|'));
const SECOND = new RegExp('\\bsecond' + '(ary)?\\b', 'i');

/** Places what its name settles; returns the colors left over. */
function placeByName(book: Ledger): Swatch[] {
  const { swatches, shorts } = book;
  // A short name whose first word is also a name of its own: `card-hover` beside `card`.
  const extendsName = (short: string): boolean => short.includes('-') && shorts.has(short.slice(0, short.indexOf('-')));

  // Numbered neutral scales that run from light to dark are palettes, not roles.
  const tones = new Map<string, number[]>();
  for (const swatch of swatches) {
    const short = book.short(swatch.name);
    const family = withoutStep(short);
    if (family === short || !(isSurfaceName(family) || isTextName(family))) continue;
    tones.set(family, [...(tones.get(family) ?? []), luminance(solid(swatch.value))]);
  }
  const palettes = new Set<string>();
  for (const [family, values] of tones) if (values.length >= 5 && (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05) >= 7) palettes.add(family);

  const primaryFill = swatches.find((swatch) => book.short(swatch.name) === 'primary' && isChromatic(solid(swatch.value)))?.value;
  const readsOnPrimary = (swatch: Swatch): boolean => {
    if (primaryFill === undefined || !['text', 'fg', 'foreground', 'ink', 'body'].some((word) => shorts.has(word))) return false;
    const fill = solid(primaryFill);
    return contrast(over(swatch.value, fill), fill) >= 4.5;
  };

  const byWord = (swatch: Swatch): boolean => {
    const short = book.short(swatch.name);
    const own = solid(swatch.value);
    const vivid = isVivid(own);
    const chromatic = isChromatic(own);
    const strong = vivid || (chromatic && lightness(own) < 0.75);
    const alpha = hasAlpha(swatch.value);
    if (!chromatic && hasStep(short) && palettes.has(withoutStep(short))) return false;

    const meaning = statusMeaning(short);
    if (meaning !== undefined) {
      book.placeStatus(swatch, meaning);
      return true;
    }
    if (DATA_SERIES.test(short) && !PART_SUFFIX.test(short) && vivid && book.said(swatch.name) === undefined) {
      const color = book.place(swatch, 'other', 0);
      if (color && !CHART_FURNITURE.test(short)) color.series = true;
      return true;
    }
    if (SHADE.test(short) && alpha) {
      book.place(swatch, 'other', 0);
      return true;
    }
    if (isInverseName(short)) {
      if ((vivid && LEADING_ACCENT.test(short)) || book.under(swatch) !== undefined) return false;
      const muted = MUTED.test(short);
      const drawn = /(^|-)on-/.test(short) || FOREGROUND_END.test(short);
      const ground = !drawn && (isSurfaceName(short) || short.startsWith('invers'));
      book.place(swatch, ground ? 'inverse' : muted ? 'on-inverse-muted' : 'on-inverse', 0);
      return true;
    }
    if (ON_ITSELF.test(short)) {
      book.place(swatch, 'on-accent', short.startsWith('always') ? 5 : 0);
      return true;
    }
    if (ACCENT_ON.test(short) && !chromatic) {
      book.place(swatch, 'on-accent', 2);
      return true;
    }
    if (!chromatic && PRIMARY_TEXT.test(short) && book.said(swatch.name) !== 'on-accent' && !readsOnPrimary(swatch)) {
      book.place(swatch, 'text', 0);
      return true;
    }
    if (!chromatic && PRIMARY_LABEL.test(short) && readsOnPrimary(swatch)) {
      book.place(swatch, 'on-accent', 1);
      return true;
    }
    if (chroma(own) < 0.008 && !alpha && PRIMARY_GROUND.test(short)) {
      book.place(swatch, 'background', 1);
      return true;
    }
    if (book.under(swatch) !== undefined) return false;
    if (short.startsWith('on-')) {
      const rest = short.slice(3);
      if (isAccentName(rest) || EMPHASIS.test(rest) || ON_ACCENT_WORDS.test(rest)) {
        book.place(swatch, 'on-accent', 2);
        return true;
      }
      if (isSurfaceName(rest) && !vivid) {
        book.place(swatch, MUTED.test(short) || short.endsWith('-variant') ? 'muted' : 'text', 1);
        return true;
      }
      if (!ON_TONE.test(short)) {
        book.place(swatch, 'other', 0);
        return true;
      }
    }
    const nameRank = accentRank(short);
    if (nameRank !== undefined) {
      let role: ColorRole = 'accent';
      if (!vivid && ACCENT_INK.test(short)) role = 'on-accent';
      else if (SOFT.test(short) && !(vivid && GROUND_WORD_END(short))) role = 'accent-soft';
      book.place(swatch, role, nameRank + (STATE.test(short) ? 0.6 : 0));
      return true;
    }
    if (/(^|-)link$/.test(short)) {
      book.place(swatch, 'accent', 6);
      return true;
    }
    if (vivid && CTA_FILL.test(short)) {
      book.place(swatch, 'accent', 2);
      return true;
    }
    if (strong && ACCENT_STRONG.test(short) && !(readsOnBlackOrWhite(own) && madeOf(short, TEXT_NAME, PLAIN))) {
      const rank = STATE_LEAD.test(short) ? 6 : isTextName(short) ? 4.6 : isBorderName(short) ? 4.8 : 2;
      book.place(swatch, 'accent', rank);
      return true;
    }
    if (!strong && !alpha && !isTextName(short) && EMPHASIS.test(short) && ACCENT_FAMILY.test(short)) {
      book.place(swatch, 'accent', 2);
      return true;
    }
    if (!strong && isSurfaceName(short) && ACCENT_FAMILY.test(short) && !alpha && chroma(own) >= 0.008) {
      book.place(swatch, 'accent-soft', 2);
      return true;
    }
    if (!isTextName(short) && !isBorderName(short) && ACCENT_SOFT.test(short)) {
      book.place(swatch, 'accent-soft', 2);
      return true;
    }
    return byPart(swatch, short, own, vivid, chromatic, alpha);
  };

  // Names that say which part of the page the color is: border, text, muted text, ground.
  const byPart = (swatch: Swatch, short: string, own: string, vivid: boolean, chromatic: boolean, alpha: boolean): boolean => {
    const dashedName = short.includes('-');
    if (vivid) {
      if (isBorderName(short) && dashedName) return false;
      if (isTextName(short) && !readsOnBlackOrWhite(own) && !madeOf(short, TEXT_NAME, MUTED, PLAIN)) return false;
      if (isSurfaceName(short) && dashedName) return false;
    }
    if (isSurfaceName(short) && alpha) return false;
    if (/^(line|rule)-/.test(short) && !madeOf(short, BORDER_NAME, MUTED, RAISED, PLAIN, EMPHASIS, /^[a-z]$/)) return false;

    if (isBorderName(short)) {
      let rank = 0;
      if (STATE.test(short)) rank = 0.6;
      else if (extendsName(short) && !hasStep(short)) rank = 0.5;
      else if (hasStep(short)) rank = 0.2 + Math.min(stepOf(short), 999) / 5e3;
      book.place(swatch, RING.test(short) ? 'other' : 'border', rank);
      return true;
    }
    const mutedLead = MUTED_LEAD.test(short) && !PART_SUFFIX.test(short);
    if (mutedLead || (isTextName(short) && MUTED.test(short) && madeOf(short, TEXT_NAME, MUTED, PLAIN))) {
      book.place(swatch, 'muted', DISABLED.test(short) ? 1.5 : 0);
      return true;
    }
    if (isTextName(short) && !bodyIsGround(swatch, short) && madeOf(short, TEXT_NAME, PLAIN, DARK_WORD)) {
      book.place(swatch, 'text', (extendsName(short) ? 0.5 : 0) + (HEADING_PART.test(short) ? 0.3 : 0));
      return true;
    }
    if ((isSurfaceName(short) && madeOf(short, SURFACE_NAME, RAISED, PLAIN)) || (short === 'backdrop' && chromatic)) {
      placeGround(swatch, short);
      return true;
    }
    if (vivid || ACTION_PART.test(short)) return false;
    if (LINE_END.test(short)) {
      book.place(swatch, 'border', 1);
      return true;
    }
    if (INK_END.test(short) && !toneLead(short)) {
      book.place(swatch, MUTED.test(short) ? 'muted' : 'text', DISABLED.test(short) ? 1.5 : 1);
      return true;
    }
    if (GROUND_PART_END.test(short) && !/(^|-)on-/.test(short) && !PICKED.test(short) && !alpha && !chromatic) {
      book.place(swatch, 'surface', 1);
      return true;
    }
    return false;
  };

  // `body` is a ground, not text, when its note says so or some text reads on it.
  const bodyIsGround = (swatch: Swatch, short: string): boolean => {
    if (short !== 'body') return false;
    if (book.said(swatch.name) !== undefined) return true;
    const ground = solid(swatch.value);
    return swatches.some((other) => other !== swatch && isTextName(book.short(other.name)) && contrast(over(other.value, ground), ground) >= 4.5);
  };

  const placeGround = (swatch: Swatch, short: string): void => {
    const note = book.said(swatch.name);
    const told = note === 'background' && !saysPageGround(book.note(swatch.name) ?? '') ? undefined : note;
    const raised = RAISED.test(short);
    const role: ColorRole = told === 'background' || told === 'surface' || told === 'inverse' ? told : raised ? 'surface' : 'background';
    let rank: number;
    if (told === role) rank = role === 'background' && raised ? 1.5 : 0;
    else if (role !== 'background') rank = 1;
    else rank = GROUND_END.test(short) ? 0.9 : extendsName(short) ? 1.5 : 1;
    book.place(swatch, role, rank);
  };

  // Colors whose usage note names a role.
  const byNote = (swatch: Swatch): boolean => {
    const short = book.short(swatch.name);
    if (short.startsWith('on-') || SOFT.test(short)) return false;
    const note = book.note(swatch.name) ?? '';
    const own = solid(swatch.value);
    const said = book.said(swatch.name);
    const role = said === 'background' && isChromatic(own) && !saysPageGround(note) ? usageRole(note, 'background') : said;
    const hasOn = shorts.has('on-' + short);
    if (role === 'status') book.placeStatus(swatch, statusMeaning(note.toLowerCase().replace(/[^a-z]+/g, '-')));
    else if ((role === 'background' || role === 'surface') && hasAlpha(swatch.value)) book.place(swatch, 'other', 2);
    else if (role !== undefined && !(hasOn && role !== 'accent')) {
      let rank = 2;
      if (role === 'accent' && REVERSED(short)) rank = 6;
      else if (role === 'background') rank = saysPageGround(note) ? (RAISED.test(short) ? 2.5 : 2) : GROUND_RANK_LIMIT;
      book.place(swatch, role as ColorRole, rank);
    } else if (hasOn && isChromatic(own)) book.place(swatch, 'accent', 3);
    else return false;
    return true;
  };

  // Colors drawn on, or tinting, a color already placed.
  const byPair = (swatch: Swatch): boolean => {
    const short = book.short(swatch.name);
    const under = book.under(swatch);
    const base = under ?? short.replace(SOFT, '');
    const baseRole = book.at(base)?.role;
    if (baseRole === 'status') {
      book.placeStatus(swatch, book.meaningAt(base));
      return true;
    }
    if (under !== undefined && toneLead(short) && short.split('-')[0] === base.split('-')[0]) return false;
    if (under !== undefined && baseRole !== undefined) {
      const rest = short.startsWith(base + '-') ? short.slice(base.length) : short;
      let role: ColorRole = 'text';
      if (baseRole === 'accent') role = 'on-accent';
      else if (baseRole === 'inverse') role = 'on-inverse';
      else if (baseRole === 'muted' || MUTED.test(rest) || short.endsWith('-variant')) role = 'muted';
      const color = book.place(swatch, role, baseRole === 'accent-soft' || baseRole === 'border' ? 2 : 1);
      if (color !== undefined) book.onTop.set(color, base);
      return true;
    }
    if (under === undefined && baseRole === 'accent') {
      book.place(swatch, 'accent-soft', 0);
      return true;
    }
    return false;
  };

  const left = swatches.filter((swatch) => !byWord(swatch)).filter((swatch) => !byNote(swatch)).filter((swatch) => !byPair(swatch));

  // Within a numbered family, a second shade of text is muted text, a second ground a surface.
  const firstOfFamily = new Map<string, LookColor>();
  for (const color of book.placed) {
    if (!hasStep(book.short(color.name))) continue;
    const family = book.family(color.name);
    const head = book.at(family);
    const first = firstOfFamily.get(family) ?? (head?.role === color.role ? head : undefined);
    if (first === undefined) firstOfFamily.set(family, color);
    else if (color.role === 'text' && color.value !== first.value) color.role = 'muted';
    else if (color.role === 'background' && color.rank >= 1 && color.value !== first.value) color.role = 'surface';
  }
  for (const color of book.placed) {
    if (color.role === 'accent' && SECOND.test(`${book.note(color.name) ?? ''} ${book.short(color.name)}`)) color.rank += 3;
  }
  return left;
}

/* ------------------------------ the ground -------------------------------- */

const MODE_WORDS = new Set(['dark', 'night', 'black', 'dim', 'light', 'day', 'white', 'dawn']);
const DARK_WORDS = new Set(['dark', 'night', 'black', 'dim']);

/** `webDark` as `web Dark`. */
function spacedCamel(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (i > 0 && /[A-Z]/.test(char) && /[a-z]/.test(text[i - 1]!)) out += ' ';
    out += char;
  }
  return out;
}

/** Light or dark, as a theme's id and name say; the last such word decides. */
export function themeMode(id: string, name: string): 'light' | 'dark' | undefined {
  const words = spacedCamel(`${id} ${name}`).toLowerCase().split(/[^a-z]+/);
  let last: string | undefined;
  for (const word of words) {
    if (MODE_WORDS.has(word)) last = word;
    else if (word === 'dimmed' || ['dark', 'night', 'black'].some((part) => word.includes(part))) last = 'dark';
  }
  if (last === undefined) return undefined;
  return DARK_WORDS.has(last) ? 'dark' : 'light';
}

/** Ground words a background name can start with, and how plain each spelling is. */
const GROUND_HEADS = new Set(['background', 'bg', 'page', 'canvas', 'paper', 'ground', 'surface', 'base']);
function groundNameOrder(short: string): number {
  const head = GROUND_HEADS.has(short.split('-')[0]!);
  if (short.includes('-')) return head ? 2 : 4;
  if (!head) return 3;
  return short === 'surface' || short === 'base' ? 1 : 0;
}

/**
 * The page background of a theme: the first named background that its text
 * reads on, else the lightest (or darkest, in a dark theme) plain ground
 * that text reads well on.
 */
export function pickGround(named: readonly string[], grounds: readonly { value: string; ground: boolean }[], texts: readonly string[], mode: 'light' | 'dark' | undefined): string {
  const midTone = (color: string): boolean => !isChromatic(color) && contrast(color, '#ffffff') >= 3 && contrast(color, '#000000') >= 3;
  const wrongMode = (color: string): boolean => mode !== undefined && isDark(color) !== (mode === 'dark');
  const textReads = (color: string, least: number): boolean => texts.length === 0 || texts.some((text) => contrast(over(text, color), color) >= least);
  const trusted = texts.length > 0;
  const first = named.find((color) => !midTone(color) && (trusted || !wrongMode(color))) ?? named.find((color) => !midTone(color));
  if (first !== undefined && textReads(first, 3) && (trusted || !wrongMode(first))) return first;
  const sign = mode === 'dark' ? 1 : -1;
  const pool = grounds
    .filter((each) => first === undefined || trusted || each.ground)
    .map((each) => each.value)
    .sort((a, b) => sign * (luminance(a) - luminance(b)));
  return pool.find((color) => !midTone(color) && !wrongMode(color) && textReads(color, 7)) ?? first ?? pool[0] ?? (mode === 'dark' ? '#000000' : '#ffffff');
}

/* ---------------------------- placing by contrast ------------------------- */

const LABEL_PART = asPart(['label', 'labels']);
const PRIMARY_INK = primaryPart('text copy ink label', '$');
const AT_PERCENT = new RegExp('\\bat (\\d{1,2})' + ' ?%', 'i');

/** Corrects name-based roles by how each color reads on the ground. */
function checkAgainstGround(book: Ledger, ground: string): void {
  const { placed } = book;
  for (const color of placed) {
    if (color.role !== 'border') continue;
    const percent = AT_PERCENT.exec(book.note(color.name) ?? '')?.[1];
    if (percent !== undefined && !hasAlpha(color.value)) color.value += Math.round((Number(percent) / 100) * 255).toString(16).padStart(2, '0');
  }
  const vividFamilies = new Set(placed.filter((color) => color.role === 'accent' && isChromatic(solid(color.value))).map((color) => book.family(color.name)));
  for (const color of placed) correctOne(book, color, ground, vividFamilies);

  const hasRealAccent = placed.some((color) => color.role === 'accent' && (isChromatic(solid(color.value)) || contrast(solid(color.value), ground) >= 7));
  if (hasRealAccent) {
    for (const color of placed) {
      if (color.role !== 'accent') continue;
      const own = solid(color.value);
      const dull = chroma(own) < 0.02 || (color.rank >= MAX_PRIMARY_RANK && !isChromatic(own));
      if (dull && contrast(own, ground) < 7) demote(color, 'other');
    }
  }
  for (const color of placed) if (color.role === 'accent-soft' && contrast(solid(color.value), ground) >= 3) color.rank += 3;

  const text = placed.filter((color) => color.role === 'text').sort(byRank)[0];
  const textContrast = text === undefined ? 21 : showing(text.value, ground);
  for (const color of placed) {
    if (color.role !== 'muted' || color.rank >= DEMOTED_RANK) continue;
    const shown = showing(color.value, ground);
    if (DISABLED.test(book.short(color.name)) && shown < 3) color.rank += DEMOTED_RANK + 1;
    else if (shown < 3 || shown >= textContrast * 0.95) color.rank += 0.8;
  }
  for (const color of placed) {
    if (color.role === 'border' && color.rank < DEMOTED_RANK && book.short(color.name).includes('-') && showing(color.value, ground) >= 3) color.rank += 0.3;
  }
  rankAccentScales(book);
  for (const [color, base] of book.onTop) settlePair(book, color, base, ground);
}

function correctOne(book: Ledger, color: LookColor, ground: string, vividFamilies: ReadonlySet<string>): void {
  const own = solid(color.value);
  const { role } = color;
  const isGround = role === 'surface' || role === 'background';
  if (role === 'accent' && vividFamilies.has(book.family(color.name))) {
    color.role = nearTint(own, ground) ? 'accent-soft' : chroma(own) < 0.03 ? 'other' : 'accent';
  } else if (isGround && contrast(own, ground) >= 7) {
    color.role = 'inverse';
  } else if (role === 'inverse' && showing(color.value, ground) < 3) {
    demote(color, 'other');
  } else if (role === 'background' && color.rank >= 2 && isChromatic(own) && own !== ground) {
    demote(color, 'background');
  } else if (isGround && contrast(own, ground) >= 3) {
    demote(color, 'other');
  } else if (role === 'background' && color.rank >= 1 && own !== ground) {
    color.role = 'surface';
  } else if ((role === 'text' || role === 'muted' || role === 'accent') && !isChromatic(own) && showing(color.value, ground) < 1.5) {
    const short = book.short(color.name);
    if (PRIMARY_INK.test(short)) {
      color.role = 'on-accent';
      color.rank = 1 + (color.rank % 1);
    } else demote(color, isTextName(short) || (role === 'accent' && hasAlpha(color.value)) ? 'other' : 'surface');
  } else if (role === 'accent-soft' && chroma(own) < 0.008) {
    demote(color, contrast(own, ground) < 3 ? 'surface' : 'other');
  } else if (role === 'border' && color.rank >= 1 && showing(color.value, ground) >= 7) {
    demote(color, 'border');
  } else if (role === 'text' && color.rank < DEMOTED_RANK && isVivid(own) && showing(color.value, ground) < 7) {
    demote(color, 'text');
  } else if (role === 'text' && color.rank < DEMOTED_RANK && LABEL_PART.test(book.short(color.name)) && showing(color.value, ground) < 7) {
    color.role = 'muted';
  }
}

/**
 * A numbered accent scale of one hue (five steps or more) offers its most
 * vivid step first. When another primary accent of that hue exists, the
 * whole scale steps back behind it.
 */
function rankAccentScales(book: Ledger): void {
  const { placed } = book;
  const scales = new Map<string, LookColor[]>();
  for (const color of placed) {
    if ((color.role === 'accent' || color.role === 'accent-soft') && hasStep(book.short(color.name))) {
      const family = book.family(color.name);
      scales.set(family, [...(scales.get(family) ?? []), color]);
    }
  }
  for (const scale of scales.values()) {
    const vivid = scale.filter((color) => isChromatic(solid(color.value))).sort((a, b) => stepOf(book.short(a.name)) - stepOf(book.short(b.name)));
    if (scale.length < 5 || vivid.some((color, i) => i > 0 && hueGap(solid(color.value), solid(vivid[i - 1]!.value)) >= 30)) continue;
    const top = scale.filter((color) => color.role === 'accent').sort(byChroma)[0];
    const behind =
      top === undefined ||
      placed.some((color) => color.role === 'accent' && !scale.includes(color) && color.rank < MAX_PRIMARY_RANK && hueGap(solid(color.value), solid(top.value)) < 30);
    for (const role of ['accent', 'accent-soft'] as const) {
      const lead = scale.filter((color) => color.role === role).sort(byChroma)[0];
      for (const color of scale) {
        if (color.role !== role) continue;
        const whole = Math.floor(color.rank);
        const frac = color.rank % 1;
        if (behind) {
          const stepped = color.rank < MAX_PRIMARY_RANK ? Math.min(whole + 2, MAX_PRIMARY_RANK - 1) : whole + 2;
          color.rank = stepped + (color === lead ? 0 : 0.5) + frac / 2;
        } else color.rank = whole + 0.3 + (color === lead ? 0 : 0.4) + frac / 4;
      }
    }
  }
}

/** A color drawn on another takes its role from what it is drawn on. */
function settlePair(book: Ledger, color: LookColor, base: string, ground: string): void {
  const baseColor = book.at(base);
  const baseRole = baseColor?.role;
  if (baseRole === 'inverse' && (color.role === 'text' || color.role === 'surface')) {
    color.role = 'on-inverse';
    color.rank = 1 + (color.rank % 1);
  }
  if (baseRole === 'accent' && color.role === 'on-accent') color.rank = Math.floor(color.rank) + Math.min(baseColor!.rank, 9) / 10;
  else if (color.role === 'on-accent' && (baseRole === 'surface' || baseRole === 'background' || baseRole === 'accent-soft')) {
    color.role = showing(color.value, ground) >= 3 ? 'text' : 'other';
    color.rank = 2 + (color.rank % 1);
  }
}

/* ---------------------------- status by hue ------------------------------- */

/**
 * Red, amber and green colors left over become statuses when the theme has
 * an accent or names them like a traffic light. Without an accent, a lively
 * leftover is offered as the accent instead (returned).
 */
function statusByHue(book: Ledger, left: Swatch[], ground: string): Swatch | undefined {
  const { placed } = book;
  const lively = left.filter((swatch) => isChromatic(solid(swatch.value)) && !nearTint(solid(swatch.value), ground));
  const hasAccent = placed.some((color) => color.role === 'accent');
  const awayFromGround = lively.filter((swatch) => !(isChromatic(ground) && hueGap(solid(swatch.value), ground) < 30));
  const families = (list: readonly Swatch[]): number => new Set(list.map((swatch) => book.family(swatch.name))).size;
  const named = awayFromGround.filter((swatch) => hasOwnWord(book.family(swatch.name)));
  const namedPick = families(named) <= 7 ? named[0] : undefined;
  const leading = awayFromGround[0];
  const firstPick = leading !== undefined && leading === book.swatches[0] && !hasStep(book.short(leading.name)) && families(awayFromGround) <= 7 ? leading : undefined;
  let stand: Swatch | undefined;
  if (!hasAccent) {
    stand =
      firstPick ?? awayFromGround.filter((swatch) => namedPick !== undefined && book.family(swatch.name) === book.family(namedPick.name)).sort(byChroma)[0];
  }
  const nameIs = (test: RegExp): boolean => lively.some((swatch) => test.test(book.short(swatch.name)));
  const trafficLight =
    lively.some((swatch) => hueBand(solid(swatch.value), true) < 0) && TRAFFIC.filter(({ test }) => nameIs(test)).length >= 2 && nameIs(TRAFFIC[2]!.test);
  if (!hasAccent && !trafficLight) return stand;
  for (const { test, meaning, band } of TRAFFIC) {
    const taken = placed.some((color) => color.status?.meaning === meaning && color.status.part === 'base' && !nearTint(solid(color.value), ground));
    if (taken) continue;
    const pick = lively
      .filter((swatch) => swatch !== stand && left.includes(swatch) && test.test(book.short(swatch.name)) && hueBand(solid(swatch.value), true) === band)
      .sort(byChroma)[0];
    if (pick === undefined) continue;
    book.placeStatus(pick, meaning);
    left.splice(left.indexOf(pick), 1);
  }
  return stand;
}

/* ------------------------------- leftovers -------------------------------- */

/** The role a leftover color reads as against the ground. */
export function roleByContrast(short: string, value: string, ground: string, vividIsOther: boolean): ColorRole {
  const own = solid(value);
  const shown = showing(value, ground);
  const groundName = isSurfaceName(short);
  const textName = isTextName(short) && short !== 'body';
  if (isChromatic(own)) {
    if (nearTint(own, ground)) return 'accent-soft';
    return vividIsOther ? 'other' : 'accent';
  }
  if (shown >= 7) return groundName ? (hasAlpha(value) ? 'other' : 'inverse') : 'text';
  if (shown >= 3) return groundName ? 'other' : 'muted';
  if (textName || (groundName && hasAlpha(value))) return 'other';
  const beyondGround = isDark(ground) ? luminance(own) < luminance(ground) : luminance(own) > luminance(ground);
  if (shown >= 1.12 && !beyondGround && !(groundName && chroma(own) < 0.02 && shown < 1.6)) return 'border';
  return hasAlpha(value) ? 'other' : 'surface';
}

/** Grays fit an accent poorly, and so do status hues (when the theme has several hues) and state colors. */
function accentPenalty(own: string, short: string, value: string, manyHues: boolean): number {
  const dullness = Math.max(0, 0.4 - chroma(own)) / 2;
  const statusHue = manyHues && hueBand(own, true) >= 0 ? 0.5 : 0;
  const stateLike = STATE.test(short) || hasAlpha(value) ? 0.25 : 0;
  return dullness + statusHue + stateLike;
}

/** How poorly a leftover fits a role no named color took: added to its rank. */
export function fitPenalty(role: ColorRole, short: string, value: string, ground: string, accent: string | undefined, manyHues: boolean): number {
  const own = solid(value);
  const shown = showing(value, ground);
  switch (role) {
    case 'accent':
      return accentPenalty(own, short, value, manyHues);
    case 'text': {
      const reach = 1 - shown / 21;
      return Math.min(1, reach + 2 * chroma(own));
    }
    case 'muted':
      return Math.abs(shown - 5) / 10;
    case 'border':
      return Math.abs(shown - 1.4) / 10 + chroma(own) + (hasAlpha(value) ? 0.3 : 0);
    case 'surface':
      return chroma(own) * 5;
    case 'accent-soft':
      return accent === undefined ? 0 : hueGap(own, accent) / 400;
    default:
      return 0;
  }
}

function placeLeftovers(book: Ledger, left: readonly Swatch[], ground: string, stand: Swatch | undefined): void {
  const { placed } = book;
  const roles = new Set(placed.map((color) => color.role));
  const statusColors = new Set(placed.filter((color) => color.role === 'status').map((color) => solid(color.value)));
  const accent = placed.filter((color) => color.role === 'accent').sort(byRank).map((color) => solid(color.value))[0];
  const bands = new Set(
    book.swatches
      .filter((swatch) => !hasAlpha(swatch.value) && isChromatic(solid(swatch.value)) && !nearTint(solid(swatch.value), ground))
      .map((swatch) => hueBand(solid(swatch.value), true))
      .filter((band) => band >= 0),
  );
  const manyHues = bands.size >= 2;
  const added: [LookColor, string | undefined][] = [];
  for (const swatch of left) {
    const own = solid(swatch.value);
    const short = book.short(swatch.name);
    const band = hueBand(own, true);
    const statusLike = (band >= 0 && statusColors.has(own)) || (roles.has('accent') && TRAFFIC.some(({ test, band: at }) => test.test(short) && band === at));
    const role = roleByContrast(short, swatch.value, ground, statusLike);
    const penalty = roles.has(role) || swatch === stand ? 0 : fitPenalty(role, short, swatch.value, ground, accent, manyHues);
    const color = book.place(swatch, role, DEMOTED_RANK + penalty);
    if (color !== undefined) added.push([color, book.under(swatch)]);
  }
  for (const [color, base] of added) {
    const baseRole = book.at(base)?.role;
    if (baseRole === 'accent') color.role = 'on-accent';
    else if (baseRole === 'inverse') color.role = 'on-inverse';
    else if (base === undefined && (color.role === 'border' || color.role === 'surface')) {
      const short = book.short(color.name);
      if (SOFT.test(short) && book.at(short.replace(SOFT, ''))?.role === 'accent' && contrast(solid(color.value), ground) < 1.35) color.role = 'accent-soft';
    }
  }
}

/* -------------------------------- settling -------------------------------- */

function settle(book: Ledger, ground: string): void {
  const { placed } = book;
  const isOn = (color: LookColor): number => (book.short(color.name).startsWith('on-') ? 1 : 0);
  if (!placed.some((color) => color.role === 'background' && solid(color.value) === ground)) {
    const match = placed.filter((color) => color.role === 'surface' && solid(color.value) === ground).sort((a, b) => isOn(a) - isOn(b) || a.rank - b.rank)[0];
    if (match) match.role = 'background';
  }
  const faintBorders = placed.filter((color) => color.role === 'border' && color.rank >= DEMOTED_RANK).sort((a, b) => contrast(solid(a.value), ground) - contrast(solid(b.value), ground));
  if (!placed.some((color) => color.role === 'surface') && faintBorders.length >= 2 && contrast(solid(faintBorders[0]!.value), ground) < 1.5) faintBorders[0]!.role = 'surface';

  for (const color of placed) {
    if (color.status?.part === 'soft' && isVivid(solid(color.value)) && showing(color.value, ground) >= 3) {
      color.status = { ...color.status, part: 'base' };
      color.rank = color.rank + 0.5;
    }
  }
  for (const color of placed) {
    if (color.status?.part === 'base' && nearTint(solid(color.value), ground)) color.status = { ...color.status, part: 'soft' };
  }
  const meanings = new Set(placed.flatMap((color) => (color.status ? [color.status.meaning] : [])));
  for (const meaning of meanings) {
    const group = placed.filter((color) => color.status?.meaning === meaning);
    if (group.some((color) => color.status!.part === 'base')) continue;
    const lead = group
      .filter((color) => (color.status!.part === 'soft' || color.status!.part === 'text') && isVivid(solid(color.value)) && !nearTint(solid(color.value), ground))
      .sort(byChroma)[0];
    if (lead) lead.status = { meaning, part: 'base' };
  }
}

/* ---------------------------------- theme --------------------------------- */

const INK_OR_ON = new RegExp(`(^|-)(${words('text foreground fg ink copy label contrast')})$|^on-`);

/** One theme of a design system, read: each color with a role and rank, and whether the theme is dark. */
export function readThemeColors(id: string, name: string, swatches: readonly Swatch[], notes: ReadonlyMap<string, string>): LookTheme {
  const book = new Ledger(swatches, notes);
  const left = placeByName(book);
  const { placed } = book;
  const groundish = (swatch: Swatch): boolean => {
    const short = book.short(swatch.name);
    const role = book.at(short)?.role;
    return (role === undefined || role === 'background' || role === 'surface') && !INK_OR_ON.test(short);
  };
  const steppedHigh = (color: LookColor): number => Number(color.rank >= 1 && hasStep(book.short(color.name)));
  // Plain background names first, numbered steps of a ground scale last; the name decides only among near ties.
  const orderings: ((a: LookColor, b: LookColor) => number)[] = [
    (a, b) => steppedHigh(a) - steppedHigh(b),
    (a, b) => Math.floor(a.rank * 10) - Math.floor(b.rank * 10),
    (a, b) => (a.rank >= 0.9 && a.rank < 2 ? groundNameOrder(book.short(a.name)) - groundNameOrder(book.short(b.name)) : 0),
    (a, b) => a.rank - b.rank,
  ];
  const firstDifference = (a: LookColor, b: LookColor): number => {
    for (const order of orderings) {
      const difference = order(a, b);
      if (difference) return difference;
    }
    return 0;
  };
  const named = placed
    .filter((color) => color.role === 'background' && color.rank < GROUND_RANK_LIMIT)
    .sort(firstDifference)
    .map((color) => solid(color.value));
  const grounds = swatches
    .filter((swatch) => !hasAlpha(swatch.value) && !isChromatic(swatch.value) && groundish(swatch))
    .map((swatch) => ({ value: swatch.value, ground: isSurfaceName(book.short(swatch.name)) }));
  const texts = placed
    .filter((color) => color.role === 'text' && (color.rank < 1 || isSurfaceName(book.onTop.get(color) ?? '') || book.said(color.name) === 'text'))
    .map((color) => color.value);
  const ground = pickGround(named, grounds, texts, themeMode(id, name));
  checkAgainstGround(book, ground);
  const stand = statusByHue(book, left, ground);
  placeLeftovers(book, left, ground, stand);
  settle(book, ground);
  return { id, name, dark: isDark(ground), colors: placed.sort(byRank) };
}
