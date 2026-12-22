import type { Rect } from './rects.ts';
import { rectCss } from './rects.ts';

/** How wide each word set at 1px is, in a given face and weight, measured once each. */
export type Ems = (text: string) => number;

export function emMeter(host: HTMLElement, font: string, weight: number): Ems {
  const probe = document.createElement('div');
  probe.style.cssText = `position:absolute;left:0;top:0;visibility:hidden;white-space:nowrap;font-size:100px;font-weight:${weight};letter-spacing:-0.02em;font-family:${font.replace(/"/g, "'")}`;
  host.appendChild(probe);
  const known = new Map<string, number>();
  return (text) => {
    const had = known.get(text);
    if (had !== undefined) return had;
    probe.textContent = text;
    const w = probe.offsetWidth / 100;
    const v = w > 0 ? w : text.length * 0.56;
    known.set(text, v);
    return v;
  };
}

/** The rows `words` break into at size `s` in a width `w`. */
export function rowsOf(words: readonly string[], ems: Ems, s: number, w: number): string[] {
  const rows: string[] = [];
  let row: string[] = [];
  for (const word of words) {
    if (row.length > 0 && ems([...row, word].join(' ')) * s > w) {
      rows.push(row.join(' '));
      row = [];
    }
    row.push(word);
  }
  if (row.length > 0) rows.push(row.join(' '));
  return rows;
}

/**
 * The same number of rows as breaking at `w` gives, as even as they go: broken at the narrowest width that still
 * needs no more rows.
 */
export function evenRows(words: readonly string[], ems: Ems, s: number, w: number): string[] {
  const rows = rowsOf(words, ems, s, w);
  if (rows.length < 2) return rows;
  let lo = Math.max(...words.map((word) => ems(word) * s));
  let hi = w;
  while (hi - lo > 1) {
    const m = (lo + hi) / 2;
    if (rowsOf(words, ems, s, m).length <= rows.length) hi = m;
    else lo = m;
  }
  return rowsOf(words, ems, s, hi);
}

/** Rows read as a line: three at most, and a row of one word only at the start or the end, once. */
export function rowsRead(counts: readonly number[]): boolean {
  if (counts.length > 3) return false;
  const lone = counts.flatMap((n, i) => (n < 2 ? [i] : []));
  return lone.length === 0 || (lone.length === 1 && (lone[0] === 0 || lone[0] === counts.length - 1));
}

const wordsOf = (line: string): string[] => line.split(/\s+/).filter(Boolean);

/**
 * The size every line is set at in `box`: the largest up to `most` at which they fit with each word whole, then, when
 * `least` is given, a little smaller each step until every line's rows read (see {@link rowsRead}), never below `least`.
 */
export function fitSize(lines: readonly string[], ems: Ems, box: Rect, most: number, lineHeight: number, pad = 0, least = 0): number {
  const padded = (t: string): number => ems(t) + pad;
  const fits = (s: number): boolean => {
    let rows = 0;
    for (const line of lines) {
      const words = wordsOf(line);
      if (words.some((word) => padded(word) * s > box.w)) return false;
      rows += rowsOf(words, padded, s, box.w).length;
    }
    return rows * lineHeight * s + (lines.length - 1) * s * 0.3 <= box.h;
  };
  let lo = 8;
  if (fits(most)) lo = most;
  else {
    let hi = most;
    while (hi - lo > 0.5) {
      const m = (lo + hi) / 2;
      if (fits(m)) lo = m;
      else hi = m;
    }
  }
  if (least <= 0) return lo;
  const reads = (s: number): boolean => lines.every((line) => wordsOf(line).length < 2 || rowsRead(evenRows(wordsOf(line), padded, s, box.w).map((row) => wordsOf(row).length)));
  for (let s = lo; s * 0.97 >= least; s *= 0.97) if (reads(s)) return s;
  return lo;
}

export interface SetWords {
  el: HTMLElement;
  size: number;
  rows: HTMLElement[];
}

/**
 * The line set in `box` at size `size`: each row its own span, so a landing can move them one after another. `pill` puts
 * each row on a band of `band`.
 */
export function setLines(lines: readonly string[], ems: Ems, box: Rect, size: number, how: { font: string; ink: string; align: 'left' | 'center' | 'right'; pill: string | null; weight: number }): SetWords {
  const el = document.createElement('div');
  el.setAttribute('data-motif-words', 'line');
  const lh = how.pill ? 1.34 : 1.04;
  el.style.cssText =
    rectCss(box) +
    `display:flex;flex-direction:column;justify-content:center;align-items:${how.align === 'left' ? 'flex-start' : how.align === 'right' ? 'flex-end' : 'center'};` +
    `text-align:${how.align};font-family:${how.font.replace(/"/g, "'")};font-weight:${how.weight};font-size:${size.toFixed(1)}px;line-height:${lh};letter-spacing:-0.02em;color:${how.ink};gap:${(size * 0.3).toFixed(1)}px`;
  const rows: HTMLElement[] = [];
  for (const line of lines) {
    const block = document.createElement('div');
    for (const text of evenRows(wordsOf(line), (t) => ems(t) + (how.pill ? 0.5 : 0), size, box.w)) {
      const row = document.createElement('div');
      row.textContent = text;
      row.style.cssText = `display:block;white-space:nowrap;will-change:transform,opacity${how.pill ? `;background:${how.pill};border-radius:${(size * 0.5).toFixed(1)}px;padding:0 ${(size * 0.25).toFixed(1)}px;margin:${(size * 0.04).toFixed(1)}px 0;width:fit-content` : ''}`;
      block.appendChild(row);
      rows.push(row);
    }
    el.appendChild(block);
  }
  return { el, size, rows };
}
