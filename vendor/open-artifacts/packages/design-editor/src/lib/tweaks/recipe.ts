/**
 * Element tweaks: what a tweak is, and how one written by the agent (or kept
 * by the person) is read into a safe, bounded form. A tweak ("recipe") has a
 * name, a line saying what it does, 1–6 controls, presets, variables and its
 * effects: styles on the element (`self`), on its children (`each`), on each
 * letter of its words (`letter`), and up to three drawn layers.
 *
 * Control values are never written as they are: they are names that the
 * formulas of the effects read (lib/tweaks/formula.ts).
 */

import { isHexColor } from './formula.ts';

export const TWEAK_ATTRIBUTES = {
  /** The tweaks on an element, with their values: `[{"recipe": …, "values": {…}}, …]`. Written by the editor. */
  tools: 'data-tools',
  /** A mark the editor puts on an element it asks the agent about; the agent removes it when it answers. */
  ask: 'data-tool-ask',
  /** The agent's answer: a list of tweaks for that element. */
  offers: 'data-tool-new',
  /** Styles the tweaks last set on the element, so they can be changed or taken off again. */
  styles: 'data-tool-styles',
  /** Styles the tweaks last set on one child. */
  each: 'data-tool-each',
  /** On the parent of an element whose layers follow it. */
  scope: 'data-tool-scope',
  /** The element's size and its children's boxes when the tweaks were last drawn. */
  box: 'data-tool-box',
  /** A drawn layer: `inside`, or the anchor of the element it covers. */
  layer: 'data-tool-layer',
  /** One word whose letters a tweak moves. */
  word: 'data-tool-word',
} as const;

/** Most tweaks an element takes. */
export const MAX_TOOLS = 4;
/** Children a tweak styles one by one. */
export const MAX_KIDS = 24;
/** Ideas an answer offers. */
export const MAX_OFFERS = 3;
/** Tweaks a person keeps, per kind of element. */
export const MAX_KEPT = 12;

export type ControlType = 'slider' | 'color' | 'choice' | 'toggle' | 'point' | 'level' | 'shuffle' | 'text';
export const CONTROL_TYPES: readonly ControlType[] = ['slider', 'color', 'choice', 'toggle', 'point', 'level', 'shuffle', 'text'];

export type ControlValue = number | string | boolean | readonly [number, number];

export interface Control {
  id: string;
  type: ControlType;
  label: string;
  default: ControlValue;
  /** Sliders. */
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  /** Choices. */
  options?: string[];
}

export interface Preset {
  name: string;
  /** A value for every control. */
  values: Record<string, ControlValue>;
}

/** One shape of a drawn layer (an SVG element), its attribute values templates. */
export interface DrawNode {
  tag: string;
  attrs: Record<string, string>;
  kids: DrawNode[];
  text?: string;
  repeat?: string;
  when?: string;
}

export interface Layer {
  /** Behind a box's content. */
  back: boolean;
  /** A picture's layer that may draw past its edges. */
  spill: boolean;
  style: Record<string, string>;
  draw: DrawNode[];
}

export interface Recipe {
  name: string;
  why: string;
  controls: Control[];
  presets: Preset[];
  vars: Record<string, string>;
  self: Record<string, string>;
  each: Record<string, string>;
  letter: Record<string, string>;
  layers: Layer[];
}

/** A tweak on an element, with its current values. */
export interface AppliedTool {
  recipe: Recipe;
  values: Record<string, ControlValue>;
}

/** Style properties a tweak may set. The agent is told the same list. */
export const TWEAK_PROPERTIES: readonly string[] = [
  'filter', 'backdrop-filter', 'opacity', 'mix-blend-mode', 'rotate', 'translate', 'scale', 'transform-origin',
  'color', 'background-color', 'background-image', 'background-size', 'background-position', 'background-clip',
  '-webkit-text-fill-color', '-webkit-text-stroke', 'text-shadow', 'box-shadow', 'border-width', 'border-style',
  'border-color', 'border-radius', 'box-sizing', 'outline', 'outline-offset', 'padding', 'gap', 'clip-path',
  'mask-image', 'mask-size', 'mask-position', 'mask-composite', 'object-fit', 'object-position', 'font-size',
  'font-weight', 'font-style', 'letter-spacing', 'line-height', 'text-transform', 'text-decoration-line',
  'text-decoration-color', 'text-decoration-style', 'text-decoration-thickness', 'text-decoration-skip-ink',
  'text-underline-offset', 'flex', 'order', 'grid-template-columns', 'align-items',
];
const PROPERTY_SET = new Set(TWEAK_PROPERTIES);

