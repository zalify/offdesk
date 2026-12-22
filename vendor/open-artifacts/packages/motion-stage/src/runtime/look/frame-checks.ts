/**
 * The checks a look runs on each frame it pulls: display lines over each other, words touching a box's edge, words
 * stacked a word a row, pictures that didn't load and cards left empty. Each fault is said once a load, as an error
 * line the stills report prints.
 */

import { type Box, colorAlpha, emptyStretch, grazedEdge, insideFrame, lettersOf, overlapOfSmaller } from './boxes.ts';
import { clip, stackedRows, type WordRow } from './rows.ts';

/** Where the frame is: the film's own second and the scene on show ('' outside a film made of scenes). */
export interface LookPlace {
  t: number;
  scene: string;
}

export interface LookOptions {
  /** The asset name a picture's URL was made from, or ''. */
  assetName(url: string): string;
  /** The film drew on the effects canvas for this frame. */
  fxDrawn: boolean;
  /** Film seconds the look has still to draw, in any order. */
  toDraw: readonly number[];
}

const MOST = { overlaps: 4, edges: 3, stacks: 2, holes: 6 } as const;
type Kind = keyof typeof MOST;

/** What one load has said, so that each fault is said once and each kind only a few times. */
export class LookMemo {
  private readonly keys = new Set<string>();
  private readonly counts = new Map<Kind, number>();
  private readonly numbers = new WeakMap<Element, number>();
  private next = 1;
  readonly cards = new WeakMap<Element, { empty: number[]; filled: number[] }>();

  numberOf(element: Element): number {
    let known = this.numbers.get(element);
    if (known === undefined) this.numbers.set(element, (known = this.next++));
    return known;
  }

  full(kind: Kind): boolean {
    return (this.counts.get(kind) ?? 0) >= MOST[kind];
  }

  /** Takes the fault if none of its keys was said and its kind has room left. */
  take(kind: Kind, keys: readonly string[]): boolean {
    if (this.full(kind) || keys.some((key) => this.keys.has(key))) return false;
    for (const key of keys) this.keys.add(key);
    this.counts.set(kind, (this.counts.get(kind) ?? 0) + 1);
    return true;
  }

  cardHistory(element: Element): { empty: number[]; filled: number[] } {
    let history = this.cards.get(element);
    if (!history) this.cards.set(element, (history = { empty: [], filled: [] }));
    return history;
  }
}

const style = (element: Element): CSSStyleDeclaration => getComputedStyle(element);
const boxOf = (rect: DOMRect): Box => ({ x: rect.left, y: rect.top, w: rect.width, h: rect.height });
const where = (place: LookPlace): string => place.t.toFixed(2) + ' s' + (place.scene ? ', scene ' + place.scene : '');

/** How strongly an element shows: the opacities from it up to the stage multiplied, 0 where any is hidden. */
function visibility(stage: Element): (element: Element) => number {
  const known = new Map<Element, number>();
  return (element) => {
    const kept = known.get(element);
    if (kept !== undefined) return kept;
    let product = 1;
    for (let at: Element | null = element; at && at !== stage && product > 0; at = at.parentElement) {
      const css = style(at);
      product = css.visibility === 'hidden' || css.display === 'none' ? 0 : product * parseFloat(css.opacity);
    }
    known.set(element, product);
    return product;
  };
}

function textNodes(stage: Element, most: number): Text[] {
  const found: Text[] = [];
  const walker = document.createTreeWalker(stage, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node && found.length < most; node = walker.nextNode()) {
    if (node instanceof Text && /\S/.test(node.data) && node.parentElement) found.push(node);
  }
  return found;
}

const tidy = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** The element a line of words belongs to: up from its text through inline elements laid in flow. */
function lineOwner(element: Element, stage: Element): Element {
  let at = element;
  while (at.parentElement && at.parentElement !== stage) {
    const css = style(at);
    if (!css.display.startsWith('inline') || css.position === 'absolute' || css.position === 'fixed') break;
    at = at.parentElement;
  }
  return at;
}

/** The scale from the stage's own pixels to the screen's. */
function zoomOf(stage: HTMLElement, frame: DOMRect): number {
  return stage.offsetWidth > 0 ? frame.width / stage.offsetWidth : 1;
}

