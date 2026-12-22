/**
 * Words being typed on the paused picture, laid over the film's own text nodes so they show in its type, and
 * measured for the caret and selection the page draws. `lift` puts the nodes back as the film had them.
 */

import type { FilmRect, Typed, TypedCaret, TypingAsk } from '../../protocol.ts';
import { srect, stageRectOf } from '../kit/geometry.ts';
import { spreadTyped, type Spread } from './spread.ts';

/** A duplicate's line being typed into: its element, the words it says now, and a way to stand it again. */
export interface TypedCopy {
  el: Element;
  text: string;
  fit(): void;
}

export interface TypingRoots {
  stage: HTMLElement;
  title(id: string): Element | null;
  copy(id: string, key: string): TypedCopy | null;
}

/** Text nodes that together say some words. */
interface Run {
  nodes: Text[];
  was: string;
  /** How far it lies from where the page saw the words; far more when none of it is seen. */
  far: number;
  had: string[];
  laid: string[] | null;
  /** The words a finished typing left on it. */
  text?: string;
}

const RIGHT_TO_LEFT = /[֐-ࣿיִ-﷿ﹰ-ﻼ]/;
const MARK_NAME = 'film-typing';
const MOST_NODES = 2000;
const bare = (text: string): string => text.replace(/\s+/g, '');
const oneLine = (text: string): string => text.slice(0, 400).replace(/[\r\n\t]/g, ' ');
const isLowSurrogate = (text: string, index: number): boolean => /[\udc00-\udfff]/.test(text.charAt(index));
const isSeen = (node: Text): boolean => node.parentElement?.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ?? true;
const middleDistance = (a: FilmRect, b: FilmRect): number => Math.hypot(a.x + a.w / 2 - b.x - b.w / 2, a.y + a.h / 2 - b.y - b.h / 2);
const stillSays = (run: Run): boolean => run.nodes.every((node, i) => node.isConnected && node.data === run.had[i]);
const highlights = (): HighlightRegistry | null => (typeof Highlight === 'function' && typeof CSS !== 'undefined' && 'highlights' in CSS ? CSS.highlights : null);

export class TypingLayer {
  readonly #roots: TypingRoots;
  readonly #range = document.createRange();
  #ask: TypingAsk | null = null;
  #copy: TypedCopy | null = null;
  #runs: Run[] = [];
  /** Runs of earlier typings that are done, shown until the film says their words itself. */
  #standing: Run[] = [];
  /** Elements marked as being typed in, so readers of the picture leave their words out. */
  #marked: Element[] = [];
  #sheet: HTMLStyleElement | null = null;

  constructor(roots: TypingRoots) {
    this.#roots = roots;
  }