/** SVG elements a layer may draw. */
export const DRAW_TAGS: ReadonlySet<string> = new Set([
  'g', 'defs', 'mask', 'tspan', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path', 'text',
  'linearGradient', 'radialGradient', 'stop', 'pattern', 'clipPath', 'filter', 'feGaussianBlur', 'feTurbulence',
  'feColorMatrix', 'feDisplacementMap', 'feOffset', 'feFlood', 'feComposite', 'feBlend', 'feMerge', 'feMergeNode',
  'feDropShadow',
]);

/** SVG attributes a layer's shapes may carry. */
export const DRAW_ATTRIBUTES: ReadonlySet<string> = new Set([
  'id', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'fx', 'fy', 'dy', 'width', 'height', 'd',
  'points', 'transform', 'fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray',
  'stroke-linecap', 'stroke-linejoin', 'stroke-dashoffset', 'paint-order', 'vector-effect', 'fill-rule', 'clip-rule',
  'maskUnits', 'opacity', 'filter', 'mask', 'clip-path', 'font-size', 'font-weight', 'font-family', 'font-style',
  'text-anchor', 'dominant-baseline', 'letter-spacing', 'offset', 'stop-color', 'stop-opacity', 'gradientUnits',
  'gradientTransform', 'patternUnits', 'patternTransform', 'stdDeviation', 'type', 'baseFrequency', 'numOctaves',
  'seed', 'values', 'scale', 'in', 'in2', 'result', 'dx', 'mode', 'operator', 'flood-color', 'flood-opacity',
  'xChannelSelector', 'yChannelSelector',
]);

/** Text that would turn into script or template code where it lands. */
export const SCRIPT_TEXT = /<\/?script|data-dc-script|<\/?x-dc|<!--/i;

/** A name a formula can read: a control or a variable. */
export const NAME = /^[A-Za-z][A-Za-z0-9_]{0,23}$/;

/** Text as a tweak may hold it: no control characters or stacked marks, trimmed and cut to `max`. */
export function cleanText(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\p{C}/gu, '')
    .replace(/\p{M}{3,}/gu, '')
    .trim()
    .slice(0, max);
}

const finite = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const clamp01 = (value: unknown): number => Math.round(Math.min(1, Math.max(0, finite(value, 0.5))) * 1000) / 1000;

/** The color a tweak falls back to. */
export const FALLBACK_COLOR = '#d97757';

/** A value a control can hold: anything else becomes the nearest it can. */
export function settleValue(control: Control, value: unknown): ControlValue {
  switch (control.type) {
    case 'slider': {
      const low = control.min ?? 0;
      const high = control.max ?? 100;
      return Math.min(high, Math.max(low, finite(value, low)));
    }
    case 'color':
      return isHexColor(value) ? value.toLowerCase() : FALLBACK_COLOR;
    case 'choice': {
      const options = control.options ?? [];
      return typeof value === 'string' && options.includes(value) ? value : (options[0] ?? '');
    }
    case 'toggle':
      return value === true;
    case 'point':
      return Array.isArray(value) ? [clamp01(value[0]), clamp01(value[1])] : [0.5, 0.5];
    case 'level':
      return clamp01(value);
    case 'shuffle':
      return Math.round(finite(value, 1));
    case 'text': {
      const text = cleanText(value, 40);
      return SCRIPT_TEXT.test(text) ? '' : text;
    }
  }
}

/** A value for every control: the given one settled, else the control's default. */
export function settleValues(controls: readonly Control[], values: unknown): Record<string, ControlValue> {
  const given = values && typeof values === 'object' ? (values as Record<string, unknown>) : {};
  const out: Record<string, ControlValue> = {};
  for (const control of controls) out[control.id] = Object.hasOwn(given, control.id) ? settleValue(control, given[control.id]) : control.default;
  return out;
}

/** Thrown while reading a tweak that can't be used as written. */
export class RecipeError extends Error {
  override name = 'RecipeError';
}

function readControl(input: unknown): Control {
  if (!input || typeof input !== 'object') throw new RecipeError('A control is not an object.');
  const raw = input as Record<string, unknown>;
  const id = cleanText(raw.id, 30);
  if (!NAME.test(id)) throw new RecipeError(`A control's id “${id}” is not a name.`);
  const type = raw.type as ControlType;
  if (!CONTROL_TYPES.includes(type)) throw new RecipeError(`Control “${id}” has no known type.`);
  const control: Control = { id, type, label: cleanText(raw.label, 24) || id, default: 0 };
  if (type === 'slider') {
    control.min = finite(raw.min, 0);
    control.max = Math.max(control.min, finite(raw.max, 100));
    control.step = Math.abs(finite(raw.step, 1)) || 1;
    control.unit = cleanText(raw.unit, 3);
  }
  if (type === 'choice') {
    const options: string[] = [];
    for (const option of Array.isArray(raw.options) ? raw.options.slice(0, 6) : []) {
      const text = cleanText(option, 18);
      if (text && !options.includes(text)) options.push(text);
    }
    if (!options.length) throw new RecipeError(`Choice “${id}” has no options.`);
    control.options = options;
  }
  control.default = settleValue(control, raw.default);
  return control;
}