// ── Display lines over display lines or small pictures ──

interface Piece {
  element: Element;
  text: string;
  picture: boolean;
  box: Box;
}

function displayPieces(stage: HTMLElement, frame: DOMRect, shows: (element: Element) => number): Piece[] {
  const pieces: Piece[] = [];
  const least = 0.06 * (stage.offsetHeight || frame.height);
  const range = document.createRange();
  for (const node of textNodes(stage, 600)) {
    const owner = node.parentElement;
    if (!owner || owner.closest('svg')) continue;
    const css = style(owner);
    const painted = /text/.test(css.backgroundClip) || parseFloat(css.webkitTextStrokeWidth) > 0;
    if (parseFloat(css.fontSize) < least || shows(owner) < 0.25 || (colorAlpha(css.color) < 0.25 && !painted)) continue;
    range.selectNodeContents(node);
    for (const rect of Array.from(range.getClientRects())) {
      const box = insideFrame(lettersOf(boxOf(rect)), boxOf(frame));
      if (box) pieces.push({ element: owner, text: tidy(node.data), picture: false, box });
    }
  }
  const area = frame.width * frame.height;
  const pictures = Array.from(stage.querySelectorAll('img, svg')).filter((el) => !(el.tagName.toLowerCase() === 'svg' && el.parentElement?.closest('svg')));
  for (const picture of pictures.slice(0, 300)) {
    const rect = picture.getBoundingClientRect();
    const share = (rect.width * rect.height) / area;
    const box = insideFrame(boxOf(rect), boxOf(frame));
    if (box && share >= 0.002 && share <= 0.12 && shows(picture) >= 0.25) pieces.push({ element: picture, text: '', picture: true, box });
  }
  return pieces;
}

/** A small picture beside its own name (one parent, or one inside the other) is a logo, not a fault. */
function besideItsName(words: Element, picture: Element): boolean {
  return words.parentElement === picture.parentElement || words.contains(picture) || picture.contains(words);
}

function overlapsOf(pieces: readonly Piece[]): [Piece, Piece][] {
  const pairs: [Piece, Piece][] = [];
  pieces.forEach((a, i) => {
    if (a.picture) return;
    pieces.forEach((b, j) => {
      if (i === j || a.element === b.element) return;
      if (!b.picture && (j < i || a.text === b.text)) return;
      if (b.picture && besideItsName(a.element, b.element)) return;
      if (overlapOfSmaller(a.box, b.box) >= 0.2) pairs.push([a, b]);
    });
  });
  return pairs;
}

function sayOverlaps(stage: HTMLElement, frame: DOMRect, place: LookPlace, memo: LookMemo, shows: (element: Element) => number): string[] {
  if (memo.full('overlaps')) return [];
  const named = (piece: Piece): string => {
    if (piece.picture) return 'a small picture';
    const byHand = piece.element.closest('[data-film-title]') ? ' (a title put on by hand)' : '';
    return '"' + clip(piece.text, 40) + '"' + byHand;
  };
  const lines: string[] = [];
  for (const [a, b] of overlapsOf(displayPieces(stage, frame, shows))) {
    const ids = [memo.numberOf(a.element), memo.numberOf(b.element)].sort((x, y) => x - y);
    const texts = [a.picture ? '' : a.text, b.picture ? '' : b.text].sort();
    if (!memo.take('overlaps', ['pair:' + ids.join('|'), 'texts:' + place.scene + ':' + texts.join('|')])) continue;
    lines.push(
      'text over text at ' + where(place) + ': ' + named(a) + ' overlaps ' + named(b) + '. Let one leave first or move it; no fault if something solid covers one of them.',
    );
  }
  return lines;
}

// ── Words that graze a box, and words stacked a word a row ──

const SET_APART = '[data-film-title], [data-film-held], [data-screen], [data-film-placed], .film-caption';
/** Class words that say an element is a device or window of theirs. */
const SCREEN_WORDS = new Set(['phone', 'device', 'tablet', 'window', 'browser', 'screen', 'laptop', 'monitor']);
/** Class words that say a box is a ground, not a card. */
const GROUND_WORDS = new Set(['ground', 'backdrop', 'flood', 'bg']);

