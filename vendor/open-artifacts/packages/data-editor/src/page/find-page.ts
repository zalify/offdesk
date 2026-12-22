import { FIND_HIGHLIGHT, FIND_HIGHLIGHT_CURRENT } from '@openartifactsai/editor-kit';
import { matcher } from './matches.ts';

export const MAX_RESULTS = 1000;
export interface PageHit {
  range: AbstractRange;
  group: string;
  occurrence: number;
}
export interface SearchResult {
  hits: PageHit[];
  clipped: boolean;
}

function liveRange(range: AbstractRange): Range | null {
  const { startContainer, startOffset, endContainer, endOffset } = range;
  if (!startContainer.isConnected || !endContainer.isConnected) return null;
  try {
    const live = new Range();
    live.setStart(startContainer, startOffset);
    live.setEnd(endContainer, endOffset);
    return live;
  } catch {
    return null;
  }
}

const clip = new Set(['hidden', 'clip']);
const scroll = new Set(['auto', 'scroll']);

function canReveal(range: AbstractRange, root: Element): boolean {
  const bounds = liveRange(range)?.getBoundingClientRect();
  if (!bounds?.height || !bounds.width) return false;
  for (let parent = range.startContainer.parentElement; parent && parent !== root; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (scroll.has(style.overflowX) || scroll.has(style.overflowY)) return true;
    if (clip.has(style.overflowX) || clip.has(style.overflowY)) {
      const rect = parent.getBoundingClientRect();
      if (clip.has(style.overflowX) && (rect.left >= bounds.right || rect.right <= bounds.left)) return false;
      if (clip.has(style.overflowY) && (rect.top >= bounds.bottom || rect.bottom <= bounds.top)) return false;
    }
    if (style.position === 'fixed' || style.position === 'absolute') break;
  }
  return true;
}

// Reports often reveal a paragraph only after it scrolls into view. Ignore transparent
// controls and alternating layers, but allow an ordinary block to trigger its observer.
function mayAppear(node: Element, style: CSSStyleDeclaration): boolean {
  for (const animation of node.getAnimations()) {
    const effect = animation.effect;
    if (effect instanceof KeyframeEffect && animation.playState === 'running' &&
        effect.getKeyframes().some(frame => frame.opacity !== undefined)) return true;
  }
  if (style.position === 'fixed' || style.position === 'absolute' || node instanceof SVGElement || node.closest('a, button, tr')) return false;
  const bounds = node.getBoundingClientRect();
  for (const neighbour of [node.nextElementSibling, node.previousElementSibling]) {
    const other = neighbour?.getBoundingClientRect();
    if (other?.x === bounds.x && other.y === bounds.y) return false;
  }
  return true;
}

interface Part {
  node: Text;
  start: number;
  raw: number;
  length: number;
}

