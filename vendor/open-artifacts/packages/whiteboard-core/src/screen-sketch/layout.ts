/**
 * Lays a sketch tree out and draws it.
 *
 * Every element becomes a {@link Block}: how narrow it can go, how wide it
 * would like to be, how tall it is at a width, and how to draw it in a
 * box. Columns stack blocks; rows put them side by side and wrap; grids
 * are rows of cells. Leaves know what they look like (a heading is words,
 * a paragraph a scribble, a picture a crossed box…).
 */

import type { TextSize } from '../schema.ts';
import {
  plainNumber,
  alignOf,
  alignShare,
  boardColorOf,
  cssFraction,
  cssPixels,
  edgeShown,
  firstWords,
  hasDarkFill,
  hasRealFill,
  INLINE_TAGS,
  isBox,
  isButtonLike,
  isControl,
  isCurrent,
  isHiddenPart,
  isSwatch,
  nodeFill,
  orderOf,
  partWords,
  progressOf,
  radiusOf,
  translationOf,
  type Align,
} from './css.ts';
import { SCREEN_SKETCH_LIMITS } from './limits.ts';
import { elementKids, sketchText, type SketchKid, type SketchNode } from './markup.ts';
import { SKETCH_HEAVY_STROKE, SKETCH_PAPER, sketchLineHeight, sketchNumber, type SketchBox, type SketchPen } from './pen.ts';

/** Room around the content inside the screen's frame. */
export const SKETCH_FRAME_INSET = 14;
const GAP = 12;
const SCRIBBLE_LINE = 12;

/** One laid-out element. */
export interface Block {
  /** Narrowest it can be drawn. */
  min: number;
  /** Width it takes when there is room for everything at its own width. */
  want?: number;
  /** Width it keeps when not stretched (aligned, or a fixed width). */
  snug?: number;
  /** Widest it may be. */
  max?: number;
  /** Share of the spare room along a row. */
  grow?: number;
  /** Fraction of the row's width. */
  share?: number;
  /** Takes a share of a column's spare height (a picture without a height). */
  fills?: boolean;
  /** Pushed along a column by an auto margin. */
  push?: 'center' | 'end';
  /** Its own cross alignment. */
  self?: Align;
  /** Fraction of the row's height. */
  heightShare?: number;
  /** Has a height of its own. */
  sized?: boolean;
  /** Grid columns it spans, and where it starts (1-based). */
  span?: number;
  start?: number;
  /** Alignment within its grid cell. */
  cellAlign?: Align;
  /** A run of words (sized by its text, not stretched across a row). */
  words?: boolean;
  /** Weight of an auto-width block when it splits a row with others. */
  across?: number;
  /** Width unknown until laid out: it holds a block that grows. */
  loose?: boolean;
  height(width: number): number;
  paint(x: number, y: number, width: number, height: number): void;
}

/** What a part does on the screen, for people and the agent. */
export type SketchPartRole =
  | { kind: 'button' | 'bar' | 'field' | 'heading' | 'image' | 'table'; words: string }
  | { kind: 'checkbox' | 'radio'; words: string; on: boolean }
  | { kind: 'tabs' | 'menu' | 'steps'; items: { words: string; on: boolean }[] };

/** One part of a screen that people can pick, move or hide. */
export interface SketchPart {
  tag: string;
  /** Where its start tag begins in the markup. */
  start: number;
  /** Its words (else placeholder or value). */
  text: string;
  /** Its first piece of text. */
  first: string;
  /** What it covers as drawn. */
  box: SketchBox;
  /** How far it was moved. */
  moved: [number, number];
  hidden: boolean;
  /** A box that holds other parts. */
  holds: boolean;
  /** The part it is inside (index), if any. */
  up?: number;
  /** It drew nothing of its own (nor anything inside it). */
  empty?: true;
  role?: SketchPartRole;
}

/** A part drawn moved: over everything else, on paper. */
interface MovedLayer {
  svg: string;
  box: SketchBox;
  /** The words it drew, as a range of the word list. */
  from: number;
  to: number;
}

/** Elements a person can pick by their tag alone. */
const PICKABLE_TAGS = new Set([
  'canvas', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'input', 'label', 'li', 'menu', 'nav',
  'ol', 'p', 'picture', 'progress', 'select', 'svg', 'table', 'textarea', 'ul', 'video',
]);

const FIELD_TAGS = ['input', 'textarea', 'select'];

/** What a tag is drawn as, when its tag alone decides. */
type TagKind = 'heading' | 'paragraph' | 'button' | 'field' | 'picture' | 'item' | 'icon' | 'rule' | 'list' | 'table' | 'none';

const TAG_KINDS = new Map<string, TagKind>();
for (const [kind, tags] of [
  ['heading', 'h1 h2 h3 h4 h5 h6'],
  ['paragraph', 'p'],
  ['button', 'button'],
  ['field', 'input textarea select'],
  ['picture', 'img video picture canvas'],
  ['item', 'li'],
  ['icon', 'svg i'],
  ['rule', 'hr'],
  ['list', 'ul ol menu'],
  ['table', 'table'],
  ['none', 'br option title meta link'],
] as const) {
  for (const tag of tags.split(' ')) TAG_KINDS.set(tag, kind);
}

/** The size a heading writes in. */
const HEADING_SIZES = new Map<string, TextSize>([
  ['h1', 'large'],
  ['h2', 'body'],
]);


const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

function memo(compute: (width: number) => number): (width: number) => number {
  const seen = new Map<number, number>();
  return (width) => {
    let value = seen.get(width);
    if (value === undefined) seen.set(width, (value = compute(width)));
    return value;
  };
}

/** A block of a fixed height. */
function leaf(height: number, paint: Block['paint'], snug?: number, min = snug): Block {
  return {
    height: () => height,
    paint,
    min: min ?? 0,
    ...(snug !== undefined ? { snug, want: snug } : {}),
  };
}

/** An empty block that takes spare room. */
function spacer(grow = 1): Block {
  return { min: 0, grow, height: () => 0, paint: () => undefined };
}

const isSpacer = (block: Block): boolean => block.grow !== undefined && block.min === 0 && block.snug === undefined;

/** The width a block takes when everything fits: what it wants, kept within its limits. */
function relaxedWidth(block: Block): number | undefined {
  if (block.want === undefined || block.loose === true) return undefined;
  return Math.max(block.min, Math.min(block.max ?? block.want, block.want));
}

/** The widest of the blocks' narrowest widths. */
function narrowest(blocks: readonly Block[]): number {
  return blocks.reduce((widest, block) => Math.max(widest, block.min), 0);
}

/** Options of a {@link drawSketchTree} run. */
export interface SketchLayoutOptions {
  pen: SketchPen;
  /** The screen's width, for its own limits. */
  width: number;
  /** How much vertical room is kept (1: all; down to 0.5 when the screen is asked to be short). */
  squeeze: number;
  /** Collect the parts. */
  parts?: SketchPart[];
}

/**
 * Turns elements into blocks. One instance lays out one screen at one
 * squeeze.
 */
export class SketchLayout {
  private readonly pen: SketchPen;
  private readonly squeeze: number;
  private readonly parts: SketchPart[] | undefined;
  readonly moved: MovedLayer[] = [];
  /** Where moved parts may go: left, top, right, bottom. */
  room: SketchBox = [0, 0, Infinity, Infinity];
  private asideDepth = 0;
  private navDepth = 0;
  /** Lists laid out as rows or grids: their items are not bulleted. */
  private listsAsLayout = false;
  private measuringMove = false;
  private partNow: number | undefined;
  private readonly placeholders = new WeakSet<SketchNode>();

  constructor(options: SketchLayoutOptions) {
    this.pen = options.pen;
    this.squeeze = options.squeeze;
    this.parts = options.parts;
  }

  private get measure() {
    return this.pen.measure;
  }

  private line(size: TextSize): number {
    return sketchLineHeight(size);
  }

  /** A control's height, squeezed toward a line of small text. */
  private controlHeight(height: number, node?: SketchNode): number {
    if (this.squeeze === 1 || node?.css.has('height') === true) return height;
    const small = this.line('small');
    return small + (height - small) * this.squeeze;
  }

  /* ---------------------------------------------------------------- */
  /* Words                                                             */
  /* ---------------------------------------------------------------- */

