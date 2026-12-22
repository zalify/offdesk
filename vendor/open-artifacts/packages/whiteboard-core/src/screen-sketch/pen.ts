/**
 * What a screen sketch is drawn with: text measured without a browser (so
 * the page, workers and the command line agree), and a pen that collects
 * the drawing's lines, fills and words.
 */

import { TEXT_LINE_HEIGHT, TEXT_SIZE_STYLES, type TextSize } from '../schema.ts';
import { estimateTextWidthEm } from '../table.ts';
import { SCREEN_SKETCH_LIMITS, type SketchWork } from './limits.ts';

/** The sizes a sketch writes in, largest first. */
export const SKETCH_SIZES_DOWN: readonly TextSize[] = ['huge', 'title', 'large', 'body', 'small'];

/** Lines and outlines. */
export const SKETCH_STROKE = 1.6;
/** Lines that stand out (a pressed button, the current tab). */
export const SKETCH_HEAVY_STROKE = 3;
/** Grey fills, as a fraction of the ink. */
const GREY_FILL_OPACITY = 0.22;
/** Tints behind words on a pale or grey fill. */
const TINT_OPACITY = 0.12;
/** What a moved part is laid on, so it covers where it was. */
export const SKETCH_PAPER = '#fffffe';

/** Line height of a size. */
export function sketchLineHeight(size: TextSize): number {
  return TEXT_SIZE_STYLES[size].px * TEXT_LINE_HEIGHT;
}

/** Width of one character in em: wide scripts a full em, the rest from the glyph table. */
function charEm(char: string): number {
  if ((char.codePointAt(0) ?? 0) >= 0x2e80) return 1;
  return estimateTextWidthEm(char) || 0.6;
}

/** Width of `text` in `size`, with a little room so the page's font never overflows it. */
export function sketchTextWidth(text: string, size: TextSize): number {
  let em = 0;
  for (const char of text) em += charEm(char);
  return em * TEXT_SIZE_STYLES[size].px * 1.04;
}

/** The words of a text. */
export function sketchWords(text: string): string[] {
  return text.split(/\s+/).filter((word) => word !== '');
}

/** Measures text, counting the work. */
export class SketchMeasure {
  readonly work: SketchWork;

  constructor(work: SketchWork) {
    this.work = work;
  }

  width(text: string, size: TextSize): number {
    this.work.spend(text.length + 1);
    return sketchTextWidth(text, size);
  }

  /** The widest single word. */
  widestWord(text: string, size: TextSize): number {
    let widest = 0;
    for (const word of sketchWords(text)) widest = Math.max(widest, this.width(word, size));
    return widest;
  }

  /** How many lines `text` takes at `width`, breaking between words. */
  lines(text: string, size: TextSize, width: number): number {
    const space = this.width(' ', size);
    const limit = width * 1.04 + 0.5;
    let lines = 1;
    let used = 0;
    for (const word of sketchWords(text)) {
      const wide = this.width(word, size);
      if (used > 0 && used + space + wide > limit) {
        lines += 1;
        used = wide;
      } else {
        used += (used > 0 ? space : 0) + wide;
      }
    }
    return lines;
  }

  /** The largest size, from `largest` down, whose widest word fits `width` (else small). */
  fittingSize(text: string, largest: TextSize, width: number): TextSize {
    const from = SKETCH_SIZES_DOWN.indexOf(largest);
    return SKETCH_SIZES_DOWN.slice(from).find((size) => this.widestWord(text, size) <= width) ?? 'small';
  }
}

/** One piece of text of a sketch, drawn by the page over the drawing. */
export interface SketchWord {
  x: number;
  y: number;
  text: string;
  size: TextSize;
  /** Width it wraps in (none: one line). */
  wrap?: number;
  center?: true;
  /** The fill it sits on, when it is a board color. */
  paper?: string;
  /** Boxes of moved parts drawn over it (its text is hidden there). */
  under?: [number, number, number, number][];
}

/** A box: left, top, right, bottom. */
export type SketchBox = [number, number, number, number];

/** A number as the drawing writes it (one decimal). */
export function sketchNumber(value: number): string {
  return String(Math.round(value * 10) / 10);
}

function strokeWidthAttr(width: number): string {
  return width === SKETCH_STROKE ? '' : ` stroke-width="${sketchNumber(width)}"`;
}

/** What has been drawn so far, by kind, in the order the drawing stacks them. */
interface Ink {
  colored: string[];
  grey: string[];
  lines: string[];
  tints: string[];
}

