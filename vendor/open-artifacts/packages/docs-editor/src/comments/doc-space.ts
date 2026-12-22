/**
 * Where things are in the open tab, in the space comment marks are kept in: the tab's text column in CSS pixels at
 * 100% zoom, from the column's top left, as it is laid out now (`{kind: 'doc', unit: 'px', width, at: {tab}}`). The
 * text reflows with the window, so the space has a width but no height, and two layouts of one tab are the same space.
 *
 * What a comment is on, for the agent (`location.target`): the block the files know by its id (a heading, a
 * paragraph, a list item, a table or one of its cells, a picture, code, a chart), labelled by its first words; on words,
 * the block they start in, labelled by the words. And what marks drawn on the tab hang on: the words they ring, else the
 * block that holds them or best matches them, else the block their middle is in; never bare page.
 */
import { isVideoMedia } from '@openartifactsai/docs-core';
import type { AnnotationBox, AnnotationSpace, AnnotationTarget, CommentPlace } from '@openartifactsai/editor-kit';
import type { Node as PMNode } from 'prosemirror-model';
import { CellSelection } from 'prosemirror-tables';
import type { EditorView } from 'prosemirror-view';
import { docClient } from '../app/doc-client.ts';
import { getDocs } from '../app/store.ts';
import { useEditor } from '../editor/format.ts';
import { useVersionHistory } from '../history/store.ts';
import { useSuggestMode } from '../suggest/mode.ts';
import { commentCells } from '../tables/comment-cells.ts';
import { leafLabel } from '../editor/node-views.ts';
import { views as visuals } from '../visuals/view.ts';
import { type DocAnchor, quoteLabel } from './anchor.ts';
import { idsOfRange, rangeOfBlock, rangeOfIds } from './anchor-map.ts';
import { DOC_SPACE, area, holds, overlap, pickBlock, round, union } from './marks-geometry.ts';

export { DOC_SPACE, holds, overlap, pickBlock, round, sameDocSpace } from './marks-geometry.ts';

/** The tab shown for editing now, and where its text column is on screen. */
export interface ShownTab {
  view: EditorView;
  tab: string;
  /** The column's box on screen (CSS px of the window, zoom applied). */
  origin: DOMRect;
  /** The page's zoom: screen px per space unit. */
  zoom: number;
}

/** The tab shown for editing now; `null` while none is (another view, a past version, the suggestions view). */
export function shownTab(): ShownTab | null {
  if (useVersionHistory.getState().preview || useSuggestMode.getState().viewing) return null;
  const { view, tab } = useEditor.getState();
  if (!view || !tab || tab !== getDocs().activeTab || !view.dom.isConnected) return null;
  const column = view.dom.closest<HTMLElement>('[data-doc-zoom]') ?? view.dom;
  const zoom = Number.parseFloat(column.style.zoom) || 1;
  return { view, tab, origin: column.getBoundingClientRect(), zoom };
}

/** The space of a tab: its column's width now, when it is shown. */
export function docSpace(tab: string, shown: ShownTab | null = shownTab()): AnnotationSpace {
  const width = shown && shown.tab === tab ? round(shown.origin.width / shown.zoom) : undefined;
  return { kind: DOC_SPACE, unit: 'px', ...(width ? { width } : {}), at: { tab } };
}

/** A screen box in the space. */
export function toSpace(shown: ShownTab, rect: { left: number; top: number; width: number; height: number }): AnnotationBox {
  return { x: (rect.left - shown.origin.left) / shown.zoom, y: (rect.top - shown.origin.top) / shown.zoom, w: rect.width / shown.zoom, h: rect.height / shown.zoom };
}

const asBounds = (box: AnnotationBox): [number, number, number, number] => [round(box.x), round(box.y), round(box.w), round(box.h)];

