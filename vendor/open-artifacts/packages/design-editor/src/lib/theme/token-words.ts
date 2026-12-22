/**
 * The words a design system's color and type tokens are named with, and the
 * questions the look reader asks of a name. Names here are already in
 * dash-separated lower case (see `shortNames` in `system-colors.ts`).
 */

import type { StatusMeaning, StatusPart } from './look.ts';

type Words = readonly string[];

const list = (words: string): string[] => words.trim().split(/\s+/);
const either = (words: Words): string => words.join('|');

/** A word between dashes, or at either end: `a-b-c` has `b`. */
export const asPart = (words: Words): RegExp => new RegExp(`(^|-)(${either(words)})(-|$)`);
/** A word between dashes that may carry a number: `chart2`. */
const asNumberedPart = (words: Words): RegExp => new RegExp(`(^|-)(${either(words)})\\d*(-|$)`);
/** A word that starts the name. */
const asLead = (words: Words): RegExp => new RegExp(`^(${either(words)})\\b`);
/** A word that ends the name, after a dash. */
export const asTail = (words: Words): RegExp => new RegExp(`-(${either(words)})$`);
/** Exactly one of the words. */
export const exactly = (words: Words): RegExp => new RegExp(`^(${either(words)})$`);
/** A word that ends the name, or is all of it. */
const asLastPart = (words: Words): RegExp => new RegExp(`(^|-)(${either(words)})$`);

/** Every dash-separated part is a number or passes one of the tests. */
export function madeOf(name: string, ...tests: readonly RegExp[]): boolean {
  return name.split('-').every((part) => /^\d+$/.test(part) || tests.some((test) => test.test(part)));
}

/** `-12` at the end: a step of a numbered scale. */
export const STEP = /-\d{1,4}$/;
export const hasStep = (name: string): boolean => STEP.test(name);
export const stepOf = (name: string): number => Number(/\d+$/.exec(name)?.[0]);
export const withoutStep = (name: string): string => name.replace(STEP, '');

const TEXT_WORDS = list('text txt fg foreground ink label content copy body heading headline title type');
const SURFACE_WORDS = list('surface bg background canvas page base paper layer card panel elevated raised ground fill');
const BORDER_WORDS = list('border bdr brd line divider outline stroke rule separator hairline keyline');

export const TEXT_NAME = asLead(TEXT_WORDS);
export const SURFACE_NAME = asLead(SURFACE_WORDS);
export const BORDER_NAME = asLead(BORDER_WORDS);
export const isTextName = (name: string): boolean => TEXT_NAME.test(name);
export const isSurfaceName = (name: string): boolean => SURFACE_NAME.test(name);
export const isBorderName = (name: string): boolean => BORDER_NAME.test(name);

export const MUTED = asPart(list('muted secondary tertiary quaternary subtle subtlest soft softer weak weaker light lighter lightest disabled placeholder dim dimmed quiet low meta caption helper help hint supporting subdued'));
export const RAISED = asPart(list('raised elevated card panel secondary tertiary quaternary alt subtle muted sunken overlay popover menu layer container variant dim bright lowest low high highest'));
export const EMPHASIS = asPart(list('emphasis bold strong solid fill filled'));
/** A soft or tinted variant of another color: `primary-soft`, `brand-bg`. */
export const SOFT = asLastPart(list('soft subtle wash tint weak container fixed bg background muted light lighter lt'));
export const STATE = new RegExp(`-(${either(list('hover hovered pressed active selected focus focused visited dragged checked disabled link fg foreground text'))})\\d*(-|$)`);
export const DISABLED = asPart(['disabled', 'placeholder']);
export const PLAIN = exactly(list('primary strong normal regular app window body slide layout inset deep'));
/** Ends with a part name: the color is one part of a pair or set. */
export const PART_SUFFIX = asTail(list('border divider outline stroke hairline separator line text foreground fg ink copy background bg surface canvas'));
export const DATA_SERIES = asNumberedPart(list('data dataviz viz chart charts series categorical category graph plot'));
export const CHART_FURNITURE = asPart(list('axis grid label labels legend tick ticks'));
export const SHADE = asPart(list('shadow scrim overlay backdrop blanket'));

/** Accent-like leading words, with how primary each one reads (lower is more). */
const ACCENT_WORDS: readonly [Words, number][] = [
  [['primary'], 0],
  [['brand'], 1],
  [['accent', 'acc'], 2],
  [list('action interactive cta theme main'), 3],
  [['highlight'], 4],
  [['secondary', 'tertiary'], 5],
  [['link', 'links', 'focus'], 6],
];
const ACCENT_TESTS = ACCENT_WORDS.map(([words, rank]) => ({ test: asLead(words), rank }));
export function accentRank(name: string): number | undefined {
  return ACCENT_TESTS.find(({ test }) => test.test(name))?.rank;
}
export const isAccentName = (name: string): boolean => accentRank(name) !== undefined;