  private text(text: string, largest: TextSize = 'small', center = false): Block {
    const measure = this.measure;
    const height = memo((width) => {
      const size = measure.fittingSize(text, largest, width);
      return this.line(size) * measure.lines(text, size, width);
    });
    const natural = measure.width(text, largest);
    return {
      min: measure.widestWord(text, 'small'),
      want: natural,
      snug: natural,
      words: true,
      height,
      paint: (x, y, width, tall) => this.pen.write(text, measure.fittingSize(text, largest, width), x, y + Math.max(0, (tall - height(width)) / 2), width, center),
    };
  }

  /* ---------------------------------------------------------------- */
  /* Columns, rows and grids                                           */
  /* ---------------------------------------------------------------- */

  /** The width a block takes in a column `width` wide. */
  private widthInColumn(block: Block, width: number, align: Align | undefined): number {
    const given = Math.min(width * (block.share ?? 1), block.max ?? width);
    const aligned = (block.self ?? align) !== undefined && (block.self ?? align) !== 'stretch';
    return aligned && block.snug !== undefined ? Math.min(given, block.snug) : given;
  }

  /** Blocks one above the other, `gap` apart. */
  column(blocks: readonly Block[], gap = GAP, align?: Align): Block {
    const height = memo((width) => sum(blocks.map((block) => block.height(this.widthInColumn(block, width, align)))) + gap * Math.max(0, blocks.length - 1));
    const snugs = blocks.map((block) => block.snug);
    const wants = blocks.map((block) => (isSpacer(block) ? 0 : block.grow !== undefined || block.share !== undefined ? undefined : relaxedWidth(block)));
    return {
      min: narrowest(blocks),
      height,
      ...(blocks.length > 0 && !snugs.includes(undefined) ? { snug: Math.max(...(snugs as number[])) } : {}),
      ...(blocks.length > 0 && !wants.includes(undefined) ? { want: Math.max(...(wants as number[])) } : {}),
      ...(blocks.some((block) => block.loose === true) ? { loose: true } : {}),
      paint: (x, y, width, tall) => {
        const growing = blocks.some((block) => block.grow !== undefined);
        const weightOf = (block: Block): number => (growing ? (block.grow ?? 0) : block.fills === true ? 1 : 0);
        const weights = sum(blocks.map(weightOf));
        const spare = Math.max(0, tall - height(width));
        let top = y;
        for (const block of blocks) {
          const own = this.widthInColumn(block, width, align);
          const blockHeight = block.height(own) + (weights > 0 ? (spare * weightOf(block)) / weights : 0);
          const placed = block.push ?? (block.self === 'stretch' ? undefined : block.self) ?? (align === 'stretch' ? undefined : align);
          block.paint(x + (width - own) * alignShare(placed), top, own, blockHeight);
          top += blockHeight + gap;
        }
      },
    };
  }

  /** Splits a row's width between its blocks. */
  private rowWidths(blocks: readonly Block[], width: number, gap: number): number[] {
    const room = Math.max(0, width - gap * Math.max(0, blocks.length - 1));
    let relaxedTotal: number | undefined = 0;
    for (const block of blocks) {
      if (isSpacer(block)) continue;
      const relaxed = block.grow !== undefined || block.share !== undefined ? undefined : relaxedWidth(block);
      relaxedTotal = relaxed === undefined || relaxedTotal === undefined ? undefined : relaxedTotal + relaxed;
    }
    const relaxedFits = relaxedTotal !== undefined && relaxedTotal <= room + 0.5 && (relaxedTotal >= room - 1 || blocks.some(isSpacer));
    const planned = blocks.map((block) => {
      if (block.grow !== undefined) return { set: undefined, weight: block.grow };
      if (block.share !== undefined) return { set: Math.min(block.share * room, block.max ?? room), weight: 0 };
      const set = (relaxedFits ? relaxedWidth(block) : block.loose === true ? undefined : block.snug) ?? block.max;
      return { set, weight: set === undefined ? (block.across ?? 1) : 0 };
    });
    const setTotal = sum(planned.map((item) => item.set ?? 0));
    const weightTotal = sum(planned.map((item) => item.weight));
    const shrink = setTotal > room ? room / setTotal : 1;
    const spare = Math.max(0, room - setTotal);
    const widths = planned.map((item) => (item.set !== undefined ? item.set * shrink : weightTotal === 0 ? 0 : (spare * item.weight) / weightTotal));
    // Anything below its narrowest takes that much, borrowed from the others' room above theirs.
    let short = 0;
    let slack = 0;
    blocks.forEach((block, index) => {
      const gapToMin = block.min - widths[index]!;
      if (gapToMin > 0) short += gapToMin;
      else slack -= gapToMin;
    });
    const borrowed = Math.min(short, slack);
    return blocks.map((block, index) => {
      const own = widths[index]!;
      if (own < block.min) return block.min;
      return slack === 0 ? own : own - ((own - block.min) * borrowed) / slack;
    });
  }

  /** Breaks blocks into lines `width` wide by their narrowest widths. */
  private wrapLines(blocks: readonly Block[], width: number, gap: number): Block[][] {
    const lines: Block[][] = [[]];
    let used = 0;
    for (const block of blocks) {
      const current = lines[lines.length - 1]!;
      if (block.min > 0 && current.some((other) => other.min > 0) && used + gap + block.min > width + 0.5) {
        lines.push([block]);
        used = block.min;
      } else {
        used += (current.length > 0 ? gap : 0) + block.min;
        current.push(block);
      }
    }
    return lines;
  }

  private lineHeight(line: readonly Block[], width: number, gap: number): number {
    const widths = this.rowWidths(line, width, gap);
    return line.reduce((tallest, block, index) => Math.max(tallest, block.height(widths[index]!)), 0);
  }

  /** Blocks side by side, `gap` apart, wrapping onto lines `rowGap` apart. */
  row(blocks: readonly Block[], gap = GAP, align?: Align, rowGap = GAP): Block {
    const height = memo((width) => {
      const lines = this.wrapLines(blocks, width, gap);
      return sum(lines.map((line) => this.lineHeight(line, width, gap))) + rowGap * (lines.length - 1);
    });
    const relaxed: (number | undefined)[] = blocks.map((block) => (isSpacer(block) ? 0 : block.grow !== undefined || block.share !== undefined ? undefined : relaxedWidth(block)));
    const together = relaxed.includes(undefined) ? undefined : sum(relaxed as number[]) + gap * Math.max(0, blocks.length - 1);
    const snugs = blocks.map((block) => block.snug);
    return {
      min: narrowest(blocks),
      height,
      ...(together === undefined ? { loose: true } : { want: together }),
      ...(!snugs.includes(undefined) ? { snug: sum(snugs as number[]) + gap * Math.max(0, blocks.length - 1) } : {}),
      paint: (x, y, width, tall) => {
        const lines = this.wrapLines(blocks, width, gap);
        let top = y;
        for (const line of lines) {
          const widths = this.rowWidths(line, width, gap);
          const lineTall = lines.length === 1 ? tall : this.lineHeight(line, width, gap);
          const ownHeights = line.every((block) => block.words === true || block.min === 0);
          let left = x;
          line.forEach((block, index) => {
            const own = widths[index]!;
            const cross = block.self ?? align;
            const blockTall = block.heightShare !== undefined ? lineTall * block.heightShare : block.height(own);
            if (cross === undefined || cross === 'stretch') {
              block.paint(left, top, own, ownHeights || block.heightShare !== undefined || block.sized === true ? blockTall : lineTall);
            } else {
              block.paint(left, top + (lineTall - blockTall) * alignShare(cross), own, blockTall);
            }
            left += own + gap;
          });
          top += lineTall + rowGap;
        }
      },
    };
  }

  /** A gap along `axis` ("row": between lines, "column": between items), in px. */
  private gapOf(node: SketchNode, axis: 'row' | 'column'): number {
    const both = (node.css.get('gap') ?? '').split(/\s+/);
    const value = node.css.get(`${axis}-gap`) ?? (axis === 'row' ? both[0] : (both[1] ?? both[0]));
    const gap = Math.min(SCREEN_SKETCH_LIMITS.maxGap, cssPixels(value) ?? GAP);
    return axis === 'row' ? gap * this.squeeze : gap;
  }

