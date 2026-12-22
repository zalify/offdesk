/**
 * Draws a screen sketch: markup in, a hand-drawn wireframe out (an SVG of
 * lines and fills, plus the words the page writes over it in the board's
 * fonts). Refuses, with a reason people can read, markup that is empty,
 * too big or too much work.
 */

import { TEXT_SIZE_STYLES } from '../schema.ts';
import { cssPixels } from './css.ts';
import { SKETCH_FRAME_INSET, SketchLayout, type Block, type SketchPart } from './layout.ts';
import { overLimitReason, screenSketchWidth, SCREEN_SKETCH_LIMITS, SCREEN_SKETCH_REASONS, SketchWork, SketchWorkExceeded } from './limits.ts';
import { readSketchMarkup, type SketchNode } from './markup.ts';
import { SketchMeasure, SketchPen, sketchLineHeight, type SketchBox, type SketchWord } from './pen.ts';

/** A drawn screen sketch. */
export interface ScreenSketchDrawing {
  /** The drawing, in `currentColor` on a transparent ground. */
  svg: string;
  w: number;
  h: number;
  /** The words to write over it. */
  words: SketchWord[];
  /** The parts people can pick (when asked for). */
  parts?: SketchPart[];
  /** Where moved parts may go (with the parts): left, top, right, bottom. */
  room?: SketchBox;
  /** Work it took, for the board's budget. */
  work: number;
}

export interface DrawScreenSketchOptions {
  /** Collect the parts. */
  parts?: boolean;
  /** Spend from this work counter (default: a fresh one with the sketch limit). */
  work?: SketchWork;
}

/** The least a screen's vertical spacing is squeezed to. */
const MIN_SQUEEZE = 0.5;

/** The element the markup is: its one outer element, else the whole of it. */
function outerElement(root: SketchNode): SketchNode {
  const [only, ...rest] = root.kids;
  return rest.length === 0 && only !== undefined && typeof only !== 'string' ? only : root;
}

/** The outer element without its height (the frame takes it). */
function withoutHeight(node: SketchNode): SketchNode {
  if (!node.css.has('height')) return node;
  const css = new Map(node.css);
  css.delete('height');
  return { ...node, css };
}

/** Does a word written at (`x`, `y`) cross `box`? */
function wordCrosses(word: SketchWord, measure: SketchMeasure, [left, top, right, bottom]: SketchBox): boolean {
  const room = word.wrap ?? measure.width(word.text, word.size);
  const lines = word.wrap === undefined ? 1 : measure.lines(word.text, word.size, word.wrap);
  return word.x < right && word.x + room > left && word.y < bottom && word.y + lines * sketchLineHeight(word.size) > top;
}

/**
 * Draws `markup` as a screen `width` wide. Returns the drawing, or the
 * reason it was not drawn.
 */
