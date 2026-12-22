/**
 * The parts of a screen sketch people can pick, and the two edits they can
 * make to one by hand: move it (its inline `translate`) and hide or show it
 * (its inline `visibility`). An edit stands only when the screen still
 * draws with as many parts, within the markup limit.
 */

import { drawScreenSketch } from './draw.ts';
import { keepWithin, type SketchPart } from './layout.ts';
import { SCREEN_SKETCH_LIMITS } from './limits.ts';
import { readStartTag } from './markup.ts';
import type { SketchBox } from './pen.ts';

/** A part with what names it across edits. */
export interface ScreenPart extends SketchPart {
  /** Its place among all the parts, in drawing order. */
  n: number;
  /** Its start tag without a move or hide, then its words: the same part after either edit. */
  key: string;
  /** Its start tag as written now. */
  open: string;
}

/** The parts of one screen at one width. */
export interface ScreenParts {
  every: readonly ScreenPart[];
  /** The parts offered first: the top ones, or those inside the one part that holds the rest. */
  parts: readonly ScreenPart[];
  /** Where a moved part may go: left, top, right, bottom. */
  room: SketchBox;
  w: number;
  h: number;
}

/** Names a part: its place and its key. */
export interface ScreenPartRef {
  n: number;
  key: string;
}

/** Why a part edit was not made: the part is gone, the markup would be too long, or the edit would not draw. */
export type ScreenPartRefusal = 'gone' | 'long' | 'unread';

/** The most parts offered at one level. */
export const MAX_SCREEN_PARTS = 24;

const CACHED_SCREENS = 32;

export function isScreenPartRefusal(value: string): value is ScreenPartRefusal {
  return value === 'gone' || value === 'long' || value === 'unread';
}

/* ------------------------------------------------------------------------ */
/* Inline style                                                             */
/* ------------------------------------------------------------------------ */

function withoutProperty(style: string, property: string): string {
  const declaration = new RegExp(`(^|;)\\s*${property}\\s*:[^;]*;?`, 'gi');
  for (let before = ''; before !== style; ) {
    before = style;
    style = style.replace(declaration, '$1');
  }
  return style;
}

/** True when a declaration can follow `style` without a `;` first. */
function endsDeclarations(style: string): boolean {
  return (style.trim() === '' || /;\s*$/.test(style)) && !/&#?\w+;\s*$/.test(style);
}

/**
 * The markup with the start tag at `at` given `property: value` in its
 * inline style (an empty value takes the property out). `undefined` when
 * the tag's style can't be written: a `style` without a value, or a value
 * that would need the quote it sits in.
 */
export function setScreenInlineStyle(markup: string, at: number, property: string, value: string): string | undefined {
  const tag = readStartTag(markup, at);
  if (tag.bareStyle) return undefined;
  const span = tag.style;
  if (span === undefined) return value === '' ? markup : `${markup.slice(0, tag.named)} style="${property}:${value}"${markup.slice(tag.named)}`;
  const was = markup.slice(span.from, span.to);
  const kept = withoutProperty(was, property);
  const next = value === '' ? kept : `${kept}${endsDeclarations(kept) ? '' : ';'}${property}:${value}`;
  if (next === was) return markup;
  const quote = span.quote || (next.includes('"') ? "'" : '"');
  if (next.includes(quote)) return undefined;
  const open = span.from - span.quote.length;
  const close = span.to + span.quote.length;
  // An emptied quoted style goes, name and all, when the tag goes on right after it.
  const nameAt = span.quote === '' || next.trim() !== '' ? undefined : styleNameAt(markup.slice(0, open));
  if (nameAt !== undefined && /^[\s/>]/.test(markup.slice(close))) return markup.slice(0, nameAt) + markup.slice(close);
  return markup.slice(0, open) + quote + next + quote + markup.slice(close);
}

/** Where the space before a ` style =` that `before` ends with begins, if it ends with one. */
function styleNameAt(before: string): number | undefined {
  if (!before.endsWith('=')) return undefined;
  const named = before.slice(0, -1).trimEnd();
  if (named.slice(-5).toLowerCase() !== 'style') return undefined;
  const head = named.slice(0, -5);
  const start = head.trimEnd().length;
  return start < head.length ? start : undefined;
}

/** The start tag at `at`, as written. */
function startTagText(markup: string, at: number): string {
  return markup.slice(at, readStartTag(markup, at).end);
}

