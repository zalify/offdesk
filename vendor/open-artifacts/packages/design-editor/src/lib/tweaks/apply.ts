/**
 * Element tweaks: writing them into an artboard. The editor works out what
 * the tweaks on an element look like and writes the result as plain HTML and
 * CSS (styles on the element and its children, a span per letter, a picture
 * per layer), with bookkeeping attributes so the next change, or taking a
 * tweak off, can undo exactly what the tweaks wrote and nothing the person
 * wrote themselves.
 */

import {
  EditError,
  attributeValue,
  elementChildren,
  elementKind,
  escapeAttribute,
  escapeText,
  getAttribute,
  hasDynamicStyle,
  isTextEditable,
  parseStyle,
  setAttribute,
  textContent,
  type HtmlElement,
  type HtmlNode,
  type Splice,
  type TemplateModel,
} from '@openartifactsai/dc';
import { isElementLocked } from '../locks.ts';
import { readTools } from './check.ts';
import { drawLayer, layerBleed } from './draw.ts';
import { budget, isHexDigits, type Budget } from './formula.ts';
import { MAX_KIDS, MAX_TOOLS, SCRIPT_TEXT, TWEAK_ATTRIBUTES, attributeJson, hasLetters, storedRecipe, type AppliedTool } from './recipe.ts';
import { mergeInline, readBox, readStyleMap, tidyBox, toolScope, toolStyles, evaluateStyles, type ToolBox } from './styles.ts';
import type { TweakSubject } from './builtins.ts';

const A = TWEAK_ATTRIBUTES;

/** Tags of template structure, scripts and line breaks, which are never tweaked or styled as children. */
const STRUCTURE_TAGS = new Set(['helmet', 'style', 'script', 'template', 'br']);
const STRUCTURE_PREFIXES = ['sc-', 'dc-', 'x-'];
function notTweaked(tag: string): boolean {
  const name = tag.toLowerCase();
  return STRUCTURE_TAGS.has(name) || STRUCTURE_PREFIXES.some((prefix) => name.startsWith(prefix));
}

/** The start of the anchor name an element's layers follow; eight hexadecimal digits end it. */
const ANCHOR_PREFIX = '--tool-';
/** Containers that can't hold a drawn layer. */
const NO_LAYERS = new Set(['table', 'thead', 'tbody', 'tfoot', 'tr', 'colgroup', 'select', 'picture']);
/** Letters a text may have for its letters to be moved one by one. */
const MAX_LETTERS = 90;
/** Scripts whose letters join, so they are never split. */
const JOINED_SCRIPTS = /[֐-෿฀-႟ក-᢯]/;
/** Formatting a text may hold and still have its letters split. */
const PLAIN_INLINE = new Set(['em', 'b', 'strong', 'i', 'span']);
/** Longest style one letter may carry. */
const MAX_LETTER_STYLE = 400;

/** A picture the editor drew for a tweak. */
export const isToolLayer = (element: HtmlElement): boolean => element.tag === 'img' && getAttribute(element, A.layer) !== undefined;
/** A word the editor split into letters. */
export const isToolWord = (element: HtmlElement): boolean => element.tag === 'span' && getAttribute(element, A.word) !== undefined;
/** Something the editor made for a tweak, which is never selected or listed on its own. */
export const isToolMade = (element: HtmlElement): boolean => isToolLayer(element) || isToolWord(element) || (element.tag === 'span' && element.parent !== null && isToolWord(element.parent));

/** The children a tweak's `each` styles. */
export function toolChildren(element: HtmlElement): HtmlElement[] {
  return elementChildren(element).filter((child) => !notTweaked(child.tag) && !isToolLayer(child) && !isToolWord(child));
}

function inside(element: HtmlElement, tags: readonly string[]): boolean {
  for (let at = element.parent; at; at = at.parent) if (tags.includes(at.tag)) return true;
  return false;
}

/** Whether a style written again keeps every binding (`{{…}}`) in it. */
function keepsBindings(style: string): boolean {
  const bindings = style.match(/\{\{[^}]*\}\}/g);
  if (!bindings) return true;
  const written = mergeInline(style, {}, {});
  return bindings.every((binding) => written.split(binding).length >= style.split(binding).length);
}

