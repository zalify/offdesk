/**
 * Plans: for each slot of a reading, the color or text it becomes. A plan comes
 * from picking a look, editing one color row, or going back to the original.
 */

import { alphaOf, chroma, contrast, hasAlpha, hue, hueBand, hueCount, hueGap, isChromatic, isDark, labDistance, lightness, luminance, mix, nudge, over, solid, atTone } from './color.ts';
import type { ColorUse, FontFamily, TypeUse } from './analyze.ts';
import {
  altBase,
  isAlt,
  isHeadingRole,
  ORIGINAL_LOOK,
  pickTheme,
  slotRole,
  statusSlot,
  withRole,
  type ColorRole,
  type Look,
  type LookColor,
  type LookFamily,
  type LookRecord,
  type LookStyle,
  type LookTheme,
  type LookTypeStyle,
  type PlanFamily,
  type TextValue,
} from './look.ts';
import { MAX_LETTER_SPACING, MIN_LETTER_SPACING } from './memory.ts';
import { isGenericFace, isPlainFamily } from './names.ts';
import { familyKey, lookKey, useKey, type GroupedUse, type ReadingColor, type ReadStyle, type TextSlot } from './read.ts';

export type Why = 'kept' | 'same-role' | 'same-token' | 'derived' | 'remembered' | 'hand' | 'legibility';

export interface ColorStep {
  from: string;
  to: string;
  token?: string;
  why: Why;
}

export interface TextStep {
  from: TextValue;
  to: TextValue;
  token?: string;
  why: Why;
}

export interface Plan {
  from: string;
  /** The look this plan goes to; none for an edit that keeps the look. */
  to?: string;
  assign: Record<string, string>;
  textAssign: Record<string, string>;
  textOwn: Record<string, string[]>;
  colors: Record<string, ColorStep>;
  text: Record<string, TextStep>;
  faces: Record<string, PlanFamily>;
}

/** What a plan reads: an artboard's reading and the look it matched. */
export interface PlanInput {
  style: ReadStyle;
  from?: Look;
}

const own = <T>(record: Record<string, T> | undefined, key: string | undefined): T | undefined =>
  record !== undefined && key !== undefined && Object.hasOwn(record, key) ? record[key] : undefined;

const altOf = (id: string): string | undefined => (isAlt(id) ? altBase(id) : undefined);
const isOwnSlot = (id: string): boolean => /^own(-\d+)?$/.test(id);
const BLACK = '#000000';
const WHITE = '#ffffff';

function smallest<T>(list: readonly T[], score: (x: T) => number): T | undefined {
  let best: T | undefined;
  let low = Infinity;
  for (const x of list) {
    const s = score(x);
    if (s < low) {
      low = s;
      best = x;
    }
  }
  return best;
}

export const themeKeyOf = (style: LookStyle, theme: LookTheme | undefined): string => style.key + (theme !== undefined && style.themes.length > 1 ? '/' + theme.id : '');

const first = (theme: LookTheme | undefined, role: ColorRole): LookColor | undefined => withRole(theme, role)[0];

function fromLookOf(style: ReadStyle, from: LookStyle | undefined): string {
  return style.memory?.[0]?.look ?? (from !== undefined ? themeKeyOf(from, pickTheme(from, style.dark)) : ORIGINAL_LOOK);
}

/** A plan that keeps every slot as it is. */
export function keepPlan(style: ReadStyle, from: LookStyle | undefined, strays: boolean): Plan {
  const text: Record<string, TextStep> = {};
  for (const slot of style.text) {
    const look = textOf(slot);
    text[slot.id] = { from: look, to: look, why: 'kept' };
  }
  return {
    from: fromLookOf(style, from),
    assign: Object.fromEntries(style.uses.filter((use) => strays || !use.stray).map((use) => [use.key, use.slot])),
    textAssign: Object.fromEntries(Object.entries(style.textAssign).filter(([key]) => strays || !style.textStrays.includes(key))),
    textOwn: style.textOwn,
    colors: Object.fromEntries(style.colors.map((color) => [color.id, { from: color.value, to: color.value, why: 'kept' as const }])),
    text,
    faces: {},
  };
}

function textOf(slot: TextSlot): TextValue {
  const { id: _id, role: _role, count: _count, ...look } = slot;
  return look;
}

/* --------------------------------- families -------------------------------- */