  /** Grid tracks: px widths, or shares of what is left. */
  private gridTracks(node: SketchNode): { share: number; px: number }[] | undefined {
    if (node.css.get('display') !== 'grid') return undefined;
    if (this.flowsByColumn(node)) {
      const { items, rows } = this.gridItemsByColumn(node);
      return Array.from({ length: Math.max(1, Math.ceil(items.length / rows)) }, () => ({ share: 1, px: 0 }));
    }
    const template = (node.css.get('grid-template-columns') ?? '').trim().slice(0, 400);
    const repeated = repeatedTrack(template);
    const tracks = repeated !== undefined
      ? new Array<string>(Math.min(SCREEN_SKETCH_LIMITS.maxColumns, repeated.count ?? 3)).fill(repeated.track)
      : splitTracks(template).slice(0, SCREEN_SKETCH_LIMITS.maxColumns);
    return tracks.map((track) => {
      const px = cssPixels(track);
      if (px !== undefined) return { share: 0, px };
      return { share: Math.max(0.01, Math.min(1000, frShare(track))), px: 0 };
    });
  }

  private flowsByColumn(node: SketchNode): boolean {
    return (node.css.get('grid-auto-flow') ?? '').startsWith('column');
  }

  private gridItemsByColumn(node: SketchNode): { items: SketchKid[]; rows: number } {
    const items = node.kids.filter((kid) => typeof kid !== 'string' || kid.trim() !== '');
    const asked = Math.max(1, repeatedTrack(node.css.get('grid-template-rows') ?? '')?.count ?? 1);
    return { items, rows: Math.max(asked, Math.ceil(items.length / SCREEN_SKETCH_LIMITS.maxColumns)) };
  }

  /** Keeps a block at its own width inside a wider cell, placed by `align`. */
  private inCell(block: Block, align: Align | undefined): Block {
    const own = block.snug ?? (block.min > 0 ? block.min : undefined);
    if (align === undefined || align === 'stretch' || own === undefined) return block;
    return {
      ...block,
      height: (width) => block.height(Math.min(width, own)),
      paint: (x, y, width, tall) => {
        const used = Math.min(width, own);
        block.paint(x + (width - used) * alignShare(align), y, used, tall);
      },
    };
  }

  private grid(node: SketchNode, tracks: readonly { share: number; px: number }[]): Block {
    const asCell = (block: Block, spanned: readonly { share: number; px: number }[]): Block => {
      const shares = sum(spanned.map((track) => track.share));
      if (shares > 0) return { ...block, grow: shares, share: undefined };
      const px = sum(spanned.map((track) => track.px));
      return { ...block, grow: undefined, share: undefined, want: undefined, snug: px, loose: false };
    };
    const blank = (): Block => ({ min: 0, height: () => 0, paint: () => undefined });
    const rows: Block[][] = [[]];
    let column = 0;
    const fillTo = (end: number): void => {
      rows[rows.length - 1]!.push(...tracks.slice(column, end).map((track) => asCell(blank(), [track])));
    };
    const nextRow = (): void => {
      fillTo(tracks.length);
      rows.push([]);
      column = 0;
    };
    const byColumn = this.flowsByColumn(node);
    let kids: (SketchKid | undefined)[];
    if (byColumn) {
      const { items, rows: down } = this.gridItemsByColumn(node);
      kids = Array.from({ length: down * tracks.length }, (_, index) => items[(index % tracks.length) * down + Math.floor(index / tracks.length)]);
    } else {
      kids = this.ordered(node);
    }
    const cellAlign = alignOf(node.css.get('justify-items') ?? node.css.get('place-items') ?? node.css.get('place-content'));
    for (const kid of kids) {
      const block = kid === undefined ? blank() : typeof kid === 'string' ? this.text(kid) : this.partBlock(kid);
      if (block === undefined) continue;
      const span = byColumn ? 1 : Math.min(tracks.length, block.span ?? 1);
      const start = byColumn ? -1 : Math.min(tracks.length, block.start ?? 0) - 1;
      if (start >= 0 && start < column) nextRow();
      if (start > column) {
        fillTo(start);
        column = start;
      }
      if (column + span > tracks.length) nextRow();
      rows[rows.length - 1]!.push(asCell(this.inCell(block, block.cellAlign ?? cellAlign), tracks.slice(column, column + span)));
      column += span;
    }
    fillTo(tracks.length);
    const rowGap = this.gapOf(node, 'row');
    const align = alignOf(node.css.get('align-items') ?? node.css.get('place-items'));
    return this.column(rows.map((cells) => this.row(cells, this.gapOf(node, 'column'), align, rowGap)), rowGap);
  }

  /** A node's children in `order`. */
  private ordered(node: SketchNode): SketchKid[] {
    return node.kids.some((kid) => typeof kid !== 'string' && kid.css.has('order')) ? [...node.kids].sort((a, b) => orderOf(a) - orderOf(b)) : node.kids;
  }

  /* ---------------------------------------------------------------- */
  /* What kind of element                                              */
  /* ---------------------------------------------------------------- */

  /** Lays its children side by side: a flex row, or a short line of words with an icon in it. */
  private isRow(node: SketchNode): boolean {
    const direction = node.css.get('flex-direction') ?? 'row';
    if (node.css.get('display') === 'flex') return !direction.startsWith('column');
    if (node.kids.length > 3) return false;
    let icon = false;
    for (const kid of node.kids) {
      if (typeof kid === 'string') continue;
      if (!INLINE_TAGS.has(kid.tag)) return false;
      if (kid.tag === 'i' && kid.kids.length === 0) icon = true;
    }
    return icon;
  }

  /** Holds only text and plain inline elements. */
  private holdsOnlyInline(node: SketchNode): boolean {
    if (['flex', 'grid'].includes(node.css.get('display') ?? '')) return false;
    return node.kids.every((kid) => typeof kid === 'string' || (INLINE_TAGS.has(kid.tag) && !isBox(kid) && !kid.css.has('display')));
  }

  /** Flows inline with text around it. */
  private flowsInline(kid: SketchKid): boolean {
    if (typeof kid === 'string') return true;
    const inline = kid.css.has('flow') || ((INLINE_TAGS.has(kid.tag) || kid.tag === 'button') && !kid.css.has('display'));
    const autoMargin = ['margin-left', 'margin-right', 'margin-top', 'margin-inline'].some((name) => kid.css.get(name) === 'auto');
    return inline && kid.css.get('width') !== '100%' && !autoMargin;
  }

  /** A link-like element: plain words, at most one inline element inside. */
  private isLinkLike(node: SketchNode): boolean {
    if (isControl(node) || isBox(node) || node.tag === 'label' || node.kids.length === 0) return false;
    if (elementKids(node).length >= 2) return false;
    return node.kids.every((kid) => typeof kid === 'string' || (INLINE_TAGS.has(kid.tag) && kid.kids.every((inner) => typeof inner === 'string')));
  }

  /** A group of links (or list items). */
  private isLinkGroup(node: SketchNode): boolean {
    if (isControl(node) || isBox(node)) return false;
    if (node.kids.length <= (node.tag === 'ul' || node.tag === 'ol' ? 0 : 1)) return false;
    return node.kids.every((kid) => typeof kid !== 'string' && (kid.tag === 'a' || kid.tag === 'li' || this.isLinkLike(kid)));
  }

  /** Children that read as a row of tabs. */
  private isTabRow(node: SketchNode): boolean {
    return node.kids.every(
      (kid) => typeof kid !== 'string' && (kid.tag === 'a' || kid.tag === 'li' || (this.isLinkLike(kid) && node.kids.length > 1) || this.isLinkGroup(kid)),
    );
  }

  /** A bar with a name first and links after: the name, and a node holding the rest. */
  private nameAndLinks(node: SketchNode): [SketchNode, SketchNode] | undefined {
    if (this.asideDepth > 0 || node.css.has('row-gap') || (node.css.get('flex-direction') ?? '').startsWith('column')) return undefined;
    const [first, second] = node.kids;
    if (node.kids.length !== 2 || first === undefined || second === undefined || typeof first === 'string' || typeof second === 'string') return undefined;
    if (isCurrent(first) || !(first.tag === 'a' || this.isLinkLike(first))) return undefined;
    if (!this.isLinkGroup(second) && node.css.get('justify-content') !== 'space-between') return undefined;
    return [first, { ...node, kids: node.kids.slice(1) }];
  }

  /** Words short enough for a dark button. */
  private isShortLabel(node: SketchNode): boolean {
    const words = sketchText(node);
    if (words === '' || words.length > 40) return false;
    return node.kids.every((kid) => typeof kid === 'string' || (!isBox(kid) && !isControl(kid) && kid.kids.every((inner) => typeof inner === 'string')));
  }