/** Whether an element can take tweaks. */
export function canTakeTools(element: HtmlElement): boolean {
  if (notTweaked(element.tag) || isToolMade(element) || isElementLocked(element)) return false;
  if (hasDynamicStyle(element) || !keepsBindings(attributeValue(element, 'style') ?? '')) return false;
  if (inside(element, ['svg', 'math'])) return false;
  const parent = element.parent;
  if (parent && getAttribute(element, A.tools) === undefined && isTextEditable(parent) && readTools(attributeValue(parent, A.tools)).tools.some((tool) => hasLetters(tool.recipe))) return false;
  return true;
}

/** What kind of element it is, for the tweaks offered and the words used. */
export function tweakSubject(element: HtmlElement): TweakSubject {
  const kind = elementKind(element);
  if (kind === 'image') return 'picture';
  if (kind === 'text') return 'text';
  const kids = toolChildren(element);
  const alike = kids.length > 1 && kids.every((kid) => kid.tag === kids[0]!.tag);
  if (alike && kids.length > 2 && kids.every((kid) => textContent(kid).trim().length < 9)) return 'chart';
  return alike ? 'group' : 'surface';
}

/** How many items a chart or group has. */
export const tweakItems = (element: HtmlElement): number => toolChildren(element).length;

/** The graphemes of a text. */
function graphemes(text: string): string[] {
  const Segmenter = (Intl as { Segmenter?: new (locale?: string, options?: { granularity: 'grapheme' }) => { segment(text: string): Iterable<{ segment: string }> } }).Segmenter;
  return Segmenter ? [...new Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map((part) => part.segment) : Array.from(text);
}

/** Whether a text element's letters can be moved one by one. */
export function canSplitLetters(element: HtmlElement): boolean {
  if (elementKind(element) !== 'text' || !isTextEditable(element) || inside(element, ['svg', 'math'])) return false;
  const text = textContent(element);
  const letters = graphemes(text.replace(/\s+/g, '')).length;
  if (letters < 1 || letters > MAX_LETTERS || text.includes('{{') || SCRIPT_TEXT.test(text) || JOINED_SCRIPTS.test(text)) return false;
  const plain = (node: HtmlElement): boolean =>
    elementChildren(node).every((child) => {
      if (child.tag === 'br') return true;
      if (isToolWord(child)) return elementChildren(child).every((letter) => letter.tag === 'span');
      if (!PLAIN_INLINE.has(child.tag) || getAttribute(child, A.tools) !== undefined) return false;
      if ((child.tag === 'span' || child.tag === 'i') && getAttribute(child, 'class') !== undefined) return false;
      return /[\p{L}\p{N}]/u.test(textContent(child)) && plain(child);
    });
  return plain(element);
}

/** What one change to an element's tweaks writes. Everything left out stays as it is. */
export interface ToolsPlan {
  /** The tweaks now on the element; `null` takes them all off. Left out: the ones written there. */
  tools?: AppliedTool[] | null;
  /** The element as just measured. Left out: the box written last time. */
  box?: ToolBox;
  /** The agent's ideas (`data-tool-new`), as attribute text; `null` removes them. */
  offers?: string | null;
  /** The mark of a request to the agent; `null` removes it. */
  ask?: string | null;
  /** A fresh name (8 hex) for layers that follow the element, when it has none of its own. */
  anchor: string;
  /** `false`: as drawn, the element's letters can't be moved one by one (see `canSplitLetters`); letter styles wait. */
  letters?: boolean;
}

/** The inline style text that the element ends up with after `before` → `after`. */
const styleOf = (element: HtmlElement): string => attributeValue(element, 'style') ?? '';

/** Splices that set a style attribute and its bookkeeping. */
function restyle(model: TemplateModel, element: HtmlElement, key: string, after: Record<string, string>): Splice[] {
  const before = readStyleMap(attributeValue(element, key));
  if (JSON.stringify(before) === JSON.stringify(after)) return [];
  const style = mergeInline(styleOf(element), before, after);
  // New attributes land at the same place, the later one first: the style is written last so it reads first.
  return [
    ...setAttribute(model, element, key, Object.keys(after).length ? attributeJson(after) : null),
    ...setAttribute(model, element, 'style', style || null),
  ];
}

/** A start tag rewritten with a new style and bookkeeping, as text (for content that is rebuilt). */
function restyledStartTag(model: TemplateModel, element: HtmlElement, key: string, after: Record<string, string>): string {
  const tag = model.text.slice(element.start, element.openEnd);
  const splices = restyle(model, element, key, after);
  if (!splices.length) return tag;
  let out = tag;
  for (const splice of [...splices].sort((a, b) => b.start - a.start)) out = out.slice(0, splice.start - element.start) + splice.text + out.slice(splice.end - element.start);
  return out;
}

const declarations = (styles: Record<string, string>): string =>
  Object.entries(styles)
    .map(([property, value]) => `${property}: ${value}`)
    .join('; ');

const transforming = (style: string): boolean => parseStyle(style).some((d) => ['rotate', 'scale', 'transform'].includes(d.property) && d.value !== 'none');

/** The text of one drawn layer. */
function layerMarkup(src: string, alt: string, mark: string, style: string): string {
  return `<img ${A.layer}="${escapeAttribute(mark)}" alt="${escapeAttribute(alt)}" src="${escapeAttribute(src)}" style="${escapeAttribute(style)}">`;
}

interface LayerPlan {
  where: 'inside' | 'after' | null;
  markup: string[];
  back: boolean;
}

/** Draws the layers of the tweaks. */
function drawLayers(tools: readonly AppliedTool[], box: ToolBox, picture: boolean, where: 'inside' | 'after' | null, anchor: string, inline: string, work: Budget): LayerPlan {
  const plan: LayerPlan = { where, markup: [], back: false };
  if (!where) return plan;
  const turned = transforming(inline);
  const placed = parseStyle(inline);
  const copied = (names: readonly string[]): string =>
    placed
      .filter((d) => names.includes(d.property))
      .map((d) => `${d.property}: ${d.value}`)
      .join('; ');
  for (const tool of tools) {
    for (const layer of tool.recipe.layers) {
      try {
        const scope = toolScope(tool, { i: 0, n: 1 }, box, work, false);
        const style = evaluateStyles(layer.style, scope, work, false);
        const bleed = layerBleed(layer, picture);
        const drawn = drawLayer(layer, scope, box, bleed, work);
        const parts = ['all: unset', 'position: absolute', 'pointer-events: none', 'box-sizing: border-box'];
        if (where === 'inside') {
          parts.push(`left: ${-bleed}px`, `width: calc(100% + ${bleed * 2}px)`, `top: ${-bleed}px`, `height: calc(100% + ${bleed * 2}px)`, `z-index: ${layer.back ? -1 : 1}`);
          if (!bleed) parts.push('border-radius: inherit');
          if (layer.back) plan.back = true;
        } else {
          parts.push(`position-anchor: ${anchor}`);
          if (turned) {
            parts.push(
              `left: calc(anchor(center) - ${box.w / 2 + bleed}px)`,
              `width: min(${box.w + bleed * 2}px, anchor-size(width, 0px) * 99)`,
              `top: calc(anchor(center) - ${box.h / 2 + bleed}px)`,
              `height: min(${box.h + bleed * 2}px, anchor-size(height, 0px) * 99)`,
            );
            const follow = copied(['rotate', 'scale', 'transform', 'z-index']);
            if (follow) parts.push(follow);
          } else {
            parts.push(
              `left: calc(anchor(left) - ${bleed}px)`,
              `width: max(0px, anchor-size(width, -999px) + ${bleed * 2}px)`,
              `top: calc(anchor(top) - ${bleed}px)`,
              `height: max(0px, anchor-size(height, -999px) + ${bleed * 2}px)`,
            );
          }
          if (picture && !bleed) {
            const shape = copied(['border-radius', 'clip-path', 'mask-image', 'mask-size', 'mask-position', 'mask-composite']);
            if (shape) parts.push(shape);
          }
        }
        const own = declarations(style);
        plan.markup.push(layerMarkup(drawn.src, drawn.alt, where === 'inside' ? 'inside' : anchor, [...parts, ...(own ? [own] : [])].join('; ')));
      } catch {
        // A layer that can't be drawn is left out.
      }
    }
  }
  return plan;
}

/** Splits text into words and the space between them. */
const pieces = (text: string): string[] => text.match(/\s+|[^\s]+/g) ?? [];

interface LetterRun {
  tools: readonly AppliedTool[];
  box: ToolBox;
  work: Budget;
  split: boolean;
  count: number;
  at: number;
  word: number;
}

/** One word as a span of letter spans. */
function wordMarkup(word: string, run: LetterRun): string {
  const plain = !/[<>]|\{\{/.test(word) && !SCRIPT_TEXT.test(word);
  const wraps = !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(word);
  const label = plain ? ` role="img" aria-label="${escapeAttribute(word)}"` : '';
  let letters = '';
  for (const letter of graphemes(word)) {
    const styles = toolStyles(run.tools, 'letter', { i: run.at, n: run.count, word: run.word }, run.box, run.work);
    let own = declarations(styles);
    if (own.length > MAX_LETTER_STYLE) own = '';
    letters += `<span style="display: inline-block; text-decoration: inherit${own ? `; ${own}` : ''}">${escapeText(letter)}</span>`;
    run.at++;
  }
  run.word++;
  return `<span ${A.word}=""${label} style="text-decoration: inherit${wraps ? '; white-space: nowrap' : ''}">${letters}</span>`;
}

/** Text written as words of letters (or back as plain text). */
function textMarkup(text: string, run: LetterRun): string {
  if (!run.split) return escapeText(text);
  return pieces(text)
    .map((piece) => (/^\s+$/.test(piece) ? escapeText(piece) : wordMarkup(piece, run)))
    .join('');
}

/**
 * The content of a text element rebuilt: words split into letters (or
 * joined back), the children's start tags restyled.
 */
function rebuildText(model: TemplateModel, nodes: readonly HtmlNode[], run: LetterRun, kidStyles: Map<HtmlElement, Record<string, string>>): string {
  let out = '';
  for (const node of nodes) {
    if (node.type === 'comment') out += model.text.slice(node.start, node.end);
    else if (node.type === 'element' && isToolLayer(node)) continue;
    else if (node.type === 'text') out += run.split ? textMarkup(node.value, run) : model.text.slice(node.start, node.end);
    else if (isToolWord(node)) out += textMarkup(textContent(node), run);
    else if (node.tag === 'br' || node.closeStart < 0) out += model.text.slice(node.start, node.end);
    else {
      const styles = kidStyles.get(node);
      const open = styles ? restyledStartTag(model, node, A.each, styles) : model.text.slice(node.start, node.openEnd);
      out += open + rebuildText(model, node.children, run, kidStyles) + model.text.slice(node.closeStart, node.end);
    }
  }
  return out;
}

/** Whether the text holds words the editor split. */
function holdsWords(element: HtmlElement): boolean {
  return elementChildren(element).some((child) => isToolWord(child) || (child.tag !== 'br' && holdsWords(child)));
}

/** The anchor name the element's following layers use. */
function anchorFor(element: HtmlElement, before: Record<string, string>, fresh: string): string {
  const old = before['anchor-name'];
  const siblings = element.parent ? elementChildren(element.parent) : [];
  const taken = (name: string) => siblings.some((sibling) => sibling !== element && readStyleMap(attributeValue(sibling, A.styles))['anchor-name'] === name);
  const own = old !== undefined && old.startsWith(ANCHOR_PREFIX) && isHexDigits(old.slice(ANCHOR_PREFIX.length), 8);
  return own && !taken(old) ? old : `${ANCHOR_PREFIX}${fresh}`;
}

/** Where the element's layers go. */
function layerPlace(element: HtmlElement, picture: boolean, textual: boolean): 'inside' | 'after' | null {
  if (picture || textual) {
    const parent = element.parent;
    if (!parent || isTextEditable(parent) || NO_LAYERS.has(parent.tag) || notTweaked(parent.tag) || inside(element, ['svg', 'math'])) return null;
    return 'after';
  }
  if (element.closeStart < 0 || NO_LAYERS.has(element.tag)) return null;
  return 'inside';
}

/**
 * The splices that write an element's tweaks. Throws an `EditError` when the
 * element can't take them.
 */
export function toolSplices(model: TemplateModel, element: HtmlElement, plan: ToolsPlan): Splice[] {
  if (!canTakeTools(element)) throw new EditError('This element can’t take tweaks.');
  const written = readTools(attributeValue(element, A.tools));
  const tools = plan.tools === undefined ? written.tools : (plan.tools ?? []).slice(0, MAX_TOOLS);
  const box = plan.box ?? readBox(attributeValue(element, A.box));
  const work = budget(1_500_000);
  const picture = elementKind(element) === 'image';
  // Words written in a box of their own (a chart's bars) don't make it a text.
  const textual = elementKind(element) === 'text' && isTextEditable(element);
  const splices: Splice[] = [];

  // The element: its own styles, plus what its layers need.
  const before = readStyleMap(attributeValue(element, A.styles));
  const self = toolStyles(tools, 'self', { i: 0, n: 1 }, box, work);
  const where = tools.some((tool) => tool.recipe.layers.length) ? layerPlace(element, picture, textual) : null;
  const anchor = where === 'after' ? anchorFor(element, before, plan.anchor) : '';
  const inline = mergeInline(styleOf(element), before, self);
  const layers = drawLayers(tools, box, picture, where, anchor, inline, work);
  if (layers.markup.length && where === 'inside' && (box.still === true || before.position === 'relative')) self.position = 'relative';
  if (layers.back) self.isolation = 'isolate';
  if (layers.markup.length && where === 'after') self['anchor-name'] = anchor;
  splices.push(...restyle(model, element, A.styles, self));
  if (plan.tools !== undefined) {
    const list = tools.map((tool) => ({ recipe: storedRecipe(tool.recipe), values: tool.values }));
    splices.push(...setAttribute(model, element, A.tools, list.length ? attributeJson(list) : null));
  }
  // With no tweak left, the measured box goes with them.
  if (plan.tools !== undefined && !tools.length) {
    if (attributeValue(element, A.box) !== undefined) splices.push(...setAttribute(model, element, A.box, null));
  } else if (plan.box) splices.push(...setAttribute(model, element, A.box, JSON.stringify(tidyBox(plan.box))));
  if (plan.offers !== undefined) splices.push(...setAttribute(model, element, A.offers, plan.offers));
  if (plan.ask !== undefined) splices.push(...setAttribute(model, element, A.ask, plan.ask));

  // Its children.
  const split = textual && plan.letters !== false && tools.some((tool) => hasLetters(tool.recipe)) && canSplitLetters(element);
  const kids = toolChildren(element);
  const count = Math.min(kids.length, MAX_KIDS);
  const kidStyles = new Map<HtmlElement, Record<string, string>>();
  kids.forEach((kid, i) => {
    const styles = i < MAX_KIDS ? toolStyles(tools, 'each', { i, n: count }, box, work) : {};
    if (split && !parseStyle(styleOf(kid)).some((d) => d.property.startsWith('text-decoration'))) styles['text-decoration'] = 'inherit';
    kidStyles.set(kid, styles);
  });
  const rebuilt = textual && element.closeStart >= 0 && (split || holdsWords(element));
  if (rebuilt) {
    const run: LetterRun = { tools, box, work, split, count: graphemes(textContent(element).replace(/\s+/g, '')).length, at: 0, word: 0 };
    const content = rebuildText(model, element.children, run, kidStyles);
    if (content !== model.text.slice(element.openEnd, element.closeStart)) splices.push({ start: element.openEnd, end: element.closeStart, text: content });
  } else {
    for (const [kid, styles] of kidStyles) splices.push(...restyle(model, kid, A.each, styles));
  }

  // Layers drawn inside the element.
  if (!rebuilt) for (const child of elementChildren(element)) if (isToolLayer(child) && attributeValue(child, A.layer) === 'inside') splices.push({ start: child.start, end: child.end, text: '' });
  if (where === 'inside' && layers.markup.length && element.closeStart >= 0) splices.push({ start: element.closeStart, end: element.closeStart, text: layers.markup.join('') });

  // Layers that follow it, and its parent's anchor scope.
  const parent = element.parent;
  if (parent) {
    const oldAnchor = before['anchor-name'];
    const siblings = elementChildren(parent);
    for (const sibling of siblings) if (isToolLayer(sibling) && oldAnchor && attributeValue(sibling, A.layer) === oldAnchor) splices.push({ start: sibling.start, end: sibling.end, text: '' });
    if (where === 'after' && layers.markup.length) splices.push({ start: element.end, end: element.end, text: layers.markup.join('') });
    const others = siblings.some((sibling) => isToolLayer(sibling) && sibling !== element && (attributeValue(sibling, A.layer) ?? '').startsWith(ANCHOR_PREFIX) && attributeValue(sibling, A.layer) !== oldAnchor);
    const scoped = others || (where === 'after' && layers.markup.length > 0);
    splices.push(...restyle(model, parent, A.scope, scoped ? { 'anchor-scope': 'all' } : {}));
  }
  return splices;
}
