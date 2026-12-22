/** Reading one artboard for the Theme tab: its slots, the look it matches, and what it remembers. */

import { parseDcDocument, replaceTemplate } from '@openartifactsai/dc';
import { contrast, hue, hueBand, hueCount, isChromatic, lightness, sameFamily, solid } from './color.ts';
import { collectUses, type Analysis, type ColorUse, type TypeUse } from './analyze.ts';
import type { El } from './scan.ts';
import { isHeadingRole, pickTheme, withRole, type Look, type LookRecord, type LookStyle, type LookTheme, type LookTypeStyle, type TypeRole } from './look.ts';
import { appendThemeComment, parseThemeComment, THEME_COMMENT_PREFIX } from './memory.ts';
import { familyStack, nextMemory, type Plan } from './plan.ts';
import { writePlan } from './write.ts';
import { readStyle, type ReadStyle, type RoledTypeUse } from './read.ts';
import { analyzeBoard, type BoardSource } from './source.ts';

export interface Reading {
  board: BoardSource;
  analysis: Analysis;
  /** Theme comments in the markup. */
  records: { start: number; end: number }[];
  style: ReadStyle;
  from?: Look;
}

/* ------------------------------- text roles ------------------------------- */

/**
 * Class words per kind of text, checked in this order. `=word` must stand alone, `<word` must start a word and
 * `word>` must end one; other words may sit anywhere in the class list.
 */
const CLASS_WORDS: [string, string][] = [
  ['Eyebrow', 'eyebrow kicker overline'],
  ['Lead', 'subhead =lead =dek intro standfirst'],
  ['Display', 'display herotitle hero-title'],
  ['Caption', 'caption footnote =meta footer fineprint fine-print muted byline'],
  ['Quote', 'quote'],
  ['Code', '=code mono'],
  ['Stat', '<stat metric kpi figure numeral'],
  ['Wordmark', 'wordmark logo brand'],
  ['Button', '=btn button cta'],
  ['Link', '<nav menu link'],
  ['Label', 'label tag> badge chip pill'],
];

function wordPattern(words: string): RegExp {
  const parts = words.split(' ').map((word) => {
    const starts = word.startsWith('=') || word.startsWith('<');
    const ends = word.startsWith('=') || word.endsWith('>');
    const bare = word.replace(/^[=<]|>$/g, '').replace(/-/g, '\\-');
    return (starts ? '\\b' : '') + bare + (ends ? '\\b' : '');
  });
  return new RegExp(parts.join('|'), 'i');
}

const CLASS_LABELS = CLASS_WORDS.map(([label, words]) => [wordPattern(words), label] as const);

/** Kinds of text by tag, for elements whose classes say nothing. */
const TAG_KINDS = 'Body: p li td th dd dt div em i; Button: button; Link: a; Quote: blockquote q; Code: code pre kbd; Caption: small figcaption caption span; Label: label; Strong: b strong';
const TAG_LABELS = new Map(
  TAG_KINDS.split('; ').flatMap((entry) => {
    const [label, tags] = entry.split(': ') as [string, string];
    return tags.split(' ').map((tag) => [tag, label] as const);
  }),
);

/** Kinds of text, most telling first: ties between kinds go to the earlier one. */
const LABEL_ORDER = ['Display', ...[1, 2, 3, 4, 5, 6].map((n) => `Heading ${n}`), ...'Lead Eyebrow Body Button Link Stat Wordmark Quote Code Label Caption Strong'.split(' ')];
const isHeadingLabel = (label: string): boolean => label === 'Heading' || (label.length === 9 && label.startsWith('Heading ') && '123456'.includes(label[8]!));

/** What kind of text an element holds, by its tag and classes. */
export function textLabel(tag: string, classes: string, button: boolean): string | null {
  if (button) return 'Button';
  if (tag.length === 2 && tag[0] === 'h' && '123456'.includes(tag[1]!)) return `Heading ${tag[1]}`;
  return CLASS_LABELS.find(([pattern]) => pattern.test(classes))?.[1] ?? TAG_LABELS.get(tag) ?? null;
}