  /** Whether people can pick this element as a part. */
  private isPickable(node: SketchNode): boolean {
    return (
      isBox(node) ||
      isControl(node) ||
      isSwatch(node) ||
      progressOf(node) !== undefined ||
      PICKABLE_TAGS.has(node.tag) ||
      (!this.isRow(node) && this.holdsOnlyInline(node) && node.kids.length > 0)
    );
  }

  /* ---------------------------------------------------------------- */
  /* Children and containers                                           */
  /* ---------------------------------------------------------------- */

  /**
   * A node's children as blocks. Unless they go side by side anyway, runs
   * of inline children share a line; auto margins push.
   */
  private flow(node: SketchNode, sideBySide = this.isRow(node)): Block[] {
    const out: Block[] = [];
    let inline: Block[] = [];
    const align: Align = node.css.get('text-align') === 'center' ? 'center' : 'start';
    const endInline = (): void => {
      if (inline.length > 1) out.push({ ...this.row(inline, 8), self: align });
      else out.push(...inline.map((block) => ({ ...block, self: block.self ?? align })));
      inline = [];
    };
    const ownHeight = cssPixels(node.css.get('height')) ?? 0;
    for (const kid of this.ordered(node)) {
      let block = typeof kid === 'string' ? this.text(kid) : this.partBlock(kid);
      if (block === undefined) continue;
      if (block.fills === true && node.kids.length === 1 && ownHeight > 0) {
        const inner = block;
        const cap = Math.max(16, ownHeight - (isBox(node) ? 20 : 0));
        block = { ...inner, height: (width) => Math.min(inner.height(width), cap) };
      }
      if (!sideBySide && node.css.get('display') !== 'flex' && this.flowsInline(kid)) {
        inline.push(block);
        continue;
      }
      endInline();
      const auto = (name: string): boolean => typeof kid !== 'string' && kid.css.get(name) === 'auto';
      if (auto(sideBySide ? 'margin-left' : 'margin-top')) out.push(spacer());
      out.push(block);
      if (sideBySide && auto('margin-right')) out.push(spacer());
    }
    endInline();
    return out;
  }

  /** Spacers that spread a row as `justify` asks. */
  private spread(blocks: readonly Block[], justify: string | undefined): Block[] {
    const between = (edge: number): Block[] => [
      ...(edge > 0 ? [spacer(edge)] : []),
      ...blocks.flatMap((block, index) => (index === 0 ? [block] : [spacer(), block])),
      ...(edge > 0 ? [spacer(edge)] : []),
    ];
    switch (justify) {
      case 'center':
        return [spacer(), ...blocks, spacer()];
      case 'end':
      case 'flex-end':
        return [spacer(), ...blocks];
      case 'space-between':
        return between(0);
      case 'space-around':
        return between(0.5);
      case 'space-evenly':
        return between(1);
      default:
        return [...blocks];
    }
  }

  /** Places content down a taller box, as `place-items` asks. */
  private placeDown(node: SketchNode, block: Block): Block {
    const align = alignOf(node.css.get('place-items') ?? node.css.get('place-content'));
    if (align === undefined) return block;
    return {
      ...block,
      paint: (x, y, width, tall) => {
        const spare = Math.max(0, tall - block.height(width));
        block.paint(x, y + spare * alignShare(align), width, tall - spare);
      },
    };
  }

  /**
   * In a row spread to its ends, an empty heading at either end whose
   * neighbours all have words only holds the place: it draws nothing.
   */
  private markSpacerHeadings(node: SketchNode): void {
    const last = node.kids.length - 1;
    for (const end of [0, last]) {
      const kid = node.kids[end];
      if (typeof kid !== 'object' || !/^h[1-6]$/.test(kid.tag) || sketchText(kid) !== '') continue;
      const neighboursHaveWords = node.kids.every((other, index) => index === end || sketchText(other) !== '');
      if (neighboursHaveWords) this.placeholders.add(kid);
    }
  }

  /** A plain container: grid, row or column of its children. */
  private container(node: SketchNode): Block {
    const tracks = this.gridTracks(node);
    if (tracks !== undefined) return this.placeDown(node, this.grid(node, tracks));
    const sideBySide = this.isRow(node);
    if (sideBySide && node.css.get('justify-content') === 'space-between' && node.kids.length > 2) this.markSpacerHeadings(node);
    const kids = this.flow(node);
    const reversed = (node.css.get('flex-direction') ?? '').endsWith('reverse');
    const inlineWithoutWidth = node.css.has('flow') && !node.css.has('width');
    const laid = node.css.get('display') === 'flex' ? this.spread(reversed ? [...kids].reverse() : kids, inlineWithoutWidth ? undefined : (node.css.get('justify-content') ?? node.css.get('place-content'))) : kids;
    const align = alignOf(node.css.get('align-items') ?? node.css.get('place-items'));
    return this.placeDown(node, sideBySide ? this.row(laid, this.gapOf(node, 'column'), align, this.gapOf(node, 'row')) : this.column(laid, this.gapOf(node, 'row'), align));
  }

  /* ---------------------------------------------------------------- */
  /* Controls                                                          */
  /* ---------------------------------------------------------------- */

  /** A button: a box with words in the middle, heavier when pressed or filled. */
  private button(words: string, heavy: boolean, radius = 4, node?: SketchNode): Block {
    const measure = this.measure;
    const lines = (width: number): number => measure.lines(words, 'small', width - 16);
    const height = (width: number): number => this.controlHeight(40, node) + (lines(width) - 1) * this.line('small');
    return {
      min: measure.widestWord(words, 'small') + 20,
      snug: measure.width(words, 'small') + 36,
      want: measure.width(words, 'small') + 36,
      height,
      paint: (x, y, width, tall) => {
        const own = Math.min(tall, height(width) + 4);
        const top = y + Math.max(0, tall - height(width) - 4) / 2;
        if (node !== undefined) this.fillBehind(node, x, top, width, own, radius);
        this.pen.box(x, top, width, own, radius, heavy ? SKETCH_HEAVY_STROKE : undefined);
        this.pen.write(words, 'small', x + 8, top + (own - lines(width) * this.line('small')) / 2, width - 16, true);
      },
    };
  }

  /** A text field, text area or select. */
  private field(node: SketchNode): Block {
    const type = (node.attrs.get('type') ?? 'text').toLowerCase();
    if (type === 'hidden') return leaf(0, () => undefined, 0);
    if (type === 'checkbox' || type === 'radio') {
      const on = node.attrs.has('checked');
      return {
        words: true,
        ...leaf(
          18,
          (x, y) => {
            if (type === 'radio') {
              this.pen.circle(x + 8, y + 9, 7);
              if (on) this.pen.circle(x + 8, y + 9, 3, true);
            } else {
              this.pen.box(x + 1, y + 2, 14, 14);
              if (on) {
                this.pen.polyline([[x + 4, y + 9], [x + 7, y + 13], [x + 13, y + 5]]);
              }
            }
          },
          18,
        ),
      };
    }
    if (type === 'submit' || type === 'button') return this.button(node.attrs.get('value') ?? 'Submit', type === 'submit', radiusOf(node), node);
    const options = elementKids(node);
    const chosen = options.find((option) => option.attrs.has('selected')) ?? options[0];
    const rows = node.tag === 'textarea' ? Math.max(2, Math.min(12, cssPixels(node.attrs.get('rows')) ?? 3)) : 1;
    const words =
      node.tag === 'textarea' && sketchText(node) !== ''
        ? sketchText(node)
        : node.tag === 'select'
          ? sketchText(chosen ?? '')
          : (node.attrs.get('value') ?? node.attrs.get('placeholder') ?? '');
    const inset = node.tag === 'select' ? 36 : 20;
    const lines = (width: number): number => (words === '' ? 1 : this.measure.lines(words, 'small', width - inset));
    const base = rows === 1 ? this.controlHeight(38, node) : rows * 24;
    const height = (width: number): number => Math.max(base, 16 * (rows === 1 ? this.squeeze : 1) + lines(width) * this.line('small'));
    return {
      min: Math.max(56, this.measure.widestWord(words, 'small') + inset),
      height,
      paint: (x, y, width, tall) => {
        const own = cssPixels(node.css.get('height')) ?? Math.min(tall, height(width));
        this.pen.box(x, y, width, own, radiusOf(node));
        if (words !== '') this.pen.write(words, 'small', x + 10, y + (rows === 1 ? (own - lines(width) * this.line('small')) / 2 : 8), width - inset);
        if (node.tag === 'select') {
          const mid = y + own / 2;
          this.pen.polyline([[x + width - 20, mid - 2], [x + width - 14, mid + 4], [x + width - 8, mid - 2]]);
        }
      },
    };
  }