/** A map of templates (styles, variables), keys checked by `keep`. */
function readTemplates(input: unknown, keep: (key: string) => boolean, limit: number): Record<string, string> {
  const out: Record<string, string> = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return out;
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (Object.keys(out).length >= limit) break;
    if (!keep(key) || value === null || value === undefined || typeof value === 'object') continue;
    out[key] = String(value).slice(0, 900);
  }
  return out;
}

const readStyles = (input: unknown): Record<string, string> => readTemplates(input, (key) => PROPERTY_SET.has(key), 16);

/** The shapes of a layer, bounded in depth; an unknown shape makes the tweak unusable. */
function readDraw(input: unknown, depth = 1): DrawNode[] {
  if (!Array.isArray(input)) return [];
  if (depth > 4) throw new RecipeError('A drawing nests too deep.');
  return input.map((item): DrawNode => {
    if (!item || typeof item !== 'object') throw new RecipeError('A shape is not an object.');
    const raw = item as Record<string, unknown>;
    const tag = String(raw.tag ?? '');
    if (!DRAW_TAGS.has(tag)) throw new RecipeError(`“${tag}” is not a shape a layer can draw.`);
    const source = { ...(raw.attrs && typeof raw.attrs === 'object' ? (raw.attrs as Record<string, unknown>) : {}), ...raw };
    const attrs: Record<string, string> = {};
    for (const [key, value] of Object.entries(source)) {
      if (!DRAW_ATTRIBUTES.has(key) || value === null || value === undefined || typeof value === 'object') continue;
      attrs[key] = String(value).slice(0, 900);
    }
    const node: DrawNode = { tag, attrs, kids: readDraw(raw.kids, depth + 1) };
    for (const key of ['text', 'repeat', 'when'] as const) if (raw[key] !== undefined && raw[key] !== null && typeof raw[key] !== 'object') node[key] = String(raw[key]).slice(0, 900);
    return node;
  });
}

function readLayer(input: unknown): Layer {
  const raw = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  return { back: raw.back === true, spill: raw.spill === true, style: readStyles(raw.style), draw: readDraw(raw.draw) };
}

/**
 * The structure of a tweak, as written, in its safe form; throws a
 * {@link RecipeError} when it can't be used. Its formulas are tried
 * separately (lib/tweaks/check.ts).
 */
export function shapeRecipe(input: unknown): Recipe {
  if (JSON.stringify(input ?? null).length > 8000) throw new RecipeError('The tweak is too long.');
  const raw = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const name = cleanText(raw.name, 24);
  if (!name) throw new RecipeError('The tweak has no name.');
  const controls = (Array.isArray(raw.controls) ? raw.controls.slice(0, 6) : []).map(readControl);
  if (!controls.length) throw new RecipeError('The tweak has no controls.');
  if (new Set(controls.map((c) => c.id)).size !== controls.length) throw new RecipeError('Two controls share an id.');
  const presets: Preset[] = [];
  for (const preset of Array.isArray(raw.presets) ? raw.presets.slice(0, 4) : []) {
    const presetName = cleanText((preset as Record<string, unknown> | null)?.name, 14);
    if (presetName) presets.push({ name: presetName, values: settleValues(controls, (preset as Record<string, unknown>).values) });
  }
  const recipe: Recipe = {
    name,
    why: cleanText(raw.why, 100),
    controls,
    presets,
    vars: readTemplates(raw.vars, (key) => NAME.test(key), 16),
    self: readStyles(raw.self),
    each: readStyles(raw.each),
    letter: readStyles(raw.letter),
    layers: (Array.isArray(raw.layers) ? raw.layers.slice(0, 3) : []).map(readLayer),
  };
  if (JSON.stringify(recipe).length > 8000) throw new RecipeError('The tweak is too long.');
  if (JSON.stringify(recipe.vars).length > 1600) throw new RecipeError('The tweak’s variables are too long.');
  if (SCRIPT_TEXT.test(JSON.stringify(recipe))) throw new RecipeError('The tweak holds script text.');
  if (!Object.keys(recipe.self).length && !Object.keys(recipe.each).length && !Object.keys(recipe.letter).length && !recipe.layers.length) throw new RecipeError('The tweak changes nothing.');
  checkWords(recipe);
  return recipe;
}

