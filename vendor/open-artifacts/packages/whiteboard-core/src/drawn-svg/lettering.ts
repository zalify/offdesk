/**
 * Shape whole labels locally to keep ligatures, combining marks and script
 * direction. All looks then share the same outline geometry, including
 * glyphs supplied by a fallback font. A non-graphical reader leaves native
 * text intact and uses a box for layer selection.
 */
import { wbGeom } from '@openartifactsai/wasm-wb-geom';
import type { DrawingStyle } from '../schema.ts';
import { createSvgElement, type XmlElement } from './xml.ts';

interface Glyphs {
  points: Int32Array;
  advance: number;
  left: number;
  baseline: number;
}

const EM = 72;
const fonts: Record<DrawingStyle, string> = {
  plain: 'system-ui, sans-serif',
  blueprint: 'Menlo, Consolas, monospace',
  comic: '"Marker Felt", "Comic Sans MS", sans-serif',
  draft: '"Bradley Hand", "Segoe Print", cursive',
  paper: '"Chalkboard SE", "Trebuchet MS", sans-serif',
  marker: '"Marker Felt", "Arial Black", sans-serif',
  watercolor: '"Noteworthy", "Segoe Print", cursive',
};

function inherited(node: XmlElement, name: string): string | undefined {
  for (let item: XmlElement | null = node; item; item = item.parent) {
    const value = item.getAttribute(name);
    if (value !== null && value !== 'inherit') return value.trim();
  }
  return undefined;
}

function lengthOf(value: string): number | undefined {
  const match = /^(-?(?:\d+(?:\.\d*)?|\.\d+))(?:px)?$/i.exec(value.trim());
  return match && Math.abs(Number(match[1])) <= 1e6 ? Number(match[1]) : undefined;
}

function font(node: XmlElement, look: DrawingStyle): string {
  const bold = /^(?:bold(?:er)?|[6-9]00)$/.test(inherited(node, 'font-weight') ?? '');
  const italic = /^(?:italic|oblique)$/.test(inherited(node, 'font-style') ?? '');
  const weight = bold || look === 'marker' || look === 'comic' ? 700 : look === 'paper' ? 600 : 400;
  return `${italic ? 'italic ' : ''}${weight} ${EM}px ${fonts[look]}`;
}

const labelShapes = new WeakSet<XmlElement>();
export function isLetterShape(node: XmlElement): boolean {
  return labelShapes.has(node);
}

const cache = new Map<string, Glyphs>();
let storedBytes = 0;
type Surface = OffscreenCanvas | HTMLCanvasElement;

function measure(line: string, face: string): Glyphs | undefined {
  const key = face + '\n' + line;
  const found = cache.get(key);
  if (found) return found;
  try {
    const surface: Surface | undefined = typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(1, 1) : typeof document !== 'undefined' ? document.createElement('canvas') : undefined;
    const ctx = surface?.getContext('2d', { willReadFrequently: true });
    if (!ctx || !surface || !('fillText' in ctx)) return undefined;
    ctx.font = face;
    ctx.textAlign = 'left';
    const metrics = ctx.measureText(line);
    const left = Math.max(0, Math.ceil(metrics.actualBoundingBoxLeft)) + 3;
    const baseline = Math.ceil(metrics.actualBoundingBoxAscent) + 3;
    const width = left + Math.ceil(metrics.actualBoundingBoxRight) + 3;
    const height = baseline + Math.ceil(metrics.actualBoundingBoxDescent) + 3;
    if (!(width > 0 && height > 0 && width <= 16384 && width * height <= 2_097_152 && metrics.width > 0)) return undefined;
    surface.width = width;
    surface.height = height;
    ctx.font = face;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(line, left, baseline);
    const data = ctx.getImageData(0, 0, width, height).data;
    const mask = new Uint8Array(width * height);
    for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4 + 3];
    const points = wbGeom().wb_letter_outlines(width, mask);
    if (!points.length) return undefined;
    const glyphs = { points, left, baseline, advance: metrics.width };
    if (storedBytes + points.byteLength > 4_194_304 || cache.size >= 256) {
      cache.clear();
      storedBytes = 0;
    }
    storedBytes += points.byteLength;
    cache.set(key, glyphs);
    return glyphs;
  } catch {
    // Canvas readback may be unavailable. The SVG text is still usable.
    return undefined;
  }
}