  /** Paints the fill behind a box: its board color, or a faint tint when it has words on grey. */
  private fillBehind(node: SketchNode, x: number, y: number, width: number, height: number, radius: number): void {
    const color = boardColorOf(node);
    if (color !== undefined && width > 0 && height > 0) {
      this.pen.colorFill(color, x, y, width, height, radius);
      return;
    }
    const pale = nodeFill(node) === 'pale';
    if ((pale || hasRealFill(node)) && sketchText(node) !== '' && width > 0 && height > 0) this.pen.tint(x, y, width, height, radius, pale);
  }

  /* ---------------------------------------------------------------- */
  /* Navigation and lists                                              */
  /* ---------------------------------------------------------------- */

  /** Records what a tab bar or menu offers, for its part. */
  private noteRole(node: SketchNode, role: SketchPartRole): void {
    if (this.parts !== undefined) this.roles.set(node.start, role);
  }

  private readonly roles = new Map<number, SketchPartRole>();

  /** Tabs (in a line, the current one underlined) or a menu (one per line). */
  private tabs(node: SketchNode): Block {
    const items = node.kids.flatMap((kid) => (typeof kid === 'string' ? [] : this.isLinkGroup(kid) ? elementKids(kid) : [kid]));
    const lit = (item: SketchNode): boolean => isCurrent(item) || hasRealFill(item) || elementKids(item).some(lit);
    const rowHeight = this.line('small') + 14;
    const asMenu = this.asideDepth > 0 || node.css.has('row-gap') || (node.css.get('flex-direction') ?? '').startsWith('column');
    this.noteRole(node, { kind: asMenu ? 'menu' : 'tabs', items: items.map((item) => ({ words: spokenWords(item), on: lit(item) })) });
    const measure = this.measure;
    if (asMenu) {
      return this.column(
        items.map((item) =>
          leaf(rowHeight, (x, y, width) => {
            this.pen.write(sketchText(item), 'small', x, y, width);
            if (lit(item)) this.pen.line(x, y + rowHeight - 6, x + Math.min(width, 60), y + rowHeight - 6);
          }),
        ),
        2,
      );
    }
    const widths = items.map((item) => measure.width(sketchText(item), 'small') + 8);
    /** How many lines the tabs need at `width`. */
    const tabLines = (width: number): number => {
      for (let count = 1; count < items.length; count++) {
        this.pen.measure.work.spend(items.length);
        const per = Math.ceil(items.length / count);
        let fits = true;
        for (let line = 0; line < count && fits; line++) fits = sum(widths.slice(line * per, (line + 1) * per)) <= width;
        if (fits) return count;
      }
      return Math.max(1, items.length);
    };
    const lineTall = (width: number): number =>
      rowHeight - this.line('small') + this.line('small') * Math.max(1, ...items.map((item) => measure.lines(sketchText(item), 'small', width)));
    return {
      min: Math.max(0, ...items.map((item) => measure.widestWord(sketchText(item), 'small') + 8)),
      snug: sum(widths),
      want: sum(widths),
      height: (width) => tabLines(width) * lineTall(width),
      paint: (x, y, width) => {
        const count = tabLines(width);
        const tall = lineTall(width);
        const per = Math.ceil(items.length / count);
        for (let line = 0; line < count; line++) {
          const these = items.slice(line * per, (line + 1) * per);
          const natural = widths.slice(line * per, (line + 1) * per);
          const even = width / Math.max(1, these.length);
          const extra = width - sum(natural);
          const cells = natural.every((own) => own <= even) ? natural.map(() => even) : natural.map((own) => own + extra / these.length);
          let left = x;
          these.forEach((item, index) => {
            const cell = cells[index]!;
            const top = y + line * tall;
            this.pen.write(sketchText(item), 'small', left, top, cell, true);
            if (lit(item)) this.pen.line(left + cell * 0.2, top + tall - 5, left + cell * 0.8, top + tall - 5, SKETCH_HEAVY_STROKE);
            left += cell;
          });
        }
        this.pen.line(x, y + count * tall - 3, x + width, y + count * tall - 3);
      },
    };
  }

  /** A stepper: circles joined by lines, the current one filled; labels under them, or beside them when there is no room. */
  private steps(node: SketchNode): Block {
    const items = elementKids(node);
    const count = Math.max(1, items.length);
    const across = this.isRow(node) || (this.gridTracks(node)?.length ?? 0) > 1;
    this.noteRole(node, { kind: 'steps', items: items.map((item) => ({ words: spokenWords(item), on: isCurrent(item) })) });
    const measure = this.measure;
    const labelWidths = items.map((item) => Math.max(20, measure.width(sketchText(item), 'small') + 4));
    const small = this.line('small');
    const wordsUnder = (width: number): boolean => across && items.every((item) => measure.widestWord(sketchText(item), 'small') + 4 <= width / count);
    const underTall = (width: number): number => 28 + small * Math.max(1, ...items.map((item) => measure.lines(sketchText(item), 'small', width / count)));
    /** Labels centered under their circle without overlapping when staggered over `rows` lines. */
    const center = (index: number, width: number): number => Math.max(0, Math.min(width - labelWidths[index]!, ((index + 0.5) * width) / count - labelWidths[index]! / 2));
    const staggers = (width: number, rows: number): boolean => {
      measure.work.spend(items.length);
      if (!across || width / count < 20) return false;
      return labelWidths.every((own, index) => own <= width && (index + rows >= count || center(index, width) + own <= center(index + rows, width)));
    };
    const staggerRows = (width: number): number => (staggers(width, 1) ? 1 : staggers(width, 2) ? 2 : 0);
    return {
      min: Math.max(0, ...items.map((item) => measure.widestWord(sketchText(item), 'small') + 26)),
      height: (width) => {
        if (wordsUnder(width)) return underTall(width);
        const rows = staggerRows(width);
        return rows > 0 ? 28 + rows * small : items.length * 26;
      },
      paint: (x, y, width) => {
        const step = width / count;
        const under = wordsUnder(width);
        const rows = under ? 0 : staggerRows(width);
        const inLine = under || rows > 0;
        items.forEach((item, index) => {
          const cx = inLine ? x + (index + 0.5) * step : x + 9;
          const cy = inLine ? y + 10 : y + 10 + index * 26;
          this.pen.circle(cx, cy, 8);
          if (isCurrent(item)) this.pen.circle(cx, cy, 4, true);
          if (index > 0) {
            if (inLine) this.pen.line(cx - step + 9, cy, cx - 9, cy);
            else this.pen.line(cx, cy - 18, cx, cy - 8);
          }
          const words = sketchText(item);
          if (words === '') return;
          if (under) this.pen.write(words, 'small', x + index * step, y + 26, step, true);
          else if (rows > 0) this.pen.write(words, 'small', x + center(index, width), y + 26 + (index % rows) * small, labelWidths[index]!, true);
          else this.pen.write(words, 'small', x + 24, cy - 9, width - 24);
        });
      },
    };
  }

  /** A bulleted list item. */
  private listItem(node: SketchNode): Block {
    if (isBox(node) || this.isRow(node) || !this.holdsOnlyInline(node)) return this.container(node);
    const words = sketchText(node);
    const bullet = leaf(18, (x, y, _width, tall) => this.pen.circle(x + 3, y + tall / 2, 1.6, true), 8);
    const body: Block =
      words === ''
        ? leaf(SCRIBBLE_LINE + 4, (x, y, width) => this.pen.scribble(x, y + 8, width * 0.8, 1))
        : this.text(words);
    return this.row([bullet, { ...body, want: undefined, snug: undefined, loose: true, grow: 1 }], 6);
  }

