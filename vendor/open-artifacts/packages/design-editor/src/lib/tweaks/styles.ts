/**
 * Element tweaks: working out the styles a tweak sets, and writing them into
 * an inline style so they can be changed or taken off again without touching
 * what the person wrote there themselves.
 */

import { parseStyle, serializeStyle, type StyleDeclaration } from '@openartifactsai/dc';
import { FormulaError, evaluate, fill, type Budget, type FormulaScope, type FormulaValue, type KidBox } from './formula.ts';
import { SCRIPT_TEXT, type AppliedTool, type ControlValue, type Recipe } from './recipe.ts';

/** The element's size and its children's boxes, in element pixels, as last measured. */
export interface ToolBox {
  w: number;
  h: number;
  /** The element sits in the flow (its `left` is `auto`). */
  unplaced: boolean;
  /** Its position is `static`, so layers inside it need it to be `relative`. */
  still?: boolean;
  kids: KidBox[];
}

/** The box assumed before the element is measured. */
export const DEFAULT_BOX: ToolBox = { w: 400, h: 300, unplaced: false, kids: [] };

/** Reads a stored box; anything unreadable is the default. */
export function readBox(text: string | undefined): ToolBox {
  try {
    const raw = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    if (!raw || typeof raw !== 'object') return DEFAULT_BOX;
    const w = Number(raw.w);
    const h = Number(raw.h);
    if (!(w > 0) || !(h > 0)) return DEFAULT_BOX;
    const kids = Array.isArray(raw.kids)
      ? raw.kids
          .slice(0, 24)
          .filter((kid): kid is number[] => Array.isArray(kid) && kid.length === 4 && kid.every((n) => Number.isFinite(n)))
          .map((kid) => [kid[0], kid[1], kid[2], kid[3]] as const)
      : [];
    return { w, h, unplaced: raw.unplaced === true, ...(raw.still === true ? { still: true } : {}), kids };
  } catch {
    return DEFAULT_BOX;
  }
}

/** Rounds a box for storing. */
export const tidyBox = (box: ToolBox): ToolBox => {
  const r = (n: number) => Math.round(n * 10) / 10;
  return { w: r(box.w), h: r(box.h), unplaced: box.unplaced, ...(box.still ? { still: true } : {}), kids: box.kids.map(([x, y, w, h]) => [r(x), r(y), r(w), r(h)] as const) };
};

/** Where a style is worked out: which child or letter (`i` of `n`), which word. */
export interface ToolPlace {
  i: number;
  n: number;
  word?: number;
}

/** The names a tweak's formulas read at one place: its controls, the place and the box, then its variables. */
export function toolScope(tool: AppliedTool, place: ToolPlace, box: ToolBox, work: Budget, strict: boolean): FormulaScope {
  const values: Record<string, FormulaValue> = {};
  for (const control of tool.recipe.controls) {
    const value: ControlValue = tool.values[control.id] ?? control.default;
    if (control.type === 'point') {
      const [x, y] = Array.isArray(value) ? value : [0.5, 0.5];
      values[`${control.id}_x`] = x;
      values[`${control.id}_y`] = y;
    } else values[control.id] = value as FormulaValue;
  }
  const heights = box.kids.map((kid) => kid[3] / (box.h || 1));
  const tallest = heights.length ? Math.max(...heights) : 0;
  const own = heights[place.i] ?? 0;
  Object.assign(values, {
    i: place.i,
    n: place.n,
    t: place.n > 1 ? place.i / (place.n - 1) : 0,
    word: place.word ?? 0,
    W: box.w,
    H: box.h,
    kids: box.kids.length,
    v: own,
    top: tallest,
    avg: heights.length ? heights.reduce((a, b) => a + b, 0) / heights.length : 0,
    rank: heights.filter((height) => height > own).length,
  });
  const scope: FormulaScope = { values, kids: box.kids };
  for (const [name, formula] of Object.entries(tool.recipe.vars)) {
    try {
      values[name] = evaluate(formula, scope, work);
    } catch (error) {
      if (strict) throw error;
    }
  }
  return scope;
}

/** Characters that would end or escape a declaration. */
const OUT_OF_VALUE = ';{}<>\\!@';
/** What a tweak never writes into a value: loads, variables, comments, scripts. */
const NEVER_IN_VALUE = ['url(', 'var(', 'expression(', 'javascript:', '/*'];

/** Whether every `(` in a text is closed, in order. */
function parenthesesClose(text: string): boolean {
  let open = 0;
  for (const char of text) {
    if (char === '(') open += 1;
    if (char === ')') open -= 1;
    if (open < 0) return false;
  }
  return open === 0;
}

