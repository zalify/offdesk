/**
 * Words that run over uneditable atoms (`contenteditable="false"`, the fences). Bold, italic and links go on the
 * editable text between the fences, one stretch at a time, so the browser never wraps, splits or drops an atom.
 * Positions are counted in characters of the words' text, which formatting never changes.
 */

import type { WordsFormat } from './words.ts';

export const FENCE_SELECTOR = '[contenteditable="false"]';
/** Marks formatting that touches a kept atom, so the browser neither merges it across the atom nor drops it. */
export const FENCED_FORMAT_ATTRIBUTE = 'data-dash-fence';
const FENCEABLE_FORMAT_SELECTOR = 'b, strong, i, em, a, span[style]';

/** The part of one text node between two character positions; `base` is where the node's text starts. */
export interface TextStretch {
  node: Text;
  from: number;
  to: number;
  base: number;
}

/** Where `range` starts and ends, in characters of `words`' text. */
export function charSpan(words: Element, range: Range): [number, number] {
  const lead = words.ownerDocument.createRange();
  lead.setStart(words, 0);
  lead.setEnd(range.startContainer, range.startOffset);
  const start = lead.toString().length;
  return [start, start + range.toString().length];
}

/** Each text node of `words` that has characters between `start` and `end`, cut to those characters. */
export function stretchesBetween(words: Element, start: number, end: number): TextStretch[] {
  const found: TextStretch[] = [];
  const walker = words.ownerDocument.createTreeWalker(words, NodeFilter.SHOW_TEXT);
  let base = 0;
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (!(node instanceof Text)) continue;
    const from = Math.max(0, start - base);
    const to = Math.min(node.data.length, end - base);
    if (from < to) found.push({ node, from, to, base });
    base += node.data.length;
  }
  return found;
}

/** The fence a stretch sits in, or null when its text can be edited. */
export function fenceAround(words: Element, stretch: TextStretch): Element | null {
  const fence = stretch.node.parentElement?.closest(FENCE_SELECTOR) ?? null;
  return fence !== null && fence !== words && words.contains(fence) ? fence : null;
}

/** The editable stretches between two character positions. */
export const openStretches = (words: Element, start: number, end: number): TextStretch[] =>
  stretchesBetween(words, start, end).filter((stretch) => fenceAround(words, stretch) === null);

/** The fences inside `words` that `range` touches. */
export const fencesIn = (words: Element, range: Range): Element[] => [...words.querySelectorAll(FENCE_SELECTOR)].filter((fence) => range.intersectsNode(fence));

/** Whether a stretch shows text without the format (blank text never needs it). */
export function lacksFormat(kind: WordsFormat, stretch: TextStretch): boolean {
  const parent = stretch.node.parentElement;
  if (parent === null || stretch.node.data.slice(stretch.from, stretch.to).trim() === '') return false;
  const style = getComputedStyle(parent);
  return kind === 'bold' ? Number(style.fontWeight) < 500 : style.fontStyle !== 'italic';
}

/** A range over one stretch. */
export function stretchRange(stretch: TextStretch): Range {
  const range = stretch.node.ownerDocument.createRange();
  range.setStart(stretch.node, stretch.from);
  range.setEnd(stretch.node, stretch.to);
  return range;
}

/** A range from one character position to another, taking in a whole fence it starts or ends inside. */
export function rangeOverChars(words: Element, start: number, end: number): Range | null {
  const stretches = stretchesBetween(words, start, end);
  const head = stretches[0];
  const tail = stretches.at(-1);
  if (head === undefined || tail === undefined) return null;
  const range = words.ownerDocument.createRange();
  const headFence = fenceAround(words, head);
  const tailFence = fenceAround(words, tail);
  if (headFence === null) range.setStart(head.node, head.from);
  else range.setStartBefore(headFence);
  if (tailFence === null) range.setEnd(tail.node, tail.to);
  else range.setEndAfter(tailFence);
  return range;
}

/** Cuts a stretch's text node so the stretch is a text node of its own, and returns it. */
export function isolateStretch(stretch: TextStretch): Text {
  if (stretch.to < stretch.node.data.length) stretch.node.splitText(stretch.to);
  return stretch.from > 0 ? stretch.node.splitText(stretch.from) : stretch.node;
}

/**
 * The character positions a link over fences is made between: the range's two ends and where each fence starts.
 * The link goes on the editable text of each gap, never over a fence.
 */
export function linkGaps(words: Element, start: number, end: number, fences: readonly Element[]): [number, number][] {
  const doc = words.ownerDocument;
  const fenceStarts = fences.map((fence) => {
    const around = doc.createRange();
    around.selectNode(fence);
    return charSpan(words, around)[0];
  });
  const stops = [start, ...fenceStarts, end];
  return stops.slice(1).map((stop, index): [number, number] => [Math.max(start, stops[index] ?? start), Math.min(end, stop)]);
}

/** The links lying wholly inside `start`–`end` that already wrap a fence: they take the new address as they are. */
export function linksAroundFences(words: Element, start: number, end: number, fences: readonly Element[]): HTMLAnchorElement[] {
  const doc = words.ownerDocument;
  return [...words.querySelectorAll('a')].filter((anchor) => {
    const around = doc.createRange();
    around.selectNode(anchor);
    const [from, to] = charSpan(words, around);
    return start <= from && to <= end && fences.some((fence) => fence !== anchor && anchor.contains(fence));
  });
}

/** The nearest element beside `node` on one side, past empty text and anything that is not an element. */
function elementBeside(node: Element, side: 'previousSibling' | 'nextSibling'): Element | null {
  for (let next = node[side]; next !== null; next = next[side]) {
    if (next instanceof Element) return next;
    if (next instanceof Text && next.data !== '') return null;
  }
  return null;
}

/** Marks the formatting elements right beside each kept atom; returns the ones it marked now. */
export function fenceFormattingBeside(kept: readonly Element[]): Element[] {
  const marked: Element[] = [];
  for (const atom of kept)
    for (const side of ['previousSibling', 'nextSibling'] as const) {
      const beside = elementBeside(atom, side);
      if (beside === null || !beside.matches(FENCEABLE_FORMAT_SELECTOR) || kept.includes(beside) || beside.hasAttribute(FENCED_FORMAT_ATTRIBUTE)) continue;
      beside.setAttribute(FENCED_FORMAT_ATTRIBUTE, '');
      marked.push(beside);
    }
  return marked;
}