const classOf = (element: Element): string => (typeof element.className === 'string' ? element.className : '');
/** Whether one of the element's class names, split at spaces, dashes and underscores, is among `words`. */
const classSays = (element: Element, words: ReadonlySet<string>): boolean =>
  classOf(element)
    .toLowerCase()
    .split(/[\s_-]+/)
    .some((word) => words.has(word));

/** Words and boxes the edge checks weigh: solid, shown in full, not blended, not inside their screen, not clipped. */
function plainOn(stage: Element, shows: (element: Element) => number): (element: Element, rect: DOMRect) => boolean {
  return (element, rect) => {
    if (shows(element) < 0.9 || element.closest('svg') || element.closest(SET_APART)) return false;
    for (let at: Element | null = element; at && at !== stage; at = at.parentElement) {
      const css = style(at);
      if (css.filter !== 'none' || css.mixBlendMode !== 'normal' || classSays(at, SCREEN_WORDS)) return false;
      if (css.clipPath !== 'none') return false;
      if (at !== element && (css.overflowX !== 'visible' || css.overflowY !== 'visible')) {
        const keep = at.getBoundingClientRect();
        if (keep.left > rect.left + 1 || keep.top > rect.top + 1 || keep.right < rect.right - 1 || keep.bottom < rect.bottom - 1) return false;
      }
    }
    return true;
  };
}

interface InkLine {
  element: Element;
  owner: Element;
  text: string;
  row: string;
  size: number;
  baseline: number;
  box: Box;
}

/** The text of each laid-out row of a wrapped text node, in the order its client rects come. */
function rowTexts(node: Text): string[] {
  const rows: string[] = [];
  const range = document.createRange();
  let rowTop: number | null = null;
  let from = 0;
  const end = Math.min(node.data.length, 400);
  for (let i = 0; i < end; i++) {
    range.setStart(node, i);
    range.setEnd(node, i + 1);
    const rect = range.getBoundingClientRect();
    if (!rect.height) continue;
    if (rowTop !== null && rect.top > rowTop + rect.height / 2) {
      rows.push(node.data.slice(from, i));
      from = i;
      rowTop = rect.top;
    } else if (rowTop === null) rowTop = rect.top;
  }
  rows.push(node.data.slice(from));
  return rows;
}

let measurer: CanvasRenderingContext2D | null = null;

/** Each row of the film's words trimmed to its ink: the font's own measures place the letters in the row's box. */
function inkLines(stage: HTMLElement, plain: (element: Element, rect: DOMRect) => boolean, zoom: number): InkLine[] {
  measurer ??= document.createElement('canvas').getContext('2d');
  if (!measurer) return [];
  const lines: InkLine[] = [];
  const range = document.createRange();
  for (const node of textNodes(stage, 300)) {
    const element = node.parentElement;
    const text = tidy(node.data);
    if (!element || !/[\p{L}\p{N}]/u.test(text)) continue;
    range.selectNodeContents(node);
    const css = style(element);
    const rects = Array.from(range.getClientRects());
    if (!rects.length || colorAlpha(css.color) < 0.5 || css.writingMode !== 'horizontal-tb' || !plain(element, range.getBoundingClientRect())) continue;
    // A font the canvas can't read leaves its last one set: such words are left out rather than measured wrongly.
    measurer.font = '1px a';
    measurer.font = [css.fontStyle, css.fontVariantCaps === 'small-caps' ? 'small-caps' : '', css.fontWeight, css.fontSize, css.fontFamily].filter(Boolean).join(' ');
    if (measurer.font.startsWith('1px ')) continue;
    let rows = rects.length > 1 ? rowTexts(node) : [node.data];
    if (rows.length !== rects.length) rows = [];
    const cased = (value: string): string =>
      css.textTransform === 'uppercase' ? value.toUpperCase() : css.textTransform === 'lowercase' ? value.toLowerCase() : value;
    const owner = lineOwner(element, stage);
    rects.forEach((rect, i) => {
      const row = rows[i] ?? node.data;
      const metrics = measurer?.measureText(cased(row));
      if (!metrics) return;
      const fontHeight = metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent;
      if (!(fontHeight > 0) || rect.width <= 4 * zoom) return;
      const scale = rect.height / fontHeight;
      const baseline = rect.top + metrics.fontBoundingBoxAscent * scale;
      const top = baseline - metrics.actualBoundingBoxAscent * scale;
      const bottom = baseline + metrics.actualBoundingBoxDescent * scale;
      lines.push({
        element,
        owner,
        text,
        row: rows.length ? tidy(row) : text,
        size: parseFloat(css.fontSize) * scale,
        baseline,
        box: { x: rect.left, y: top, w: rect.width, h: bottom - top },
      });
    });
  }
  return lines;
}