/** The boxes of what a stretch of the page shows: its text runs and its pictures, not the blocks around them. */
function shownRects(range: Range): DOMRect[] {
  const rects: DOMRect[] = [];
  const root = range.commonAncestorContainer;
  const doc = root.ownerDocument ?? (root as Document);
  const walker = doc.createTreeWalker(root.nodeType === Node.TEXT_NODE ? root.parentNode! : root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  const part = doc.createRange();
  for (let node: Node | null = walker.currentNode; node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue;
    if (node.nodeType === Node.TEXT_NODE) {
      if (!node.textContent?.trim()) continue;
      part.selectNodeContents(node);
      if (node === range.startContainer) part.setStart(node, range.startOffset);
      if (node === range.endContainer) part.setEnd(node, range.endOffset);
      for (const rect of part.getClientRects()) if (rect.width > 0 && rect.height > 0) rects.push(rect);
    } else if (node instanceof HTMLImageElement || node instanceof HTMLVideoElement || node instanceof SVGSVGElement || node instanceof HTMLCanvasElement) {
      const rect = node.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) rects.push(rect);
    }
  }
  return rects;
}

/** A DOM range over editor positions. */
function domRange(view: EditorView, from: number, to: number): Range | null {
  try {
    const start = view.domAtPos(from);
    const end = view.domAtPos(to);
    const range = view.dom.ownerDocument.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    return range;
  } catch {
    return null;
  }
}

/** The box of the words between two positions, in the space. */
export function wordsBox(shown: ShownTab, from: number, to: number): AnnotationBox | null {
  const range = domRange(shown.view, from, to);
  return range ? union(shownRects(range).map(rect => toSpace(shown, rect))) : null;
}

/** A block of the tab with an id, as the files know it. */
export interface DocBlock {
  id: string;
  node: PMNode;
  pos: number;
  element: HTMLElement;
  kind: string;
  label: string;
}

/** Blocks drawn as a box (a table, a picture, code), whose shown box is that box rather than their words. */
const BOXED = new Set(['table', 'figure', 'embed', 'codeBlock', 'horizontalRule', 'pending', 'cell']);

/** What a block is, in a word the agent reads (the files' own type names are in the doc's reference). */
function kindOf(node: PMNode): string {
  switch (node.type.name) {
    case 'paragraph':
      return node.attrs.heading ? 'heading' : 'paragraph';
    case 'codeBlock':
      return 'code';
    case 'listItem':
      return 'list item';
    case 'blockquote':
      return 'quote';
    case 'figure': {
      let kind = 'picture';
      node.descendants(child => {
        if (child.type.name === 'embed') kind = 'chart';
        else if (child.type.name === 'media' && isVideoMedia(child.attrs)) kind = 'video';
        return kind === 'picture';
      });
      return kind;
    }
    case 'cell':
      return 'table cell';
    case 'horizontalRule':
      return 'rule';
    case 'embed':
      return 'chart';
    default:
      return node.type.name;
  }
}

/** Longest label a target keeps. */
const LABEL_MAX = 60;

