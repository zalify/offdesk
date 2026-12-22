import { stageElement } from '../stage-size.ts';
import { parseHex, parseRgbFunction } from './color.ts';
import type { Rgba } from './color.ts';

const known = new Map<string, Rgba>();
const MOST_KNOWN = 1000;
let pixel: CanvasRenderingContext2D | null = null;

/** Include canvas alpha rounding when reading a translucent CSS paint. */
function byPixel(said: string): Rgba {
  pixel ??= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  if (!pixel) return [0, 0, 0, 1];
  pixel.globalCompositeOperation = 'copy';
  pixel.fillStyle = said;
  pixel.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 1] = Array.from(pixel.getImageData(0, 0, 1, 1).data, (v) => v / 255);
  return [r, g, b, a];
}

/**
 * Any CSS color (a `var()`, a name, `color-mix()`…) as it stands now for `where`, or else for the stage, whose
 * variables are the film's palette. What the browser cannot read is black.
 */
export function readColor(css: unknown, where?: HTMLElement | null): Rgba {
  const text = String(css).trim();
  const plain = parseHex(text) ?? parseRgbFunction(text);
  if (plain?.[3] === 1) return plain;
  const host = where ?? stageElement() ?? document.body;
  const probe = where ? where : host.appendChild(document.createElement('i'));
  const before = probe.style.color;
  probe.style.color = '';
  probe.style.color = text;
  const said = probe.style.color === '' ? 'rgb(0, 0, 0)' : getComputedStyle(probe).color;
  if (where) probe.style.color = before;
  else probe.remove();
  let found = known.get(said);
  if (!found) {
    const opaque = parseRgbFunction(said);
    found = opaque?.[3] === 1 ? opaque : byPixel(said);
    if (known.size >= MOST_KNOWN) known.clear();
    known.set(said, found);
  }
  return found;
}