/** A box's color matches the nearest solid box round it, so no edge shows. */
function sameAsGround(element: Element, stage: Element): boolean {
  const own = style(element).backgroundColor;
  for (let at = element.parentElement; at && at !== stage; at = at.parentElement) {
    const ground = style(at).backgroundColor;
    if (colorAlpha(ground) >= 0.9) return ground === own;
  }
  return false;
}

/** Boxes words could touch: at least 40 by 24 of the stage's pixels, and under 70% of the frame. */
function edgeBoxes(stage: HTMLElement, frame: DOMRect, plain: (element: Element, rect: DOMRect) => boolean, zoom: number): { element: Element; box: Box }[] {
  const boxes: { element: Element; box: Box }[] = [];
  const largest = 0.7 * frame.width * frame.height;
  const sized = (rect: DOMRect): boolean => rect.width >= 40 * zoom && rect.height >= 24 * zoom && rect.width * rect.height <= largest;
  for (const element of Array.from(stage.querySelectorAll('div, section, figure, article, li, span, p, img')).slice(0, 800)) {
    const rect = element.getBoundingClientRect();
    if (!sized(rect)) continue;
    const solid = element instanceof HTMLImageElement ? element.naturalWidth > 0 : colorAlpha(style(element).backgroundColor) >= 0.9 && !sameAsGround(element, stage);
    if (solid && plain(element, rect)) boxes.push({ element, box: boxOf(rect) });
  }
  return boxes;
}

/** Two elements laid out together in flow, under one parent inside the stage: their nearness is the layout's. */
function laidTogether(a: Element, b: Element, stage: Element): boolean {
  if (a.contains(b) || b.contains(a)) return true;
  let common = a.parentElement;
  while (common && common !== stage && !common.contains(b)) common = common.parentElement;
  if (!common || common === stage) return false;
  const inFlow = (from: Element): boolean => {
    for (let at: Element | null = from; at && at !== common; at = at.parentElement) {
      const position = style(at).position;
      if (position === 'absolute' || position === 'fixed') return false;
    }
    return true;
  };
  return inFlow(a) && inFlow(b);
}

/** Elements that paint over what lies under them, whatever their style. */
const PAINTED_TAGS = new Set(['img', 'video', 'canvas', 'svg']);

const PROBE = 'data-look-probe';
let probeStyle: HTMLStyleElement | null = null;

/** Lets hit tests reach the film's elements, which the stage may leave to pointer events of their own. */
function probing<T>(stage: HTMLElement, read: () => T): T {
  if (!probeStyle) {
    probeStyle = document.createElement('style');
    probeStyle.textContent = '[' + PROBE + '],[' + PROBE + '] *{pointer-events:auto!important}';
  }
  if (!probeStyle.isConnected) document.head.append(probeStyle);
  stage.setAttribute(PROBE, '');
  try {
    return read();
  } finally {
    stage.removeAttribute(PROBE);
  }
}

/** The element shows at the point: nothing solid lies over it there, but what it holds and `beside`. */
function showsAt(element: Element, x: number, y: number, beside: Element, frame: DOMRect): boolean {
  const whole = 0.9 * frame.width * frame.height;
  for (const hit of document.elementsFromPoint(x, y)) {
    if (hit === element || element.contains(hit)) return true;
    const rect = hit.getBoundingClientRect();
    const css = style(hit);
    if (rect.width * rect.height >= whole || !(parseFloat(css.opacity) >= 0.5)) continue;
    if (hit.contains(element) || hit === beside || beside.contains(hit) || hit.id === 'fx') continue;
    const solid = PAINTED_TAGS.has(hit.tagName.toLowerCase()) || colorAlpha(css.backgroundColor) >= 0.9 || css.backgroundImage !== 'none';
    if (solid) return false;
  }
  return false;
}