  /** A table: a frame, column and row lines, small words in each cell (a scribble in an empty one). */
  private table(node: SketchNode): Block {
    const rows: SketchNode[] = [];
    const gather = (from: SketchNode): void => {
      for (const kid of elementKids(from)) {
        if (kid.tag === 'tr') rows.push(kid);
        else gather(kid);
      }
    };
    gather(node);
    const cellsOf = rows.map((row) => elementKids(row));
    const columns = Math.max(1, ...cellsOf.map((cells) => cells.length));
    const measure = this.measure;
    const natural = Array.from({ length: columns }, (_, column) => 16 + Math.max(20, ...cellsOf.map((cells) => measure.widestWord(sketchText(cells[column] ?? ''), 'small'))));
    const naturalTotal = sum(natural);
    const columnWidths = (width: number): number[] => natural.map((own) => (width >= naturalTotal ? own + (width - naturalTotal) / columns : (own * width) / naturalTotal));
    const words = cellsOf.map((cells) => cells.map((cell) => sketchText(cell)));
    const rowTall = (row: number, width: number): number => {
      const widths = columnWidths(width);
      return 14 + this.line('small') * Math.max(1, ...words[row]!.map((text, column) => measure.lines(text, 'small', widths[column]! - 16)));
    };
    const height = memo((width) => sum(rows.map((_, row) => rowTall(row, width))));
    return {
      min: naturalTotal,
      height,
      paint: (x, y, width) => {
        const widths = columnWidths(width);
        const tall = height(width);
        this.pen.box(x, y, width, tall);
        let left = x;
        widths.forEach((own, column) => {
          if (column > 0) this.pen.line(left, y + 3, left, y + tall - 3);
          left += own;
        });
        let top = y;
        rows.forEach((_, row) => {
          if (row > 0) this.pen.line(x + 3, top, x + width - 3, top);
          let cellLeft = x;
          words[row]!.forEach((text, column) => {
            const room = widths[column]! - 16;
            if (text !== '') this.pen.write(text, 'small', cellLeft + 8, top + 7, room);
            else this.pen.scribble(cellLeft + 8, top + rowTall(row, width) / 2, room * 0.7, 1);
            cellLeft += widths[column]!;
          });
          top += rowTall(row, width);
        });
      },
    };
  }

  /* ---------------------------------------------------------------- */
  /* Elements                                                          */
  /* ---------------------------------------------------------------- */

  /** The block an element draws as, before its box, sizes and part. */
  private elementBlock(node: SketchNode): Block | undefined {
    const words = sketchText(node, this.measure.work);
    const centered = node.css.get('text-align') === 'center';
    if (node.attrs.get('role') === 'button') return this.button(words, hasRealFill(node) || isCurrent(node), radiusOf(node), node);
    if (node.tag === 'nav') return this.nav(node);
    const progress = progressOf(node);
    if (progress !== undefined) {
      const tall = Math.max(8, cssPixels(node.css.get('height')) ?? 10);
      const radius = radiusOf(node, SCREEN_SKETCH_LIMITS.maxHeight);
      const inner = node.kids[0];
      const color = typeof inner === 'object' ? boardColorOf(inner) : undefined;
      return leaf(
        tall,
        (x, y, width) => {
          if (progress > 0) {
            if (color === undefined) this.pen.greyFill(x, y, width * progress, tall, radius);
            else this.pen.colorFill(color, x, y, width * progress, tall, radius);
          }
          this.pen.box(x, y, width, tall, radius);
        },
        undefined,
        40,
      );
    }
    if (isSwatch(node)) {
      const tall = cssPixels(node.css.get('height'));
      const color = boardColorOf(node);
      return leaf(
        tall ?? 20,
        (x, y, width, height) => {
          const own = Math.min(height, tall ?? height);
          if (color === undefined) this.pen.greyFill(x, y, width, own, radiusOf(node, 0));
          else this.pen.colorFill(color, x, y, width, own, radiusOf(node, 0));
        },
        undefined,
        cssPixels(node.css.get('width')) ?? 40,
      );
    }
    const kind = TAG_KINDS.get(node.tag);
    if (kind === 'none') return undefined;
    const drawn = kind === undefined ? undefined : this.tagBlock(kind, node, words, centered);
    if (drawn !== undefined) return drawn;
    if (!this.isRow(node) && this.holdsOnlyInline(node) && node.kids.length > 0 && node.kids.every((kid) => typeof kid === 'string' || kid.kids.every((inner) => typeof inner === 'string'))) {
      return this.text(words, 'small', centered);
    }
    if (node.tag === 'label' && node.kids.some(isTickBox)) {
      return this.row(this.flow(node, true), 8);
    }
    if ((node.tag === 'header' || node.tag === 'footer') && !node.css.has('display')) {
      return this.row(this.flow(node, true).flatMap((block, index) => (index === 1 ? [spacer(), block] : [block])));
    }
    if (node.tag === 'aside') return { ...this.container(node), across: 0.6 };
    return this.container(node);
  }

  /** The block of an element its tag decides (undefined: lay it out as a container). */
  private tagBlock(kind: Exclude<TagKind, 'none'>, node: SketchNode, words: string, centered: boolean): Block | undefined {
    if (kind === 'heading') {
      if (words !== '') return this.text(words, HEADING_SIZES.get(node.tag) ?? 'small', centered);
      const draw = this.placeholders.has(node) ? undefined : (x: number, y: number, width: number): void => this.pen.wave(x, y + 7, width * 0.6);
      return leaf(14, draw ?? (() => undefined));
    }
    if (kind === 'paragraph') return this.paragraph(words);
    if (kind === 'button') return this.button(words, hasRealFill(node) || isCurrent(node) || node.attrs.get('type') === 'submit', radiusOf(node), node);
    if (kind === 'field') return this.field(node);
    if (kind === 'picture') return this.picture(node);
    if (kind === 'item') return this.listsAsLayout ? undefined : this.listItem(node);
    if (kind === 'icon') {
      if (words !== '' && node.tag === 'i') return this.text(words);
      return { words: true, ...leaf(18, (x, y) => this.pen.circle(x + 9, y + 9, 8), 18, Math.min(18, cssPixels(node.css.get('width')) ?? 18)) };
    }
    if (kind === 'rule') return leaf(2, (x, y, width) => this.pen.line(x, y + 1, x + width, y + 1));
    if (kind === 'table') return this.table(node);
    return this.list(node);
  }

  /** A paragraph: lines of scribble, about as many as its words would take. */
  private paragraph(words: string): Block {
    const lineCount = (width: number): number => {
      if (words === '') return 2;
      return Math.min(8, Math.max(1, Math.ceil((words.length * 7) / Math.max(width, 1))));
    };
    const reach = (width: number): number => {
      const room = width - 12;
      return lineCount(width) > 1 || words === '' ? room : Math.min(room, Math.max(36, (words.length * 7) / 0.6));
    };
    return {
      min: 40,
      ...(words === '' ? {} : { want: Math.max(48, words.length * 7) }),
      height: (width) => lineCount(width) * SCRIBBLE_LINE + 6,
      paint: (x, y, width) => this.pen.scribble(x + 2, y + 5, reach(width), lineCount(width)),
    };
  }

  /** A picture, video or canvas: a crossed box, as tall as asked (else it fills spare height). */
  private picture(node: SketchNode): Block {
    const tall = cssPixels(node.css.get('height')) ?? cssPixels(node.attrs.get('height'));
    return {
      min: Math.min(40, cssPixels(node.css.get('width')) ?? 40),
      fills: tall === undefined,
      height: () => tall ?? 120 * this.squeeze,
      paint: (x, y, width, height) => this.pen.crossedBox(x, y, width, height, radiusOf(node)),
    };
  }

  /** A list: tabs inside a nav, a stepper, a layout of its items, or bulleted items. */
  private list(node: SketchNode): Block {
    if (this.navDepth > 0 && this.isLinkGroup(node)) return this.tabs(node);
    if (node.tag === 'ol' && (this.isRow(node) || elementKids(node).some(isCurrent))) return this.steps(node);
    const outer = this.listsAsLayout;
    const display = node.css.get('display') ?? '';
    this.listsAsLayout = this.isRow(node) || display === 'flex' || display === 'grid' || node.css.get('list-style') === 'none';
    try {
      if (this.listsAsLayout) return this.container(node);
      return this.column(elementKids(node).flatMap((item) => this.partBlock(item) ?? []), 8 * this.squeeze);
    } finally {
      this.listsAsLayout = outer;
    }
  }

  private nav(node: SketchNode): Block {
    const pair = this.nameAndLinks(node);
    if (pair !== undefined && this.isTabRow(node)) {
      const [name, rest] = pair;
      const first = rest.kids[0];
      const links = typeof first === 'object' && this.isLinkGroup(first) ? [this.tabs(rest)] : this.flow(rest, true);
      return this.row([this.text(sketchText(name), 'body'), spacer(), ...links], this.gapOf(node, 'column'), 'center');
    }
    if (this.isTabRow(node)) return this.tabs(node);
    this.navDepth += 1;
    const block = node.css.has('display')
      ? this.container(node)
      : this.asideDepth > 0
        ? this.column(this.flow(node, true), 8)
        : this.row(this.flow(node, true), this.gapOf(node, 'column'), alignOf(node.css.get('align-items') ?? node.css.get('place-items')));
    this.navDepth -= 1;
    return block;
  }

