import type { AskedLook, OwnTextStyle } from '../../protocol.ts';
import { hex } from './look.ts';
import { SKIP, paints, isArtWords, isPen } from '../layers/parts.ts';
import { typeRule } from './type-style.ts';

/*
 * Which of a line's styles its words all set for themselves. A change by hand is laid on the line's element; a word
 * that sets its own weight (a span, a <b>) keeps it whatever the line says. Where no word would show a change, the
 * panel offers no control for it but says why.
 *
 * Each style is tried in turn: a made-up value is laid on the line the way a saved change is (in its own sheet in the
 * stage, by an attribute on the element), every word is read before and after, and everything is put back.
 */

export const OWN_TEXT_STYLES: readonly OwnTextStyle[] = ['weight', 'italic', 'px', 'tracking', 'ink', 'face'];

/** The made-up typeface a trial lays: a picked one is laid only where this load has its files. */
const TRIAL_TYPEFACE = 'Own Style Trial';

/** The attribute the trial's rules go by; on the line only while one style is tried. */
const TRYING = 'data-film-trying';

/** What a word shows of one style, as computed. Letter spacing in px: a word has the line's spacing where it is the same width. */
function shownOf(cs: CSSStyleDeclaration, key: OwnTextStyle, art: boolean): string {
  switch (key) {
    case 'weight':
      return cs.fontWeight;
    case 'italic':
      return cs.fontStyle;
    case 'px':
      return cs.fontSize;
    case 'tracking':
      return cs.letterSpacing;
    case 'ink':
      return art ? cs.fill : cs.color;
    case 'face':
      return cs.fontFamily;
    default: {
      const never: never = key;
      return never;
    }
  }
}

/** What one word showed of the style tried, before the trial and during it. */
export interface WordTrial {
  before: string;
  during: string;
}

/**
 * Whether the style tried is the words' own: the line took the trial, and no word that showed the line's value
 * followed it. A trial the line did not take tells nothing, so the control stays. Pure.
 */
export function ownByTrial(line: WordTrial, words: readonly WordTrial[]): boolean {
  if (line.during === line.before || words.length === 0) return false;
  const follows = (word: WordTrial): boolean => word.before === line.before && word.during !== word.before;
  return !words.some(follows);
}

/** A value for the trial that differs from the line's own. Pure. */
export function trialValue(key: OwnTextStyle, now: number | string): number | string {
  const n = typeof now === 'number' ? now : NaN;
  switch (key) {
    case 'weight':
      return n >= 550 ? 200 : 800;
    case 'italic':
      return n === 1 ? 0 : 1;
    case 'px':
      return Math.max(1, Math.round((Number.isFinite(n) ? n : 16) * 1.5));
    case 'tracking':
      return (Number.isFinite(n) ? n : 0) + 0.25;
    case 'ink':
      return String(now).toLowerCase() === '#123456' ? '#654321' : '#123456';
    case 'face':
      return TRIAL_TYPEFACE;
    default: {
      const never: never = key;
      return never;
    }
  }
}

/** The trial's rules, laid the way a saved change is: with !important, and again in the layer that beats the film's own !important. */
function trialRules(key: OwnTextStyle, value: number | string, art: boolean): string {
  const declaration =
    key === 'ink' ? (art ? 'fill:' : 'color:') + String(value) + '!important' : key === 'face' ? `font-family:"${TRIAL_TYPEFACE}"!important` : typeRule(key, value);
  const rule = '[' + TRYING + '="' + key + '"]{' + declaration + '}';
  return rule + '@layer film-laid{' + rule + '}';
}

/** Whether an element shows: displayed, and visible where its nearest box is. */
function shows(el: Element): boolean {
  if (getComputedStyle(el).display === 'none') return false;
  let box: Element = el;
  while (box.parentElement && getComputedStyle(box).display === 'contents') box = box.parentElement;
  return typeof box.checkVisibility !== 'function' || box.checkVisibility();
}

/** The elements that hold the line's words themselves: those with text of their own, shown, and not a caption, pen or sheet. */
function wordHolders(el: Element): Element[] {
  const out: Element[] = [];
  const walk = (at: Element): void => {
    if (SKIP.test(at.tagName) || isPen(at) || at.hasAttribute('data-film-held') || at.hasAttribute('data-film-title') || at.hasAttribute('data-film-placed') || at.classList.contains('film-caption')) return;
    let worded = false;
    for (let n = at.firstChild; n; n = n.nextSibling) {
      if (n instanceof Element) walk(n);
      else if (!worded && n instanceof Text && /\S/.test(n.data)) worded = true;
    }
    if (worded && shows(at)) out.push(at);
  };
  walk(el);
  return out;
}

/**
 * The styles of the line `el` that its words all set for themselves, of those `now` offers (a null is not offered).
 * Reads layout; run with no mark of the record's on the stage. A trial that throws tells nothing: none.
 */
