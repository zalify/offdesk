/**
 * The pointer while the drawing tools are in hand: the shape the pen in
 * hand lays down, as wide as it draws on screen (4 to 110 px), centred on
 * the point it draws at. A pen is a slanted oval, a crayon or a brush a
 * ragged blob (the crayon grainy), a marker its slanted chisel, the eraser
 * a pink block (dashed while it takes whole lines). Each is a see-through
 * fill of the ink with a dark and a light rim, so it shows on any board.
 */

import { brushInkColor, themedInkColor, type ColorScheme } from '@openartifactsai/whiteboard-core';
import { nibAtZoom, penNib, type PenKit } from './pen-kit.ts';

/** How wide a nib's pointer can be, screen px. */
export const NIB_CURSOR_PX = { least: 4, most: 110 } as const;

/** The marker's chisel slant, degrees. */
const CHISEL_SLANT = 15.5;
const ERASER_FILL = '#f4b3ae';
const ERASER_RIM = '#b9706a';

/** A number for SVG, three decimals. */
function num(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

/** A repeatable sequence of numbers in [0, 1) from a seed. */
function sequence(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** A ragged round outline of `points` corners, each up to `rough` of `radius` in or out, smoothed through their midpoints. */
function blob(radius: number, points: number, rough: number, seed: number): string {
  const next = sequence(seed);
  const corners = Array.from({ length: points }, (_, index) => {
    const angle = (index / points) * 2 * Math.PI;
    const reach = radius * (1 + (2 * next() - 1) * rough);
    return [Math.cos(angle) * reach, Math.sin(angle) * reach] as const;
  });
  const mid = (index: number): string => {
    const a = corners[index % points]!;
    const b = corners[(index + 1) % points]!;
    return `${num((a[0] + b[0]) / 2)} ${num((a[1] + b[1]) / 2)}`;
  };
  return `M${mid(points - 1)}${corners.map(([x, y], index) => `Q${num(x)} ${num(y)} ${mid(index)}`).join('')}Z`;
}

/** Specks of grain inside a crayon's blob. */
function grain(radius: number): string {
  const next = sequence(7);
  let d = '';
  const count = Math.min(90, Math.round(radius * radius * 0.5));
  for (let index = 0; index < count; index++) {
    const angle = next() * 2 * Math.PI;
    const reach = Math.sqrt(next()) * radius * 0.86;
    d += `M${num(Math.cos(angle) * reach)} ${num(Math.sin(angle) * reach)}h.01`;
  }
  return d;
}

/** An SVG element's attributes. */
type Attributes = Readonly<Record<string, string | number>>;

/** An SVG element as text. */
function tag(name: string, attributes: Attributes): string {
  const written = Object.entries(attributes).map(([key, value]) => `${key}="${typeof value === 'number' ? num(value) : value}"`);
  return `<${name} ${written.join(' ')}/>`;
}

/** The nib's outline (its element and geometry, without paint) for a half-width `r`. */
function outline(kind: PenKit['pen'], r: number): { name: string; shape: Attributes } {
  if (kind === 'pen') return { name: 'ellipse', shape: { rx: r * 0.62, ry: r, transform: 'rotate(-35)' } };
  if (kind === 'pencil') return { name: 'path', shape: { d: blob(r, 22, 0.09, 3) } };
  if (kind === 'watercolor') return { name: 'path', shape: { d: blob(r * 1.04, 9, 0.11, 5) } };
  if (kind === 'eraser') return { name: 'rect', shape: { x: -r, y: -r * 0.8, width: 2 * r, height: r * 1.6, rx: r * 0.45 } };
  const half = Math.max(2.5, r * 0.28);
  return { name: 'rect', shape: { x: -half, y: -r, width: 2 * half, height: 2 * r, rx: 1.6, transform: `rotate(${String(CHISEL_SLANT)})` } };
}

/** How a nib's pointer is drawn: its half-width and the half-size of its picture, px. */
export function nibCursorSize(kind: PenKit['pen'], screenWidth: number): { r: number; half: number } {
  const r = Math.round(2 * Math.max(NIB_CURSOR_PX.least, Math.min(NIB_CURSOR_PX.most, screenWidth))) / 4;
  return { r, half: Math.ceil(r * (kind === 'watercolor' || kind === 'pencil' ? 1.08 : 1) + 4) };
}

/** The CSS `cursor` for the drawing tools in hand at a zoom, on a board in `scheme`. */
export function nibCursor(kit: PenKit, zoom: number, scheme: ColorScheme): string {
  const nib = nibAtZoom(penNib(kit), zoom);
  const screenWidth = nib.kind === 'ink' ? nib.width * zoom : nib.px;
  const ink = nib.kind === 'ink' ? (nib.brush === undefined ? themedInkColor(nib.color, scheme) : brushInkColor(nib.brush, nib.color, scheme)) : ERASER_FILL;
  return drawnNibCursor(kit.pen, screenWidth, ink, nib.kind === 'erase');
}

/** The CSS `cursor` of a pen of kind `kind` drawing `screenWidth` px wide in `ink` (the eraser's own colors for the eraser); `dashed` rims it as taking whole lines. */
export function drawnNibCursor(kind: PenKit['pen'], screenWidth: number, ink: string, dashed = false): string {
  const { r, half } = nibCursorSize(kind, screenWidth);
  const fill = kind === 'eraser' ? ERASER_FILL : ink;
  const rim = kind === 'eraser' ? ERASER_RIM : ink;
  const { name, shape } = outline(kind, r);
  const layers = [
    tag(name, { ...shape, stroke: '#000', 'stroke-opacity': 0.16, 'stroke-width': 3.8 }),
    tag(name, { ...shape, stroke: '#fff', 'stroke-opacity': 0.7, 'stroke-width': 2.8 }),
    tag(name, { ...shape, fill, 'fill-opacity': 0.26, stroke: rim, 'stroke-width': 1.4, ...(dashed ? { 'stroke-dasharray': '3 2.4' } : {}) }),
  ];
  if (kind === 'pencil') layers.push(tag('path', { d: grain(r), stroke: ink, 'stroke-opacity': 0.5, 'stroke-width': 1.2, 'stroke-linecap': 'round' }));
  const size = 2 * half;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${String(size)}" height="${String(size)}"><g transform="translate(${String(half)} ${String(half)})" fill="none" stroke-linejoin="round">${layers.join('')}</g></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${String(half)} ${String(half)}, crosshair`;
}