/** A label per font size, from the labels of the text set at each size; headings ranked by size. */
export function sizeLabels(sizes: readonly number[], counts: ReadonlyMap<number, ReadonlyMap<string, number>>): Map<number, string> {
  const total = (size: number): number => [...(counts.get(size)?.values() ?? [])].reduce((sum, n) => sum + n, 0);
  const lists = new Map<number, string[]>();
  for (const size of sizes)
    lists.set(
      size,
      [...(counts.get(size) ?? [])].sort((a, b) => b[1] - a[1] || LABEL_ORDER.indexOf(a[0]) - LABEL_ORDER.indexOf(b[0])).map(([label]) => label),
    );
  const body =
    sizes.filter((size) => lists.get(size)![0] === 'Body').sort((a, b) => total(b) - total(a) || a - b)[0] ?? [...sizes].sort((a, b) => a - b)[Math.floor(sizes.length / 2)] ?? 16;
  for (const size of sizes) lists.get(size)!.push(size > body ? 'Heading' : size === body ? 'Body' : 'Caption');
  const out = new Map<number, string>();
  const headings: number[] = [];
  const pool = new Set(sizes);
  for (const size of sizes)
    if (isHeadingLabel(lists.get(size)![0]!)) {
      headings.push(size);
      pool.delete(size);
    }
  for (const label of LABEL_ORDER.filter((each) => !isHeadingLabel(each))) {
    const pick = [...pool]
      .filter((size) => lists.get(size)!.includes(label))
      .sort((a, b) => lists.get(a)!.indexOf(label) - lists.get(b)!.indexOf(label) || total(b) - total(a) || b - a)[0];
    if (pick !== undefined) {
      out.set(pick, label);
      pool.delete(pick);
    }
  }
  for (const size of pool) if (size > body) headings.push(size);
  headings.sort((a, b) => b - a).forEach((size, i) => out.set(size, `Heading ${i + 1}`));
  return out;
}

const near = (a: number, b: number, tolerance = 0.01): boolean => Math.abs(a - b) <= tolerance;
const roundWeight = (w: number): number => Math.min(900, Math.max(100, Math.round(w / 100) * 100));
const LADDER_ORDER: TypeRole[] = ['body', 'caption', 'display', 'h1', 'h2', 'h3', 'lead', 'eyebrow'];

function ladderRole(style: LookStyle, entry: LookTypeStyle): TypeRole | undefined {
  return LADDER_ORDER.find((role) => style.ladder[role] === entry || (style.ladder[role] !== undefined && style.ladder[role]!.name === entry.name));
}

function guessRole(label: string | undefined, size: number, body: number, strong: boolean): TypeRole {
  if (label === 'Display') return 'display';
  if (label === 'Heading 1') return 'h1';
  if (label === 'Heading 2') return 'h2';
  if (label !== undefined && label.startsWith('Heading')) return 'h3';
  if (label === 'Lead' || label === 'Quote') return size > body ? 'lead' : 'body';
  if (label === 'Eyebrow') return strong ? 'eyebrow' : 'caption';
  if (label === 'Body') return 'body';
  if (label === 'Caption') return 'caption';
  if (size >= body * 2.2) return 'h1';
  if (size >= body * 1.5) return 'h2';
  if (size >= body * 1.12) return strong ? 'h3' : 'lead';
  if (size >= body * 0.94) return 'body';
  return strong ? 'eyebrow' : 'caption';
}

/** Gives each piece of text a role: the look's own style when it is one, else by its kind and size. */
export function assignTextRoles(texts: readonly { use: TypeUse; el: El }[], style: LookStyle | undefined): RoledTypeUse[] {
  const counts = new Map<number, Map<string, number>>();
  for (const { use, el } of texts) {
    const label = textLabel(el.tag, el.classes.join(' '), el.attrs.get('role')?.value === 'button');
    const at = counts.get(use.fontSize) ?? new Map<string, number>();
    if (label !== null) at.set(label, (at.get(label) ?? 0) + 1);
    counts.set(use.fontSize, at);
  }
  const labels = sizeLabels([...counts.keys()], counts);
  const body = [...labels].find(([, label]) => label === 'Body')?.[0] ?? 16;
  return texts.map(({ use, el }) => {
    const entry = style?.styles.find((each) => near(each.fontSize, use.fontSize) && near(each.lineHeight, use.lineHeight) && roundWeight(each.fontWeight) === use.fontWeight);
    const strong = use.fontWeight >= 600 || use.textTransform === 'uppercase' || use.letterSpacing > 0.2;
    const label = labels.get(use.fontSize);
    const softHeading = label !== undefined && label.startsWith('Heading') && !/^h[1-6]$/.test(el.tag) && !strong && use.fontSize < body * 1.5;
    const role = (entry !== undefined && style ? ladderRole(style, entry) : undefined) ?? (softHeading ? 'lead' : guessRole(label, use.fontSize, body, strong));
    return { ...use, role };
  });
}

/* --------------------------- the look it matches --------------------------- */

export const themeForColors = (look: Look | undefined, hexes: readonly string[]): LookTheme | undefined =>
  look?.style.themes.find((theme) => theme.colors.some((color) => hexes.includes(solid(color.value)))) ?? look?.style.themes[0];