/** The part's start tag with its move and hide taken out (and an emptied style with them), then its words. */
function partKey(markup: string, part: SketchPart): string {
  const bare = ['translate', 'visibility'].reduce((text, property) => setScreenInlineStyle(text, part.start, property, '') ?? text, markup);
  const tag = readStartTag(bare, part.start);
  const span = tag.style;
  let text = bare.slice(part.start, tag.end);
  if (span !== undefined) {
    const from = span.from - part.start;
    const to = span.to - part.start;
    const style = text.slice(from, to).replace(/[;\s]+$/, '');
    if (style.trim() !== '') text = text.slice(0, from) + style + text.slice(to);
    else {
      const head = text.slice(0, from - span.quote.length);
      text = head.slice(0, styleNameAt(head) ?? head.length) + text.slice(to + span.quote.length);
    }
  }
  return `${text}\n${part.text}`;
}

/* ------------------------------------------------------------------------ */
/* Reading                                                                  */
/* ------------------------------------------------------------------------ */

function readScreenParts(markup: string, width: number): ScreenParts | undefined {
  const drawn = drawScreenSketch(markup, width, { parts: true });
  if (typeof drawn === 'string' || drawn.parts === undefined || drawn.room === undefined) return undefined;
  const every = drawn.parts.map((part, n): ScreenPart => ({ ...part, n, key: partKey(markup, part), open: startTagText(markup, part.start) }));
  let level = every.filter((part) => part.up === undefined && part.empty !== true);
  for (let only = level[0]; level.length === 1 && only?.holds === true && !only.hidden; only = level[0]) {
    const inside = every.filter((part) => part.up === only.n && part.empty !== true);
    if (inside.length === 0) break;
    level = inside;
  }
  return { every, parts: level.slice(0, MAX_SCREEN_PARTS), room: drawn.room, w: drawn.w, h: drawn.h };
}

const cache = new Map<string, ScreenParts | null>();

/** The parts of a screen drawn at `width`; `undefined` when it does not draw. */
export function screenParts(markup: string, width: number): ScreenParts | undefined {
  const key = `${String(width)} ${markup}`;
  let read = cache.get(key);
  if (read === undefined) {
    if (cache.size >= CACHED_SCREENS) cache.delete(cache.keys().next().value!);
    read = readScreenParts(markup, width) ?? null;
    cache.set(key, read);
  }
  return read ?? undefined;
}

/** The part `ref` names: the one with its key at its place, else the only one with its key. */
export function findScreenPart(every: readonly ScreenPart[], ref: ScreenPartRef): ScreenPart | undefined {
  const same = every.filter((part) => part.key === ref.key);
  return same.find((part) => part.n === ref.n) ?? (same.length === 1 ? same[0] : undefined);
}

/** The part a part sits in, unless it is one of the parts offered first. */
export function screenPartHolder(screen: ScreenParts, part: ScreenPart): ScreenPart | undefined {
  return screen.parts.includes(part) || part.up === undefined ? undefined : screen.every[part.up];
}

/**
 * How the agent is told which part is picked: its place among the parts
 * with the same tag and first words (from 1), and where to find it in the
 * markup ("2 of 3 in its HTML: div “Pro”").
 */
export function screenPartPlace(every: readonly ScreenPart[], part: ScreenPart): { n: number; id: string } {
  const same = every.filter((other) => other.tag === part.tag && other.first === part.first).sort((a, b) => a.start - b.start);
  const n = same.indexOf(part) + 1;
  const count = same.length > 1 ? `${String(n)} of ${String(same.length)} ` : '';
  return { n, id: `${count}in its HTML: ${part.tag}${part.first === '' ? '' : ` “${part.first}”`}` };
}

/** Whether the part and every part it is inside are shown. */
export function screenPartShown(every: readonly ScreenPart[], part: ScreenPart): boolean {
  for (let at: ScreenPart | undefined = part; at !== undefined; at = at.up === undefined ? undefined : every[at.up]) {
    if (at.hidden) return false;
  }
  return true;
}

/** Holders too wide to stand for the words they begin with. */
const WIDE_HOLDERS: ReadonlySet<string> = new Set(['nav', 'aside', 'header', 'table', 'ul', 'ol']);
/** How {@link screenPartPlace} says where a part is in the markup. */
const PLACE_MARK = 'in its HTML: ';

/** The part a name in the words of {@link screenPartPlace} points at: which of those with its tag and first words (from 1). */
function placeNamed(name: string): { nth: number; tag: string; first: string } | undefined {
  const text = name.replace(/\s+/g, ' ').trim();
  const at = text.indexOf(PLACE_MARK);
  if (at < 0) return undefined;
  const count = text.slice(0, at).split(' ');
  if (at > 0 && !(count.length === 4 && count[1] === 'of' && count[3] === '' && /^\d+$/.test(count[0]!) && /^\d+$/.test(count[2]!))) return undefined;
  const rest = text.slice(at + PLACE_MARK.length);
  const space = rest.indexOf(' ');
  const tag = space < 0 ? rest : rest.slice(0, space);
  const quoted = space < 0 ? '' : rest.slice(space + 1);
  if (tag === '' || tag.includes('\u201c')) return undefined;
  if (quoted !== '' && !(quoted.length >= 2 && quoted.startsWith('\u201c') && quoted.endsWith('\u201d'))) return undefined;
  return { nth: at > 0 ? Number(count[0]) : 1, tag, first: quoted.slice(1, -1) };
}