/* --------------------------------- status --------------------------------- */

const STATUS_WORDS: readonly [Words, StatusMeaning][] = [
  [list('success positive good ok valid confirmed passed healthy'), 'good'],
  [list('warning warn wrn caution attention at-risk'), 'warn'],
  [list('danger error err negative critical destructive bad invalid fail failed failure'), 'bad'],
  [list('info information informational informative notice status-neutral state-neutral feedback-neutral neutral-status neutral-state'), 'info'],
  [['alert'], 'bad'],
];
const STATUS_TESTS = STATUS_WORDS.map(([words, meaning]) => ({ test: asPart(words), meaning }));
export function statusMeaning(name: string): StatusMeaning | undefined {
  return STATUS_TESTS.find(({ test }) => test.test(name))?.meaning;
}

const ON_PART = asPart(['on']);
const CONTRAST_END = asLastPart(['contrast']);
const PART_TESTS: readonly [(name: string) => boolean, StatusPart][] = [
  [(name) => ON_PART.test(name) || CONTRAST_END.test(name), 'on'],
  [(name) => asPart(list('ink text fg foreground')).test(name), 'text'],
  [(name) => EMPHASIS.test(name), 'base'],
  [(name) => SOFT.test(name) || SURFACE_NAME.test(name) || asPart(['surface', 'container']).test(name), 'soft'],
];
export const statusPart = (name: string): StatusPart => PART_TESTS.find(([test]) => test(name))?.[1] ?? 'base';

/** Red, amber and green names, with the meaning and status hue band each stands for. */
export const TRAFFIC: readonly { test: RegExp; meaning: StatusMeaning; band: number }[] = [
  { test: asNumberedPart(['red']), meaning: 'bad', band: 0 },
  { test: asNumberedPart(['amber', 'yellow', 'orange']), meaning: 'warn', band: 1 },
  { test: asNumberedPart(['green']), meaning: 'good', band: 2 },
];

const COLOR_WORDS = new Set(
  list('red orange amber yellow gold green lime olive teal cyan aqua blue navy indigo violet purple magenta pink rose brown light lighter lightest dark darker darkest bright deep pale soft dim ansi palette emerald fuchsia slate zinc gray grey neutral white black'),
);

/** A family name with a word of its own, beyond hue, tone and part words. */
export function hasOwnWord(family: string): boolean {
  return family
    .split('-')
    .some((part) => part.length > 2 && !/\d/.test(part) && !STATE.test('-' + part) && !COLOR_WORDS.has(part) && !isTextName(part) && !isSurfaceName(part) && !isBorderName(part));
}

/* ------------------------------ usage notes ------------------------------- */

/** `x` or `xs`, for each word. */
const plural = (words: Words): string => `(?:${either(words)})s?`;
const OVERLAYS = list('card menu panel sheet popover modal dialog tooltip drawer');
const FLOATING = list('modal dialog tooltip drawer');
const PAGES = list('page app slide window');
const DENIAL = `\\b(${either(list('not never avoid dont'))}|\\w+n['’]t)\\b`;

