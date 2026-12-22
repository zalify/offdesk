/** Inspect settled, unscaled slide DOM. All coordinates in this module are CSS pixels. */
import { uiText } from '../i18n/locale.ts';
import { composite, contrastRatio, nodeAt, parsePathKey, pathKey, slideSourceLines, toRgba, type NodePath, type Slide } from '@openartifactsai/slides-core';

export const LAYOUT_MESSAGES = {
  edge: uiText('Text is too close to the edge'),
  clip: uiText('Part of the text is cut off'),
  wrap: uiText('A word breaks across lines'),
  collision: uiText('Text overlaps other text'),
  spill: uiText('Text extends beyond its box'),
  contrast: uiText('Text is hard to read on this background'),
  covered: uiText('An object covers the text'),
  crossed: uiText('A line or border runs through the text'),
  held: uiText('This slide could not be checked'),
  limit: uiText('Checking this slide took too long'),
} as const;

export type LayoutCode = keyof typeof LAYOUT_MESSAGES;
export interface LayoutSite {
  path: NodePath;
  line?: number;
  row?: number;
  column?: number;
}

export interface LayoutFinding {
  code: LayoutCode;
  distance: number;
  excerpt?: string;
  site: LayoutSite;
  other?: LayoutSite;
}

type Box = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;
interface Word {
  box: Box;
  element: Element;
  owner: Element;
  text: string;
}

/** Positive means overflow. A negative value is the distance to the nearest edge. */
export function overflowOf(box: Box, frame: Box): number {
  return Math.max(frame.left - box.left, frame.top - box.top, box.right - frame.right, box.bottom - frame.bottom);
}

export function unexpectedWrap(word: string, rects: readonly Box[]): boolean {
  if (rects.length < 2 || rects.at(-1)!.top <= rects[0]!.top + 9) return false;
  if (/[@_=&|\u2026]|\.\D/.test(word)) return false;
  // These scripts commonly wrap without a space between words.
  return !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Lao}\p{Script=Thai}\p{Script=Khmer}\p{Script=Myanmar}]/u.test(word);
}

const key = '[data-open-artifacts-path]';
const cell = '[data-open-artifacts-cell]';
const face = '.open-artifacts-shape,.open-artifacts-img,.open-artifacts-svg,.open-artifacts-box';
const paint = '.open-artifacts-text,.open-artifacts-list,.open-artifacts-textbox,.open-artifacts-table';

function readSite(slide: Slide, source: string): (el: Element) => LayoutSite {
  const lines = slideSourceLines(source);
  const sites = new Map<Element, LayoutSite>();
  return (el) => {
    const owner = el.closest(cell) ?? el.closest(key) ?? el;
    const saved = sites.get(owner);
    if (saved) return saved;
    const path = parsePathKey(owner.closest(key)?.getAttribute('data-open-artifacts-path') ?? '');
    const node = nodeAt(slide, path);
    const site: LayoutSite = { path, line: lines(path, node?.origin) };
    const at = owner.getAttribute('data-open-artifacts-cell')?.split(':').map(Number);
    if (at && at.length === 2) {
      site.row = at[0]! + 1;
      site.column = at[1]! + 1;
    }
    sites.set(owner, site);
    return site;
  };
}

/** Combine repeated hits on the same pair of elements, keeping the clearest example. */
export function collectFinding(map: Map<string, LayoutFinding>, finding: LayoutFinding): void {
  const name = ({ path, row, column }: LayoutSite) => `${pathKey(path)}/${row ?? ''}/${column ?? ''}`;
  const ids = [name(finding.site), finding.other ? name(finding.other) : ''].sort();
  const id = [finding.code, ...ids].join('|');
  const old = map.get(id);
  if (!old || old.distance < finding.distance) map.set(id, finding);
}