  /** Lines on the sides with their own border. */
  private edges(block: Block, node: SketchNode): Block {
    const tabsBar = node.tag === 'nav' && this.isTabRow(node) && this.asideDepth === 0 && !(node.css.get('flex-direction') ?? '').startsWith('column');
    const top = edgeShown(node.css.get('border-top'));
    const bottom = edgeShown(node.css.get('border-bottom')) && !tabsBar;
    const left = edgeShown(node.css.get('border-left'));
    const right = edgeShown(node.css.get('border-right'));
    if (!top && !bottom && !left && !right) return block;
    const inset = (on: boolean): number => (on ? 6 : 0);
    const across = inset(left) + inset(right);
    return {
      ...block,
      ...(block.want !== undefined ? { want: block.want + across } : {}),
      height: (width) => block.height(width - across) + inset(top) + inset(bottom),
      paint: (x, y, width, tall) => {
        block.paint(x + inset(left), y + inset(top), width - across, tall - inset(top) - inset(bottom));
        if (top) this.pen.line(x, y, x + width, y);
        if (bottom) this.pen.line(x, y + tall, x + width, y + tall);
        if (left) this.pen.line(x, y, x, y + tall);
        if (right) this.pen.line(x + width, y, x + width, y + tall);
      },
    };
  }

  /** Applies an element's own sizes and placement. */
  private sized(block: Block, node: SketchNode): Block {
    const css = node.css;
    const widthValue = css.get('width') ?? css.get('flex-basis');
    const grow = Math.min(1000, parseFloat(css.get('flex') ?? ''));
    const atLeast = Math.max(cssPixels(css.get('height')) ?? 0, cssPixels(css.get('min-height')) ?? 0);
    const fixed = cssPixels(widthValue);
    const widest = cssPixels(css.get('max-width'));
    const share = cssFraction(widthValue);
    const heightShare = cssFraction(css.get('height'));
    const self = alignOf(css.get('align-self'));
    const column = css.get('grid-column') ?? '';
    const spanned = column.startsWith('span') ? plainNumber(column.slice('span'.length).trim(), 2) : undefined;
    const span = column.includes('-1') ? SCREEN_SKETCH_LIMITS.maxColumns : (spanned ?? 1);
    const start = Number(css.get('grid-column-start')) || 0;
    const cellAlign = alignOf(css.get('justify-self'));
    const out: Block = { ...block, height: (width) => Math.max(block.height(width), Math.min(atLeast, SCREEN_SKETCH_LIMITS.maxHeight)) };
    if (fixed !== undefined) {
      out.snug = fixed;
      out.want = fixed;
      out.loose = false;
    }
    if (fixed !== undefined || widest !== undefined) out.max = Math.min(fixed ?? SCREEN_SKETCH_LIMITS.maxWidth, widest ?? SCREEN_SKETCH_LIMITS.maxWidth);
    if (Number.isFinite(grow) && grow > 0) out.grow = grow;
    if (share !== undefined) out.share = share;
    if (css.get('margin-inline') === 'auto') out.push = 'center';
    else if (css.get('margin-left') === 'auto') out.push = 'end';
    if (self !== undefined) out.self = self;
    if (heightShare !== undefined) out.heightShare = heightShare;
    if (cssPixels(css.get('height')) !== undefined) out.sized = true;
    if (span > 1) out.span = span;
    if (start > 0) out.start = start;
    if (cellAlign !== undefined) out.cellAlign = cellAlign;
    return out;
  }

  /** An element with its box (frame, fill and padding) and sizes. */
  private framed(node: SketchNode): Block | undefined {
    if (node.tag === 'aside') this.asideDepth += 1;
    const plain = this.elementBlock(node);
    if (node.tag === 'aside') this.asideDepth -= 1;
    if (plain === undefined) return undefined;
    const color = boardColorOf(node);
    const inner: Block =
      color !== undefined && (isBox(node) || isButtonLike(node))
        ? {
            ...plain,
            paint: (x, y, width, height) => {
              const before = this.pen.paper;
              this.pen.paper = color;
              plain.paint(x, y, width, height);
              this.pen.paper = before;
            },
          }
        : plain;
    if (!isBox(node)) return this.sized(isControl(node) ? inner : this.edges(inner, node), node);
    const inline = INLINE_TAGS.has(node.tag) || node.css.has('flow');
    const pad = inline ? 8 : 10;
    const heavy = (hasRealFill(node) && node.tag === 'a') || (hasDarkFill(node) && this.isShortLabel(node));
    const radius = radiusOf(node);
    const lowest = inline || node.css.has('height') ? 0 : 44 * this.squeeze;
    const boxed: Block = {
      ...inner,
      min: inner.min + 2 * pad,
      want: inner.want === undefined ? undefined : inner.want + 2 * pad,
      snug: inline && inner.snug !== undefined ? inner.snug + 2 * pad : undefined,
      grow: undefined,
      share: undefined,
      max: undefined,
      push: undefined,
      self: undefined,
      fills: undefined,
      height: (width) => Math.max(inner.height(width - 2 * pad) + 2 * pad * this.squeeze, lowest),
      paint: (x, y, width, height) => {
        this.fillBehind(node, x, y, width, height, radius);
        this.pen.box(x, y, width, height, radius, heavy ? SKETCH_HEAVY_STROKE : undefined);
        inner.paint(x + pad, y + pad * this.squeeze, width - 2 * pad, height - 2 * pad * this.squeeze);
      },
    };
    return this.sized(boxed, node);
  }

  /**
   * An element as a part: recorded for picking, drawn moved (over the rest,
   * kept on the screen) or not drawn when hidden.
   */
  private partBlock(node: SketchNode): Block | undefined {
    const block = this.framed(node);
    const [dx, dy] = translationOf(node);
    const hidden = isHiddenPart(node);
    if (block === undefined || node.start < 0 || (this.parts === undefined && dx === 0 && dy === 0 && !hidden)) return block;
    return { ...block, paint: (x, y, width, height) => this.paintPart(node, block, x, y, width, height, dx, dy, hidden) };
  }

  private paintPart(node: SketchNode, block: Block, x: number, y: number, width: number, height: number, dx: number, dy: number, hidden: boolean): void {
    const pen = this.pen;
    const parts = this.parts;
    const start = pen.mark();
    const movedBefore = this.moved.length;
    const partsBefore = parts?.length ?? 0;
    let left = x;
    let top = y;
    if ((dx !== 0 || dy !== 0) && !this.measuringMove) {
      // Where it would land unmoved, to keep the move on the screen.
      this.measuringMove = true;
      const outer = pen.beginBounds();
      block.paint(x, y, width, height);
      const landed = pen.endBounds(outer);
      pen.rewind(start);
      this.moved.length = movedBefore;
      if (parts !== undefined) parts.length = partsBefore;
      this.measuringMove = false;
      if (landed !== undefined) {
        const [room0, room1, room2, room3] = this.room;
        left = x + keepWithin(dx, landed[0], landed[2] - landed[0], room0, room2);
        top = y + keepWithin(dy, landed[1], landed[3] - landed[1], room1, room3);
      }
    }
    const shifted = left !== x || top !== y;
    const recording = parts !== undefined && this.isPickable(node);
    const outer = recording || shifted ? pen.beginBounds() : null;
    const upBefore = this.partNow;
    let index: number | undefined;
    if (recording) {
      const role = this.roles.get(node.start) ?? partRole(node, this.fieldLabels());
      index =
        parts!.push({
          tag: node.tag,
          start: node.start,
          text: partWords(node),
          first: firstWords(node),
          box: [left, top, left + width, top + height],
          moved: [left - x, top - y],
          hidden,
          holds: isBox(node),
          ...(this.partNow !== undefined ? { up: this.partNow } : {}),
          ...(role !== undefined ? { role } : {}),
        }) - 1;
      this.partNow = index;
    }
    block.paint(left, top, width, height);
    const drawn = outer === null ? undefined : pen.endBounds(outer);
    const box: SketchBox = drawn ?? [left, top, left + width, top + height];
    if (recording && index !== undefined) {
      const part = parts![index]!;
      part.box = box;
      const holdsParts = parts!.some((other) => other.up === index);
      if (!holdsParts && this.moved.length === movedBefore && !pen.drewSince(start) && !this.insideHidden(index)) part.empty = true;
    }
    this.partNow = upBefore;
    if (!hidden && outer !== null) pen.cover(...box);
    if (hidden) {
      pen.rewind(start);
      this.moved.length = movedBefore;
      parts?.slice(partsBefore).forEach((part) => delete part.role);
      return;
    }
    if (shifted) {
      this.moved.splice(movedBefore, 0, { svg: backdrop(box, pen.paper ?? SKETCH_PAPER) + pen.svg(start), box, from: start.words, to: pen.words.length });
      pen.rewind({ ...start, words: pen.words.length });
    }
  }

