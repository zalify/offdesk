import { mixCss } from '../tones.ts';

/** How a part of a drawing moves by itself (the section moves it): a plant sways, a wheel spins, steam rises. */
export type Life = 'sway' | 'spin' | 'hang' | 'rise' | 'bob' | 'drift' | 'shine';

/** What a drawing is drawn with: its inks, which one of its kind it is, and small builders for its parts. */
export interface Pen {
  /** Which of its kind this is, from 0: the things of a list differ, and `pick` chooses one. */
  n: number;
  /** Its inks in turn: the body, the trim and the detail. */
  a: string;
  b: string;
  c: string;
  /** The film's ground. */
  paper: string;
  /** It stands on a tile of its own. */
  tiled: boolean;
  /** The tile it stands on is dark. */
  dark: boolean;
  /** A number from 0 to 1 that is the same each time this thing is drawn. */
  random(): number;
  lighter(color: string, percent?: number): string;
  darker(color: string, percent?: number): string;
  /** A filled shape, `tag` being its element and attributes (`rect x="…"`), with more style after the fill. */
  fill(tag: string, color: string, style?: string): string;
  /** A stroked path with round ends. */
  line(d: string, color: string, width: number, style?: string): string;
  /** A body part: filled, edged in a deeper shade of its own color. */
  body(tag: string, color: string): string;
  /** A white streak of light along `d`. */
  glint(d: string, width?: number, opacity?: number): string;
  /** A soft shadow on the floor under a thing `width` wide, centred at `x`. */
  shadow(x: number, width: number, y?: number): string;
  /** Rounded bars that stand for words, one each `gap` down. */
  bars(x: number, y: number, widths: readonly number[], color: string, height?: number, gap?: number): string;
  /** What shows once it turns (lights, a check, a bloom); with `turn: 'off'` it is what goes. */
  lit(svg: string): string;
  /** What shows before it turns. */
  unlit(svg: string): string;
  /** A part that moves by itself. */
  moving(how: Life, svg: string): string;
}

/** Element attributes for common shapes. */
export const rect = (x: number, y: number, w: number, h: number, r = 0): string =>
  `rect x="${x}" y="${y}" width="${w}" height="${h}"${r ? ` rx="${r}"` : ''}`;
export const oval = (cx: number, cy: number, rx: number, ry = rx): string => `ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}"`;
export const path = (d: string): string => `path d="${d}"`;
export const poly = (points: ReadonlyArray<readonly [number, number]>): string => `polygon points="${points.map((p) => p.join(',')).join(' ')}"`;

/** `count` parts made by `make(i)`, in a row. */
export const each = (count: number, make: (i: number) => string): string => Array.from({ length: count }, (_, i) => make(i)).join('');

/** `svg` moved to `x`, `y`, scaled by `k` and turned `degrees`. */
export const place = (x: number, y: number, svg: string, k = 1, degrees = 0): string =>
  `<g transform="translate(${x} ${y})${degrees ? ` rotate(${degrees})` : ''}${k !== 1 ? ` scale(${k})` : ''}">${svg}</g>`;

/** Fixed inks that read as the material they are, whatever the film's colors. */
export const STUFF = {
  glass: '#2B3A55',
  warm: '#FFD879',
  glow: '#FFF1C2',
  ink: '#25272D',
  steel: '#C6CCD5',
  kraft: '#D9A766',
  leaf: '#3F9A5A',
  sheet: '#FFFDF8',
  wood: '#B97A48',
  skin: '#F2C9A1',
} as const;

export interface PenChoice {
  n: number;
  inks: readonly [string, string, string];
  paper: string;
  tiled: boolean;
  dark: boolean;
  seed: number;
  /** 'on' (the default): what turns comes on; 'off': it goes dark; 'never': it never turns. */
  turn: 'on' | 'off' | 'never';
}

export function makePen(choice: PenChoice): Pen {
  let seed = choice.seed >>> 0;
  const [a, b, c] = choice.inks;
  const group = (cls: string, svg: string): string => `<g class="${cls}" data-soft="1">${svg}</g>`;
  const darker = (color: string, percent = 24): string => mixCss(color, '#000', percent);
  return {
    n: choice.n,
    a,
    b,
    c,
    paper: choice.paper,
    tiled: choice.tiled,
    dark: choice.dark,
    random() {
      seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
      return seed / 4294967296;
    },
    lighter: (color, percent = 30) => mixCss(color, '#fff', percent),
    darker,
    fill: (tag, color, style) => `<${tag} style="fill:${color}${style ? ';' + style : ''}"/>`,
    line: (d, color, width, style) =>
      `<path d="${d}" style="fill:none;stroke:${color};stroke-width:${width};stroke-linecap:round;stroke-linejoin:round${style ? ';' + style : ''}"/>`,
    body: (tag, color) => `<${tag} style="fill:${color};stroke:${darker(color, 30)};stroke-width:4;stroke-linejoin:round"/>`,
    glint: (d, width = 6, opacity = 0.6) =>
      `<path d="${d}" style="fill:none;stroke:#fff;stroke-width:${width};stroke-linecap:round;opacity:${opacity}"/>`,
    shadow: (x, width, y = 212) => `<ellipse cx="${x}" cy="${y}" rx="${width / 2}" ry="${Math.max(5, width * 0.06)}" style="fill:#000;opacity:.16"/>`,
    bars: (x, y, widths, color, height = 8, gap = 15) =>
      widths.map((w, i) => `<rect x="${x}" y="${y + i * gap}" width="${w}" height="${height}" rx="${height / 2}" style="fill:${color}"/>`).join(''),
    lit: (svg) => (choice.turn === 'never' ? svg : group(choice.turn === 'off' ? 'was' : 'flip', svg)),
    unlit: (svg) => (choice.turn === 'never' ? '' : group(choice.turn === 'off' ? 'flip' : 'was', svg)),
    moving: (how, svg) => {
      const origin = how === 'sway' ? '50% 100%' : how === 'hang' ? '50% 0' : '50% 50%';
      return `<g data-life="${how}" style="transform-box:fill-box;transform-origin:${origin}">${svg}</g>`;
    },
  };
}