/**
 * Words a formula or style may use freely: style and drawing vocabulary and
 * the functions of the formula language. Anything else counts against a
 * small allowance, so a tweak can't carry prose.
 */
const KNOWN_WORDS = new Set(
  (
    'px em rem vh vw deg turn rad ms fr pi none auto inherit initial normal solid dashed dotted double wavy groove ridge inset outset round ' +
    'circle ellipse closest farthest side corner at to from in left right top bottom center middle start end cover contain repeat space ' +
    'radial linear conic gradient transparent current color currentcolor rgb rgba hsl hsla calc clamp min max mix alpha readable sin cos abs ' +
    'floor pow sqrt rand blur brightness contrast grayscale sepia invert saturate hue rotate drop shadow opacity translate scale skew matrix ' +
    'multiply screen overlay darken lighten dodge burn hard soft light difference exclusion saturation luminosity plus add subtract intersect ' +
    'exclude border box padding content text clip mask image size position origin fill stroke evenodd nonzero butt square miter bevel ' +
    'anchor alphabetic hanging central mathematical user units object bounding userspaceonuse objectboundingbox fractal noise turbulence ' +
    'luminance alpha over out atop xor arithmetic stitch source graphic background flex grid row column stretch baseline upper lower ' +
    'capitalize uppercase lowercase italic oblique bold bolder lighter underline overline line through skip ink all weight style family ' +
    'sans serif monospace system ui decoration thickness offset fit width height filter backdrop blend mode webkit outline radius gap ' +
    'order align items template columns letter spacing transform underline effect vector non scaling paint markers stroke dasharray ' +
    'linecap linejoin dashoffset opacity stop kids word true false and or not if yes no'
  ).split(' '),
);

/** Words of a text: camel case split, colors left out, runs of letters (or a few CJK or Thai characters). */
function wordsOf(text: string): string[] {
  return (
    text
      .replace(/#[0-9a-f]{3,8}\b/gi, ' ')
      .replace(/(?<=[a-z])(?=[A-Z])/g, ' ')
      .toLowerCase()
      .match(/[a-z]{2,}|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]{1,3}/gu) ?? []
  );
}

function stringsOf(value: unknown, out: string[], skipKey?: string): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const item of value) stringsOf(item, out, skipKey);
  else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) if (key !== skipKey) stringsOf(item, out, skipKey);
  return out;
}

/** Refuses a tweak whose labels or formulas hold more words than a tweak needs. */
function checkWords(recipe: Recipe): void {
  const names = new Set([...recipe.controls.map((c) => c.id.toLowerCase()), ...Object.keys(recipe.vars).map((v) => v.toLowerCase())]);
  const labels = [...stringsOf([recipe.name, recipe.controls, recipe.presets], []), ...Object.keys(recipe.vars)].filter((text) => !CONTROL_TYPES.includes(text as ControlType));
  let total = 0;
  const seen = new Set<string>();
  for (const label of labels) {
    const words = wordsOf(label);
    if (words.length > 4) throw new RecipeError('A label is too long.');
    total += words.length;
    for (const word of words) seen.add(word);
  }
  if (total > 48) throw new RecipeError('The labels are too long.');
  const code = stringsOf([recipe.vars, recipe.self, recipe.each, recipe.letter, recipe.layers], [], 'tag');
  for (const text of code) {
    const unknown = new Set(wordsOf(text).filter((word) => !KNOWN_WORDS.has(word) && !names.has(word)));
    if (unknown.size > 8 || [...unknown].some((word) => word.length > 16)) throw new RecipeError('A formula holds too many words.');
    for (const word of unknown) seen.add(word);
  }
  if ([...seen].join('').length > 260) throw new RecipeError('The tweak holds too many words.');
}

/** Whether two tweaks do the same thing (their effects, not their labels or controls). */
export function sameRecipe(a: Recipe, b: Recipe): boolean {
  const effects = (r: Recipe) => JSON.stringify([r.name, r.vars, r.self, r.each, r.letter, r.layers]);
  return effects(a) === effects(b);
}

/** Whether a tweak moves the letters of words. */
export const hasLetters = (recipe: Recipe): boolean => Object.keys(recipe.letter).length > 0;

/**
 * JSON for an attribute the editor writes: `<`, `>`, `&` and a doubled `{`
 * escaped, so the text can't close the tag or open a template hole.
 */
export function attributeJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\{(?=\{)/g, '\\u007b');
}

/** A recipe as it is stored: without the line of description, which the editor keeps by name. */
export const storedRecipe = (recipe: Recipe): Recipe => ({ ...recipe, why: '' });