interface EdgeSeen {
  lines: InkLine[];
  boxes: { element: Element; box: Box }[];
}

function readEdges(stage: HTMLElement, frame: DOMRect, shows: (element: Element) => number): EdgeSeen {
  const zoom = zoomOf(stage, frame);
  const plain = plainOn(stage, shows);
  return { lines: inkLines(stage, plain, zoom), boxes: edgeBoxes(stage, frame, plain, zoom) };
}

function sayEdges(stage: HTMLElement, frame: DOMRect, place: LookPlace, memo: LookMemo, seen: EdgeSeen): string[] {
  if (memo.full('edges')) return [];
  const inset = Math.max(1, 6 * zoomOf(stage, frame));
  const touching: { line: InkLine; box: { element: Element; box: Box }; side: 'top' | 'bottom'; x: number; y: number }[] = [];
  for (const line of seen.lines) {
    for (const box of seen.boxes) {
      const side = grazedEdge(line.box, box.box, line.size);
      if (!side || laidTogether(line.element, box.element, stage)) continue;
      const x = (Math.max(line.box.x, box.box.x) + Math.min(line.box.x + line.box.w, box.box.x + box.box.w)) / 2;
      const y = side === 'top' ? box.box.y + inset : box.box.y + box.box.h - inset;
      touching.push({ line, box, side, x, y });
    }
  }
  if (!touching.length) return [];
  const shown = probing(stage, () =>
    touching.filter(
      (t) => showsAt(t.line.element, t.x, t.line.box.y + t.line.box.h / 2, t.box.element, frame) && showsAt(t.box.element, t.x, t.y, t.line.element, frame),
    ),
  );
  const lines: string[] = [];
  for (const t of shown) {
    const keys = ['owner:' + place.scene + ':' + memo.numberOf(t.line.owner), 'words:' + place.scene + ':' + t.line.text];
    if (!memo.take('edges', keys)) continue;
    lines.push(
      'words touch an edge at ' + where(place) + ': "' + clip(t.line.text, 40) + '" touches the ' + t.side + ' of a box. Move one of them clear, unless it is only passing or it is their own screen.',
    );
  }
  return lines;
}

function sayStacks(stage: HTMLElement, frame: DOMRect, place: LookPlace, memo: LookMemo, seen: EdgeSeen): string[] {
  if (memo.full('stacks')) return [];
  const rows: WordRow[] = seen.lines.map((line) => ({
    owner: memo.numberOf(line.owner),
    text: line.row,
    size: line.size,
    baseline: line.baseline,
    top: line.box.y,
    bottom: line.box.y + line.box.h,
    left: line.box.x,
    right: line.box.x + line.box.w,
  }));
  const zoom = zoomOf(stage, frame);
  const least = 0.06 * (stage.offsetHeight || frame.height / zoom) * zoom;
  const lines: string[] = [];
  for (const stack of stackedRows(rows, least)) {
    if (!memo.take('stacks', ['stack:' + place.scene + ':' + stack.text])) continue;
    lines.push(
      'words stacked at ' + where(place) + ': "' + clip(stack.text, 40) + '" is set in ' + String(stack.rows) +
        ' rows, about one word a row. Set it on one or two lines: widen its box or make its type smaller.',
    );
  }
  return lines;
}

// ── Pictures that didn't load, and cards left empty ──

const DRAWN = 'img, svg, canvas, video, iframe, input, textarea, select, button';

interface Mark {
  element: Element;
  box: Box;
  picture: boolean;
}

/** The z-index of the nearest element from this one up, inside the stage, that sets one. */
function layerOf(element: Element, stage: Element): number {
  for (let at: Element | null = element; at && at !== stage; at = at.parentElement) {
    const z = style(at).zIndex;
    if (z && z !== 'auto') return parseFloat(z) || 0;
  }
  return 0;
}