/** The installed look whose colors the artboard uses: the one it remembers, else one sharing most of its colors. */
export function matchingLook(uses: readonly ColorUse[], looks: readonly Look[], memory: LookRecord[] | undefined): Look | undefined {
  if (memory !== undefined) return looks.find((look) => look.key === memory[0]!.look.split('/')[0]);
  const hexes = [...new Set(uses.map((use) => solid(use.value)))].filter((hex) => hex !== '#ffffff' && hex !== '#000000');
  let best: { look: Look; shared: string[] } | undefined;
  for (const look of looks) {
    const own = new Set(look.style.themes.flatMap((theme) => theme.colors.map((color) => solid(color.value))));
    const shared = hexes.filter((hex) => own.has(hex));
    if (!best || shared.length > best.shared.length) best = { look, shared };
  }
  if (!best || best.shared.length * 2 < hexes.length || !(best.shared.length >= 2 || best.shared.some(isChromatic))) return undefined;
  return best.look;
}

/* ---------------------------- decorative colors ---------------------------- */

function uniqueBest<T>(list: readonly T[], keys: ((x: T) => number)[], tie: (x: T) => string): T | undefined {
  const sorted = [...list].sort((a, b) => {
    for (const key of keys) if (key(b) !== key(a)) return key(b) - key(a);
    return tie(a) < tie(b) ? -1 : tie(a) > tie(b) ? 1 : 0;
  });
  if (sorted.length > 1 && keys.every((key) => key(sorted[0]!) === key(sorted[1]!))) return undefined;
  return sorted[0];
}

/** Colors that decorate (a chart's series, status hues beside the brand) rather than play a role: kept as they are. */
export function decorativeColors(boards: readonly (readonly ColorUse[])[], accent: string | undefined): Set<string> {
  const items = boards.map((uses) =>
    uses.filter((use) => isChromatic(solid(use.value)) && lightness(solid(use.value)) <= 0.85).map((use) => ({ hex: solid(use.value), ground: use.prop === 'ground', weight: use.prop === 'fill' || use.prop === 'ground' ? 3 : 1 })),
  );
  const counts = new Map<string, number>();
  for (const list of items) for (const item of list) counts.set(item.hex, (counts.get(item.hex) ?? 0) + 1);
  const heads: string[] = [];
  const familyOf = new Map<string, string>();
  for (const hex of [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)! || (a < b ? -1 : 1))) {
    const head = heads.find((each) => sameFamily(hex, each));
    if (head === undefined) heads.push(hex);
    familyOf.set(hex, head ?? hex);
  }
  const weight = new Map<string, number>();
  const boardCount = new Map<string, number>();
  for (const list of items) {
    const here = new Set<string>();
    for (const item of list) {
      const family = familyOf.get(item.hex)!;
      weight.set(family, (weight.get(family) ?? 0) + item.weight);
      here.add(family);
    }
    for (const family of here) boardCount.set(family, (boardCount.get(family) ?? 0) + 1);
  }
  const perBoard = items.map((list) => {
    const here = [...new Set(list.filter((item) => !item.ground).map((item) => familyOf.get(item.hex)!))].sort((a, b) => hue(b) - hue(a));
    const kinds = new Set(here.map((family) => hueBand(family)).filter((band) => band >= 0));
    return { here, kinds, series: hueCount(here) >= 4 };
  });
  const refUsable = accent !== undefined && isChromatic(accent) && lightness(accent) <= 0.85;
  const refFamily = refUsable ? heads.find((head) => sameFamily(accent!, head) || head === accent) : undefined;
  const main = refUsable
    ? undefined
    : uniqueBest(heads, [(x) => boardCount.get(x) ?? 0, (x) => (hueBand(x, true) < 0 ? 1 : 0), (x) => weight.get(x) ?? 0], (x) => x);
  const second = refUsable ? undefined : uniqueBest(heads, [(x) => weight.get(x) ?? 0], (x) => x);
  const inSoloBoard = (x: string): boolean => perBoard.some((board) => !board.series && board.kinds.size < 2 && board.here.includes(x));
  const isProtected = (x: string): boolean => x === refFamily || x === main || (x === second && inSoloBoard(x));
  const notMain = (x: string): boolean => x !== second || (x !== main && !inSoloBoard(x));
  const votes = new Map<string, number>();
  for (const board of perBoard)
    for (const x of board.here) {
      const band = hueBand(x);
      const statusBand = hueBand(x, true);
      const decorative =
        (band < 0
          ? board.kinds.size >= 2 && !isProtected(x) && statusBand >= 0 && (!board.kinds.has(1) || (statusBand === 0 && !board.kinds.has(0)))
          : x !== refFamily && (board.kinds.size >= 3 || (board.kinds.size === 2 && notMain(x)))) ||
        (board.series && !isProtected(x));
      if (decorative) votes.set(x, (votes.get(x) ?? 0) + 1);
    }
  const keep = new Set<string>();
  for (const head of heads) {
    if ((votes.get(head) ?? 0) * 2 + (hueBand(head) >= 0 ? 1 : 0) > (boardCount.get(head) ?? 0)) for (const [hex, family] of familyOf) if (family === head) keep.add(hex);
  }
  return keep;
}

