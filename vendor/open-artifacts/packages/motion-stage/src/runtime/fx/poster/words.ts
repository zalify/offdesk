import { makeLayer } from '../paint.ts';
import { along, quartOut } from './timing.ts';

/** The class names the poster's words and world are laid out with. */
export const WORDS_CLASS = 'poster-line';
export const UPPER_CLASS = 'poster-upper';
export const WORLD_CLASS = 'poster-world';
export const POSTER_CSS =
  `.${WORDS_CLASS}{position:absolute;margin:0;padding:0;width:max-content;max-width:none;line-height:1;white-space:nowrap;transform-origin:0 0;` +
  'font-family:var(--display,var(--sans,sans-serif));font-weight:var(--heavy,900);color:var(--ink);text-shadow:var(--rx,0) var(--ry,0) 0 var(--ink2,transparent)}' +
  `.${UPPER_CLASS} .${WORDS_CLASS}{text-transform:uppercase}.${WORLD_CLASS}{position:absolute;inset:0;transform-origin:50% 50%}`;

/** A line of words on a sheet: the box it fills, its inks and when it shows. */
export interface PosterLine {
  el: HTMLElement;
  text: string;
  box: [number, number, number, number];
  ink: string;
  /** The ink of its offset copy, or 'none'. */
  second: string;
  /** On the HTML the camera moves. */
  world: boolean;
  /** Beats: `in` (1 when not given), `out`. */
  at: number;
  out: number | null;
  turn: number;
  align: number;
  wide: number;
  tall: number;
  /** Its face, as read when it was first laid out. */
  face: Face | null;
}

export interface Face {
  weight: string;
  family: string;
  upper: boolean;
}

/** Where and how large a line is set. */
export interface LineFit {
  /** Font size over 200. */
  k: number;
  sx: number;
  sy: number;
  /** Its width and height as set, before stretching. */
  w: number;
  h: number;
  cap: number;
  /** From the top of a line box to the top of the capitals, at the set size. */
  lead: number;
  cx: number;
  cy: number;
  /** The offset of its second ink. */
  shift: number;
  font: string;
  text: string;
}

let measure: CanvasRenderingContext2D | null = null;

/** Sets a line to fill its box: as large as its widest version (as written, or as changed since) fits, stretched when upper case. */
export function fitLine(line: PosterLine, face: Face, flat: boolean): LineFit {
  const shown = line.el.textContent ?? '';
  const upper = (s: string): string => (face.upper ? s.toUpperCase() : s);
  measure ??= makeLayer(2, 2);
  const m = measure;
  const fontAt = (size: number): string => face.weight + ' ' + size + 'px ' + face.family;
  m.font = fontAt(200);
  const written = m.measureText(upper(line.text));
  const now = m.measureText(upper(shown));
  const H = m.measureText('H');
  const cap = Math.max(H.actualBoundingBoxAscent || 140, written.actualBoundingBoxAscent);
  const below = Math.max(0, written.actualBoundingBoxDescent - 6);
  const widest = Math.max(written.width, now.width) || 1;
  const [x, y, w, h] = line.box;
  const k = Math.min(w / widest, h / (cap + below));
  const stretch = face.upper && !flat;
  const sy = Math.min(stretch ? line.tall : 1, h / ((cap + below) * k));
  const sx = Math.min(stretch ? line.wide : 1, w / (widest * k));
  const setW = now.width * k;
  const setH = (cap + below) * k;
  return {
    k,
    sx,
    sy,
    w: setW,
    h: setH,
    cap: cap * k,
    lead: ((200 + H.fontBoundingBoxAscent - H.fontBoundingBoxDescent) / 2 - cap) * k,
    cx: x + (w - setW * sx) * line.align + (setW * sx) / 2,
    cy: y + h / 2,
    shift: flat || line.second === 'none' ? 0 : Math.max(3, setH * sy * 0.028),
    font: fontAt(200 * k),
    text: upper(shown),
  };
}

/** When a line shows, in the scene's seconds: from its `in` until its `out`, or until a dive takes the sheet. */
export function lineSpan(line: Pick<PosterLine, 'at' | 'out' | 'world'>, beat: number, length: number, comesFrom: boolean, dives: boolean): [number, number] {
  const from = Math.max(line.at, comesFrom && !line.world ? 1 : 0) * beat;
  const to = line.out !== null ? line.out * beat : dives && !line.world ? length - 1.5 * beat : Infinity;
  return [from, to];
}

/** Lays the line out on the page at `t`: stamped on whole at its time, its offset settling. */
export function placeLine(line: PosterLine, fit: LineFit, t: number, span: readonly [number, number]): void {
  const [from, to] = span;
  const stamp = from > 0 ? quartOut(along(t, from, from + 0.2)) : 1;
  const settle = from > 0 ? quartOut(along(t, from, from + 0.42)) : 1;
  const grow = 1 + 0.08 * (1 - stamp);
  const s = line.el.style;
  s.fontSize = 200 * fit.k + 'px';
  s.opacity = t < from - 1e-4 || t >= to ? '0' : '1';
  s.setProperty('--rx', (fit.shift * (1 + 4 * (1 - settle))) / fit.sx + 'px');
  s.setProperty('--ry', (fit.shift * (1 + 3 * (1 - settle))) / fit.sy + 'px');
  // Placed by its middle, so that a size or turn set by hand acts about it.
  s.left = fit.cx + 'px';
  s.top = fit.cy + 'px';
  s.transform = `rotate(${line.turn}deg) scale(${grow * fit.sx},${grow * fit.sy}) translate(-50%,${-(fit.lead + fit.h / 2) / (200 * fit.k)}em)`;
}

/** Prints the line on a canvas as the page shows it, its offset copy first. */
export function printLine(c: CanvasRenderingContext2D, line: PosterLine, fit: LineFit, hexOf: (ink: string) => string): void {
  c.save();
  try {
    c.translate(fit.cx, fit.cy);
    c.rotate((line.turn * Math.PI) / 180);
    c.scale(fit.sx, fit.sy);
    c.font = fit.font;
    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
    const copies: [string, number][] = [
      [line.second, fit.shift],
      [line.ink, 0],
    ];
    for (const [ink, by] of copies) {
      if (ink === 'none') continue;
      c.fillStyle = hexOf(ink);
      c.fillText(fit.text, -fit.w / 2 + by / fit.sx, fit.cap - fit.h / 2 + by / fit.sy);
    }
  } finally {
    c.restore();
  }
}