/** A block's short name: its first words, a picture's alt text, a chart's title. */
function labelOf(node: PMNode, element: HTMLElement): string {
  if (node.type.name === 'embed' || (node.type.name === 'figure' && element.querySelector('.doc-embed'))) {
    const embed = node.type.name === 'embed' ? element : element.querySelector<HTMLElement>('.doc-embed');
    const drawing = embed ? visuals.get(embed)?.store.getState() : undefined;
    const words = drawing?.label || drawing?.title || '';
    if (words) return quoteLabel(words).slice(0, LABEL_MAX);
  }
  let alt = '';
  node.descendants(child => {
    if (!alt && child.type.name === 'media') alt = String(child.attrs.alt ?? child.attrs.name ?? '');
    return !alt;
  });
  const words = node.textBetween(0, node.content.size, ' ', leafLabel).replace(/\s+/g, ' ').trim() || alt;
  if (words.length <= LABEL_MAX) return words;
  const cut = words.slice(0, LABEL_MAX - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > LABEL_MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Every block of the tab that has an id and is drawn now, outermost first. */
export function docBlocks(shown: ShownTab): DocBlock[] {
  const out: DocBlock[] = [];
  shown.view.state.doc.descendants((node, pos) => {
    const id = node.attrs.bid as string | null | undefined;
    if (id && node.type.name !== 'tableRow') {
      const element = shown.view.nodeDOM(pos);
      if (element instanceof HTMLElement && element.isConnected) out.push({ id, node, pos, element, kind: kindOf(node), label: labelOf(node, element) });
    }
    return !node.isTextblock && node.type.name !== 'embed';
  });
  return out;
}

/** The box a block shows: its words (and pictures) for text, its own box for what is drawn as one. */
export function blockBox(shown: ShownTab, block: Pick<DocBlock, 'node' | 'element'>): AnnotationBox {
  const own = toSpace(shown, block.element.getBoundingClientRect());
  if (BOXED.has(block.node.type.name)) return own;
  const range = block.element.ownerDocument.createRange();
  range.selectNodeContents(block.element);
  return union(shownRects(range).map(rect => toSpace(shown, rect))) ?? own;
}

/** A block as a target of marks: its id, kind, first words and the box it shows. */
export function blockTarget(shown: ShownTab, block: DocBlock): AnnotationTarget {
  return { id: block.id, kind: block.kind, ...(block.label ? { label: block.label } : {}), bounds: asBounds(blockBox(shown, block)) };
}

/** The tab's blocks whose box comes within `reach` space units of `box`, as targets. */
export function targetsNear(box: AnnotationBox, reach: number, shown: ShownTab | null = shownTab()): AnnotationTarget[] {
  if (!shown) return [];
  const near = { x: box.x - reach, y: box.y - reach, w: box.w + reach * 2, h: box.h + reach * 2 };
  const out: AnnotationTarget[] = [];
  for (const block of docBlocks(shown)) {
    const own = toSpace(shown, block.element.getBoundingClientRect());
    if (own.x > near.x + near.w || own.x + own.w < near.x || own.y > near.y + near.h || own.y + own.h < near.y) continue;
    out.push(blockTarget(shown, block));
  }
  // The innermost first: what the marks are about is more often a cell than its table.
  return out.sort((a, b) => (a.bounds![2] * a.bounds![3]) - (b.bounds![2] * b.bounds![3]));
}

/* -------------------------------------------------------------------------- */
/* Anchors and their boxes                                                     */
/* -------------------------------------------------------------------------- */

const isCell = (node: PMNode): boolean => node.type.name === 'cell';

/** The positions an anchor covers in the shown tab: its words, its block or cells. */
function anchorSpan(shown: ShownTab, anchor: DocAnchor): Array<{ from: number; to: number; block: boolean }> {
  if (anchor.tab !== shown.tab) return [];
  const doc = shown.view.state.doc;
  switch (anchor.kind) {
    case 'words': {
      const open = docClient().openTabOf(anchor.tab);
      const at = open && open.binding.doc === doc ? rangeOfIds(doc, open.binding.shadow, anchor.range) : null;
      return at ? [{ ...at, block: false }] : [];
    }
    case 'cell':
    case 'block': {
      const at = rangeOfBlock(doc, anchor.kind === 'cell' ? anchor.cell : anchor.block);
      if (!at || (anchor.kind === 'cell') !== isCell(at.node)) return [];
      return [{ from: at.node.isTextblock ? at.from - 1 : at.from, to: at.to, block: true }];
    }
    case 'cells':
      return anchor.cells.flatMap(cell => {
        const at = rangeOfBlock(doc, cell);
        return at && isCell(at.node) ? [{ from: at.from, to: at.to, block: true }] : [];
      });
    case 'doc':
      return [];
  }
}

/** The box an anchor takes now in the shown tab: its words, its block's or cells' box; `null` when it is not there. */
export function anchorBox(anchor: DocAnchor, shown: ShownTab | null = shownTab()): AnnotationBox | null {
  if (!shown) return null;
  const boxes: AnnotationBox[] = [];
  for (const span of anchorSpan(shown, anchor)) {
    if (span.block) {
      const element = shown.view.nodeDOM(span.from);
      const node = shown.view.state.doc.nodeAt(span.from);
      if (element instanceof HTMLElement && node) boxes.push(blockBox(shown, { node, element }));
    } else {
      const box = wordsBox(shown, span.from, span.to);
      if (box) boxes.push(box);
    }
  }
  return union(boxes);
}

/** The block a words anchor starts in (or the anchor's own block or table), as the files know it. */
function anchorBlockId(shown: ShownTab | null, anchor: DocAnchor): string | null {
  switch (anchor.kind) {
    case 'cell':
      return anchor.cell;
    case 'cells':
      return anchor.table ?? anchor.cells[0] ?? null;
    case 'block':
      return anchor.block;
    case 'doc':
      return null;
    case 'words': {
      const span = shown ? anchorSpan(shown, anchor)[0] : undefined;
      if (!span || !shown) return null;
      const $pos = shown.view.state.doc.resolve(span.from);
      for (let depth = $pos.depth; depth > 0; depth--) {
        const node = $pos.node(depth);
        if (node.attrs.bid && node.type.name !== 'tableRow') return node.attrs.bid as string;
      }
      return null;
    }
  }
}

/**
 * Where a comment on `anchor` is, for the agent: the block (by its id), what it is, its first words or the words the
 * comment is on, and its box now; and the tab's space. Without the tab shown, the place names the tab only.
 */
export function docPlace(anchor: DocAnchor, words?: string): CommentPlace {
  if (!anchor.tab) return {};
  const shown = shownTab();
  const here = shown && shown.tab === anchor.tab ? shown : null;
  const space = docSpace(anchor.tab, here);
  const id = anchorBlockId(here, anchor);
  if (!id) return { space };
  const block = here ? docBlocks(here).find(each => each.id === id) : undefined;
  const box = here ? anchorBox(anchor, here) : null;
  // An empty line around an Ask chip has no words to quote. The chip already labels the thread.
  const label = anchor.kind === 'words' && words !== undefined ? quoteLabel(words).slice(0, LABEL_MAX) : block?.label;
  const kind = anchor.kind === 'cells' ? (anchor.table ? 'table' : 'table cell') : block?.kind;
  return {
    target: { id, ...(kind ? { kind } : {}), ...(label ? { label } : {}), ...(box ? { bounds: asBounds(box) } : {}) },
    space,
  };
}

/* -------------------------------------------------------------------------- */
/* What marks hang on                                                         */
/* -------------------------------------------------------------------------- */

/** The characters (and pictures, chips) whose middle lies inside `box`: their first and last positions. */
function charsIn(shown: ShownTab, box: AnnotationBox): { from: number; to: number } | null {
  const { view } = shown;
  let from = -1;
  let to = -1;
  const inside = (rect: DOMRect): boolean => {
    if (!(rect.width > 0 || rect.height > 0)) return false;
    const b = toSpace(shown, rect);
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    return cx >= box.x && cx <= box.x + box.w && cy >= box.y && cy <= box.y + box.h;
  };
  const doc = view.dom.ownerDocument;
  const part = doc.createRange();
  view.state.doc.descendants((node, pos) => {
    if (!node.isTextblock) {
      // A block entirely outside the box has nothing in it.
      const element = view.nodeDOM(pos);
      if (element instanceof HTMLElement) {
        const own = toSpace(shown, element.getBoundingClientRect());
        if (own.x > box.x + box.w || own.x + own.w < box.x || own.y > box.y + box.h || own.y + own.h < box.y) return false;
      }
      return true;
    }
    node.forEach((child, offset) => {
      const at = pos + 1 + offset;
      if (child.isText) {
        const text = child.text ?? '';
        let index = 0;
        for (const char of text) {
          const p = at + index;
          index += char.length;
          if (!char.trim()) continue;
          try {
            const a = view.domAtPos(p);
            const b = view.domAtPos(p + char.length);
            if (a.node.nodeType !== Node.TEXT_NODE || b.node !== a.node) {
              const r = domRange(view, p, p + char.length);
              if (!r || !inside(r.getBoundingClientRect())) continue;
            } else {
              part.setStart(a.node, a.offset);
              part.setEnd(b.node, b.offset);
              if (!inside(part.getBoundingClientRect())) continue;
            }
          } catch {
            continue;
          }
          if (from < 0) from = p;
          to = p + char.length;
        }
      } else {
        const element = view.nodeDOM(at);
        if (element instanceof Element && inside(element.getBoundingClientRect())) {
          if (from < 0) from = at;
          to = at + child.nodeSize;
        }
      }
    });
    return false;
  });
  return from < 0 ? null : { from, to };
}

/** The cell holding a position, if any: its position and node. */
function cellAt(doc: PMNode, pos: number): { pos: number; node: PMNode; depth: number } | null {
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth--) if (isCell($pos.node(depth))) return { pos: $pos.before(depth), node: $pos.node(depth), depth };
  return null;
}

/** An anchor for the characters between two positions: their words, or the cells they are in. */
function charsAnchor(shown: ShownTab, from: number, to: number): DocAnchor | null {
  const { view, tab } = shown;
  const doc = view.state.doc;
  const first = cellAt(doc, from);
  const last = cellAt(doc, Math.max(from, to - 1));
  if (first && last && first.pos !== last.pos) {
    // Across cells: those cells, when they are of one table.
    if (doc.resolve(first.pos).node(first.depth - 2) !== doc.resolve(last.pos).node(last.depth - 2)) return null;
    try {
      const picked = commentCells(CellSelection.create(doc, first.pos, last.pos));
      if (!picked) return null;
      return { kind: 'cells', tab, cells: picked.cells, ...(picked.table ? { table: picked.table } : {}) };
    } catch {
      return null;
    }
  }
  // Words in a cell and outside it cannot make one comment.
  if (!!first !== !!last) return null;
  const open = docClient().openTabOf(tab);
  const range = open && open.binding.doc === doc ? idsOfRange(doc, open.binding.shadow, from, to) : null;
  return range ? { kind: 'words', tab, range, places: [] } : null;
}

/** The anchor of a block: a paragraph's words (as a comment on it would be), a cell, or the block itself. */
export function blockAnchor(shown: ShownTab, block: DocBlock): DocAnchor {
  const { tab } = shown;
  if (isCell(block.node)) return { kind: 'cell', tab, cell: block.id };
  if (block.node.isTextblock && block.node.content.size > 0) {
    const words = charsAnchor(shown, block.pos + 1, block.pos + block.node.nodeSize - 1);
    if (words) return words;
  }
  return { kind: 'block', tab, block: block.id };
}

/** What marks drawn in `box` hang on: the words they ring, else a block (see {@link pickBlock}), else the tab. */
export function marksAnchor(box: AnnotationBox): DocAnchor {
  const shown = shownTab();
  const tab = shown?.tab ?? getDocs().activeTab ?? null;
  if (!shown) return { kind: 'doc', tab };
  const chars = charsIn(shown, box);
  const words = chars ? charsAnchor(shown, chars.from, chars.to) : null;
  if (words) return words;
  const blocks = docBlocks(shown).map(block => ({ block, box: blockBox(shown, block) }));
  const picked = pickBlock(blocks, box);
  return picked ? blockAnchor(shown, picked.block) : { kind: 'doc', tab };
}
