/**
 * What a sketch element's CSS means for its drawing: its fill (none, white,
 * pale or a real fill, and which board color), whether it is a box, a
 * control, a swatch or a progress bar, its sizes and alignment.
 */

import { BLOCK_COLORS } from '../theme.ts';
import type { NoteColor } from '../schema.ts';
import { SCREEN_SKETCH_LIMITS } from './limits.ts';
import { sketchText, type SketchKid, type SketchNode } from './markup.ts';

/** Tags drawn as one control. */
const CONTROL_TAGS = new Set(['button', 'input', 'textarea', 'select', 'img', 'video', 'picture', 'canvas', 'table', 'progress', 'hr', 'br']);

/** Tags laid out in a line with text. */
export const INLINE_TAGS = new Set(['a', 'span', 'b', 'strong', 'em', 'i', 'small', 'u']);

/** Board colors, by the color words of a fill. */
const COLOR_FAMILIES: readonly [NoteColor, readonly string[]][] = [
  ['pink', ['red', 'rose', 'pink']],
  ['peach', ['orange', 'amber', 'peach']],
  ['yellow', ['yellow', 'lime']],
  ['green', ['green', 'emerald', 'teal']],
  ['blue', ['cyan', 'sky', 'blue', 'indigo']],
  ['purple', ['violet', 'purple', 'fuchsia']],
];

/** A plain decimal number (no sign, no exponent), at most `digits` long. */
export function plainNumber(text: string, digits: number): number | undefined {
  if (text === '' || text.length > digits || text.startsWith('.') || text.endsWith('.')) return undefined;
  let dots = 0;
  for (const char of text) {
    if (char === '.') dots += 1;
    else if (char < '0' || char > '9') return undefined;
  }
  return dots > 1 ? undefined : Number(text);
}

/** Drops `unit` from the end of `value`, when it is there. */
function withoutUnit(value: string, unit: string): string {
  return value.endsWith(unit) ? value.slice(0, -unit.length) : value;
}

/** A length in px (`12`, `12px`), at most the height limit. */
export function cssPixels(value: string | undefined): number | undefined {
  const amount = plainNumber(withoutUnit(value ?? '', 'px'), 10);
  return amount === undefined ? undefined : Math.min(SCREEN_SKETCH_LIMITS.maxHeight, amount);
}

/** A percentage as a fraction (at most 1). */
export function cssFraction(value: string | undefined): number | undefined {
  if (value === undefined || !value.endsWith('%')) return undefined;
  const amount = plainNumber(value.slice(0, -1), 27);
  return amount === undefined ? undefined : Math.min(1, amount / 100);
}

/** The darkest channel of a hex color (Infinity when it is not one). */
function darkestChannel(color: string): number {
  const hex = /^#([0-9a-f]{3,8})$/.exec(color)?.[1];
  if (hex === undefined) return Infinity;
  const pairs = hex.length < 6 ? [...hex.slice(0, 3)].map((digit) => digit + digit) : [hex.slice(0, 2), hex.slice(2, 4), hex.slice(4, 6)];
  return Math.min(...pairs.map((pair) => parseInt(pair, 16)));
}

/** What a fill looks like: no fill, white, pale (drawn faintly) or a real fill. */
export type FillKind = 'none' | 'white' | 'pale' | 'fill';

export function fillKindOf(background: string | undefined): FillKind {
  if (background === undefined || background === 'none' || background === 'transparent' || background === 'inherit' || background.includes('url(')) return 'none';
  const darkest = darkestChannel(background);
  if (/^white(\/\d+)?$/.test(background) || (darkest !== Infinity && darkest >= 252)) return 'white';
  if (/-(50|100)(\/\d+)?$/.test(background) || (darkest !== Infinity && darkest >= 232)) return 'pale';
  return 'fill';
}

export function nodeFill(node: SketchNode): FillKind {
  return fillKindOf(node.css.get('background'));
}

export function hasRealFill(node: SketchNode): boolean {
  return nodeFill(node) === 'fill';
}

/** The board color of a node's fill, when its color words name one. */
export function boardColorOf(node: SketchNode): string | undefined {
  const background = node.css.get('background') ?? '';
  if (fillKindOf(background) === 'none') return undefined;
  const head = /^[a-z]+/.exec(background)?.[0];
  if (head === undefined) return undefined;
  const family = COLOR_FAMILIES.find(([, words]) => words.includes(head));
  return family === undefined ? undefined : BLOCK_COLORS[family[0]];
}

/** Whether a fill color is dark. */
function isDark(color: string): boolean {
  return color === 'black' || /-([5-9]00|950)(\/\d+)?$/.test(color) || darkestChannel(color) < 160;
}

export function hasDarkFill(node: SketchNode): boolean {
  return hasRealFill(node) && isDark(node.css.get('background') ?? '');
}

/** Whether an edge (border, shadow, radius) is drawn. */
export function edgeShown(value: string | undefined): boolean {
  return value !== undefined && !/^(none|0|0px)$/.test(value);
}

