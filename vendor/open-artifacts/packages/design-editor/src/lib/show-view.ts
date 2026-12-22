/**
 * Places the agent asks to show (`AgentView`): where one lands on the canvas,
 * the camera that frames it, and which element shows a few given pieces of
 * text. Pure: the canvas, the screen and the element tree are passed in.
 */

import { boardsOnPage, pageOf, unionRect, type Canvas, type Rect } from '@openartifactsai/design-core';
import type { AgentView } from '@openartifactsai/runtime';

/** Screen px kept clear around a shown place. */
export const SHOW_PADDING = 48;
/** A shown place is never enlarged past this zoom. */
export const SHOW_MAX_ZOOM = 2;
/** Extra screen px kept free below a framed piece of text. */
export const TEXT_ROOM_BELOW = 96;
/** How long after a request its text may still be looked for in the artboard, ms. */
export const TEXT_SEARCH_MS = 4000;
/** How often the text is looked for again meanwhile, ms. */
export const TEXT_RETRY_MS = 500;

/** Where a shown place lands. */
export interface ShowTarget {
  /** The page to be on (`null`: a canvas without pages). */
  page: string | null;
  /** The one artboard named. */
  board?: string;
  /** The area to frame; with one artboard and no text, its frame. */
  area?: Rect;
  /** Text to frame inside {@link board}. */
  text?: string[];
  /** Open {@link board} on its own. */
  present?: true;
}

/** The artboard a name stands for: its path, or its path without `.dc.html`. */
function boardNamed(canvas: Canvas, name: string): string | undefined {
  if (canvas.boards[name]) return name;
  const withSuffix = `${name}.dc.html`;
  return canvas.boards[withSuffix] ? withSuffix : undefined;
}

const boardRect = (canvas: Canvas, path: string): Rect => {
  const { x, y, w, h } = canvas.boards[path]!;
  return { x, y, w, h };
};

/**
 * Where `view` lands: one named artboard (with its text, or to present it),
 * else the page it, its artboards or `page` name, framed on the named
 * artboards, the area, or everything on that page. `null` while something it
 * names is not on the canvas (yet).
 */
export function showTarget(view: AgentView, canvas: Canvas, currentPage: string | null): ShowTarget | null {
  const named = (view.boards ?? []).map((name) => boardNamed(canvas, name)).filter((path): path is string => path !== undefined);
  if (view.boards?.length && !named.length) return null;
  const first = named[0];
  if (first !== undefined && named.length === 1) {
    const page = pageOf(canvas, canvas.boards[first]!);
    if (view.present) return { page, board: first, present: true };
    if (view.text?.length) return { page, board: first, text: view.text };
    return { page, board: first, area: boardRect(canvas, first) };
  }
  let page: string | null;
  if (first !== undefined) page = pageOf(canvas, canvas.boards[first]!);
  else if (view.page !== undefined) {
    const found = canvas.pages.find((entry) => entry.id === view.page || entry.name === view.page);
    if (!found) return null;
    page = found.id;
  } else page = currentPage;
  if (first === undefined && view.area) return { page, area: view.area };
  const boards = first !== undefined ? named.filter((path) => pageOf(canvas, canvas.boards[path]!) === page) : boardsOnPage(canvas, page);
  const area = unionRect(boards.map((path) => boardRect(canvas, path)));
  return area ? { page, area } : { page };
}

/**
 * The camera that shows `rect` whole and centred in the screen below `top`
 * and above `below` px from its foot, with {@link SHOW_PADDING} around it,
 * no closer than {@link SHOW_MAX_ZOOM} and no farther than `minZoom`.
 */
export function showCamera(rect: Rect, screen: { width: number; height: number }, top: number, below: number, minZoom: number): { x: number; y: number; zoom: number } {
  const room = { w: screen.width - SHOW_PADDING * 2, h: screen.height - top - below - SHOW_PADDING * 2 };
  const fit = Math.min(room.w / Math.max(1, rect.w), room.h / Math.max(1, rect.h));
  const zoom = Math.min(SHOW_MAX_ZOOM, Math.max(minZoom, fit));
  const middle = { x: screen.width / 2, y: top + (screen.height - top - below) / 2 };
  return { zoom, x: middle.x - (rect.x + rect.w / 2) * zoom, y: middle.y - (rect.y + rect.h / 2) * zoom };
}

/* -------------------------------------------------------------------------- */
/* Text inside an artboard                                                     */
/* -------------------------------------------------------------------------- */

/** Letters of the scripts that put spaces between words, and digits: a match touching one is inside a word. */
const SPACED_LETTER = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{N}]/u;

