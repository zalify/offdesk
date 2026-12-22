/** An element's words as a person reads them, a gap where a line breaks. */

import { SKIP, isPen } from './parts.ts';

const tidy = (s: string): string => s.replace(/\s+/g, ' ').trim();

const GAP = '\u0001';

/** The words with no line gaps left at their ends. */
function trimGaps(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && text[start] === GAP) start += 1;
  while (end > start && text[end - 1] === GAP) end -= 1;
  return text.slice(start, end);
}

/** Boxes out of the flow of lines, and boxes that start a line of their own. */
const OUT_OF_FLOW = new Set(['absolute', 'fixed']);
const OWN_LINE = new Set(['block', 'flex', 'grid', 'list-item', 'flow-root', 'table', 'table-row', 'table-caption']);

/** A tspan starts a line when it goes back to the last x set, or before it, and down: letters laid along a line, or nudged, don't. */
function startsLine(n: Element, column: boolean | null, at: { x: string | null; y: string | null }): boolean {
  if (/^br$/i.test(n.tagName)) return true;
  if (/^tspan$/i.test(n.tagName)) {
    const x = parseFloat(n.getAttribute('x') ?? '');
    const y = parseFloat(n.getAttribute('y') ?? '');
    return n.hasAttribute('x') && (at.x === null || x <= parseFloat(at.x)) && ((parseFloat(n.getAttribute('dy') ?? '') || 0) > 0 || (at.y !== null && y > parseFloat(at.y)));
  }
  const cs = getComputedStyle(n);
  if (OUT_OF_FLOW.has(cs.position) || (cs.float || 'none') !== 'none') return false;
  return column ?? OWN_LINE.has(cs.display);
}

/** Whether a box's children stack: true for a column flex box or a one-column grid, false for a row or a wider grid, null for any other box. */
function stacks(style: CSSStyleDeclaration): boolean | null {
  if (style.display.endsWith('flex')) return style.flexDirection.startsWith('column');
  if (!style.display.endsWith('grid')) return null;
  if (style.gridAutoFlow.includes('column')) return false;
  // Line names in brackets are not tracks.
  const tracks = style.gridTemplateColumns
    .split(']')
    .map((piece) => piece.split('[')[0])
    .join(' ')
    .trim();
  return tracks.split(/\s+/).length === 1;
}

/**
 * An element's words with a gap where a line breaks: textContent runs lines together. Items of a flex row or a grid,
 * floats and absolute elements also compute as display: block, so display alone can't tell.
 */
function spaced(el: Element, deep: number): string {
  const column = stacks(getComputedStyle(el));
  // An inline box keeps the spaces put round its lines inside it: letters each in a box of their own stay one word.
  const words = (n: Element): string => {
    const w = deep < 24 ? spaced(n, deep + 1) : (n.textContent ?? '');
    return /^inline-/.test(getComputedStyle(n).display) ? trimGaps(w) : w;
  };
  let s = '';
  const at = { x: el.getAttribute('x'), y: el.getAttribute('y') };
  for (let n = el.firstChild; n; n = n.nextSibling) {
    if (n instanceof Text) s += n.data;
    else if (n instanceof Element && !SKIP.test(n.tagName) && !isPen(n)) {
      // A tspan starts a line and runs on into what follows it: the gap goes before it alone.
      s += startsLine(n, column, at) ? GAP + words(n) + (/^tspan$/i.test(n.tagName) ? '' : GAP) : words(n);
    }
    if (n instanceof Element && n.hasAttribute('x')) at.x = n.getAttribute('x');
    if (n instanceof Element && n.hasAttribute('y')) at.y = n.getAttribute('y');
  }
  return s;
}

export function wordsIn(el: Element): string {
  return tidy(el.firstElementChild ? spaced(el, 0).replace(/\u0001/g, ' ') : (el.textContent ?? ''));
}