  /** The caret's run: the first one found. */
  get #nodes(): Text[] {
    return this.#runs[0]?.nodes ?? [];
  }

  set(ask: TypingAsk): void {
    if (this.#ask === null || this.#ask.key !== ask.key) {
      this.lift();
      const ended = this.#ask;
      if (ended?.done === true) for (const run of this.#runs) this.#standing.push({ ...run, text: oneLine(ended.text) });
      this.#runs = [];
    }
    this.#ask = ask;
  }

  /** Puts back what the film's nodes said, where the film has not written over them since. */
  lift(): void {
    for (const element of this.#marked.splice(0)) element.removeAttribute('contenteditable');
    for (const run of [...this.#runs, ...this.#standing]) {
      const laid = run.laid;
      if (laid !== null) run.nodes.forEach((node, i) => node.data === laid[i] && (node.data = run.had[i] ?? node.data));
      run.laid = null;
    }
  }

  end(): void {
    this.lift();
    this.#mark(null, null);
    this.#ask = null;
    this.#standing = [];
  }

  /** Lays the words and says how they show; null once the typing is done. */
  lay(): Typed | null {
    const ask = this.#ask;
    if (ask === null) return null;
    this.lift();
    if (this.#nodes.length === 0 || !this.#runs.every(stillSays)) this.#find(ask);
    // A finished typing on nodes typed into again gives way.
    this.#standing = this.#standing.filter((run) => stillSays(run) && !this.#runs.some((now) => now.nodes.includes(run.nodes[0] as Text)));
    for (const run of this.#standing) this.#put(run, run.text ?? run.was);
    const nodes = this.#nodes;
    if (nodes.length === 0) {
      this.#mark(null, null);
      return ask.done === true ? null : { key: ask.key, none: true };
    }
    const text = oneLine(ask.text);
    const spread = this.#runs.map((run) => this.#put(run, text))[0] as Spread;
    this.#copy?.fit();
    if (ask.done === true) {
      this.#mark(null, null);
      return null;
    }
    for (const run of this.#runs)
      for (const node of run.nodes) {
        const element = node.parentElement;
        if (element === null || element.hasAttribute('contenteditable')) continue;
        element.setAttribute('contenteditable', 'false');
        this.#marked.push(element);
      }
    const element = nodes[0]?.parentElement as Element;
    const look = getComputedStyle(element);
    const drawn = element instanceof SVGElement;
    const unit = (i: number): FilmRect | null => {
      const place = spread.at[i];
      if (place === undefined) return null;
      const node = nodes[place[0]] as Text;
      this.#range.setStart(node, place[1]);
      this.#range.setEnd(node, place[1] + 1);
      const rects = this.#range.getClientRects();
      const last = rects[rects.length - 1];
      return last === undefined ? null : stageRectOf(last);
    };
    const backwards = (i: number): boolean => RIGHT_TO_LEFT.test(text.charAt(i)) || (look.direction === 'rtl' && !/[\p{L}\p{N}]/u.test(text.charAt(i)));
    // The caret before unit i: after the unit before it, or where that draws nothing, before this one.
    const caretAt = (i: number): TypedCaret | null => {
      const prior = i > 0 ? unit(i - 1) : null;
      if (prior !== null && (prior.w > 0 || i >= text.length)) return { x: backwards(i - 1) ? prior.x : prior.x + prior.w, y: prior.y, h: prior.h };
      const own = unit(i);
      return own === null ? null : { x: backwards(i) ? own.x + own.w : own.x, y: own.y, h: own.h };
    };
    const box = typeof ask.title === 'string' ? srect(element) : this.#boxOf(nodes[0] as Text, nodes[nodes.length - 1] as Text);
    const typed: Typed = { key: ask.key, box, sel: [], caret: null, ink: drawn ? look.fill : look.color };
    if (ask.at !== undefined) {
      const point = ask.at;
      let least = Infinity;
      for (let i = 0; i <= text.length; i++) {
        const caret = isLowSurrogate(text, i) ? null : caretAt(i);
        if (caret === null) continue;
        const off = Math.max(0, caret.y - point.y, point.y - caret.y - caret.h) * 1000 + Math.abs(point.x - caret.x);
        if (off < least) {
          least = off;
          typed.hit = i;
        }
      }
      delete ask.at;
    }
    const [a, b] = [Math.min(ask.a, text.length), Math.min(ask.b, text.length)];
    const chosen = spread.at.slice(a, b).filter((place) => place !== undefined);
    const [from, to] = [chosen[0] ?? null, chosen[chosen.length - 1] ?? null];
    // A highlight lies behind the letters and turns with them; it does not paint an svg's text, so there the page draws the rows.
    this.#mark(drawn ? null : from, to);
    if (from !== null && !drawn && highlights() !== null) typed.painted = true;
    if (from !== null) {
      const rows: FilmRect[] = [];
      for (let i = a; i < b; i++) {
        const rect = unit(i);
        if (rect === null) continue;
        // Letters on the line before widen its row; a letter lower down starts a row of its own.
        const line = rows.at(-1);
        if (line === undefined || Math.abs(rect.y - line.y) >= 1 || Math.abs(rect.h - line.h) >= 1) {
          rows.push(rect);
          continue;
        }
        const left = Math.min(line.x, rect.x);
        line.w = Math.max(line.x + line.w, rect.x + rect.w) - left;
        line.x = left;
      }
      typed.sel = rows;
    }
    if (a === b) typed.caret = caretAt(a);
    return typed;
  }

  #boxOf(first: Text, last: Text): FilmRect {
    this.#range.setStart(first, 0);
    this.#range.setEnd(last, last.length);
    return srect(this.#range);
  }

  #put(run: Run, text: string): Spread {
    const spread = spreadTyped(run.had, run.was, text);
    run.laid = spread.data;
    run.nodes.forEach((node, i) => {
      const data = spread.data[i] ?? '';
      if (node.data !== data) node.data = data;
    });
    return spread;
  }

  /** The runs of nodes that say the words: the one in sight nearest where the page saw them first; others only for `all`. */
  #find(ask: TypingAsk): void {
    this.#copy = ask.copy !== undefined ? this.#roots.copy(ask.copy.id, ask.copy.key) : null;
    const root = ask.copy !== undefined ? (this.#copy?.el ?? null) : ask.title !== undefined ? this.#roots.title(ask.title) : this.#roots.stage;
    this.#runs = [];
    if (root === null) return;
    const atStage = root === this.#roots.stage;
    const texts: Text[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null && texts.length < MOST_NODES; node = walker.nextNode()) {
      const text = node as Text;
      const parent = text.parentElement;
      if (!/\S/.test(text.data) || parent === null) continue;
      if (atStage && parent.closest('style,script,.film-caption,[data-film-title],[data-film-copy]') !== null) continue;
      texts.push(text);
    }
    const found: Run[] = [];
    const add = (nodes: Text[], was: string, far: number): void => void found.push({ nodes, was, far, had: nodes.map((node) => node.data), laid: null });
    if (!atStage) {
      if (texts.length > 0) add(texts, this.#copy?.text ?? root.textContent ?? '', 0);
    } else
      for (const words of ask.was) {
        const wanted = bare(words);
        if (wanted === '') continue;
        for (let i = 0; i < texts.length; i++) {
          let said = '';
          for (let j = i; j < texts.length; j++) {
            said += bare((texts[j] as Text).data);
            if (!wanted.startsWith(said)) break;
            if (said !== wanted) continue;
            const nodes = texts.slice(i, j + 1);
            const box = this.#boxOf(nodes[0] as Text, nodes[nodes.length - 1] as Text);
            const far = middleDistance(box, ask.box);
            if (box.w > 0 && box.h > 0) add(nodes, words, nodes.some(isSeen) ? far : far + 1e6);
            break;
          }
        }
      }
    found.sort((a, b) => a.far - b.far);
    const nearest = found[0];
    this.#runs = found.filter((run, i) => i === 0 || (ask.all === true && run.was === nearest?.was));
  }

  #mark(from: readonly [number, number] | null, to: readonly [number, number] | null): void {
    const registry = highlights();
    if (registry === null) return;
    if (from === null || to === null) {
      registry.delete(MARK_NAME);
      return;
    }
    if (this.#sheet === null) {
      this.#sheet = document.createElement('style');
      this.#sheet.textContent = `::highlight(${MARK_NAME}){background-color:rgb(42 120 214 / .28)}`;
      document.head.appendChild(this.#sheet);
    }
    const nodes = this.#nodes;
    const range = document.createRange();
    range.setStart(nodes[from[0]] as Text, from[1]);
    range.setEnd(nodes[to[0]] as Text, to[1] + 1);
    registry.set(MARK_NAME, new Highlight(range));
  }
}