  /** Whether a part sits inside a hidden one. */
  private insideHidden(index: number): boolean {
    let at = this.parts?.[index];
    while (at !== undefined && !at.hidden) at = at.up === undefined ? undefined : this.parts?.[at.up];
    return at !== undefined;
  }

  /** Field labels, worked out once per screen. */
  private labels: Map<SketchNode, string> | undefined;
  private labelRoot: SketchNode | undefined;

  private fieldLabels(): Map<SketchNode, string> {
    if (this.labels === undefined) this.labels = this.labelRoot === undefined ? new Map() : fieldLabels(this.labelRoot);
    return this.labels;
  }

  /** The root, for field labels (when parts are collected). */
  setRoot(root: SketchNode): void {
    this.labelRoot = root;
  }

  /** The block of the whole screen. */
  screen(node: SketchNode): Block {
    return this.sized(this.container(node), node);
  }
}

/** Moves `by`, keeping a thing at `from`, `size` long, within [`low`, `high`]. */
export function keepWithin(by: number, from: number, size: number, low: number, high: number): number {
  return Math.max(Math.min(0, low - from), Math.min(Math.max(0, high - from - size), by));
}

/** Paper behind a moved part, so it covers where it was. */
function backdrop([left, top, right, bottom]: SketchBox, paper: string): string {
  return `<rect x="${sketchNumber(left - 1)}" y="${sketchNumber(top - 1)}" width="${sketchNumber(right - left + 2)}" height="${sketchNumber(bottom - top + 2)}" rx="4" fill="${paper}"/>`;
}

/** Words of an element as read aloud: visible text, fields and hidden parts left out. */
export function spokenWords(kid: SketchKid, skip: readonly string[] = []): string {
  const gather = (at: SketchKid): string =>
    typeof at === 'string'
      ? at
      : at.kids
          .flatMap((inner) => (typeof inner !== 'string' && (isHiddenPart(inner) || skip.includes(inner.tag)) ? [] : [gather(inner)]))
          .join(' ');
  return gather(kid).replace(/\s+/g, ' ').trim();
}

const isTickBox = (kid: SketchKid | undefined): boolean => typeof kid === 'object' && kid.tag === 'input' && /^(checkbox|radio)$/i.test(kid.attrs.get('type') ?? '');
const holdsField = (node: SketchNode): boolean => node.kids.some((kid) => typeof kid !== 'string' && (FIELD_TAGS.includes(kid.tag) || holdsField(kid)));

/**
 * The label of each field: its `<label>` (wrapping it, or just before it),
 * the words beside a checkbox or radio, or words just before a group of
 * fields.
 */
function fieldLabels(root: SketchNode): Map<SketchNode, string> {
  const labels = new Map<SketchNode, string>();
  labelFieldsIn(root, '', '', labels);
  return labels;
}

/** Words a kid offers as a label: its text, or a `<label>` (or, unless `labelsOnly`, a `<span>`) with no field in it. */
function offeredLabel(kid: SketchKid | undefined, labelsOnly: boolean): string {
  if (kid === undefined) return '';
  if (typeof kid === 'string') return labelsOnly ? '' : spokenWords(kid);
  const offers = kid.tag === 'label' || (!labelsOnly && kid.tag === 'span');
  return offers && !isHiddenPart(kid) && !holdsField(kid) ? spokenWords(kid) : '';
}

/**
 * Whether the words of a run of checkboxes come before each box: words
 * stand before the first one, and none follow the last (or a field does).
 */
function tickWordsLead(kids: readonly SketchKid[]): boolean {
  const first = kids.findIndex(isTickBox);
  if (first <= 0 || offeredLabel(kids[first - 1], false) === '') return false;
  const last = kids.findLastIndex(isTickBox);
  const beyond = kids[last + 2];
  return offeredLabel(kids[last + 1], false) === '' || (typeof beyond === 'object' && FIELD_TAGS.includes(beyond.tag));
}

function labelFieldsIn(node: SketchNode, wrapping: string, leading: string, labels: Map<SketchNode, string>): void {
  const kids = node.kids;
  const lead = tickWordsLead(kids);
  let carried = leading;
  for (let index = 0; index < kids.length; index++) {
    const kid = kids[index]!;
    if (typeof kid === 'string' || kid.attrs.get('type') === 'hidden') continue;
    const afterTickWords = !lead && isTickBox(kids[index - 2]);
    const before = (afterTickWords ? '' : offeredLabel(kids[index - 1], true)) || carried;
    const isField = FIELD_TAGS.includes(kid.tag);
    if (isField) {
      const own = isTickBox(kid) ? offeredLabel(kids[lead ? index - 1 : index + 1], false) : before;
      labels.set(kid, wrapping || own);
    } else {
      const inside = kid.tag === 'label' ? spokenWords(kid, [...FIELD_TAGS, 'button', 'label']) : wrapping;
      const handed = before !== '' && spokenWords(kid, FIELD_TAGS) === '' ? before : '';
      labelFieldsIn(kid, inside, handed, labels);
    }
    if (isField || holdsField(kid)) carried = '';
  }
}

/** What a part is, for people: a button, a field, a heading… (undefined: just a block). */
function partRole(node: SketchNode, labels: Map<SketchNode, string>): SketchPartRole | undefined {
  const type = node.tag === 'input' ? (node.attrs.get('type') ?? '').toLowerCase() : '';
  if (node.tag === 'button' || node.attrs.get('role') === 'button') return { kind: 'button', words: spokenWords(node) };
  if (progressOf(node) !== undefined) return { kind: 'bar', words: '' };
  if (type === 'submit' || type === 'button') return { kind: 'button', words: node.attrs.get('value') ?? 'Submit' };
  if (type === 'checkbox' || type === 'radio') return { kind: type, words: labels.get(node) ?? '', on: node.attrs.has('checked') };
  if (FIELD_TAGS.includes(node.tag)) {
    const options = elementKids(node);
    const shown = node.tag === 'select' ? (options.find((option) => option.attrs.has('selected')) ?? options[0] ?? '') : node;
    return { kind: 'field', words: labels.get(node) || spokenWords(shown) || node.attrs.get('placeholder') || (node.attrs.get('value') ?? '') };
  }
  if (/^h[1-6]$/.test(node.tag)) return { kind: 'heading', words: spokenWords(node) };
  if (['img', 'video', 'picture', 'canvas'].includes(node.tag)) return { kind: 'image', words: '' };
  return node.tag === 'table' ? { kind: 'table', words: '' } : undefined;
}

/** `repeat(n, track)` (n a count, or auto-fit/auto-fill: no count). */
function repeatedTrack(template: string): { count?: number; track: string } | undefined {
  if (!template.startsWith('repeat(') || !template.endsWith(')')) return undefined;
  const inside = template.slice('repeat('.length, -1);
  const comma = inside.indexOf(',');
  if (comma < 0) return undefined;
  const times = inside.slice(0, comma).trim();
  const track = inside.slice(comma + 1).trim();
  if (times === 'auto-fit' || times === 'auto-fill') return { track };
  const count = plainNumber(times, 3);
  return count === undefined || !Number.isInteger(count) ? undefined : { count, track };
}

/** The tracks of a template, a function call (`minmax(…)`) kept whole. */
function splitTracks(template: string): string[] {
  const tracks: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of template) {
    if (char === '(') depth += 1;
    if (char === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && /\s/.test(char)) {
      if (current !== '') tracks.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  if (current !== '') tracks.push(current);
  return tracks.length > 0 ? tracks : ['1fr'];
}

/** The share a track takes of the spare width: its `fr` (the last one inside a function), else 1. */
function frShare(track: string): number {
  const end = track.endsWith(')') ? track.slice(0, -1) : track;
  if (!end.endsWith('fr')) return 1;
  const digits = end.slice(0, -2).split(/[\s,(]/).pop() ?? '';
  return plainNumber(digits, 8) ?? 1;
}
