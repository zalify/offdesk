/**
 * Screen sketches on a board: each element's drawing is remembered (by id,
 * while its markup and width stay the same), and one pass over the board
 * shares a work budget, so a board full of big screens draws the first
 * ones and greys out the rest instead of stalling the page.
 */

import { svgToBase64DataUrl } from '../image-source.ts';
import { drawScreenSketch } from './draw.ts';
import type { SketchPart } from './layout.ts';
import { SCREEN_SKETCH_FALLBACK_SIZE, SCREEN_SKETCH_LIMITS, SCREEN_SKETCH_REASONS, screenSketchWidth, SketchWork } from './limits.ts';
import type { SketchWord } from './pen.ts';

/** A screen sketch as an element shows it. */
export interface ScreenSketch {
  w: number;
  h: number;
  /** The drawing, when it was drawn. */
  svg?: string;
  words: SketchWord[];
  parts?: SketchPart[];
  /** Why it was not drawn. */
  why?: string;
}

/** Work a word costs the board's budget (the page lays it out and writes it). */
const WORK_PER_WORD = 100;

interface Remembered {
  markup: string;
  w: number;
  sketch: ScreenSketch;
  src?: string;
  work: number;
}

const remembered = new Map<string, Remembered>();
let budgetLeft: number | undefined;

function notDrawn(w: number, why?: string): ScreenSketch {
  return { w, h: SCREEN_SKETCH_FALLBACK_SIZE, words: [], ...(why !== undefined ? { why } : {}) };
}

function draw(markup: string, w: number): Remembered {
  const counter = new SketchWork();
  const drawn = drawScreenSketch(markup, w, { parts: true, work: counter });
  if (typeof drawn === 'string') return { markup, w, sketch: notDrawn(w, drawn), work: counter.spent };
  const sketch: ScreenSketch = { w: drawn.w, h: drawn.h, svg: drawn.svg, words: drawn.words, ...(drawn.parts !== undefined ? { parts: drawn.parts } : {}) };
  return { markup, w, sketch, work: counter.spent + drawn.svg.length + drawn.words.length * WORK_PER_WORD };
}

/**
 * Runs `pass` (a parse of the whole board) with one shared budget: once it
 * is spent, the sketches after it are not drawn.
 */
export function withScreenSketchBudget<T>(pass: () => T): T {
  const outer = budgetLeft;
  budgetLeft = SCREEN_SKETCH_LIMITS.boardWork;
  try {
    return pass();
  } finally {
    budgetLeft = outer;
  }
}

/**
 * The sketch of element `id` from its markup, at `width` (none: it has no
 * width). `verdict` is why the element was last left undrawn, if it was.
 */
export function screenSketchForElement(id: string, markup: string, width: number | undefined, verdict?: string): ScreenSketch {
  const w = screenSketchWidth(width ?? SCREEN_SKETCH_FALLBACK_SIZE);
  if (width === undefined) return notDrawn(w, SCREEN_SKETCH_REASONS.noWidth);
  if (markup.length > SCREEN_SKETCH_LIMITS.chars) return notDrawn(w, drawScreenSketch(markup, w) as string);
  const known = remembered.get(id);
  const same = known !== undefined && known.markup === markup && known.w === w ? known : undefined;
  if (budgetLeft !== undefined && budgetLeft <= 0) return notDrawn(w, SCREEN_SKETCH_REASONS.boardFull);
  // Between board reads a sketch the board had no room for stays grey; the next read decides again.
  if (budgetLeft === undefined && same === undefined && verdict === SCREEN_SKETCH_REASONS.boardFull) return notDrawn(w, verdict);
  const entry = same ?? draw(markup, w);
  if (same === undefined) {
    remembered.delete(id);
    remembered.set(id, entry);
    if (remembered.size > SCREEN_SKETCH_LIMITS.remembered) remembered.delete(remembered.keys().next().value!);
  }
  if (budgetLeft !== undefined) budgetLeft -= entry.work;
  return entry.sketch;
}

/** The image source of a sketch: its drawing as a data URL (made once per drawing). */
export function screenSketchSource(id: string, sketch: ScreenSketch): string | undefined {
  if (sketch.svg === undefined) return undefined;
  const entry = remembered.get(id);
  if (entry?.sketch === sketch) return (entry.src ??= svgToBase64DataUrl(sketch.svg));
  return svgToBase64DataUrl(sketch.svg);
}

/** The parts of a drawn sketch (for layers and arrows), when it was drawn. */
export function screenSketchParts(id: string, markup: string, width: number): readonly SketchPart[] | undefined {
  const entry = remembered.get(id);
  if (entry !== undefined && entry.markup === markup && entry.w === screenSketchWidth(width)) return entry.sketch.parts;
  return screenSketchForElement(id, markup, width).parts;
}

/** Forgets every remembered sketch (tests). */
export function forgetScreenSketches(): void {
  remembered.clear();
}
