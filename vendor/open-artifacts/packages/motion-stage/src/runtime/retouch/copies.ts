import type { StageCopiedText } from '../../protocol.ts';
import { wordsIn } from '../layers/words-in.ts';
import { COPY_ATTRIBUTE, isArtWords, isPart, isWords, kidsOf, UNIT } from '../layers/parts.ts';
import { LAID, LAPSED, MARK } from './state.ts';

/*
 * A duplicate made by hand: after each frame the thing is drawn once more, as it stands then, with the duplicate's
 * own looks and the words typed into it. It goes before the next frame, so the film's code never meets it.
 */

const LIVE = 'canvas,video,audio,iframe,object,embed,[data-film-things],.film-cursor';
const MOST_NODES = 1500;
const SVG = 'http://www.w3.org/2000/svg';

let drawn: Element[] = [];
/** The duplicate drawn last for each duplicate's id, and the thing it was drawn from. */
const byId = new Map<string, { copy: HTMLElement | SVGElement; of: Element }>();
/** Each duplicate on the stage, by what it duplicates. */
const originals = new WeakMap<Element, Element>();
/** Each duplicate on the stage's entry id. */
const ids = new WeakMap<Element, string>();

/** What a duplicate on the stage was drawn from; any other element is its own. */
export const originalOf = (el: Element): Element => originals.get(el) ?? el;
/** By duplicate: each line's words at their fullest yet, so a line the film types on shows as much of the new words. */
const fullest = new Map<string, Map<string, string>>();

/** Whether the thing can be drawn twice: nothing live or of its own making in it, and not too big. */
export function copiable(el: Element): boolean {
  const all = el.getElementsByTagName('*');
  if (all.length > MOST_NODES || el.matches(LIVE) || el.querySelector(LIVE)) return false;
  const display = getComputedStyle(el).display;
  if (!isPart(el) && (display.startsWith('table-') || display.startsWith('contents'))) return false;
  return ![el, ...Array.from(all)].some((node) => node.localName.includes('-') || node.shadowRoot !== null);
}

/** The thing's lines of words by key: "0" the thing itself, "0.2" its third part, and so on down. */
export function linesOf(el: Element, key = '0', out: Array<{ key: string; el: Element }> = []): Array<{ key: string; el: Element }> {
  const art = el.namespaceURI === SVG;
  if (art ? isArtWords(el) : isWords(el)) out.push({ key, el });
  else if (art ? /^(svg|g)$/i.test(el.tagName) : !UNIT.test(el.tagName)) kidsOf(el).forEach((kid, n) => linesOf(kid, `${key}.${n}`, out));
  return out;
}

function textsIn(el: Element): Text[] {
  const out: Text[] = [];
  const walk = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) if (node instanceof Text && /\S/.test(node.data) && !node.parentElement?.closest('style,script')) out.push(node);
  return out;
}

const squashed = (text: string): string => text.replace(/\s+/g, '');

/** Puts `words` in the line, spread over its text nodes; a line the film shows only part of shows as much of them. */
function reword(line: Element, words: string, full: string): void {
  const nodes = textsIn(line);
  if (nodes.length === 0) return;
  const now = squashed(nodes.map((node) => node.data).join(''));
  const letters = Array.from(words);
  const shown = full.length > 0 && now.length < full.length && full.startsWith(now) ? letters.slice(0, Math.round((letters.length * now.length) / full.length)).join('') : words;
  nodes[0]!.data = shown;
  for (const node of nodes.slice(1)) node.data = '';
}

