/**
 * Element tweaks: drawing a layer. A layer's shapes are SVG, their attribute
 * values templates; the layer becomes one picture (an SVG data address) laid
 * over the element. Everything about it is bounded: the shapes it may use,
 * the characters an attribute may hold, how many shapes and repeats it draws
 * and how long the picture may be.
 */

import { escapeAttribute, escapeText } from '@openartifactsai/dc';
import { FormulaError, evaluate, fill, formatValue, type Budget, type FormulaScope } from './formula.ts';
import type { DrawNode, Layer } from './recipe.ts';

/** How far a layer may draw past an element that can take it. */
export const LAYER_BLEED = 60;

/** How far a layer draws past the element: none over pictures (unless it spills), behind content, or for edge effects. */
export function layerBleed(layer: Layer, picture: boolean): number {
  if (layer.back || (picture && !layer.spill)) return 0;
  return Object.keys(layer.style).some((property) => /^(?:back|mask|clip|border|box)/.test(property)) ? 0 : LAYER_BLEED;
}

/** Functions an attribute value may name. */
const ATTRIBUTE_FUNCTIONS = new Set(['rgba', 'rgb', 'hsl', 'translate', 'rotate', 'scale', 'skewx', 'skewy', 'matrix', 'url']);
/** Inside these, a reference to something not drawn here is dropped instead of counted. */
const QUIET_REFERENCES = new Set(['pattern', 'mask', 'clipPath']);

interface Drawing {
  shapes: number;
  turns: number;
  effects: number;
  references: number;
  length: number;
  ids: Set<string>;
  words: string[];
}

const LIMITS = { shapes: 600, turns: 2000, effects: 12, references: 12, length: 40_000, address: 72_000 };

function attributeValue(value: string, tag: string, drawing: Drawing): string | null {
  if (!/^[\w\s.,%#+'()-]*$/.test(value)) throw new FormulaError('A drawing holds characters it can’t.');
  for (const match of value.matchAll(/([\w-]+)\s*\(/g)) if (!ATTRIBUTE_FUNCTIONS.has(match[1]!.toLowerCase())) throw new FormulaError(`A drawing calls “${match[1]}”.`);
  const references = [...value.matchAll(/url\(\s*([^)]*)\)/gi)];
  if (!references.length) return value;
  for (const reference of references) {
    const target = reference[1]!.trim();
    const local = /^#[\w-]+$/.test(target) && drawing.ids.has(target.slice(1));
    if (!local || QUIET_REFERENCES.has(tag)) {
      if (!local) return null;
    } else if (++drawing.references > LIMITS.references) return null;
  }
  return value;
}

/** Ids given as they are written, to know which references stay inside the drawing. */
function collectIds(nodes: readonly DrawNode[], into: Set<string>): Set<string> {
  for (const node of nodes) {
    const id = node.attrs.id;
    if (id && !id.includes('{')) into.add(id);
    collectIds(node.kids, into);
  }
  return into;
}

/** A count or test written with or without braces. */
function bare(formula: string, scope: FormulaScope, work: Budget): unknown {
  const text = formula.trim();
  return /^\{[^{}]*\}$/.test(text) ? evaluate(text.slice(1, -1), scope, work) : evaluate(text, scope, work);
}

function drawNodes(nodes: readonly DrawNode[], scope: FormulaScope, work: Budget, drawing: Drawing, nested: boolean): string {
  let out = '';
  for (const node of nodes) {
    const count = node.repeat === undefined ? 1 : Math.max(0, Math.floor(Number(bare(node.repeat, scope, work)) || 0));
    for (let turn = 0; turn < count; turn++) {
      if (node.repeat !== undefined && ++drawing.turns > LIMITS.turns) throw new FormulaError('A drawing repeats too often.');
      let here = scope;
      if (node.repeat !== undefined) {
        const values = nested ? { ...scope.values, j: turn } : { ...scope.values, i: turn, n: count, t: count > 1 ? turn / (count - 1) : 0 };
        here = { ...scope, values };
      }
      if (node.when !== undefined && !bare(node.when, here, work)) continue;
      if (++drawing.shapes > LIMITS.shapes) throw new FormulaError('A drawing has too many shapes.');
      if (node.tag.startsWith('fe') && ++drawing.effects > LIMITS.effects) throw new FormulaError('A drawing has too many effects.');
      const attrs: string[] = [];
      if (node.tag === 'filter') {
        const id = node.attrs.id === undefined ? undefined : fill(node.attrs.id, here, work);
        if (id && /^[\w-]+$/.test(id)) attrs.push(`id="${id}"`);
        attrs.push('x="-50%" y="-50%" width="200%" height="200%"');
      } else {
        for (const [name, template] of Object.entries(node.attrs)) {
          let value = fill(template, here, work).trim();
          if (name === 'numOctaves') value = String(Math.min(3, Math.max(0, Math.floor(Number(value) || 0))));
          const kept = attributeValue(value, node.tag, drawing);
          if (kept !== null && kept !== '') attrs.push(`${name}="${escapeAttribute(kept)}"`);
        }
      }
      const words = node.text === undefined ? '' : fill(node.text, here, work).slice(0, 60);
      if (words && !/[<>]|\{\{/.test(words)) drawing.words.push(words);
      const inner = escapeText(words) + drawNodes(node.kids, here, work, drawing, nested || node.repeat !== undefined);
      const piece = `<${node.tag}${attrs.length ? ' ' + attrs.join(' ') : ''}>${inner}</${node.tag}>`;
      drawing.length += piece.length;
      if (drawing.length > LIMITS.length) throw new FormulaError('A drawing is too long.');
      out += piece;
    }
  }
  return out;
}

/** A drawn layer: its picture address and the words it shows (for the picture's description). */
export interface DrawnLayer {
  src: string;
  alt: string;
  bleed: number;
}

/** Draws a layer over a `w` × `h` element. Throws a {@link FormulaError} when it can't be drawn. */
export function drawLayer(layer: Layer, scope: FormulaScope, size: { w: number; h: number }, bleed: number, work: Budget): DrawnLayer {
  const drawing: Drawing = { shapes: 0, turns: 0, effects: 0, references: 0, length: 0, ids: collectIds(layer.draw, new Set()), words: [] };
  const shapes = drawNodes(layer.draw, scope, work, drawing, false);
  const box = [-bleed, -bleed, size.w + bleed * 2, size.h + bleed * 2].map((n) => formatValue(n)).join(' ');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" preserveAspectRatio="none" font-family="system-ui, sans-serif">${shapes}</svg>`;
  const src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  if (src.length > LIMITS.address) throw new FormulaError('A drawing is too long.');
  return { src, alt: drawing.words.join(' ').slice(0, 200), bleed };
}
