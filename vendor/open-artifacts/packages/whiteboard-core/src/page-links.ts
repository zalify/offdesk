/**
 * Links to the board's pages written in text: `[Name](#page-<id>)` reads as
 * a link, `[@Name](#page-<id>)` as a mention. A link to a page can also be
 * a card of it; these are the three ways one can be shown.
 */

import type { Box } from './geometry.ts';
import { placementRectsOverlap } from './layout.ts';
import { createCodeSpanScanner, INLINE_MARKDOWN_PATTERN } from './text/inline-markdown.ts';

/** How a link to a page is shown: words, a mention, or a card on the board. */
export type PageLinkLook = 'link' | 'mention' | 'card';

/** The ways a link to a page can be shown, in the order the switcher lists them. */
export const PAGE_LINK_LOOKS: readonly PageLinkLook[] = ['link', 'mention', 'card'];

/** The look after (or before) `look`, wrapping around. */
export function nextPageLinkLook(look: PageLinkLook, forward: boolean): PageLinkLook {
  const at = PAGE_LINK_LOOKS.indexOf(look);
  return PAGE_LINK_LOOKS[(at + (forward ? 1 : PAGE_LINK_LOOKS.length - 1)) % PAGE_LINK_LOOKS.length] ?? look;
}

/** The words of a link to a page named `name`: its name, after `@` for a mention, without what links cannot hold. */
export function pageLinkWords(name: string, look: Exclude<PageLinkLook, 'card'>): string {
  const plain = name.replace(/[[\]*`\\]/g, '').replace(/^[@\s]+/, '') || '-';
  return look === 'mention' ? `@${plain}` : plain;
}

/** A link to a page as it is stored in text. */
export function pageLinkMarkup(name: string, href: string, look: Exclude<PageLinkLook, 'card'>): string {
  return `[${pageLinkWords(name, look)}](${href})`;
}

/** Most characters typed after `@` that still look for a page. */
const MENTION_QUERY_MAX = 30;

/** What was typed after an `@` that ends `before` (the text before the caret), or `undefined` when no `@` starts a mention there. */
export function pageMentionQuery(before: string): string | undefined {
  const at = before.lastIndexOf('@');
  if (at < 0) return undefined;
  const lead = before.charAt(at - 1);
  if (at > 0 && lead !== '(' && !/\s/.test(lead)) return undefined;
  const query = before.slice(at + 1);
  if (query.length > MENTION_QUERY_MAX || query.includes('\n') || /^\s/.test(query)) return undefined;
  return query;
}

/** How names and queries are compared. */
const searchable = (text: string): string => text.toLowerCase().replaceAll(',', '.');

/** Whether a page named `name` matches what was typed (anywhere in the name; nothing typed matches every page). */
export function pageNameMatches(name: string, query: string): boolean {
  const wanted = searchable(query.trim());
  return wanted === '' || searchable(name).includes(wanted);
}

/** 1 when `name` starts with what was typed, else 0: those come first. */
export function pageNameRank(name: string, query: string): number {
  return Number(name.toLowerCase().startsWith(query.trim().toLowerCase()));
}

/**
 * `text` with its `nth` link to `href` (counting from 0, only links to it,
 * as they are drawn: not in code, not escaped) written as `markup` instead;
 * `undefined` when there is no such link.
 */
export function replaceLinkTo(text: string, href: string, nth: number, markup: string): string | undefined {
  // Escaped characters keep their length, so offsets in the masked text are offsets in the text.
  const masked = text.replace(/\\[*`[\]\\]/g, '﷕﷕');
  const pattern = new RegExp(INLINE_MARKDOWN_PATTERN.source, 'g');
  let seen = 0;
  let lineStart = 0;
  for (const line of masked.split('\n')) {
    const nextCode = createCodeSpanScanner(line);
    let index = 0;
    while (index < line.length) {
      const code = nextCode(index);
      pattern.lastIndex = index;
      const match = pattern.exec(line);
      if (match === null) break;
      if (code !== undefined && code.start < match.index) {
        index = code.end;
        continue;
      }
      if (match[8] !== undefined && match[9] === href) {
        if (seen === nth) return text.slice(0, lineStart + match.index) + markup + text.slice(lineStart + match.index + match[0].length);
        seen += 1;
      }
      index = match.index + match[0].length;
    }
    lineStart += line.length + 1;
  }
  return undefined;
}

/** Room left around a card placed beside an item, and between the places tried. */
const BESIDE_GAP = 24;
/** How close two boxes may come before they count as touching. */
const TOUCH_MARGIN = 12;

/** Whether `outer` is bigger than `inner` and holds its centre (the section or shape the item sits in). */
function holdsCentre(outer: Box, inner: Box): boolean {
  const cx = inner.x + inner.w / 2;
  const cy = inner.y + inner.h / 2;
  return outer.w > inner.w && outer.h > inner.h && cx >= outer.x && cx <= outer.x + outer.w && cy >= outer.y && cy <= outer.y + outer.h;
}

/** The sides tried, in order: below, right, above, left (a step along x and y). */
const SIDES: readonly (readonly [-1 | 0 | 1, -1 | 0 | 1])[] = [
  [0, 1],
  [1, 0],
  [0, -1],
  [-1, 0],
];

/** Where a card's near edge goes along one axis, `ring` cards out from the item on side `toward`. */
function along(start: number, extent: number, own: number, ring: number, toward: -1 | 0 | 1): number {
  const stride = own + BESIDE_GAP;
  if (toward === 0) return start;
  return toward > 0 ? start + extent + ring * stride - own : start - ring * stride;
}

/**
 * Where a box of `size` goes beside the item at `box`, clear of `others`
 * (what else is on the page, sections left out): below it, then to its
 * right, above, and left, each a step further out in turn; below and a
 * little in when every place is taken.
 */
export function placeBeside(box: Box, size: { w: number; h: number }, others: readonly (Box & { section?: boolean })[]): { x: number; y: number } {
  const blocking = others.filter((other) => other.section !== true && !holdsCentre(other, box));
  for (let ring = 1; ring <= 4; ring++) {
    for (const [dx, dy] of SIDES) {
      const spot = { x: along(box.x, box.w, size.w, ring, dx), y: along(box.y, box.h, size.h, ring, dy), w: size.w, h: size.h };
      if (blocking.every((other) => !placementRectsOverlap(spot, other, TOUCH_MARGIN))) return { x: spot.x, y: spot.y };
    }
  }
  return { x: box.x + BESIDE_GAP, y: box.y + box.h + BESIDE_GAP };
}
