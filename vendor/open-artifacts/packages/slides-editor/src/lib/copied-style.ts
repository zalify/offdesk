/** Appearance copied by the paintbrush. Placement, wrapping, content and list counters stay with the destination. */
import {
  TEXT_DEFAULTS, isTextual, mapRuns, parseDeclaration, patchStyle, type CssProperty,
  type SlideNode, type StyleMap, type TextTag, type WordsLook, type Marks, type StylePatch,
} from '@openartifactsai/slides-core';
import { connectorStroke, parseStroke } from '../render/geometry.ts';
import { elementKindOf } from './style.ts';

const frame: CssProperty[] = ['background', 'border', 'border-top', 'border-right', 'border-bottom', 'border-left', 'border-radius'];
const effects: CssProperty[] = ['opacity', 'box-shadow', 'filter', 'backdrop-filter', 'mix-blend-mode'];
const letters: CssProperty[] = [
  'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-transform',
  'font-variant-numeric', 'text-decoration', 'text-shadow', '-webkit-text-stroke', 'color', 'text-align',
];
const clip: CssProperty[] = ['background-clip', '-webkit-text-fill-color'];
const sourceDefaults = new Set(['font-family', 'font-variant-numeric', '-webkit-text-stroke', 'mix-blend-mode']);

export interface CopiedStyle {
  family: string;
  style: StyleMap;
  tag?: TextTag;
  header?: string;
}

function family(node: SlideNode): string {
  if (isTextual(node)) return 'text';
  if (node.kind === 'connector' || (node.kind === 'shape' && node.shape === 'line')) return 'line';
  if (node.kind === 'shape') return 'box';
  return node.kind;
}

function properties(node: SlideNode): CssProperty[] {
  if (family(node) === 'line') return ['color', 'border-width', 'border-style', ...effects];
  return [
    ...frame, ...effects,
    ...(isTextual(node) || node.kind === 'table' || node.kind === 'box' ? letters : ['color'] as CssProperty[]),
    ...(isTextual(node) ? clip : []),
  ];
}

export function copyAppearance(node: SlideNode): CopiedStyle {
  const style: StyleMap = {};
  for (const prop of properties(node)) if (node.style[prop] !== undefined) style[prop] = node.style[prop];
  const result: CopiedStyle = { family: family(node), style };
  if (node.kind === 'text') result.tag = node.tag;
  if (node.kind === 'table' || isTextual(node)) {
    const defaults = TEXT_DEFAULTS[result.tag ?? 'p'];
    style['font-size'] ??= `${defaults.fontSize}px`;
    style['font-weight'] ??= String(defaults.fontWeight);
    style['line-height'] ??= String(defaults.lineHeight);
  }
  if (node.kind === 'table' && node.rows[0]?.cells[0]?.tag === 'th') {
    result.header = node.rows[0].style['font-weight'] ?? node.rows[0].cells[0].style['font-weight'];
  }
  if (node.kind === 'shape' && node.shape === 'line') {
    const border = parseStroke(node.style.border);
    style.color = border?.color ?? node.style.background ?? '#000000';
    style['border-width'] = `${border?.width ?? 2}px`;
    style['border-style'] = border?.line === 'dashed' ? 'dashed' : 'solid';
  } else if (node.kind === 'connector') {
    style['border-width'] ??= `${connectorStroke(node)}px`;
    style['border-style'] ??= 'solid';
    style.color ??= '#000000';
  }
  return result;
}

/** Copyable properties are filtered through the declaration table of the receiving element. */
export function applyAppearance(node: SlideNode, copied: CopiedStyle, faces: ReadonlySet<string>): SlideNode {
  const same = family(node) === copied.family;
  const paint = copied.style;
  const patch: StylePatch = {};
  const source = node.origin !== undefined;
  const allowed = properties(node);
  if (same && copied.family === 'line' && node.kind === 'shape') {
    patch.border = `${paint['border-width']} ${paint['border-style']} ${paint.color}`;
    patch.background = undefined;
  }
  for (const prop of allowed) {
    if (family(node) === 'line' && node.kind === 'shape' && !effects.includes(prop)) continue;
    if (prop === 'color' && !same && (family(node) === 'line' || copied.family === 'line')) continue;
    if (paint['background-clip'] && !isTextual(node) && prop === 'background') continue;
    const value = paint[prop];
    if (value === undefined) {
      if (!same || (source && (sourceDefaults.has(prop) || (prop === 'color' && node.kind === 'table')))) continue;
      if (node.style[prop] !== undefined) patch[prop] = undefined;
      continue;
    }
    const result = parseDeclaration(prop, value, {
      element: elementKindOf(node), pinned: true, flowChild: false, gridChild: false, faces,
      display: 'flex', direction: 'column', shape: node.kind === 'shape' ? node.shape : undefined,
    });
    if (result.ok) for (const [name, canonical] of result.set) patch[name] = canonical;
  }
  if (!Object.keys(patch).length) return node;
  const style = patchStyle(node.style, patch);
  let next = { ...node, style } as SlideNode;
  if (same && node.kind === 'table' && node.rows[0]?.cells[0]?.tag === 'th' && (copied.header || !source)) {
    const [first, ...rows] = node.rows;
    next = { ...node, style, rows: [{ ...first!, style: patchStyle(first!.style, { 'font-weight': copied.header }) }, ...rows] };
  }
  if (same && isTextual(next)) {
    if (next.kind === 'text' && copied.tag && !source) next = { ...next, tag: copied.tag };
    next = mapRuns(next, (runs) => runs.map((run) => {
      const { color: _color, look: _look, regular: _regular, u: _underline, ...marks } = run.marks ?? {};
      return { text: run.text, marks };
    }));
  }
  return JSON.stringify(next) === JSON.stringify(node) ? node : next;
}

/** A selected word can carry its own type and color. A hyperlink always belongs to the original words. */
export function paintedMarks(look: CopiedStyle, previous?: Marks): Marks {
  const font: WordsLook = {};
  for (const prop of ['font-size', 'font-family', 'font-weight', 'font-style', 'letter-spacing', 'text-transform', 'line-height'] as const) {
    if (look.style[prop]) font[prop] = look.style[prop];
  }
  const decoration = look.style['text-decoration'] ?? '';
  if (decoration.includes('line-through')) font['text-decoration-line'] = 'line-through';
  return { href: previous?.href, color: look.style.color, u: decoration.includes('underline') || undefined, look: font };
}