export function isControl(node: SketchNode): boolean {
  return CONTROL_TAGS.has(node.tag) || node.attrs.get('role') === 'button';
}

/** An empty element with a fill: drawn as a block of color. */
export function isSwatch(node: SketchNode): boolean {
  if (node.kids.length > 0 || isControl(node)) return false;
  const fill = nodeFill(node);
  return fill === 'fill' || fill === 'pale';
}

function isRoundedFill(node: SketchNode): boolean {
  return edgeShown(node.css.get('border-radius')) && nodeFill(node) !== 'none';
}

/**
 * How full a progress bar is: a `<progress>`, or a filled element holding
 * just one swatch whose width is a percentage. `undefined` when it is not one.
 */
export function progressOf(node: SketchNode): number | undefined {
  if (node.tag === 'progress') {
    const max = Number(node.attrs.get('max') ?? 100) || 1;
    const value = Number(node.attrs.get('value') ?? 45) / max;
    return Math.max(0, Math.min(1, value)) || 0;
  }
  if (node.kids.length !== 1 || nodeFill(node) === 'none') return undefined;
  const only = node.kids[0]!;
  if (typeof only === 'string' || !isSwatch(only)) return undefined;
  return cssFraction(only.css.get('width'));
}

export function isButtonLike(node: SketchNode): boolean {
  if (node.tag === 'button' || node.attrs.get('role') === 'button') return true;
  return node.tag === 'input' && /^(submit|button)$/.test(node.attrs.get('type') ?? '');
}

/** A box: drawn with a frame (bordered, shadowed, filled or a fieldset), its content inside. */
export function isBox(node: SketchNode): boolean {
  if (isControl(node) || progressOf(node) !== undefined) return false;
  if (node.tag === 'fieldset' || edgeShown(node.css.get('border')) || edgeShown(node.css.get('box-shadow'))) return true;
  return !isSwatch(node) && (hasRealFill(node) || isRoundedFill(node));
}

/** Corner radius: a pill for 50% or more, else px (or `fallback`). */
export function radiusOf(node: SketchNode, fallback = 4): number {
  const radius = node.css.get('border-radius');
  if ((cssFraction(radius) ?? 0) >= 0.5) return SCREEN_SKETCH_LIMITS.maxHeight;
  return cssPixels(radius) ?? fallback;
}

/** Whether a node or something in it is the current one (`aria-current`). */
export function isCurrent(node: SketchNode): boolean {
  const current = node.attrs.get('aria-current');
  if (current !== undefined && current !== 'false') return true;
  return node.kids.some((kid) => typeof kid !== 'string' && isCurrent(kid));
}

/** Where an alignment keyword puts things. */
export type Align = 'start' | 'center' | 'end' | 'stretch';

export function alignOf(value: string | undefined): Align | undefined {
  if (value === undefined) return undefined;
  if (value.endsWith('center')) return 'center';
  if (value.endsWith('end')) return 'end';
  if (value.endsWith('start')) return 'start';
  return value === 'stretch' ? 'stretch' : undefined;
}

/** The fraction of spare room before something aligned so. */
export function alignShare(align: Align | undefined): number {
  return align === 'center' ? 0.5 : align === 'end' ? 1 : 0;
}

/** A flex child's `order`, within ±1000 (text runs: 0). */
export function orderOf(kid: SketchKid): number {
  if (typeof kid === 'string') return 0;
  return Math.max(-1000, Math.min(1000, parseFloat(kid.css.get('order') ?? '0') || 0));
}

/** A node's own text, or its placeholder or value when it has none. */
export function partWords(node: SketchNode): string {
  return sketchText(node) || (node.attrs.get('placeholder') ?? node.attrs.get('value') ?? '');
}

/** The first piece of text inside a node (else its placeholder or value). */
export function firstWords(node: SketchNode): string {
  for (const kid of node.kids) {
    const words = typeof kid === 'string' ? kid : firstWords(kid);
    if (words !== '') return words;
  }
  return node.attrs.get('placeholder') ?? node.attrs.get('value') ?? '';
}

/** The `translate` of a moved part, in px (`12px`, `12px -4px`); anything else is no move. */
export function translationOf(node: SketchNode): [number, number] {
  const offsets = (node.css.get('translate') ?? '').trim().split(/\s+/);
  if (offsets.length > 2 || !offsets.every((offset) => offset.endsWith('px'))) return [0, 0];
  const amounts = offsets.map((offset) => {
    const negative = offset.startsWith('-');
    const amount = plainNumber(offset.slice(negative ? 1 : 0, -2), 6);
    return amount === undefined || amount >= 10_000 ? undefined : negative ? -amount : amount;
  });
  const [dx, dy = 0] = amounts;
  return dx === undefined || dy === undefined ? [0, 0] : [dx, dy];
}

export function isHiddenPart(node: SketchNode): boolean {
  return node.css.get('visibility') === 'hidden';
}