const looseWords = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase();
const partArea = ({ box: [left, top, right, bottom] }: SketchPart): number => (right - left) * (bottom - top);
const isWordChar = (char: string | undefined): boolean => char !== undefined && /[\p{L}\p{N}]/u.test(char);

/** Whether `words` stand in `text` as whole words. */
function holdsWords(text: string, words: string): boolean {
  for (let at = text.indexOf(words); at >= 0; at = text.indexOf(words, at + 1)) {
    if (!isWordChar(text[at - 1]) && !isWordChar(text[at + words.length])) return true;
  }
  return false;
}

/** The part a tag names: the nth with that tag, counting only those with no words when there are some (except for fields). */
function partByTag(every: readonly ScreenPart[], name: string): ScreenPart | undefined {
  const [tag = '', nth, ...more] = name.split(' ');
  if (more.length > 0 || !/^[a-z][a-z\d]*$/.test(tag) || (nth !== undefined && !/^\d+$/.test(nth))) return undefined;
  const tagged = every.filter((part) => part.tag === tag).sort((a, b) => a.start - b.start);
  const wordless = tagged.filter((part) => part.text === '');
  return (wordless.length > 0 && tag !== 'input' ? wordless : tagged)[Number(nth ?? 1) - 1];
}

/**
 * The shown part a name points at: its place in the markup; else a part with
 * those very words that holds others or is a button or field; a holder (not a
 * wide one, and under half the screen) that begins with them; any part with
 * them; the smallest part with them among its words; else a tag, numbered.
 */
export function screenPartNamed(screen: ScreenParts, name: string): ScreenPart | undefined {
  const words = looseWords(name);
  if (words === '') return undefined;
  const { every } = screen;
  const place = placeNamed(name);
  const sameWords = (part: ScreenPart): boolean => looseWords(part.text) === words;
  const found =
    place !== undefined
      ? every.filter((part) => part.tag === place.tag && part.first === place.first).sort((a, b) => a.start - b.start)[place.nth - 1]
      : (every.find((part) => sameWords(part) && (part.holds || part.tag === 'button' || part.tag === 'input')) ??
        every.find((part) => part.holds && !WIDE_HOLDERS.has(part.tag) && looseWords(part.first) === words && partArea(part) * 2 < screen.w * screen.h) ??
        every.find(sameWords) ??
        every.filter((part) => holdsWords(looseWords(part.text), words)).sort((a, b) => partArea(a) - partArea(b))[0] ??
        partByTag(every, words));
  return found !== undefined && screenPartShown(every, found) ? found : undefined;
}

/** The parts a Layers list shows: those reached from the parts offered first through shown parts, and every hidden one. */
export function listedScreenParts(screen: ScreenParts): ScreenPart[] {
  const reached = (part: ScreenPart | undefined): boolean => {
    if (part === undefined || part.empty === true) return false;
    if (screen.parts.includes(part)) return true;
    const up = part.up === undefined ? undefined : screen.every[part.up];
    return up !== undefined && !up.hidden && reached(up);
  };
  return screen.every.filter((part) => part.hidden || reached(part));
}

/** The shown parts whose box (grown by `slop`) holds the point, smallest first. */
export function screenPartsAt(parts: readonly ScreenPart[], x: number, y: number, slop: number): ScreenPart[] {
  const area = ({ box: [left, top, right, bottom] }: ScreenPart): number => (right - left) * (bottom - top);
  return parts
    .filter(({ box: [left, top, right, bottom], hidden }) => !hidden && x >= left - slop && x <= right + slop && y >= top - slop && y <= bottom + slop)
    .sort((a, b) => area(a) - area(b));
}

/* ------------------------------------------------------------------------ */
/* Edits                                                                    */
/* ------------------------------------------------------------------------ */

/** The edited markup when it still draws every part, else why not. */
function vetted(next: string | undefined, width: number, before: ScreenParts): string | ScreenPartRefusal {
  if (next === undefined) return 'unread';
  if (next.length > SCREEN_SKETCH_LIMITS.chars) return 'long';
  return screenParts(next, width)?.every.length === before.every.length ? next : 'unread';
}