/** Whether a value can go into a style property as it is: no escapes from the declaration, balanced, and (where the browser says) valid. */
export function cssAccepts(property: string, value: string): boolean {
  if (!value || value.length > 1200 || SCRIPT_TEXT.test(value)) return false;
  if ([...value].some((char) => OUT_OF_VALUE.includes(char))) return false;
  const squeezed = value.toLowerCase().replace(/\s+/g, '');
  if (NEVER_IN_VALUE.some((words) => squeezed.includes(words)) || !parenthesesClose(value)) return false;
  const css = (globalThis as { CSS?: { supports?: (p: string, v: string) => boolean } }).CSS;
  return typeof css?.supports === 'function' ? css.supports(property, value) : true;
}

/**
 * The styles of one map of templates at one place. A value that comes out
 * empty sets nothing; one the style can't take is left out, or with `strict`
 * makes the tweak unusable.
 */
export function evaluateStyles(templates: Readonly<Record<string, string>>, scope: FormulaScope, work: Budget, strict: boolean): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [property, template] of Object.entries(templates)) {
    let value: string;
    try {
      value = fill(template, scope, work).replace(/\s+/g, ' ').trim();
    } catch (error) {
      if (strict || !(error instanceof FormulaError)) throw error;
      continue;
    }
    if (!value) continue;
    if (!cssAccepts(property, value)) {
      if (strict) throw new FormulaError(`“${property}: ${value}” is not a style the element can take.`);
      continue;
    }
    out[property] = value;
  }
  return out;
}

/** Later tweaks win, except filters, which add up. */
export function combineStyles(maps: readonly Record<string, string>[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const map of maps) {
    for (const [property, value] of Object.entries(map)) {
      if (property === 'filter') {
        if (value === 'none') continue;
        out.filter = out.filter ? `${out.filter} ${value}` : value;
      } else out[property] = value;
    }
  }
  return out;
}

/** The styles a set of tweaks gives one scope (`self`, `each` or `letter`) at one place. */
export function toolStyles(tools: readonly AppliedTool[], scope: 'self' | 'each' | 'letter', place: ToolPlace, box: ToolBox, work: Budget): Record<string, string> {
  return combineStyles(
    tools.map((tool) => {
      if (!Object.keys(tool.recipe[scope]).length) return {};
      try {
        return evaluateStyles(tool.recipe[scope], toolScope(tool, place, box, work, false), work, false);
      } catch {
        return {};
      }
    }),
  );
}

/** Splits a filter into its functions. */
function filterParts(value: string): string[] {
  return value.match(/[\w-]+\([^()]*(?:\([^()]*\)[^()]*)*\)/g) ?? [];
}

/**
 * Writes tweak styles into an inline style. `before` is what the tweaks set
 * last time, `after` what they set now. A declaration the tweaks wrote and
 * nobody changed is replaced in place; one the person changed since is kept,
 * and the tweak's new value goes after it. Filters are merged function by
 * function, so a filter the person wrote stays.
 */
export function mergeInline(style: string, before: Readonly<Record<string, string>>, after: Readonly<Record<string, string>>): string {
  const declarations: StyleDeclaration[] = parseStyle(style);
  for (const property of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const old = before[property];
    const next = after[property];
    if (property === 'filter') {
      const index = declarations.findLastIndex((d) => d.property === 'filter');
      const parts = index >= 0 ? filterParts(declarations[index]!.value) : [];
      for (const part of old ? filterParts(old) : []) {
        const at = parts.lastIndexOf(part);
        if (at >= 0) parts.splice(at, 1);
      }
      const value = [...parts, ...(next ? [next] : [])].join(' ').trim();
      if (index >= 0) {
        if (value) declarations[index] = { ...declarations[index]!, value };
        else declarations.splice(index, 1);
      } else if (value) declarations.push({ property, value, important: false });
      continue;
    }
    const index = old === undefined ? -1 : declarations.findLastIndex((d) => d.property === property && d.value === old);
    if (index >= 0) {
      if (next === undefined) declarations.splice(index, 1);
      else declarations[index] = { ...declarations[index]!, value: next };
    } else if (next !== undefined && next !== old) declarations.push({ property, value: next, important: false });
  }
  return serializeStyle(declarations);
}

/** Reads a stored map of styles. */
export function readStyleMap(text: string | undefined): Record<string, string> {
  if (!text) return {};
  try {
    const raw = JSON.parse(text) as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(raw)) if (typeof value === 'string') out[key] = value;
    return out;
  } catch {
    return {};
  }
}

/** Whether any of the tweaks moves or resizes things itself, so measuring again would chase its own change. */
export function movesItself(recipes: readonly Recipe[]): boolean {
  const geometry = /\b(?:W|H|v|top|avg|rank)\b|\b[xywh]\(/;
  return recipes.some((recipe) => {
    const text = JSON.stringify([recipe.self, recipe.each, recipe.letter, recipe.vars]);
    if (/"(?:rotate|scale|translate)"/.test(text)) return true;
    return /"(?:font-size|letter-spacing|line-height|border-width|padding|gap|flex|grid-template-columns|align-items)"/.test(text) && geometry.test(text);
  });
}