/** Ground uses to read a colored page as sitting on the look's background. */
function groundFixes(uses: readonly ColorUse[], from: Look | undefined, memory: LookRecord[] | undefined, fallback: string): ColorUse[] {
  const grounds = uses.filter((use) => use.prop === 'ground').map((use) => solid(use.value));
  const bg = memory
    ? memory[0]!.colors.background
    : grounds.length && grounds.every(isChromatic)
      ? (withRole(themeForColors(from, grounds), 'background')[0]?.value ?? fallback)
      : undefined;
  if (bg === undefined || grounds.includes(solid(bg))) return [];
  return uses.map((): ColorUse => ({ value: bg, prop: 'ground' }));
}

/* --------------------------------- reading -------------------------------- */

/** Theme comments inside the markup. */
function commentRanges(a: Analysis): { start: number; end: number }[] {
  return a.comments.filter((c) => c.start >= a.span[0] && c.end <= a.span[1] && a.html.startsWith(THEME_COMMENT_PREFIX, c.start));
}

/** An artboard read against the installed looks; 'colors' when it has too many colors to read. */
export function readBoard(board: BoardSource, looks: readonly Look[]): Reading | 'colors' | undefined {
  const analysis = analyzeBoard(board);
  if (!analysis) return undefined;
  const records = commentRanges(analysis);
  const uses = collectUses(analysis);
  const readWith = (memory: LookRecord[] | undefined): { style: ReadStyle; from?: Look } => {
    const first = readStyle(
      uses.colors,
      uses.texts.map((t) => t.use),
      undefined,
      memory,
    );
    if (first.over) return { style: first };
    const remembered = first.memory;
    const from = matchingLook(uses.colors, looks, remembered);
    const accent = remembered?.[0]?.colors.accent ?? withRole(themeForColors(from, uses.colors.map((use) => solid(use.value))), 'accent')[0]?.value;
    analysis.keep = decorativeColors([uses.colors], accent);
    const kept = collectUses(analysis);
    const grounds = groundFixes(kept.colors, from, remembered, analysis.ground);
    const style = readStyle([...kept.colors, ...grounds], assignTextRoles(kept.texts, from?.style), from?.style, remembered);
    return {
      style: grounds.length === 0 ? style : { ...style, colors: style.colors.map((color) => (color.id === 'background' ? { ...color, count: color.count - grounds.length } : color)) },
      ...(from !== undefined ? { from } : {}),
    };
  };
  const last = records
    .map((range) => parseThemeComment(analysis.html.slice(range.start, range.end)))
    .filter((record): record is LookRecord[] => record !== undefined)
    .at(-1);
  let read = readWith(last);
  if (read.style.over) return 'colors';
  if (read.style.memory?.[1] !== undefined && read.style.strays * 2 > uses.colors.length + uses.texts.length) read = readWith([read.style.memory[1]]);
  return { board, analysis, records, ...read };
}

/** A plan written into the artboard: its new markup (with what it now remembers), and whether anything changed. */
export function applyToBoard(reading: Reading, plan: Plan, looks: readonly Look[]): { template: string; source: string; changed: boolean; unreadable: number } {
  const memory = nextMemory(plan, reading.style.memory);
  const { html, span } = reading.analysis;
  const cut = reading.records.map(({ start, end }) => [html[start - 1] === '\n' ? start - 1 : start, end] as const);
  const written = writePlan(reading.analysis, plan, { style: reading.style, stack: (family) => familyStack(family, looks), after: memory[0]!, cut });
  const template = written.html.slice(span[0], written.html.length - (html.length - span[1]));
  let before = '';
  let at = span[0];
  for (const [start, end] of cut) {
    before += html.slice(at, start);
    at = end;
  }
  before += html.slice(at, span[1]);
  const next = appendThemeComment(template, memory);
  const changed = template !== before;
  return { template: next, source: changed ? replaceTemplate(parseDcDocument(html), next) : html, changed, unreadable: written.unreadable };
}

export { contrast, isHeadingRole, pickTheme };