function layout(node: XmlElement, look: DrawingStyle) {
  const content = node.textContent.replace(/[\t\n\r ]+/g, ' ').trim();
  const line = look === 'paper' ? content.toUpperCase() : content;
  const size = lengthOf(inherited(node, 'font-size') ?? '16');
  const x = lengthOf(node.getAttribute('x') ?? '0');
  const y = lengthOf(node.getAttribute('y') ?? '0');
  if (!line || !size || size < 0 || x === undefined || y === undefined) return undefined;
  const glyphs = measure(line, font(node, look));
  const advance = glyphs?.advance ?? [...line].reduce((w, ch) => w + (/[\u0000-\u00ff]/.test(ch) ? 0.58 : 1) * EM, 0);
  const requested = lengthOf(node.getAttribute('textLength') ?? '');
  const scale = size / EM;
  const width = Math.min(advance * scale, requested && requested > 0 ? requested : Infinity);
  const anchor = inherited(node, 'text-anchor');
  const baseline = inherited(node, 'dominant-baseline') ?? '';
  const top = /^(hanging|text-top|text-before-edge)$/.test(baseline);
  const middle = baseline === 'middle' || baseline === 'central';
  const base = y + (top ? 0.75 : middle ? 0.375 : 0) * size;
  const start = x - (anchor === 'middle' ? width / 2 : anchor === 'end' ? width : 0);
  return { line, start, base, width, scale, scaleX: width / advance, size, glyphs };
}

const fmt = (x: number): number => Math.round(x * 100) / 100;

/** Local geometry for a text-only layer, before its SVG transform. */
export function labelBox(node: XmlElement): XmlElement | undefined {
  const position = layout(node, 'plain');
  if (!position) return undefined;
  const { start, base, size, width } = position;
  const rect = createSvgElement('rect');
  rect.setAttribute('x', String(start));
  rect.setAttribute('y', String(base - size * 0.8));
  rect.setAttribute('width', String(width));
  rect.setAttribute('height', String(size));
  return rect;
}

/** Replace labels on a rendering copy. The element stored in the board
 * keeps its text and all editing attributes. */
export function outlineDrawingLabels(root: XmlElement, look: DrawingStyle): boolean {
  let changed = false;
  for (const node of root.descendants()) {
    if (node.localName !== 'text' || node.childElementCount !== 0) continue;
    const position = layout(node, look);
    if (!position?.glyphs) continue;
    const { glyphs, base, start, scale, scaleX } = position;
    let path = '';
    let open = false;
    for (let i = 0; i < glyphs.points.length; i += 2) {
      const px = glyphs.points[i], py = glyphs.points[i + 1];
      if (px === -1) {
        path += 'Z';
        open = false;
      } else {
        path += (open ? 'L' : 'M') + fmt(start + (px - glyphs.left) * scaleX) + ' ' + fmt(base + (py - glyphs.baseline) * scale);
        open = true;
      }
    }
    const result = createSvgElement('path');
    for (const { name, value } of node.attributes) {
      if (/^(x|y|font-.+|textLength|text-anchor|dominant-baseline)$/.test(name)) continue;
      result.setAttribute(name, value);
    }
    result.setAttribute('d', path + 'Z');
    result.setAttribute('fill-rule', 'evenodd');
    if (!node.hasAttribute('aria-label')) result.setAttribute('aria-label', node.textContent.trim());
    if (inherited(node, 'fill') === undefined) result.setAttribute('fill', 'currentColor');
    // A drawing's outline pen normally surrounds the shapes, not every glyph.
    if (!node.hasAttribute('stroke')) result.setAttribute('stroke', 'none');
    labelShapes.add(result);
    node.replaceWith(result);
    changed = true;
  }
  return changed;
}