export function drawScreenSketch(markup: string, width: number, options: DrawScreenSketchOptions = {}): ScreenSketchDrawing | string {
  if (markup.trim() === '') return SCREEN_SKETCH_REASONS.noMarkup;
  if (!Number.isFinite(width)) return SCREEN_SKETCH_REASONS.noWidth;
  if (markup.length > SCREEN_SKETCH_LIMITS.chars) return overLimitReason(`${SCREEN_SKETCH_LIMITS.chars.toLocaleString('en-US')} characters`);
  const w = screenSketchWidth(width);
  const work = options.work ?? new SketchWork();
  const before = work.spent;
  try {
    const read = readSketchMarkup(markup, w, work);
    if ('over' in read) return read.over;
    const outer = outerElement(read.root);
    const screen = withoutHeight(outer);
    const measure = new SketchMeasure(work);
    const inner = w - 2 * SKETCH_FRAME_INSET - 2;
    const title = (outer.attrs.get('title') ?? '').trim();
    const titleLines = title === '' ? 0 : measure.lines(title, 'small', w - 8);
    const titleHeight = titleLines === 0 ? 0 : titleLines * sketchLineHeight('small') + 4;
    const asked = cssPixels(outer.css.get('height'));

    const layoutAt = (squeeze: number, pen: SketchPen, parts?: SketchPart[]): { layout: SketchLayout; block: Block; content: number } => {
      const layout = new SketchLayout({ pen, width: w, squeeze, ...(parts !== undefined ? { parts } : {}) });
      if (parts !== undefined) layout.setRoot(read.root);
      const block = layout.screen(screen);
      return { layout, block, content: block.height(inner) + 2 * SKETCH_FRAME_INSET * squeeze };
    };
    const seed = [...markup].reduce((hash, char) => (Math.imul(hash, 31) + (char.codePointAt(0) ?? 0)) >>> 0, w);
    const probe = (squeeze: number): number => layoutAt(squeeze, new SketchPen(measure, seed)).content;

    // A screen asked to be shorter than it is squeezes its vertical spacing
    // (down to half) toward that height, when it is cheap enough to try.
    let squeeze = 1;
    const room = asked === undefined ? undefined : asked - titleHeight - 2;
    const full = probe(1);
    if (room !== undefined && room > 0 && full > room && work.spent - before - markup.length < SCREEN_SKETCH_LIMITS.work / 8) {
      // Squeezed as far as it goes; then as little as still fits, if anything does.
      squeeze = MIN_SQUEEZE;
      const least = probe(MIN_SQUEEZE);
      if (least < room) {
        const guess = MIN_SQUEEZE + ((1 - MIN_SQUEEZE) * (room - least - 0.01)) / (full - least);
        if (probe(guess) <= room) squeeze = guess;
      }
    }

    const pen = new SketchPen(measure, seed);
    const parts: SketchPart[] | undefined = options.parts === true ? [] : undefined;
    const { layout, block, content } = layoutAt(squeeze, pen, parts);
    if (content - 2 * SKETCH_FRAME_INSET * squeeze + titleHeight > SCREEN_SKETCH_LIMITS.maxHeight) {
      return overLimitReason(`${SCREEN_SKETCH_LIMITS.maxHeight.toLocaleString('en-US')} units of height`);
    }
    const frameHeight = Math.max(content, room ?? 0);
    const h = Math.ceil(frameHeight + titleHeight + 2);
    layout.room = [4, titleHeight + 4, w - 4, h - 4];
    block.paint(SKETCH_FRAME_INSET + 1, titleHeight + SKETCH_FRAME_INSET * squeeze + 1, inner, frameHeight - 2 * SKETCH_FRAME_INSET * squeeze);

    const words = pen.words;
    layout.moved.forEach((moved, index) => {
      words.forEach((word, at) => {
        const inLayer = (layer: { from: number; to: number }): boolean => at >= layer.from && at < layer.to;
        if (inLayer(moved) || layout.moved.some((later, laterIndex) => laterIndex > index && inLayer(later))) return;
        if (wordCrosses(word, measure, moved.box)) word.under = [...(word.under ?? []), moved.box];
      });
    });
    if (title !== '') {
      pen.write(title, 'small', 1, 0, w - 2);
      if (!pen.overflowed && words.length > 1) words.unshift(words.pop()!);
    }
    pen.box(2, titleHeight + 2, w - 4, frameHeight - 2);
    if (!Number.isFinite(frameHeight)) return SCREEN_SKETCH_REASONS.failed;

    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" data-look="clean" viewBox="0 0 ${w} ${h}">` +
      pen.svg() +
      layout.moved.map((moved) => moved.svg).join('') +
      '</svg>';
    if (svg.length > SCREEN_SKETCH_LIMITS.svgChars) return SCREEN_SKETCH_REASONS.tooMuchWork;
    if (pen.overflowed) return overLimitReason(`${SCREEN_SKETCH_LIMITS.words} pieces of text`);
    if (/NaN|Infinity/.test(svg)) return SCREEN_SKETCH_REASONS.failed;
    return { svg, w, h, words, ...(parts !== undefined ? { parts, room: layout.room } : {}), work: work.spent - before };
  } catch (error) {
    if (error instanceof SketchWorkExceeded) return SCREEN_SKETCH_REASONS.tooMuchWork;
    return SCREEN_SKETCH_REASONS.failed;
  }
}

/** The font size of a word as drawn on a sketch `scale` times its own size. */
export function sketchWordPixels(word: SketchWord, scale: number): number {
  return TEXT_SIZE_STYLES[word.size].px * scale;
}