/** Where the pen stood: to take back what was drawn after it. */
export interface PenMark {
  colored: number;
  grey: number;
  lines: number;
  tints: number;
  words: number;
}

/**
 * The pen: draws lines, boxes, circles and fills into the drawing, and
 * lays out words for the page. It tracks the bounds of what it draws while
 * a part is being measured.
 */
export class SketchPen {
  private readonly ink: Ink = { colored: [], grey: [], lines: [], tints: [] };
  readonly words: SketchWord[] = [];
  /** Set when more words were asked for than a sketch may hold. */
  overflowed = false;
  /** The board color fills drawn now sit on (for words). */
  paper: string | undefined;
  private bounds: SketchBox | undefined;
  private seed: number;

  readonly measure: SketchMeasure;

  constructor(measure: SketchMeasure, seed: number) {
    this.measure = measure;
    this.seed = seed;
  }

  /** A repeatable random number in [0, 1). */
  random(): number {
    this.seed = (this.seed + 0x6d2b79f5) >>> 0;
    let t = this.seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  mark(): PenMark {
    return { colored: this.ink.colored.length, grey: this.ink.grey.length, lines: this.ink.lines.length, tints: this.ink.tints.length, words: this.words.length };
  }

  /** Takes back everything drawn since `mark`. */
  rewind(mark: PenMark): void {
    this.ink.colored.length = mark.colored;
    this.ink.grey.length = mark.grey;
    this.ink.lines.length = mark.lines;
    this.ink.tints.length = mark.tints;
    this.words.length = mark.words;
  }

  /** Whether anything was drawn since `mark`. */
  drewSince(mark: PenMark): boolean {
    const now = this.mark();
    return now.colored !== mark.colored || now.grey !== mark.grey || now.lines !== mark.lines || now.tints !== mark.tints || now.words !== mark.words;
  }

  /** Starts tracking bounds; returns the bounds tracked before, to give back to {@link endBounds}. */
  beginBounds(): SketchBox | undefined {
    const before = this.bounds;
    this.bounds = [Infinity, Infinity, -Infinity, -Infinity];
    return before;
  }

  /** Stops tracking and returns what was drawn since {@link beginBounds} (undefined when nothing). */
  endBounds(before: SketchBox | undefined): SketchBox | undefined {
    const box = this.bounds;
    this.bounds = before;
    return box !== undefined && box[0] <= box[2] ? box : undefined;
  }

  /** Grows the tracked bounds by a box. */
  cover(left: number, top: number, right: number, bottom: number): void {
    const box = this.bounds;
    if (box === undefined) return;
    box[0] = Math.min(box[0], left);
    box[1] = Math.min(box[1], top);
    box[2] = Math.max(box[2], right);
    box[3] = Math.max(box[3], bottom);
  }

  line(x1: number, y1: number, x2: number, y2: number, width = SKETCH_STROKE): void {
    this.cover(Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2));
    this.ink.lines.push(`<line x1="${sketchNumber(x1)}" y1="${sketchNumber(y1)}" x2="${sketchNumber(x2)}" y2="${sketchNumber(y2)}"${strokeWidthAttr(width)}/>`);
  }

  box(x: number, y: number, w: number, h: number, radius = 4, width = SKETCH_STROKE): void {
    this.cover(x, y, x + w, y + h);
    if (w <= 0 || h <= 0) return;
    this.ink.lines.push(`${rectOpen(x, y, w, h, radius)}${strokeWidthAttr(width)}/>`);
  }

  circle(cx: number, cy: number, r: number, filled = false): void {
    this.cover(cx - r, cy - r, cx + r, cy + r);
    this.ink.lines.push(`<circle cx="${sketchNumber(cx)}" cy="${sketchNumber(cy)}" r="${sketchNumber(r)}"${filled ? ' fill="currentColor"' : ''}/>`);
  }

  path(d: string): void {
    this.ink.lines.push(`<path d="${d}"/>`);
  }

  /** A polyline through points (no bounds kept: callers cover them). */
  polyline(points: readonly (readonly [number, number])[]): void {
    this.path(points.map(([x, y], index) => `${index === 0 ? 'M' : 'L'}${sketchNumber(x)} ${sketchNumber(y)}`).join(''));
  }

  /** A box crossed corner to corner: a picture. */
  crossedBox(x: number, y: number, w: number, h: number, radius = 4): void {
    this.box(x, y, w, h, radius);
    const inset = 3 + 0.3 * Math.max(0, Math.min(radius, w / 2, h / 2) - 4);
    this.line(x + inset, y + inset, x + w - inset, y + h - inset);
    this.line(x + w - inset, y + inset, x + inset, y + h - inset);
  }