/** Walk layout blocks once. Keep a source run per node or collapsed gap, not a copy of the page markup. */
export function searchPage(root: Element, query: string, exact: boolean): SearchResult {
  const hits: PageHit[] = [];
  if (!query) return { hits, clipped: false };
  const literal = matcher(query, exact);
  const inFlow = matcher(query.replace(/[\t\r\n\f \u202f\u2007\u00a0]+/gu, ' '), exact);
  let nodesLeft = 200_000;
  let charactersLeft = 2_000_000;
  let clipped = false;
  let text = '';
  let collapse = false;
  const parts: Part[] = [];
  const counts = new Map<string, number>();
  const flush = (): void => {
    if (!text) {
      collapse = false;
      return;
    }
    const locate = collapse ? inFlow : literal;
    const line = collapse && text.endsWith(' ') ? text.slice(0, -1) : text;
    // A width or accent variant may overlap the next exact hit. Keep both ends independent.
    let i = 0;
    let j = 0;
    for (const { start, end } of locate(line)) {
      while (parts[i + 1] && parts[i + 1]!.start <= start) i++;
      const first = parts[i]!;
      while (parts[j + 1] && parts[j + 1]!.start < end) j++;
      const last = parts[j]!;
      const position = {
        startContainer: first.node, startOffset: first.raw + start - first.start,
        endContainer: last.node, endOffset: last.raw + Math.min(last.length, end - last.start),
      };
      let range: AbstractRange;
      if (typeof StaticRange === 'undefined') {
        const ordinary = first.node.ownerDocument.createRange();
        ordinary.setStart(first.node, position.startOffset);
        ordinary.setEnd(last.node, position.endOffset);
        range = ordinary;
      } else range = new StaticRange(position);
      if (!canReveal(range, root)) continue;
      if (hits.length === MAX_RESULTS) {
        clipped = true;
        break;
      }
      // Charts and tables may replace every node and add earlier matches during a refresh.
      const section = first.node.parentElement?.closest('[id], [data-source]');
      const group = JSON.stringify([section?.getAttribute('id'), section?.getAttribute('data-source')]);
      const occurrence = counts.get(group) ?? 0;
      hits.push({ range, group, occurrence });
      counts.set(group, occurrence + 1);
    }
    text = '';
    parts.length = 0;
    collapse = false;
  };
  const append = (node: Text, space: string): void => {
    const raw = node.data.slice(0, charactersLeft);
    charactersLeft -= node.length;
    const add = (offset: number, value: string): void => {
      if (!value) return;
      parts.push({ node, start: text.length, raw: offset, length: value.length });
      text += value;
    };
    if (space.startsWith('pre') && space !== 'pre-line' || space === 'break-spaces') return add(0, raw);
    collapse = true;
    const blanks = space === 'pre-line' ? /[ \t\f\r\u00a0\u2007\u202f]+/gu : /[ \t\f\r\n\u00a0\u2007\u202f]+/gu;
    let cursor = 0;
    for (const gap of raw.matchAll(blanks)) {
      add(cursor, raw.slice(cursor, gap.index));
      if (text && !text.endsWith(' ') && !text.endsWith('\n')) add(gap.index, ' ');
      cursor = gap.index + gap[0].length;
    }
    add(cursor, raw.slice(cursor));
  };
  const walk = (node: Element): void => {
    if (node.matches('script, style, template, noscript, input, textarea, select, option, canvas, iframe, svg title, svg desc, svg defs, [data-uncommentable]')) return;
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.contentVisibility === 'hidden') return;
    if (style.opacity === '0' && !mayAppear(node, style)) return;
    if (clip.has(style.overflowX) || clip.has(style.overflowY)) {
      const box = node.getBoundingClientRect();
      if (clip.has(style.overflowX) && box.width <= 1 || clip.has(style.overflowY) && box.height <= 1) return;
    }
    const boundary = node.localName === 'br' || !['inline', 'inline-flex', 'inline-block', 'contents'].includes(style.display);
    if (boundary) flush();
    for (const child of node.childNodes) {
      if (clipped || --nodesLeft < 0 || charactersLeft <= 0) {
        clipped = true;
        break;
      }
      if (child instanceof Text && style.visibility === 'visible') append(child, style.whiteSpace);
      else if (child instanceof Element) walk(child);
    }
    if (boundary) flush();
  };
  walk(root);
  flush();
  return { hits, clipped };
}

export function highlightHits(hits: PageHit[], index: number): void {
  if (!CSS.highlights || typeof Highlight === 'undefined') return;
  CSS.highlights.delete(FIND_HIGHLIGHT);
  CSS.highlights.delete(FIND_HIGHLIGHT_CURRENT);
  const chosen = hits[index];
  if (!chosen) return;
  CSS.highlights.set(FIND_HIGHLIGHT, new Highlight(...hits.map((item) => item.range)));
  const active = new Highlight(chosen.range);
  active.priority = 1;
  CSS.highlights.set(FIND_HIGHLIGHT_CURRENT, active);
}

/** Center the range itself, including in nested scroll containers and very tall paragraphs. */
export function showHit(hit: PageHit, bar: Element | null): void {
  const live = liveRange(hit.range);
  if (!live) return;
  const waiting = live.startContainer.parentElement?.checkVisibility?.({ opacityProperty: true }) === false;
  for (let parent = live.startContainer.parentElement; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (!scroll.has(style.overflowY) && !scroll.has(style.overflowX)) continue;
    const box = live.getBoundingClientRect();
    const area = parent.getBoundingClientRect();
    const top = Math.max(area.top, bar?.getBoundingClientRect().bottom ?? 0);
    const vertical = waiting || box.top < top || box.bottom > area.bottom;
    const horizontal = box.left < area.left || box.right > area.right;
    const before = parent.scrollTop;
    parent.scrollBy({
      top: vertical && scroll.has(style.overflowY) ? (box.top + box.bottom - top - area.bottom) / 2 : 0,
      left: horizontal && scroll.has(style.overflowX) ? (box.left + box.right - area.left - area.right) / 2 : 0,
      behavior: 'instant',
    });
    // A fixed label can stay put while the content under it moves.
    if (before !== parent.scrollTop && Math.abs(box.top - live.getBoundingClientRect().top) < 1)
      parent.scrollTo({ top: before, behavior: 'instant' });
  }
}