export function ownStyles(
  stage: HTMLElement,
  el: Element,
  now: Partial<Record<OwnTextStyle, number | string | null>>,
  variants: Variants = emptyVariants(),
): OwnTextStyle[] {
  const keys = OWN_TEXT_STYLES.filter((key) => now[key] !== null && now[key] !== undefined);
  if (keys.length === 0) return [];
  const words = wordHolders(el);
  if (words.length === 0) return [];
  const art = isArtWords(el);
  const sheet = document.createElement('style');
  const had = el.getAttribute(TRYING);
  const out: OwnTextStyle[] = [];
  try {
    stage.appendChild(sheet);
    for (const key of keys) {
      const value = now[key];
      if (value === null || value === undefined) continue;
      const lineBefore = shownOf(getComputedStyle(el), key, art);
      const before = words.map((word) => shownOf(getComputedStyle(word), key, art));
      sheet.textContent = trialRules(key, trialValue(key, value), art);
      el.setAttribute(TRYING, key);
      const lineDuring = shownOf(getComputedStyle(el), key, art);
      const during = words.map((word) => shownOf(getComputedStyle(word), key, art));
      el.removeAttribute(TRYING);
      const trials = before.map((was, i) => ({ before: was, during: during[i] ?? was }));
      if (ownByTrial({ before: lineBefore, during: lineDuring }, trials)) out.push(key);
      else
        words.forEach((word, index) => {
          const trial = trials[index];
          if (word === el || !trial || (trial.before === lineBefore && trial.before !== trial.during) || excluded(el, word, key)) return;
          recordVariant(variants, key, trial);
        });
    }
  } catch {
    Object.assign(variants, emptyVariants());
    return [];
  } finally {
    sheet.remove();
    if (had === null) el.removeAttribute(TRYING);
    else el.setAttribute(TRYING, had);
  }
  return out;
}

export type Variants = NonNullable<AskedLook['variants']>;
export const emptyVariants = (): Variants => ({ ink: [], weight: [], italic: [], px: [], relative: [] });

export const INK_BOUNDARY = 'data-film-color-boundary';
const boundaries: Partial<Record<OwnTextStyle, string>> = {
  face: 'code,kbd,samp',
  px: 'sup,sub',
  ink: `a,mark,[${INK_BOUNDARY}]`,
};
const inherited: Record<OwnTextStyle, string> = {
  face: 'font-family',
  italic: 'font-style',
  tracking: 'letter-spacing',
  ink: 'color',
  px: 'font-size',
  weight: 'font-weight',
};

export function hasInkBoundary(node: Element): boolean {
  const css = getComputedStyle(node);
  return css.backgroundClip === 'text' || css.getPropertyValue('-webkit-background-clip') === 'text' || paints(css, node);
}

function excluded(root: Element, word: Element, property: OwnTextStyle): boolean {
  const selector = boundaries[property];
  for (let node: Element | null = word; node && node !== root; node = node.parentElement) {
    if (node.localName === 'svg' || (selector && node.matches(selector)) || (property === 'ink' && hasInkBoundary(node))) return true;
  }
  return false;
}

function remember<T>(list: T[], value: T): void {
  if (!list.includes(value) && list.length < 4) list.push(value);
}

export function recordVariant(values: Variants, key: OwnTextStyle, trial: WordTrial): void {
  if (key === 'ink') {
    const ink = hex(trial.before);
    if (ink) remember(values.ink, ink);
  } else if (key === 'tracking' || key === 'face' || trial.before !== trial.during) {
    if (!values.relative.includes(key)) values.relative.push(key);
  } else {
    const amount = key === 'italic' ? Number(trial.before !== 'normal') : parseFloat(trial.before);
    if (Number.isFinite(amount)) remember(values[key], amount);
  }
}

export function variantKeys(values: Variants): OwnTextStyle[] {
  return OWN_TEXT_STYLES.filter((key) => values.relative.includes(key) || (key !== 'face' && key !== 'tracking' && values[key].length > 0));
}

/** Compare descendants at each sample. Leave words with animation under the control of the scene. */
export function sampleWords(line: Element, keys: readonly OwnTextStyle[]): Map<OwnTextStyle, string> {
  const result = new Map<OwnTextStyle, string>();
  if (!keys.length) return result;
  const styles = wordHolders(line).map((word) => getComputedStyle(word));
  const art = isArtWords(line);
  for (const key of keys) result.set(key, styles.map((cs) => shownOf(cs, key, art)).join('\n'));
  return result;
}

export function omitVariant(values: Variants, key: OwnTextStyle): void {
  values.relative = values.relative.filter((k) => k !== key);
  if (key !== 'face' && key !== 'tracking') values[key].length = 0;
}

export function inlineStyleRule(line: string, key: OwnTextStyle): string {
  const skip = ['svg', ...(boundaries[key]?.split(',') ?? [])].flatMap((selector) => [selector, `${line} ${selector} *`]);
  return `${line} :not(${skip.join(',')}){${inherited[key]}:inherit!important}`;
}