  /** A wavy line `w` long at height `y`, waves `amplitude` deep. */
  wave(x: number, y: number, w: number, amplitude = 5): void {
    const length = Math.min(w, SCREEN_SKETCH_LIMITS.maxWidth);
    if (length < 4) return;
    const waves = Math.max(1, Math.min(24, Math.floor(length / 11)));
    const step = sketchNumber(length / waves);
    this.cover(x, y - amplitude, x + length, y + amplitude);
    // One curve up, then each smooth continuation (`t`) mirrors the last one.
    const first = `q${sketchNumber(length / waves / 2)} ${-amplitude} ${step} 0`;
    this.path(`M${sketchNumber(x)} ${sketchNumber(y)}${first}${`t${step} 0`.repeat(waves - 1)}`);
  }

  /** Lines of scribble standing for a paragraph: `lines` waves 12 apart, the last one shorter. */
  scribble(x: number, y: number, w: number, lines: number): void {
    for (let line = 0; line < lines; line++) {
      const last = line === lines - 1;
      const reach = last ? 0.5 + 0.25 * this.random() : 0.88 + 0.12 * this.random();
      this.wave(x, y + line * 12, w * reach, 2);
    }
  }

  /** A grey fill. */
  greyFill(x: number, y: number, w: number, h: number, radius: number): void {
    this.cover(x, y, x + w, y + h);
    this.ink.grey.push(`${rectOpen(x, y, w, h, radius)}/>`);
  }

  /** A fill in a board color. */
  colorFill(color: string, x: number, y: number, w: number, h: number, radius: number): void {
    this.cover(x, y, x + w, y + h);
    this.ink.colored.push(`${rectOpen(x, y, w, h, radius)} fill="${color}"/>`);
  }

  /** A faint tint behind words (half as faint on a pale fill). */
  tint(x: number, y: number, w: number, h: number, radius: number, pale: boolean): void {
    if (w <= 0 || h <= 0) return;
    this.ink.tints.push(`${rectOpen(x, y, w, h, radius)} fill-opacity="${pale ? TINT_OPACITY / 2 : TINT_OPACITY}"/>`);
  }

  /**
   * Lays out words at (`x`, `y`) in `size`, at least `room` wide (wrapping
   * when they need more), centered across `room` when asked.
   */
  write(text: string, size: TextSize, x: number, y: number, room: number, center = false): void {
    if (text.trim() === '') return;
    if (this.words.length >= SCREEN_SKETCH_LIMITS.words) {
      this.overflowed = true;
      return;
    }
    const width = Math.min(SCREEN_SKETCH_LIMITS.maxWidth, Math.max(Math.max(20, room), this.measure.widestWord(text, size)));
    const natural = this.measure.width(text, size);
    this.words.push({
      x,
      y,
      text,
      size,
      ...(this.paper !== undefined ? { paper: this.paper } : {}),
      ...(center || natural > width ? { wrap: width } : {}),
      ...(center ? { center: true as const } : {}),
    });
    if (this.bounds === undefined) return;
    const lines = this.measure.lines(text, size, width);
    const drawn = lines > 1 ? width : Math.min(natural, width);
    const left = center ? x + (width - drawn) / 2 : x;
    this.cover(left, y, left + drawn, y + lines * sketchLineHeight(size));
  }

  /** The drawing so far (or since `from`), stacked: colored fills, grey fills, lines, tints. */
  svg(from?: PenMark): string {
    const pick = (kind: keyof Ink): string[] => (from === undefined ? this.ink[kind] : this.ink[kind].slice(from[kind]));
    const colored = pick('colored');
    const grey = pick('grey');
    const lines = pick('lines');
    const tints = pick('tints');
    return (
      colored.join('') +
      (grey.length > 0 ? `<g fill="currentColor" fill-opacity="${GREY_FILL_OPACITY}">${grey.join('')}</g>` : '') +
      `<g fill="none" stroke="currentColor" stroke-width="${SKETCH_STROKE}" stroke-linecap="round" stroke-linejoin="round">${lines.join('')}</g>` +
      (tints.length > 0 ? `<g fill="currentColor">${tints.join('')}</g>` : '')
    );
  }
}

function rectOpen(x: number, y: number, w: number, h: number, radius: number): string {
  const r = Math.min(radius, w / 2, h / 2);
  return `<rect x="${sketchNumber(x)}" y="${sketchNumber(y)}" width="${sketchNumber(w)}" height="${sketchNumber(h)}"${r > 0 ? ` rx="${sketchNumber(r)}"` : ''}`;
}