/** Runs of white space made one space, ends trimmed. */
export const tidyText = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** How well a label holds a piece of text, weakest first. */
export const Fit = {
  None: 0,
  /** Only as part of a longer word. */
  InsideWord: 1,
  /** As a word or words of its own. */
  Words: 2,
  /** It is the whole label. */
  Whole: 3,
} as const;
export type Fit = (typeof Fit)[keyof typeof Fit];

/** How well a label holds a piece of text. */
export function fitOf(label: string, piece: string): Fit {
  if (!piece) return Fit.None;
  if (label === piece) return Fit.Whole;
  let found: Fit = Fit.None;
  for (let at = label.indexOf(piece); at !== -1; at = label.indexOf(piece, at + 1)) {
    const before = label[at - 1] ?? '';
    const after = label[at + piece.length] ?? '';
    const joinsBefore = SPACED_LETTER.test(before) && SPACED_LETTER.test(piece[0]!);
    const joinsAfter = SPACED_LETTER.test(after) && SPACED_LETTER.test(piece[piece.length - 1]!);
    if (!joinsBefore && !joinsAfter) return Fit.Words;
    found = Fit.InsideWord;
  }
  return found;
}

/** The element tree text is looked for in. */
export interface TextTree<E> {
  /** Every element that may hold text, in document order. */
  elements: readonly E[];
  /** Its own text runs and its alt, placeholder, aria-label and title, tidied. */
  labels(element: E): readonly string[];
  parent(element: E): E | null;
  /** It has a size and is at least partly inside the artboard's frame. */
  shown(element: E): boolean;
  /** Its area in px, to pick the smallest. */
  size(element: E): number;
}

/** The elements that hold `piece` best, with every element around them. */
function holdersOf<E>(tree: TextTree<E>, piece: string, pieces: readonly string[]): Set<E> {
  const scored = tree.elements
    .map((element) => ({ element, fit: Math.max(Fit.None, ...tree.labels(element).map((label) => fitOf(label, piece))) }))
    .filter((entry) => entry.fit > Fit.None);
  const onScreen = scored.filter((entry) => tree.shown(entry.element));
  let pool = onScreen.length ? onScreen : scored;
  // Another piece that contains this one is matched by its own holders: leave those to it.
  const longer = pieces.filter((other) => other !== piece && other.includes(piece));
  if (longer.length) {
    const own = pool.filter((entry) => !tree.labels(entry.element).some((label) => longer.some((other) => label.includes(other))));
    if (own.length) pool = own;
  }
  // With several pieces a whole-label match counts no more than a word match.
  const ceiling = pieces.length > 1 ? Fit.Words : Fit.Whole;
  const best = Math.max(Fit.None, ...pool.map((entry) => Math.min(entry.fit, ceiling)));
  const around = new Set<E>();
  for (const entry of pool) {
    if (entry.fit < best) continue;
    for (let element: E | null = entry.element; element !== null && !around.has(element); element = tree.parent(element)) around.add(element);
  }
  return around;
}

/** The smallest shown element that holds every piece (itself or in elements inside it), if any. */
export function textHolder<E>(tree: TextTree<E>, pieces: readonly string[]): E | undefined {
  const wanted = pieces.map(tidyText).filter(Boolean);
  if (!wanted.length) return undefined;
  const sets = wanted.map((piece) => holdersOf(tree, piece, wanted));
  let smallest: E | undefined;
  let smallestSize = Infinity;
  for (const element of sets[0]!) {
    if (!sets.every((set) => set.has(element)) || !tree.shown(element)) continue;
    const size = tree.size(element);
    if (size < smallestSize) {
      smallest = element;
      smallestSize = size;
    }
  }
  return smallest;
}

/**
 * A box measured inside an artboard's frame (`frame`: the frame's own size)
 * as a canvas rect, cut to the frame. The frame's size, not the screen's, so
 * the zoom does not matter.
 */
export function boxOnCanvas(box: Rect, frame: { w: number; h: number }, board: Rect): Rect {
  const width = frame.w || 1;
  const height = frame.h || 1;
  const left = Math.min(width, Math.max(0, box.x));
  const top = Math.min(height, Math.max(0, box.y));
  const right = Math.min(width, Math.max(left, box.x + box.w));
  const bottom = Math.min(height, Math.max(top, box.y + box.h));
  return {
    x: board.x + (left / width) * board.w,
    y: board.y + (top / height) * board.h,
    w: ((right - left) / width) * board.w,
    h: ((bottom - top) / height) * board.h,
  };
}