/** Where the duplicate goes: last among what holds the thing, standing where the thing stands. */
function stand(copy: HTMLElement | SVGElement, of: Element): void {
  const holder = of.parentNode;
  if (!holder) return;
  const last = (): void => {
    const kids = kidsOf(holder, true);
    (kids[kids.length - 1] ?? of).after(copy);
  };
  const part: boolean = isPart(of);
  if (part || !(of instanceof HTMLElement) || !(copy instanceof HTMLElement)) return last();
  const cs = getComputedStyle(of);
  const flows = cs.position !== 'absolute' && cs.position !== 'fixed';
  const left = flows ? of.offsetLeft : parseFloat(cs.left) || 0;
  const top = flows ? of.offsetTop : parseFloat(cs.top) || 0;
  const box = [
    `position:${flows ? 'absolute' : cs.position}!important`,
    'right:auto!important',
    'bottom:auto!important',
    // A width rounded down would wrap the last word.
    `width:${parseFloat(cs.width) + 0.02}px!important`,
    `height:${cs.height}!important`,
    'min-width:0!important',
    'min-height:0!important',
    'max-width:none!important',
    'max-height:none!important',
    flows ? 'margin:0!important' : `margin:${cs.margin}!important`,
    `left:${left}px!important`,
    `top:${top}px!important`,
  ].join(';');
  copy.setAttribute('style', `${of.getAttribute('style') ?? ''};${box}`);
  last();
}

/** Draws a duplicate of `of`, marked as entry `index` with what of it is laid, holding `says` by line. null: it cannot be copied. */
export function drawCopy(of: Element, id: string, index: number, laid: string, lapsed: string, says: ReadonlyMap<string, string>): Element | null {
  if (!copiable(of)) return null;
  const copy = of.cloneNode(true) as HTMLElement | SVGElement;
  copy.setAttribute(COPY_ATTRIBUTE, 'in');
  copy.setAttribute(MARK, String(index));
  copy.setAttribute(LAID, laid);
  if (lapsed) copy.setAttribute(LAPSED, lapsed);
  else copy.removeAttribute(LAPSED);
  for (const node of [copy, ...Array.from(copy.querySelectorAll('[name],[autofocus]'))]) {
    node.removeAttribute('name');
    node.removeAttribute('autofocus');
  }
  if (says.size > 0) {
    const seen = fullest.get(id) ?? new Map<string, string>();
    fullest.set(id, seen);
    const originals = new Map(linesOf(of).map((line) => [line.key, line.el]));
    for (const line of linesOf(copy)) {
      const words = says.get(line.key);
      const original = originals.get(line.key);
      if (words === undefined || original === undefined) continue;
      const now = squashed(original.textContent ?? '');
      const was = seen.get(line.key) ?? '';
      if (now.length > was.length && now.startsWith(was)) seen.set(line.key, now);
      reword(line.el, words, seen.get(line.key) ?? now);
    }
  }
  stand(copy, of);
  originals.set(copy, of);
  ids.set(copy, id);
  drawn.push(copy);
  byId.set(id, { copy, of });
  return copy;
}

/** Lines of a duplicate, with their words, read once per report. */
export type CopiedLinesMemo = Map<Element, Array<{ key: string; el: Element; text: string }>>;

/** For a text node in a duplicate on the stage: the duplicate's id and, when it is in one of its lines, that line's key and words. */
export function copiedText(node: Text, memo: CopiedLinesMemo): StageCopiedText | null {
  const copy = node.parentElement?.closest(`[${COPY_ATTRIBUTE}="in"]`) ?? null;
  const id = copy === null ? undefined : ids.get(copy);
  if (copy === null || id === undefined) return null;
  let lines = memo.get(copy);
  if (lines === undefined) {
    lines = linesOf(copy).map((line) => ({ ...line, text: wordsIn(line.el).slice(0, 300) }));
    memo.set(copy, lines);
  }
  const line = lines.find((each) => each.el.contains(node));
  return line === undefined ? { id } : { id, key: line.key, text: line.text };
}

/** A duplicate's line on show, for typing into: its element, what it says, and a way to stand the duplicate again after. */
export function typedCopy(id: string, key: string): { el: Element; text: string; fit(): void } | null {
  const shown = byId.get(id);
  if (shown === undefined || !shown.copy.isConnected) return null;
  const line = linesOf(shown.copy).find((each) => each.key === key);
  if (line === undefined) return null;
  return { el: line.el, text: line.el.textContent ?? '', fit: () => stand(shown.copy, shown.of) };
}

/** Takes every duplicate off the stage. */
export function liftCopies(): void {
  for (const copy of drawn) copy.remove();
  drawn = [];
  byId.clear();
}

/** Forgets the words seen of duplicates no longer in the record. */
export function keepCopies(ids: ReadonlySet<string>): void {
  for (const id of fullest.keys()) if (!ids.has(id)) fullest.delete(id);
}