/** A mark outside the card lies behind it: by z-index where they differ, else by coming first in the page. */
function behindCard(mark: Element, card: Element, cardLayer: number, stage: Element): boolean {
  const layer = layerOf(mark, stage);
  if (layer !== cardLayer) return layer < cardLayer;
  return !(card.compareDocumentPosition(mark) & Node.DOCUMENT_POSITION_FOLLOWING);
}

function pictureName(image: HTMLImageElement, source: string, options: LookOptions): string {
  const asset = source ? options.assetName(source) : '';
  const alt = image.getAttribute('alt');
  if (asset) return '"' + clip(asset, 60) + '"';
  if (alt) return '"' + clip(alt, 60) + '"';
  if (!source) return 'an <img> with no src';
  if (/^(data|blob):/.test(source)) return 'an <img> with no alt';
  return '"' + clip(source.split(/[/?#]/).filter(Boolean).pop() ?? source, 60) + '"';
}

function sayHoles(stage: HTMLElement, frame: DOMRect, place: LookPlace, memo: LookMemo, options: LookOptions, shows: (element: Element) => number): string[] {
  if (memo.full('holes')) return [];
  const frameBox = boxOf(frame);
  const area = frame.width * frame.height;
  const lines: string[] = [];
  const marks: Mark[] = [];
  for (const node of textNodes(stage, 1500)) {
    const owner = node.parentElement;
    if (!owner || shows(owner) < 0.25) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const box = insideFrame(boxOf(range.getBoundingClientRect()), frameBox);
    if (box) marks.push({ element: owner, box, picture: false });
  }
  const broken: { image: HTMLImageElement; source: string }[] = [];
  for (const drawn of Array.from(stage.querySelectorAll(DRAWN)).slice(0, 400)) {
    if (drawn.tagName.toLowerCase() === 'svg' && drawn.parentElement?.closest('svg')) continue;
    if (drawn instanceof HTMLCanvasElement && drawn.id === 'fx' && !options.fxDrawn) continue;
    if (drawn instanceof HTMLImageElement) {
      const source = drawn.currentSrc || drawn.getAttribute('src') || '';
      const failed = !source || (drawn.complete && drawn.naturalWidth === 0);
      const box = insideFrame(boxOf(drawn.getBoundingClientRect()), frameBox);
      if (failed && box && shows(drawn) >= 0.25) broken.push({ image: drawn, source });
      if (!(drawn.complete && drawn.naturalWidth > 0)) continue;
    }
    if (shows(drawn) < 0.25) continue;
    const box = insideFrame(boxOf(drawn.getBoundingClientRect()), frameBox);
    if (box) marks.push({ element: drawn, box, picture: true });
  }
  for (const { image, source } of broken) {
    if (!memo.take('holes', ['picture:' + (source.slice(0, 200) || pictureName(image, source, options)) + '@' + place.scene])) continue;
    lines.push("a picture didn't load at " + where(place) + ': ' + pictureName(image, source, options) + '. Check that its name matches an assets document exactly; if it does, leave it in.');
  }
  const zoom = zoomOf(stage, frame);
  for (const card of Array.from(stage.querySelectorAll('div, section, figure, article, li, span, p')).slice(0, 800)) {
    if (card.closest('svg')) continue;
    const css = style(card);
    if (colorAlpha(css.backgroundColor) < 0.9 || (css.backgroundImage && css.backgroundImage !== 'none')) continue;
    const rect = card.getBoundingClientRect();
    const box = insideFrame(boxOf(rect), frameBox);
    const share = box ? (box.w * box.h) / area : 0;
    // A card the camera took past the size it is weighed at counts as filled there.
    if (share < 0.125 || share > 0.75) {
      if (memo.cards.has(card)) memo.cardHistory(card).filled.push(place.t);
      continue;
    }
    if (!box) continue;
    const empty = emptyCard(card, box, css, marks, broken, stage, shows) && shows(card) >= 0.5;
    const history = memo.cardHistory(card);
    (empty ? history.empty : history.filled).push(place.t);
    if (!empty) continue;
    const stretch = emptyStretch(history.empty, history.filled, place.t, options.toDraw);
    if (!stretch) continue;
    const width = Math.round(rect.width / zoom);
    const height = Math.round(rect.height / zoom);
    if (!memo.take('holes', ['card:' + place.scene + ':' + String(Math.round(width / 50)) + 'x' + String(Math.round(height / 50))])) continue;
    const other = place.t - stretch[0] > stretch[1] - place.t ? stretch[0] : stretch[1];
    const named = classOf(card).trim().split(/\s+/)[0] ?? '';
    lines.push(
      'an empty card at ' + where(place) + ': a ' + String(width) + ' by ' + String(height) + ' px box of one color' + (named ? ' (class ' + clip(named, 40) + ')' : '') +
        ' was empty here and at ' + other.toFixed(2) + ' s. Fill it or take it out, unless it is about to fill.',
    );
  }
  return lines;
}

/** A solid card in which nothing shows: no words or drawing of its own or in front of it, nor parts of other colors. */
function emptyCard(card: Element, box: Box, css: CSSStyleDeclaration, marks: readonly Mark[], broken: readonly { image: HTMLImageElement }[], stage: Element, shows: (element: Element) => number): boolean {
  if (classSays(card, GROUND_WORDS) || card.getElementsByTagName('*').length === 0) return false;
  if (broken.some(({ image }) => card.contains(image))) return false;
  const side = Math.min((card as HTMLElement).offsetWidth || box.w, (card as HTMLElement).offsetHeight || box.h) || 1;
  const radius = css.borderTopLeftRadius.endsWith('%') ? (parseFloat(css.borderTopLeftRadius) / 100) * side : parseFloat(css.borderTopLeftRadius) || 0;
  if (radius >= 0.3 * side || css.clipPath !== 'none') return false;
  const cardLayer = layerOf(card, stage);
  for (const mark of marks) {
    const inside = mark.element !== card && card.contains(mark.element);
    if (mark.element === card ? mark.picture : !inside && (mark.element.contains(card) || behindCard(mark.element, card, cardLayer, stage))) continue;
    const larger = mark.box.w * mark.box.h > box.w * box.h;
    const middleX = mark.box.x + mark.box.w / 2;
    const middleY = mark.box.y + mark.box.h / 2;
    const meets = larger
      ? mark.box.x < box.x + box.w && mark.box.x + mark.box.w > box.x && mark.box.y < box.y + box.h && mark.box.y + mark.box.h > box.y
      : middleX >= box.x && middleX <= box.x + box.w && middleY >= box.y && middleY <= box.y + box.h;
    if (meets) return false;
  }
  let parts = 0;
  for (const part of Array.from(card.getElementsByTagName('*')).slice(0, 400)) {
    const partBox = insideFrame(boxOf(part.getBoundingClientRect()), box);
    if (!partBox || shows(part) < 0.25 || part.closest('svg')) continue;
    const partCss = style(part);
    const painted =
      (partCss.backgroundImage && partCss.backgroundImage !== 'none') ||
      (colorAlpha(partCss.backgroundColor) >= 0.5 && partCss.backgroundColor !== css.backgroundColor) ||
      (parseFloat(partCss.borderTopWidth) >= 2 && partCss.borderTopStyle !== 'none');
    if (painted) parts += partBox.w * partBox.h;
    if (parts >= 0.03 * box.w * box.h) return false;
  }
  return true;
}

/** The lines this frame adds, in the order a look reads them; nothing where the stage has no size yet. */
export function lookAtFrame(stage: HTMLElement, place: LookPlace, memo: LookMemo, options: LookOptions): string[] {
  const frame = stage.getBoundingClientRect();
  if (!(frame.width > 0 && frame.height > 0)) return [];
  const shows = visibility(stage);
  const lines: string[] = [];
  const guard = (check: () => string[]): void => {
    try {
      lines.push(...check());
    } catch {
      // A check that fails says nothing; the frame stands.
    }
  };
  guard(() => sayOverlaps(stage, frame, place, memo, shows));
  let seen: EdgeSeen | null = null;
  const edges = (): EdgeSeen => (seen ??= readEdges(stage, frame, shows));
  guard(() => sayEdges(stage, frame, place, memo, edges()));
  guard(() => sayStacks(stage, frame, place, memo, edges()));
  guard(() => sayHoles(stage, frame, place, memo, options, shows));
  return lines;
}