/** What a token's usage note says it is for, tried in two groups. */
const USAGE_FIRST: readonly [RegExp, string][] = [
  [new RegExp(`\\b(${either(list('success error warning danger destructive positive negative'))})\\b`, 'i'), 'status'],
  [new RegExp(`\\b(text|${plural(['label', 'icon'])})\\b[^.]*\\bon\\b[^.]*\\b(${plural(['fill'])}|accent|brand|primary)\\b`, 'i'), 'on-accent'],
  [new RegExp(`\\b(${either(['tinted', 'wash', 'tint'])})\\b`, 'i'), 'accent-soft'],
  [new RegExp(`\\b(text|${plural(['label', 'icon'])}|type|copy)\\b[^.]*\\bon\\b[^.]*\\b(reversed?|inverted?|inverse)\\b`, 'i'), 'on-inverse'],
];
const USAGE_PLACED: readonly [RegExp, string][] = [
  [new RegExp(`\\b(reversed?|inverted?|inverse) (${plural(list('band panel section slide surface background'))})\\b`, 'i'), 'inverse'],
  [
    new RegExp(
      `\\b(?:${either(PAGES)})s? backgrounds?\\b` +
        `|(?<!\\bon\\b(?:(?!\\bas\\b)[^.,;])*)\\bbackgrounds?\\b(?!(?:(?! behind\\b)[^.,;])*\\b${plural(OVERLAYS)}\\b(?! boards?\\b))` +
        `|\\bcanvas\\b`,
      'i',
    ),
    'background',
  ],
  [
    new RegExp(`\\b(${plural(list('card menu panel sheet popover'))}|raised|elevated|content surfaces?)\\b|\\bbackgrounds?(?: colou?rs?)? (?:for|of|in) (?:the |all |an? )?${plural(FLOATING)}\\b`, 'i'),
    'surface',
  ],
  [new RegExp(`\\b(${either(list('secondary tertiary muted helper placeholder disabled'))}) text\\b|\\bmetadata\\b|\\bcaptions?\\b`, 'i'), 'muted'],
  [new RegExp(`\\b(${either(list('primary body main'))}) (text|copy)\\b|\\b${plural(['heading'])}\\b|\\b${plural(['title'])}\\b|^(text|type)\\b`, 'i'), 'text'],
  [new RegExp(`\\b${plural(list('hairline divider border outline rule'))}\\b`, 'i'), 'border'],
  [new RegExp(`\\b(${either(['primary action', 'call to action', 'brand', 'logo', 'accent', 'active state', 'selected state', 'links?'])})\\b`, 'i'), 'accent'],
];
const PAGE_GROUND = new RegExp(`\\b(${either(PAGES)}) background\\b|\\bcanvas\\b`, 'i');
const NOT_GROUND = new RegExp(`${DENIAL}[^.;]*\\bas (?:the|a) backgrounds?\\b`, 'i');
const AS_TEXT = /\bas text\b/i;
const NOT_TEXT = new RegExp(`\\b(${either(list('not never no avoid except dont'))}|\\w+n['’]t)\\b[^.;]*\\bas text\\b`, 'i');
const RESTING = list('sit sits sitting placed rest rests float floats goes go appear appears');
const SITS_ON = new RegExp(`(?<!\\b(?:${either(RESTING)})\\s+)\\b(?:on|over|against)\\s+(?:(?:${either(list('the a an any every all light dark white'))})\\s+)*$`, 'i');

/** A usage note says the color is the page's own background. */
export const saysPageGround = (note: string): boolean => PAGE_GROUND.test(note);
/** A usage note says to use the color as text. */
export const saysAsText = (note: string): boolean => AS_TEXT.test(note) && !NOT_TEXT.test(note);

/** The role a usage note gives a color; `skip` leaves one role out. */
export function usageRole(note: string, skip?: string): string | undefined {
  if (skip === undefined && NOT_GROUND.test(note)) return usageRole(note, 'background');
  const first = USAGE_FIRST.find(([test]) => test.test(note));
  if (first) return first[1];
  const hits: { role: string; at: number }[] = [];
  for (const [test, role] of USAGE_PLACED) {
    if (role === skip) continue;
    const at = test.exec(note)?.index;
    if (at !== undefined) hits.push({ role, at });
  }
  hits.sort((a, b) => a.at - b.at);
  // Text named in the same sentence as muted text is the muted text.
  const mutedAt = hits.filter((hit) => hit.role === 'muted').map((hit) => hit.at);
  const sentenceBreak = (from: number, to: number): boolean => /[.;]/.test(note.slice(Math.min(from, to), Math.max(from, to)));
  const role = hits.find((hit) => hit.role !== 'text' || mutedAt.every((at) => sentenceBreak(hit.at, at)))?.role;
  if (skip === 'background' || role === 'background' || role === undefined) return role;
  const page = PAGE_GROUND.exec(note);
  if (page === null) return role;
  return role === 'surface' || !SITS_ON.test(note.slice(0, page.index)) ? 'background' : role;
}

/* ---------------------------------- type ---------------------------------- */

const typeName = (words: string): RegExp => new RegExp(`(^|[-.])(${either(list(words))})$`);
export const TYPE_BODY = new RegExp(`(^|[-.])(${either(list('body base paragraph text default regular copy'))})(-(${either(list('md m medium default regular 1'))}))?$`);
export const TYPE_CAPTION = typeName('caption small footnote meta fine helper xs sm');
export const TYPE_EYEBROW = typeName('eyebrow overline kicker label tag');
export const TYPE_LEAD = typeName('lead lede intro subtitle subhead body-lg body-large body-l large xl');
export const TYPE_CODE = new RegExp(`(^|[-.])(${either(list('code mono kbd pre'))})([-.]|$)`, 'i');