/** Bound both text and pair work on large or malicious input. */
export function inspectLayout(root: HTMLElement, slide: Slide, source: string, budgetMs = 250): LayoutFinding[] {
  const deadline = performance.now() + budgetMs;
  const surface = root.getBoundingClientRect();
  const site = readSite(slide, source);
  const findings = new Map<string, LayoutFinding>();
  const words: Word[] = [];
  const styles = new Map<Element, CSSStyleDeclaration>();
  const bounds = new Map<Element, DOMRect>();
  const style = (el: Element): CSSStyleDeclaration => {
    if (!styles.has(el)) styles.set(el, getComputedStyle(el));
    return styles.get(el)!;
  };
  const rect = (el: Element): DOMRect => {
    if (!bounds.has(el)) bounds.set(el, el.getBoundingClientRect());
    return bounds.get(el)!;
  };
  const partial = (): LayoutFinding[] => [...findings.values(), { code: 'limit', distance: 0, site: { path: [] } }];
  const note = (word: Word, code: LayoutCode, distance: number, other?: Element): void => {
    collectFinding(findings, {
      code, distance: Math.max(0, Math.round(distance)), excerpt: Array.from(word.text).slice(0, 54).join(''),
      site: site(word.element), ...(other ? { other: site(other) } : {}),
    });
  };
  const shapes = Array.from(root.querySelectorAll(face)).filter((el) => {
    if (!el.getClientRects().length || Number(style(el).opacity) < 0.1) return false;
    return !el.matches('.open-artifacts-box') || style(el).backgroundColor !== 'rgba(0, 0, 0, 0)' || parseFloat(style(el).borderTopWidth) > 0;
  });
  const lines = Array.from(root.querySelectorAll<SVGGeometryElement>('.open-artifacts-connector > path:first-child,.open-artifacts-shape > line')).flatMap((line) => {
    const matrix = line.getScreenCTM();
    if (!matrix) return [];
    const len = line.getTotalLength();
    const samples: DOMPoint[] = [];
    const count = Math.min(2500, Math.ceil(len / 3));
    for (let n = 0; n < count; n++) {
      if (performance.now() > deadline) break;
      samples.push(line.getPointAtLength(n * len / count).matrixTransform(matrix));
    }
    return [{ line, samples }];
  });
  const overlaps = (a: Box, b: Box, gap = 0): boolean =>
    Math.min(a.right, b.right) - Math.max(a.left, b.left) > gap && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > gap;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    const el = text.parentElement;
    if (!el || !el.closest(paint) || root.contains(el.closest('svg,script,style,[aria-hidden="true"]')) || style(el).visibility !== 'visible') continue;
    const owner = el.closest(cell) ?? el.closest(key);
    if (!owner) continue;
    for (const match of (text.nodeValue ?? '').matchAll(/[^\s\u2012\u2013\u2014\u00ad\u200b/-]+/gu)) {
      if (performance.now() > deadline || words.length >= 5000) return partial();
      if (!/[\p{Letter}\p{Number}]/u.test(match[0])) continue;
      range.setStart(text, match.index);
      range.setEnd(text, match.index + match[0].length);
      const pieces = Array.from(range.getClientRects()).filter((r) => r.width > 1 && r.height > 1);
      const broken = unexpectedWrap(match[0], pieces);
      for (const part of pieces) {
        // Use the central part of a glyph row, excluding ascender/descender padding.
        const box = { left: part.left, right: part.right, top: part.top + part.height * 0.22, bottom: part.bottom - part.height * 0.18 };
        const word = { element: el, owner, text: match[0], box };
        if (broken) note(word, 'wrap', part.width);
        words.push(word);
      }
    }
  }

  const light = toRgba('#fff')!;
  const poorContrast = ({ element, owner, box }: Word): boolean => {
    const ink = toRgba(style(element).color);
    if (!ink || ink.a === 0 || style(element).backgroundClip === 'text') return false;
    const layers: Element[] = [];
    for (let p: Element | null = element; p && p !== root; p = p.parentElement) layers.unshift(p);
    // A pinned caption may sit on an independent painted layer.
    const sibling = shapes.findLast((shape) => !shape.contains(element) &&
      (shape.compareDocumentPosition(owner) & Node.DOCUMENT_POSITION_FOLLOWING) &&
      overflowOf(box, rect(shape)) <= 0);
    if (sibling) layers.unshift(sibling);
    layers.unshift(root);
    // composite() expects an opaque backing. Start with paper, then paint in order.
    let ground = light;
    for (const p of layers) {
      if (style(p).backgroundImage !== 'none' || p.matches('.open-artifacts-img,.open-artifacts-svg')) return false;
      const polygon = p.querySelector(':scope > [data-shape-face] > polygon,:scope > polygon');
      const fill = toRgba(polygon ? style(polygon).fill : style(p).backgroundColor);
      if (fill?.a) ground = composite(fill, ground);
    }
    return contrastRatio(ink, ground) < 2;
  };

  words.sort((a, b) => a.box.top - b.box.top);
  for (const [index, word] of words.entries()) {
    if (performance.now() > deadline || findings.size > 5000) return partial();
    const { box, element: el, owner } = word;
    const nearEdge = overflowOf(box, surface) + 16;
    if (nearEdge > 0) {
      note(word, 'edge', nearEdge);
      continue;
    }
    let clip = 0;
    for (let p: Element | null = el; p && p !== root; p = p.parentElement) {
      const area = rect(p);
      if (style(p).overflowX !== 'visible') clip = Math.max(clip, area.left - box.left, box.right - area.right);
      if (style(p).overflowY !== 'visible') clip = Math.max(clip, area.top - box.top, box.bottom - area.bottom);
    }
    if (clip > 2) {
      note(word, 'clip', clip);
      continue;
    }
    for (let j = index + 1; j < words.length; j++) {
      const target = words[j]!;
      const gap = target.box.top - box.bottom;
      const needed = 0.3 * (target.box.bottom - target.box.top);
      if (gap > 100) break;
      if (gap > needed || owner === target.owner || !overlaps(box, target.box, -needed)) continue;
      if (Math.min(box.right, target.box.right) - Math.max(box.left, target.box.left) > 2) note(word, 'collision', needed - gap, target.element);
    }
    const holder = el.closest('[data-shape-label]') ?? el.closest(cell) ?? owner.parentElement?.closest('.open-artifacts-box');
    if (holder) {
      const d = overflowOf(box, rect(holder));
      if (d > (holder.hasAttribute('data-shape-label') ? 2 : 4)) note(word, 'spill', d, holder);
    }
    if (poorContrast(word)) note(word, 'contrast', 0);
    for (const shape of shapes) {
      if (shape.contains(el) || owner.contains(shape) || !overlaps(box, rect(shape), 2)) continue;
      const above = Boolean(owner.compareDocumentPosition(shape) & Node.DOCUMENT_POSITION_FOLLOWING);
      const background = toRgba(style(shape).backgroundColor);
      const solid = Boolean(background && background.a > 0.7) || shape.matches('.open-artifacts-img,.open-artifacts-svg') ||
        Boolean(shape.querySelector('polygon')) || style(shape).backgroundImage !== 'none';
      const distance = overflowOf(box, rect(shape));
      if (above && solid) note(word, 'covered', box.bottom - box.top, shape);
      else if (distance > 1 && (solid || parseFloat(style(shape).borderTopWidth) > 0)) note(word, 'crossed', distance, shape);
    }
    for (const { line, samples } of lines) {
      if (!overlaps(box, rect(line), -1)) continue;
      const inside = samples.filter((p) => p.x > box.left && p.x < box.right && p.y > box.top && p.y < box.bottom);
      if (inside.length > 1) note(word, 'crossed', inside.length * 3, line);
    }
  }
  return Array.from(findings.values());
}