/** A look's family as a plan writes it: a generic face becomes no name; a named one keeps the first real fallback. */
export function planFamily(family: LookFamily): PlanFamily {
  if (isGenericFace(family.name, true)) return { name: '', generic: family.generic };
  const backup = family.stack
    .split(',')
    .slice(1, 8)
    .map((part) => part.trim().replace(/^["']|["']$/g, ''))
    .find((part) => !isGenericFace(part, true));
  return { name: family.name, generic: family.generic, ...(backup !== undefined ? { backup } : {}) };
}

function faceTally(text: Record<string, TextStep>, style: ReadStyle): Record<string, PlanFamily> {
  // For each face the artboard had, the face that most of its text moves to (the first one on a tie).
  const votes = new Map<string, { key: string; family: PlanFamily; n: number }[]>();
  for (const [id, { from, to }] of Object.entries(text)) {
    if (from.family === undefined || to.family === undefined) continue;
    const weight = style.text.find((slot) => slot.id === id)?.count ?? 1;
    const list = votes.get(familyKey(from.family)) ?? [];
    const key = familyKey(to.family);
    const entry = list.find((each) => each.key === key);
    if (entry === undefined) list.push({ key, family: to.family, n: weight });
    else Object.assign(entry, { family: to.family, n: entry.n + weight });
    votes.set(familyKey(from.family), list);
  }
  const faces: Record<string, PlanFamily> = {};
  for (const [key, list] of votes) faces[key] = list.reduce((best, each) => (each.n > best.n ? each : best)).family;
  return faces;
}

const roundTo = (x: number, step: number): number => Math.round(x / step) * step;

function planText(style: ReadStyle, look: LookStyle, remembered: LookRecord | undefined): Pick<Plan, 'text' | 'faces'> {
  const text: Record<string, TextStep> = {};
  const headingSizes = [...new Set(style.text.filter((slot) => isHeadingRole(slot.role)).map((slot) => slot.fontSize))].sort((a, b) => b - a);
  const steps: LookTypeStyle[] = look.headings.length > 0 ? look.headings : look.ladder.body !== undefined ? [look.ladder.body] : [];
  const stepFor = (size: number): LookTypeStyle | undefined => {
    const at = headingSizes.indexOf(size);
    return steps[Math.min(steps.length - 1, steps.length >= headingSizes.length ? at : Math.floor((at * steps.length) / Math.max(1, headingSizes.length)))];
  };
  const targetOf = (slot: TextSlot): LookTypeStyle | undefined => (isHeadingRole(slot.role) ? stepFor(slot.fontSize) : look.ladder[slot.role]);
  const two = style.families.heading !== undefined && style.families.body !== undefined && familyKey(style.families.heading) !== familyKey(style.families.body);
  const bodySize = style.text.find((slot) => slot.id === 'body')?.fontSize ?? 32;
  for (const slot of style.text) {
    const was = textOf(slot);
    const target = targetOf(slot);
    const memory = own(remembered?.text, slot.id);
    if (memory !== undefined) {
      text[slot.id] = { from: was, to: memory, why: 'remembered' };
      continue;
    }
    if (target === undefined || was.family?.generic === 'mono') {
      text[slot.id] = { from: was, to: was, why: 'kept' };
      continue;
    }
    const family = two ? (familyKey(was.family) === familyKey(style.families.heading) ? look.families.heading : look.families.body) : target.family;
    const source =
      family === undefined || family.name === target.family?.name
        ? target
        : smallest(
            look.styles.filter((each) => each.family?.name === family.name),
            (each) => Math.abs(Math.log(each.fontSize / target.fontSize)),
          );
    const weight = source !== undefined ? Math.min(900, Math.max(100, roundTo(source.fontWeight, 100))) : was.fontWeight;
    const keepBold = was.fontWeight >= 600 && weight < 600 && slot.fontSize < 1.3 * bodySize;
    const planned = family !== undefined ? planFamily(family) : was.family;
    text[slot.id] = {
      from: was,
      to: {
        ...(planned !== undefined ? { family: planned } : {}),
        fontSize: slot.fontSize,
        fontWeight: keepBold ? was.fontWeight : weight,
        italic: was.italic || (source?.italic ?? false),
        lineHeight: was.lineHeight,
        letterSpacing: Math.min(MAX_LETTER_SPACING, Math.max(MIN_LETTER_SPACING, Number(((target.letterSpacing / target.fontSize) * slot.fontSize).toFixed(1)))),
        ...(was.textTransform !== undefined ? { textTransform: was.textTransform } : {}),
      },
      token: target.name,
      why: 'same-role',
    };
  }
  return { text, faces: faceTally(text, style) };
}

/* ------------------------------ looking a look ----------------------------- */

const isFill = (use: ColorUse): boolean => use.prop === 'fill' || use.prop === 'ground';

/** The plan that takes the reading to a theme of the look. */
export function planForLook(style: ReadStyle, look: LookStyle, from: LookStyle | undefined, themeId?: string): Plan {
  const theme = pickTheme(look, style.dark, themeId);
  const other = look.themes.find((each) => theme !== undefined && each.dark !== theme.dark);
  const key = themeKeyOf(look, theme);
  const remembered = style.memory?.find((record) => record.look === key);
  const older = style.memory?.[1]?.colors;
  const oldGround = solid(style.colors.find((color) => color.id === 'background')?.value ?? (style.dark ? BLACK : WHITE));
  const ground = solid((first(theme, 'background') ?? first(theme, 'surface'))?.value ?? oldGround);
  const ink = solid((first(theme, 'text') ?? withRole(theme, 'inverse').find((color) => contrast(solid(color.value), ground) >= 7))?.value ?? (isDark(ground) ? WHITE : BLACK));
  const firstInverse = style.colors.find((color) => color.role === 'inverse');
  const accentsOfTheme = withRole(theme, 'accent');
  const textAsInverse = (color: LookColor): boolean =>
    firstInverse !== undefined &&
    color.value === solid(color.value) &&
    contrast(color.value, ground) >= 7 &&
    isDark(color.value) === isDark(solid(own(older, firstInverse.id) ?? firstInverse.value)) &&
    accentsOfTheme.length > 0 &&
    !accentsOfTheme.some((accent) => solid(accent.value) === color.value);
  const inverse = first(theme, 'inverse') ?? first(other, 'background') ?? first(other, 'surface') ?? withRole(theme, 'text').find(textAsInverse);
  const hasInverse = first(theme, 'inverse') !== undefined;
  const noInverse = inverse === undefined;
  const surface = withRole(theme, 'surface').find((color) => labDistance(over(color.value, ground), ground) >= 2);
  const raised = solid(surface?.value ?? mix(ground, ink, 0.08));
  const oldPage = solid(own(older, 'background') ?? oldGround);
  const kept = keepPlan(style, from, true);
  const colors: Record<string, ColorStep> = {};
  const plannedAccents = (): string[] => style.colors.filter((color) => color.role === 'accent' && !isAlt(color.id) && colors[color.id] !== undefined).map((color) => solid(colors[color.id]!.to));
  const closest = (list: readonly LookColor[], under: string, target: number): LookColor | undefined =>
    smallest(list, (color) => Math.abs(Math.log(contrast(over(color.value, under), under) / target)) + color.rank / 100);
  const statusFor = (id: string): LookColor | undefined => withRole(theme, 'status').find((color) => statusSlot(color) === id.replace(/-\d+$/, ''));
  const fromStatuses = (dark: boolean): string[] => (from?.themes ?? []).filter((each) => each.dark === dark).flatMap((each) => withRole(each, 'status').map((color) => solid(color.value)));
  const foreign = (hex: string): boolean => !fromStatuses(style.dark).includes(hex) && fromStatuses(!style.dark).includes(hex);
  const statuses = style.colors.filter((color) => color.role === 'status' && !isAlt(color.id));
  const flipped = statuses.filter((color) => foreign(solid(color.value)));
  const allMapped = (list: readonly ReadingColor[]): boolean => list.every((color) => statusFor(color.id) !== undefined);
  const statusOk = allMapped(flipped.length < statuses.length ? statuses.filter((color) => !flipped.includes(color)) : flipped);
  // Plain slots first, then the ones derived from an accent, then alternates and mixes, which follow the others.
  const LATE = new Set<ColorRole>(['on-accent', 'accent-soft', 'inverse-accent']);
  const weight = (color: ReadingColor): number => (isAlt(color.id) || color.mix !== undefined ? 10 : 0) + Number(LATE.has(color.role));

  for (const color of [...style.colors].sort((a, b) => weight(a) - weight(b))) {
    const set = (token: LookColor | undefined, to: string, why: Why = 'derived'): void => {
      colors[color.id] = token !== undefined ? { from: color.value, to: token.value, token: token.name, why: 'same-role' } : { from: color.value, to, why };
    };
    const choices = withRole(theme, color.role);
    const onInverse = solid((noInverse ? undefined : inverse?.value) ?? raised);
    const inverseGround = solid(style.colors.find((each) => each.role === 'inverse')?.value ?? (style.dark ? WHITE : BLACK));
    const hex = solid(color.value);
    const memory = own(remembered?.colors, color.id);
    const original = own(older, color.id) ?? color.value;
    const altPlan = own(colors, altOf(color.id));
    const sameToken = color.token !== undefined && color.role !== 'status' ? choices.find((each) => each.name === color.token) : undefined;
    const [mixA, mixB] = [own(colors, color.mix?.a), own(colors, color.mix?.b)];
    const hasChoices = choices.length > 0 || (color.role === 'on-inverse-muted' && withRole(other, 'muted').length > 0);
    if (memory !== undefined) colors[color.id] = { from: color.value, to: memory, why: 'remembered' };
    else if (altPlan !== undefined) colors[color.id] = { ...altPlan, from: color.value };
    else if (sameToken !== undefined) colors[color.id] = { from: color.value, to: sameToken.value, token: sameToken.name, why: 'same-token' };
    else if (color.mix !== undefined && mixA !== undefined && mixB !== undefined && (color.id !== color.role || !hasChoices)) set(undefined, mix(solid(mixA.to), solid(mixB.to), color.mix.t));
    else if (color.role === 'background') set(choices[0], ground);
    else if (color.role === 'text') set(closest(choices, ground, contrast(solid(original), oldPage)), ink);
    else if (color.role === 'surface' || color.role === 'muted' || color.role === 'border')
      set(closest(choices, ground, contrast(over(original, oldPage), oldPage)), mix(ground, ink, color.role === 'surface' ? 0.04 : color.role === 'border' ? 0.14 : 0.62));
    else if (color.role === 'accent') planAccent(color, original, hex, choices, set);
    else if (color.role === 'accent-soft') {
      const near = smallest(
        style.colors.filter((each) => each.role === 'accent' && colors[each.id] !== undefined),
        (each) => hueGap(solid(each.value), hex),
      );
      const base = near !== undefined ? solid(colors[near.id]!.to) : ink;
      set(
        isChromatic(base)
          ? smallest(
              choices.filter((each) => hueGap(solid(each.value), base) < 40),
              (each) => hueGap(solid(each.value), base),
            )
          : choices[0],
        mix(ground, base, 0.12),
      );
    } else if (color.role === 'on-accent') {
      const lead = plannedAccents()[0] ?? ink;
      set(choices[0], [ground, ink, solid(first(theme, 'on-inverse')?.value ?? ground)].sort((a, b) => contrast(b, lead) - contrast(a, lead))[0]!);
    } else if (color.role === 'inverse') set((noInverse ? undefined : inverse) ?? surface, raised);
    else if (color.role === 'on-inverse') set(noInverse ? first(theme, 'text') : (choices[0] ?? first(other, 'text')), noInverse ? ink : ground);
    else if (color.role === 'on-inverse-muted')
      set(
        closest(noInverse ? withRole(theme, 'muted') : choices.length > 0 ? choices : withRole(other, 'muted'), onInverse, contrast(hex, inverseGround)),
        mix(noInverse ? ink : ground, onInverse, 0.35),
      );
    else if (color.role === 'inverse-accent') {
      const near = smallest(
        style.colors.filter((each) => each.role === 'accent' && !isAlt(each.id) && colors[each.id] !== undefined),
        (each) => hueGap(solid(each.value), hex),
      );
      const accent =
        near !== undefined
          ? solid(colors[near.id]!.to)
          : !noInverse && inverse?.role === 'text' && first(theme, 'accent') !== undefined
            ? solid(first(theme, 'accent')!.value)
            : undefined;
      set(
        (hasInverse ? undefined : first(other, 'accent')) ??
          accentsOfTheme.find(
            (each) => contrast(solid(each.value), onInverse) >= 3.8 && (accent === undefined || !isChromatic(accent) || hueGap(solid(each.value), accent) < 25),
          ),
        accent === undefined
          ? mix(ground, noInverse ? ink : ground, 0.5)
          : contrast(accent, onInverse) >= 4.5
            ? accent
            : nudge(accent, onInverse, 4.5, (x) => contrast(x, onInverse)),
      );
    } else if (color.role === 'status' && statusOk) set(flipped.includes(color) && !allMapped(flipped) ? undefined : statusFor(color.id), original);
    else set(undefined, original, 'kept');
  }

  function planAccent(color: ReadingColor, original: string, hex: string, choices: LookColor[], set: (token: LookColor | undefined, to: string, why?: Why) => void): void {
    const was = (id: string, value: string): string => solid(own(older, id) ?? value);
    const me = solid(original);
    const plain = color.token === undefined && hex === me;
    const sibling = style.colors.find(
      (each) => each !== color && each.role === 'accent' && colors[each.id] !== undefined && !isAlt(each.id) && hueGap(was(each.id, each.value), me) < 25,
    );
    const banded = hueBand(me, plain) >= 0;
    const placed = plannedAccents();
    const oldContrast = contrast(me, oldPage);
    const series =
      placed.length === 0 || banded
        ? []
        : withRole(theme, 'other').filter(
            (each) =>
              each.series === true &&
              hueBand(solid(each.value), true) < 0 &&
              Math.abs(Math.log(contrast(solid(each.value), ground) / oldContrast)) < 0.4 &&
              !style.colors.some((x) => solid(x.value) === solid(each.value)),
          );
    const token = [...choices.filter((each) => placed.length === 0 || each.rank < 20 || hueBand(solid(each.value)) < 0), ...series].find((each) =>
      placed.every((x) => (isChromatic(x) && isChromatic(solid(each.value)) ? hueGap(x, solid(each.value)) >= 30 : labDistance(x, solid(each.value)) > 8)),
    );
    if (sibling !== undefined) {
      const theirs = lightness(was(sibling.id, sibling.value));
      const mine = lightness(me);
      const theirTo = solid(colors[sibling.id]!.to);
      const onlyFills = style.uses.filter((use) => use.slot === color.id).every((use) => use.prop === 'fill');
      if (Math.abs(mine - theirs) < (onlyFills ? 0.08 : 0.15)) {
        colors[color.id] = { ...colors[sibling.id]!, from: color.value };
        return;
      }
      const lighter = mine > theirs;
      const amount = Math.min(0.8, lighter ? (mine - theirs) / (1 - theirs) : (theirs - mine) / theirs);
      const tries = [amount, amount + 0.15, amount + 0.3].map((t) => mix(theirTo, lighter ? WHITE : BLACK, Math.min(0.9, t)));
      set(
        undefined,
        tries.find((x) => placed.every((p) => labDistance(p, x) > 5)) ?? tries[0]!,
      );
      return;
    }
    if (token !== undefined) return set(token, '');
    if (placed.length === 0) return set(undefined, ink);
    const lead = placed[0]!;
    const fills = style.uses.some((use) => use.slot === color.id && isFill(use));
    const onIt = [...new Map(style.uses.filter((use) => use.prop === 'text' && use.on === hex).map((use) => [useKey(use), use])).values()];
    const lighterText = onIt.filter((use) => luminance(solid(own(older, use.slot) ?? own(older, altOf(use.slot)) ?? use.value)) > luminance(me)).length * 2 > onIt.length;
    const toneScore = (tone: string): number =>
      fills ? (onIt.length > 0 ? +((tone === BLACK) !== lighterText) : Math.abs(lightness(mix(lead, tone, 0.35)) - lightness(me))) : -contrast(mix(lead, tone, 0.35), ground);
    const tones = [BLACK, WHITE].sort((a, b) => toneScore(a) - toneScore(b)).slice(0, fills ? 1 : 2);
    const shades = tones.flatMap((tone) => [0.35, 0.6].map((t) => mix(lead, tone, t)));
    const lively = (x: string): boolean => (fills ? chroma(x) >= 0.055 : isChromatic(x));
    const tints = oldContrast < 2 && chroma(me) < 0.1 ? [0.12, 0.2, 0.3, 0.4].map((t) => mix(ground, lead, t)) : [];
    const farFromPlaced = (x: string): number => Math.min(...plannedAccents().map((p) => labDistance(p, x)));
    const tint =
      smallest(
        tints.filter((x) => farFromPlaced(x) > 10),
        (x) => Math.abs(Math.log(contrast(x, ground) / oldContrast)),
      ) ?? smallest(tints, (x) => -farFromPlaced(x));
    const onAccent = solid(first(theme, 'on-accent')?.value ?? (contrast(ground, lead) > contrast(ink, lead) ? ground : ink));
    const avoid = fills ? [] : [ink, ...withRole(theme, 'muted').map((x) => solid(x.value))];
    const others = style.colors.filter((x) => (x.role === 'other' || x.role === 'status') && !isAlt(x.id)).map((x) => was(x.id, x.value)).filter(isChromatic);
    const turn = (extra: readonly string[]): string | undefined =>
      smallest(
        Array.from({ length: isChromatic(lead) ? 76 : 0 }, (_, i) => atTone(lead, 0.18 + i / 100, chroma(lead) * 1.5)).filter(
          (x) =>
            isChromatic(x) &&
            tones.includes(luminance(x) < luminance(lead) ? BLACK : WHITE) &&
            [...plannedAccents(), ...avoid, ...extra].every((p) => labDistance(p, x) > 16) &&
            contrast(x, ground) >= (fills ? 1.5 : 3) &&
            (onIt.length === 0 || contrast(x, onAccent) >= 4.5),
        ),
        (x) => -chroma(x),
      );
    const picked = banded
      ? undefined
      : (tint ?? turn(others) ?? turn([]) ?? shades.find((x) => lively(x) && plannedAccents().every((p) => labDistance(p, x) > 10) && contrast(x, ground) >= 1.5));
    set(undefined, picked ?? original, picked !== undefined ? 'derived' : 'kept');
  }

  for (const color of style.colors) {
    const step = colors[color.id]!;
    if (color.role !== 'surface' || step.why === 'remembered' || labDistance(solid(color.value), oldGround) < 2 || labDistance(over(step.to, ground), ground) >= 2) continue;
    colors[color.id] = surface !== undefined ? { from: color.value, to: surface.value, token: surface.name, why: 'same-role' } : { from: color.value, to: mix(ground, ink, 0.05), why: 'derived' };
  }
  const plan: Plan = { ...kept, to: key, colors, ...planText(style, look, remembered) };
  legible(style, plan, theme, other);
  return dropSameAlts(plan);
}

/* -------------------------------- legibility ------------------------------- */

const TEXTISH: readonly ColorRole[] = ['text', 'muted', 'on-accent', 'on-inverse', 'on-inverse-muted', 'background', 'surface'];

/** Gives text (and colored fills) that a plan would make hard to read a legible alternate slot. */
function legible(style: ReadStyle, plan: Plan, theme: LookTheme | undefined, other: LookTheme | undefined): void {
  const { assign, colors } = plan;
  const older = style.memory?.[1]?.colors;
  const was = (slot: string | undefined): string | undefined => (slot === undefined ? undefined : (own(older, slot) ?? own(older, altOf(slot))));
  const paper = solid(own(colors, 'background')?.to ?? WHITE);
  const leadAccent = style.colors.find((color) => color.role === 'accent' && !isAlt(color.id));
  const vividAccent = isChromatic(solid(own(colors, leadAccent?.id)?.to ?? BLACK));
  const grounds = new Map<string, string[]>();
  const regroup = (): void => {
    grounds.clear();
    const rank = (use: GroupedUse, id: string): number => (isOwnSlot(id) ? 3 : slotRole(id) === 'background' ? 0 : use.prop === 'ground' ? 1 : 2);
    const entries = style.uses.filter(isFill).map((use) => ({ hex: solid(use.value), id: own(assign, use.key) ?? use.slot, use }));
    for (const { hex, id } of entries.sort((a, b) => rank(a.use, a.id) - rank(b.use, b.id))) {
      const list = grounds.get(hex) ?? [];
      if (!list.includes(id) && !(isOwnSlot(id) && list.length > 0)) grounds.set(hex, [...list, id]);
    }
  };
  regroup();
  const isGroundHex = new Set(style.uses.map((use) => use.on ?? ''));
  const order = (use: GroupedUse): number => (use.prop === 'text' ? 2 : isGroundHex.has(solid(use.value)) ? 0 : 1);
  const changed = new Set<string>();
  for (const use of [...style.uses].sort((a, b) => order(a) - order(b))) {
    if (changed.has(use.on ?? '')) {
      regroup();
      changed.clear();
    }
    const ids = [...(grounds.get(use.on ?? '') ?? [])];
    const under = ids.flatMap((id) => own(colors, id) ?? []);
    const step = own(colors, use.slot);
    const coloredFill = use.prop === 'fill' && isChromatic(solid(use.value));
    if ((use.prop !== 'text' && !coloredFill) || use.on === undefined || under.length === 0 || step === undefined || step.why === 'remembered' || own(assign, use.key) === undefined) continue;
    const alpha = alphaOf(use.value);
    const on = use.on;
    const measure = (x: string, g: string): number => contrast(over(solid(x) + (alpha !== '' ? alpha : alphaOf(x)), g), g);
    const [mine, theirs] = [was(use.slot), was(ids[0])];
    const before = mine !== undefined && theirs !== undefined ? contrast(over(solid(mine) + alpha, solid(theirs)), solid(theirs)) : contrast(over(use.value, on), on);
    const role = slotRole(use.slot);
    const base = altOf(use.slot) ?? use.slot;
    const baseWhy = role === 'accent' && use.prop === 'text' && before >= 3 ? own(colors, base)?.why : undefined;
    const floor = baseWhy === 'derived' ? (use.small === true ? 4.5 : Math.min(0.85 * before, 4.5)) : baseWhy === 'kept' && !vividAccent ? 4.5 : 0;
    const need = Math.max(floor, Math.min((role === 'status' && !coloredFill && step.why === 'same-role' ? 1 : 0.85) * before, coloredFill ? 1.2 : use.small === true ? 4.5 : 3));
    const accentish = role === 'accent' || role === 'inverse-accent';
    const taken = (x: string): boolean => Object.entries(colors).some(([id, each]) => (altOf(id) ?? id) !== base && solid(each.to) === solid(x));
    const attempt = (list: ColorStep[], several: boolean): string | undefined => {
      const backs = list.map((each) => over(each.to, paper));
      const worst = (x: string): number => Math.min(...backs.map((g) => measure(x, g)));
      if (worst(step.to) >= need) return undefined;
      const lowest = [...backs].sort((a, b) => measure(step.to, a) - measure(step.to, b))[0]!;
      const twin =
        step.token === undefined || !(accentish || role === 'muted' || role === 'text' || role === 'status')
          ? undefined
          : other?.colors.find((each) => each.name === step.token && worst(each.value) >= need && !(accentish && taken(each.value)))?.value;
      const fitsRole = (each: LookColor): boolean => {
        if (accentish) return each.asText === true && !taken(each.value);
        if (role === 'status') return step.token !== undefined && statusSlot(each) === `${base.replace(/-\d+$/, '')}-text`;
        return role === 'muted' || role === 'text';
      };
      let pick: string | undefined;
      if (!coloredFill) {
        pick = twin;
        let weakest = Infinity;
        if (pick === undefined)
          for (const each of withRole(theme, accentish ? 'accent' : role)) {
            const score = worst(each.value);
            if (fitsRole(each) && score >= need && score < weakest) [pick, weakest] = [each.value, score];
          }
      }
      if (pick !== undefined) return pick;
      // Text that follows the system on grounds that follow it too stays put when it nearly passes.
      const accentName = first(theme, 'accent')?.name;
      const onSystemGrounds = list.every((each) => each.token !== undefined && (role !== 'on-accent' || each.token === accentName));
      const tokenText = !coloredFill && step.token !== undefined && TEXTISH.includes(role);
      if (tokenText && onSystemGrounds && worst(step.to) >= 0.85 * need) return undefined;
      const nudged = coloredFill || isChromatic(solid(step.to)) || role === 'muted' || role === 'on-inverse-muted' ? nudge(step.to, lowest, need, worst) : undefined;
      if (nudged !== undefined && (coloredFill || worst(nudged) >= need)) return nudged;
      if (several) return '';
      const lighter = luminance(solid(use.value)) > luminance(on);
      const usable = Object.entries(colors)
        .filter(([id]) => TEXTISH.includes(slotRole(id)))
        .map(([, each]) => over(each.to, lowest))
        .filter((x) => worst(x) >= need);
      const best = (list2: string[]): string | undefined => [...list2].sort((a, b) => worst(b) - worst(a))[0];
      return best(usable.filter((x) => luminance(over(x, lowest)) > luminance(lowest) === lighter)) ?? best(usable) ?? (worst(WHITE) >= worst(BLACK) ? WHITE : BLACK);
    };
    const tried = attempt(under, under.length > 1);
    const result = tried === '' ? attempt(under.slice(0, 1), false) : tried;
    if (result === undefined) continue;
    let id = base + '-alt';
    for (let n = 2; own(colors, id) !== undefined && colors[id]!.to !== result; n++) id = `${base}-alt${n}`;
    colors[id] = { from: step.from, to: result, why: 'legibility' };
    assign[use.key] = id;
    if (coloredFill) changed.add(solid(use.value));
  }
  for (const [id, step] of Object.entries(colors)) {
    const base = altOf(id);
    if (base === undefined || step.why !== 'legibility' || own(colors, base) === undefined) continue;
    const siblings = Object.keys(colors).filter((each) => each !== id && altOf(each) === base);
    const used = new Set(Object.values(assign));
    if ([base, ...siblings].some((each) => used.has(each))) continue;
    colors[base] = { from: colors[base]!.from, to: step.to, why: 'legibility' };
    for (const key of Object.keys(assign)) if (assign[key] === id) assign[key] = base;
    for (const each of [id, ...siblings]) delete colors[each];
  }
}

/** Drops alternates that ended up the same as their slot. */
function dropSameAlts(plan: Plan): Plan {
  const alpha = (step: ColorStep | undefined): string | undefined => (step === undefined ? undefined : alphaOf(step.from));
  const same = Object.keys(plan.colors).filter((id) => {
    const base = own(plan.colors, altOf(id));
    return base !== undefined && base.to === plan.colors[id]!.to && alpha(base) === alpha(plan.colors[id]);
  });
  if (same.length === 0) return plan;
  return {
    ...plan,
    assign: Object.fromEntries(Object.entries(plan.assign).map(([key, id]) => [key, same.includes(id) ? altBase(id) : id])),
    colors: Object.fromEntries(Object.entries(plan.colors).filter(([id]) => !same.includes(id))),
  };
}

/* ------------------------------ other plans ------------------------------- */

/** One color row changed by hand: every slot of the same role and color follows, and colors mixed from them. */
export function planEdit(style: ReadStyle, id: string, hex: string, from: LookStyle | undefined): Plan {
  const plan = keepPlan(style, from, false);
  const color = style.colors.find((each) => each.id === id);
  if (color === undefined) return plan;
  const ids = style.colors.filter((each) => each.role === color.role && each.value === color.value && isOwnSlot(each.id) === isOwnSlot(color.id)).map((each) => each.id);
  for (const each of ids) plan.colors[each] = { from: color.value, to: hex, why: 'hand' };
  for (const each of style.colors)
    if (each.mix !== undefined && each.role !== 'surface' && (ids.includes(each.mix.a) || ids.includes(each.mix.b)))
      plan.colors[each.id] = { from: each.value, to: mix(solid(plan.colors[each.mix.a]!.to), solid(plan.colors[each.mix.b]!.to), each.mix.t), why: 'derived' };
  return plan;
}

/** Back to how the artboard was before any look, when it remembers that. */
export function planOriginal(style: ReadStyle): Plan | undefined {
  const record = style.memory?.[1];
  if (record === undefined || record.look !== ORIGINAL_LOOK) return undefined;
  const plan = keepPlan(style, undefined, true);
  for (const [id, step] of Object.entries(plan.colors)) {
    const to = own(record.colors, id) ?? own(record.colors, altOf(id));
    if (to !== undefined) plan.colors[id] = { from: step.from, to, why: 'remembered' };
  }
  for (const [id, step] of Object.entries(plan.text)) {
    const to = own(record.text, id);
    if (to !== undefined) plan.text[id] = { from: step.from, to, why: 'remembered' };
  }
  return dropSameAlts({ ...plan, to: record.look, faces: faceTally(plan.text, style) });
}

/** The family stack a look writes for a family, or a generic stack. */
export function familyStack(family: FontFamily, looks: readonly Look[]): string {
  const found = looks
    .flatMap((look) => [...look.style.styles.flatMap((each) => each.family ?? []), ...Object.values(look.style.families)])
    .find((each) => (family.name !== '' ? each.name === family.name : isGenericFace(each.name) && each.generic === family.generic));
  return stackOf(found ?? (family.name !== '' ? { name: family.name, stack: '', generic: family.generic } : undefined)) ?? GENERIC_STACKS[family.generic];
}

export const GENERIC_STACKS: Record<FontFamily['generic'], string> = { sans: 'system-ui, sans-serif', serif: 'ui-serif, Georgia, serif', mono: 'ui-monospace, monospace' };
const GENERIC_WORD: Record<FontFamily['generic'], string> = { sans: 'sans-serif', serif: 'serif', mono: 'monospace' };
/** A character a written font stack may not hold. */
const OUTSIDE_STACK = /[^-\p{L}\p{N}\s_"',.]/u;

function balanced(text: string): boolean {
  let open: string | null = null;
  for (const ch of text) open = open === null ? (ch === '"' || ch === "'" ? ch : null) : ch === open ? null : open;
  return open === null;
}

const usableStack = (text: string): boolean =>
  text.length > 0 && [...text].length <= 200 && !OUTSIDE_STACK.test(text) && balanced(text) && (typeof CSS === 'undefined' || typeof CSS.supports !== 'function' || CSS.supports('font-family', text));

function stackOf(family: LookFamily | undefined): string | undefined {
  if (family === undefined) return undefined;
  if (usableStack(family.stack)) return family.stack;
  const named = `"${family.name.replace(/"/g, '')}", ${GENERIC_WORD[family.generic]}`;
  return family.name !== '' && usableStack(named) ? named : GENERIC_WORD[family.generic];
}


function mapFamilies(plan: Plan, map: (family: PlanFamily) => PlanFamily): Plan {
  const text: Record<string, TextStep> = {};
  for (const [id, step] of Object.entries(plan.text)) {
    const family = step.why === 'kept' ? undefined : step.to.family;
    text[id] = family === undefined ? step : { ...step, to: { ...step.to, family: map(family) } };
  }
  const faces: Record<string, PlanFamily> = {};
  for (const key of Object.keys(plan.faces)) faces[key] = map(plan.faces[key]!);
  return { ...plan, text, faces };
}

export function readingThemeId(input: PlanInput): string | undefined {
  return input.from === undefined ? undefined : pickTheme(input.from.style, input.style.dark, input.style.memory?.[0]?.look.split('/')[1])?.id;
}

/** The plan for picking a look (and one of its themes, or the one that fits). */
export function planLookFor(input: PlanInput, look: Look, themeId?: string): Plan {
  const remembered = input.style.memory?.find((record) => record.look.split('/')[0] === look.key)?.look.split('/')[1];
  const fromTheme = input.from?.style.themes.find((theme) => theme.id === readingThemeId(input));
  const theme = themeId ?? remembered ?? pickTheme(look.style, fromTheme?.dark ?? input.style.dark)?.id;
  const keepsName = (family: PlanFamily): boolean =>
    family.name === '' ||
    (isPlainFamily(family.name) &&
      familyStack(family, [look])
        .split(',', 1)[0]!
        .trim()
        .replace(/^["']|["']$/g, '') === family.name);
  return mapFamilies(planForLook(input.style, look.style, input.from?.style, theme), (family) => (keepsName(family) ? family : { name: '', generic: family.generic }));
}

export const planOriginalFor = (input: PlanInput): Plan | undefined => planOriginal(input.style);

export const planEditFor = (input: PlanInput, id: string, hex: string): Plan => planEdit(input.style, id, hex, input.from?.style);

export function planChanges(plan: Plan): boolean {
  return (
    plan.to !== undefined ||
    Object.values(plan.colors).some((step) => step.from !== step.to) ||
    Object.values(plan.text).some((step) => JSON.stringify(step.from) !== JSON.stringify(step.to))
  );
}

/** When one of several plans would keep a status color, every changing plan keeps all of them. */
const isStatusSlot = (id: string): boolean => id.startsWith('status-');

/** Some look change keeps a status color as it is: then every artboard keeps its status colors. */
export const keepsStatus = (plans: readonly Plan[]): boolean =>
  plans.some((plan) => plan.to !== undefined && Object.entries(plan.colors).some(([id, step]) => isStatusSlot(id) && step.why === 'kept'));

/** A look change that leaves the status colors it doesn't remember as they are. */
export function holdStatus(plan: Plan): Plan {
  if (plan.to === undefined) return plan;
  const colors: Record<string, ColorStep> = {};
  for (const [id, step] of Object.entries(plan.colors)) colors[id] = isStatusSlot(id) && step.why !== 'remembered' ? { from: step.from, to: step.from, why: 'kept' } : step;
  return { ...plan, colors };
}

export const keepStatuses = (plans: readonly Plan[]): Plan[] => (keepsStatus(plans) ? plans.map(holdStatus) : [...plans]);

/* ---------------------------- plans meet uses ----------------------------- */

/** What a color use becomes under a plan. */
export function plannedColor(plan: Plan, use: ColorUse): { value: string; slot: string } | undefined {
  const slot = own(plan.assign, useKey(use));
  const step = own(plan.colors, slot);
  if (slot === undefined || step === undefined) return undefined;
  const alpha = alphaOf(use.value);
  return { value: alpha === alphaOf(step.from) ? step.to : solid(step.to) + alpha, slot };
}

const markedKey = (use: TypeUse): string => (use.mark !== undefined ? use.mark + '!' : '') + lookKey(use);

/** What a piece of text becomes under a plan. */
export function plannedText(plan: Plan, use: TypeUse): { look: TextValue; slot?: string } | undefined {
  const { mark: _mark, ...look } = use as TypeUse & { role?: string };
  delete (look as { role?: string }).role;
  const slot = own(plan.textAssign, markedKey(use));
  const step = own(plan.text, slot);
  if (slot !== undefined && step !== undefined)
    return {
      look: { ...step.to, ...Object.fromEntries((own(plan.textOwn, markedKey(use)) ?? []).map((field) => [field, look[field as keyof typeof look]])) },
      slot,
    };
  const face = own(plan.faces, familyKey(use.family));
  return face !== undefined ? { look: { ...look, family: face } } : undefined;
}

/** The records an artboard keeps after a plan is applied. */
export function nextMemory(plan: Plan, records: readonly LookRecord[] | undefined, faces?: Record<string, PlanFamily>): LookRecord[] {
  const record = (side: 'from' | 'to', look: string): LookRecord => {
    const colors: Record<string, string> = {};
    for (const id of Object.keys(plan.colors)) if (!isOwnSlot(id)) colors[id] = plan.colors[id]![side];
    const text: Record<string, TextValue> = {};
    for (const id of Object.keys(plan.text)) text[id] = plan.text[id]![side];
    return { look, colors, text };
  };
  const after = record('to', plan.to ?? plan.from);
  if (plan.to === undefined || plan.to === plan.from) return [after, ...(records ?? []).slice(1)];
  // A new look keeps what the artboard was before its first look, unless the artboard goes back to that.
  const original = records?.[1] ?? Object.assign(record('from', plan.from), faces === undefined ? {} : { faces });
  return original.look === plan.to ? [after] : [after, original];
}

export { hasAlpha, hueCount, hue };