/** Moves part `ref` by `by` (sketch units), kept inside the screen; the move is written whole, rounded. */
export function moveScreenPart(markup: string, width: number, ref: ScreenPartRef, by: readonly [number, number]): string | ScreenPartRefusal {
  const screen = screenParts(markup, width);
  const part = screen === undefined ? undefined : findScreenPart(screen.every, ref);
  if (screen === undefined || part === undefined) return 'gone';
  const [left, top, right, bottom] = part.box;
  const [roomLeft, roomTop, roomRight, roomBottom] = screen.room;
  const x = Math.round(part.moved[0] + keepWithin(by[0], left, right - left, roomLeft, roomRight));
  const y = Math.round(part.moved[1] + keepWithin(by[1], top, bottom - top, roomTop, roomBottom));
  return vetted(setScreenInlineStyle(markup, part.start, 'translate', x === 0 && y === 0 ? '' : `${String(x)}px ${String(y)}px`), width, screen);
}

/** Hides or shows part `ref`. */
export function hideScreenPart(markup: string, width: number, ref: ScreenPartRef, hidden: boolean): string | ScreenPartRefusal {
  const screen = screenParts(markup, width);
  const part = screen === undefined ? undefined : findScreenPart(screen.every, ref);
  if (screen === undefined || part === undefined) return 'gone';
  return vetted(setScreenInlineStyle(markup, part.start, 'visibility', hidden ? 'hidden' : ''), width, screen);
}

/** An edit of one part that can be undone and redone after other changes to the screen. */
export interface ScreenPartEdit {
  /** Makes the edit: the new markup, the same markup when nothing changes, or why not. */
  apply(markup: string, width: number): string | ScreenPartRefusal;
  /** Takes it back. */
  revert(markup: string, width: number): string | ScreenPartRefusal;
}

/** Whether a start tag's style moves or hides its part. */
function movesOrHides(tag: string): boolean {
  const span = readStartTag(tag, 0).style;
  if (span === undefined) return false;
  return tag
    .slice(span.from, span.to)
    .split(';')
    .some((declaration) => {
      const name = declaration.split(':', 1)[0]!.trim().toLowerCase();
      return declaration.includes(':') && (name === 'translate' || name === 'visibility');
    });
}

/**
 * Puts start tag `to` where the part's start tag reads `from`. The part is
 * found by that tag (a tag that moves or hides one names it well enough
 * alone), preferring the one with `ref`'s key and place.
 */
function swapStartTag(markup: string, width: number, ref: ScreenPartRef, from: string, to: string): string | ScreenPartRefusal {
  const screen = screenParts(markup, width);
  if (screen === undefined) return 'gone';
  const written = screen.every.filter((part) => part.open === from);
  const same = written.filter((part) => part.key === ref.key);
  const at = (parts: readonly ScreenPart[]): ScreenPart | undefined => parts.find((part) => part.n === ref.n);
  const only = (parts: readonly ScreenPart[]): ScreenPart | undefined => (parts.length === 1 ? parts[0] : undefined);
  const part = movesOrHides(from) ? (at(same) ?? same[0] ?? at(written) ?? only(written)) : (at(same) ?? only(same));
  if (part === undefined) return 'gone';
  return vetted(markup.slice(0, part.start) + to + markup.slice(part.start + from.length), width, screen);
}

/** The edit that turns part `ref`'s start tag from `was` into `now` (and back). */
export function screenPartTagEdit(ref: ScreenPartRef, was: string, now: string): ScreenPartEdit {
  return {
    apply: (markup, width) => swapStartTag(markup, width, ref, was, now),
    revert: (markup, width) => swapStartTag(markup, width, ref, now, was),
  };
}

/** The start tag part `ref` has now, if the screen draws and has it. */
export function screenPartOpen(markup: string, width: number, ref: ScreenPartRef): string | undefined {
  return findScreenPart(screenParts(markup, width)?.every ?? [], ref)?.open;
}

/**
 * Makes `change` an edit of part `ref` that undoes by putting the part's
 * start tag back as it was, so other changes to the screen meanwhile stay.
 */
export function screenPartEdit(ref: ScreenPartRef, change: (markup: string, width: number) => string | ScreenPartRefusal): ScreenPartEdit {
  let tags: ScreenPartEdit | undefined;
  return {
    apply(markup, width) {
      if (tags !== undefined) return tags.apply(markup, width);
      const part = findScreenPart(screenParts(markup, width)?.every ?? [], ref);
      if (part === undefined) return 'gone';
      const next = change(markup, width);
      if (isScreenPartRefusal(next) || next === markup) return next;
      const after = screenParts(next, width)?.every[part.n];
      if (after === undefined) return 'unread';
      tags = screenPartTagEdit(ref, part.open, after.open);
      return next;
    },
    revert(markup, width) {
      return tags === undefined ? 'gone' : tags.revert(markup, width);
    },
  };
}
