/**
 * Suggesting mode's edits as ops: what the person types, deletes, restyles or breaks into a new paragraph, worked out
 * against the tab as the editor shows it and written as suggestions of theirs (`suggest: "<id>"` on each op; docs-core
 * proposes the change instead of making it). Typed words are an addition; deleted words stay, struck; words of the
 * person's own still-open addition go outright. Enter inside a paragraph suggests a paragraph break, Backspace at a
 * paragraph's start suggests taking the break before it out, and formatting waits on the words as a format change.
 * Putting a quote, list or caption round blocks (or taking one off) suggests the new shape, and a picture's new
 * alignment, size or crop waits on the picture as a setting. One burst at one place is one suggestion: it joins the person's suggestion right beside it, else it starts a new one.
 *
 * Every plan is worked out before anything is written, so a refusal changes nothing. What the model can't hold as a
 * suggestion yet (a list item split in two, tables, new pictures) is refused with a line to show.
 */
import { type Block, type DocState, type Inline, type Proposal, findBlock, isText, suggestionAsOf, walk } from '@openartifactsai/docs-core';
import type { Node as PMNode, ResolvedPos, Slice } from 'prosemirror-model';
import type { EditorState, Transaction } from 'prosemirror-state';
import { AddMarkStep, RemoveMarkStep, ReplaceStep, Transform } from 'prosemirror-transform';
import { liveKind } from '../code/languages.ts';
import { isSuggestionMark, schema } from '../editor/schema.ts';

type Json = Record<string, unknown>;

export const REFUSALS = {
  notYet: 'That change can’t be made as a suggestion yet.',
  uploads: 'Images and files couldn’t be added. To suggest them, upload them.',
  uploadsLeftOut: 'Images and files were left out. To suggest them, upload them.',
  typedInDeletion: 'This is already suggested for deletion and has text added to it. To bring it back, you can remove that text and try again, or undo your changes.',
  itemBreak: 'A list item can’t be split in two as a suggestion yet.',
  flattened: 'The line breaks in that paste can’t be kept in a suggestion, so the pasted text stays in this line, joined together.',
  peer: 'That’s someone else’s suggestion: to remove it, reject it from its card or ask an editor.',
  changed: 'Someone else just changed that spot, so your change wasn’t made and the page now shows theirs. Check that line before you go on.',
  itemLead: 'A suggestion can\u2019t yet add a new first line or block to a list item that has more below it (someone with edit access can).',
  splitHome:
    'A pending suggestion splits this line in two, so neither half can be deleted, indented or wrapped as another suggestion yet. Accept or reject the split on its card first.',
  settingRides:
    'That empty item may have a setting someone else changed, such as a ticked box, so it stays for now. Untick the box, or someone with edit access can remove it.',
} as const;

/** What Backspace or Delete beside a drawn code block says: it goes from its menu. */
export const useMenu = (live: string): string =>
  live === 'mermaid'
    ? 'To suggest deleting this diagram, open its More actions menu (\u22ef) and choose Delete diagram.'
    : 'To suggest deleting this block, open its More actions menu (\u22ef) and choose Delete block.';

/** Whether a text block is one half of a line an open suggestion splits in two: the new half, or the one before it. */
export function splitHalf(doc: DocState, id: string): boolean {
  const texts = [...walk(doc.blocks)].map(place => place.block).filter(isText);
  const at = texts.findIndex(block => block.id === id);
  const broken = (block: Block | undefined) => !!block && block.suggest?.op === 'ins' && (block.inline ?? []).some(item => !item.suggest);
  return at >= 0 && (broken(texts[at]) || broken(texts[at + 1]));
}

/** What a plan needs of the page. */
export interface PlanContext {
  /** The editor's state; its doc is the tab as `shadow` holds it. */
  state: EditorState;
  shadow: DocState;
  /** A suggestion the person may add to: their own, not someone else's nor an agent's. */
  mine(id: string): boolean;
  /** Ids for what the write adds, from the page's writing session. */
  take(count: number): string[];
  /** A new suggestion's id. */
  fresh(): string;
}

/**
 * Where the caret goes once the write is shown: after a character (or at a text block's start), near a position, or
 * nowhere new (`stay`: a format change moves no text, so the selection holds).
 */
export type Caret = { bid: string; after: string | null } | { near: number; bias: -1 | 1 } | { stay: true };

export type Plan =
  | { kind: 'write'; ops: Json[]; id: string; caret: Caret; rejected?: string[] }
  | { kind: 'move'; caret: Caret }
  | { kind: 'refuse'; why: string };

const refuse = (why: string): Plan => ({ kind: 'refuse', why });
const chars = (from: string, to: string = from) => ({ kind: 'chars', range: [from, to] });
const blocks = (...ids: string[]) => ({ kind: 'blocks', ids });

/** The formatting new words take at a place: the stored marks, else those of the words there; never a suggestion's. */
export function marksAt(state: EditorState, from: number, to = from): Json[] {
  const $from = state.doc.resolve(from);
  const marks = state.storedMarks ?? (from === to ? $from.marks() : ($from.marksAcross(state.doc.resolve(to)) ?? []));
  return marks.filter(mark => !isSuggestionMark(mark)).map(mark => mark.toJSON() as Json);
}

/** Inline content as the op carries it: text with its formatting, and chips. */
export const textContent = (text: string, marks: Json[] = []): Json[] => (text ? [{ type: 'text', text, ...(marks.length ? { marks } : {}) }] : []);

/** How many ids inline content takes: one per character (code point), one per chip. */
export function itemCount(content: readonly Json[]): number {
  let count = 0;
  for (const node of content) count += node.type === 'text' ? Array.from(String(node.text ?? '')).length : 1;
  return count;
}

/** A text block of the editor's doc, with the model's block it shows. */
interface TextPlace {
  node: PMNode;
  /** Position of the block's content start. */
  start: number;
  /** Depth of the text block. */
  depth: number;
  block: Block;
  $pos: ResolvedPos;
}

function textPlace(ctx: PlanContext, pos: number): TextPlace | null {
  const $pos = ctx.state.doc.resolve(pos);
  const node = $pos.parent;
  const bid = node.attrs.bid;
  if (!node.isTextblock || typeof bid !== 'string' || !bid) return null;
  const block = findBlock(ctx.shadow, bid)?.block;
  if (!block?.inline) return null;
  return { node, start: $pos.start(), depth: $pos.depth, block, $pos };
}

/** The item index (characters by code point, chips as one) of a text offset in a text block. */
export function itemIndexAt(node: PMNode, offset: number): number {
  let index = 0;
  let pos = 0;
  for (let i = 0; i < node.childCount && pos < offset; i++) {
    const child = node.child(i);
    if (child.isText) {
      const take = Math.min(child.text!.length, offset - pos);
      index += Array.from(child.text!.slice(0, take)).length;
      pos += take;
    } else {
      index += 1;
      pos += child.nodeSize;
    }
  }
  return index;
}

const index = (place: TextPlace, pos: number) => itemIndexAt(place.node, pos - place.start);

/** A proposal the person may add to, else null. */
const ownOf = (ctx: PlanContext, proposal: Proposal | undefined) => (proposal && ctx.mine(proposal.id) ? proposal.id : null);

/** The block's own suggestion, when it is an addition (or a join) of the person's. */
const ownBlock = (ctx: PlanContext, block: Block) => (block.suggest?.op === 'ins' || block.suggest?.op === 'join' ? ownOf(ctx, block.suggest) : null);

/** An item of someone else's suggestion among `items`. */
const foreign = (ctx: PlanContext, items: readonly Inline[]) => items.some(item => item.suggest && !ctx.mine(item.suggest.id));

/** Words may join the person's own proposed deletion. A change across blocks or a change of shape may not. */
const ownDeletion = (ctx: PlanContext, block: Block) => block.suggest?.op === 'del' ? ownOf(ctx, block.suggest) : null;

/** A second request to remove this block would lose words already proposed inside it. */
export function hasTextInDeletion(part: Block): boolean {
  if (part.suggest?.op !== 'del') return false;
  const deletion = part.suggest.id;
  for (const { block } of walk([part])) {
    if (block.inline?.some(item => item.suggest?.id === deletion && item.suggest.op === 'ins')) return true;
  }
  return false;
}

const closedBlock = (ctx: PlanContext, block: Block) => !!block.suggest && !ownBlock(ctx, block);

/**
 * Inline content (typed or pasted words, a line break) going in at `from`..`to` of one text block: added, and the
 * words it goes over struck.
 */
export function planInsert(ctx: PlanContext, from: number, to: number, content: Json[]): Plan | null {
  const place = textPlace(ctx, from);
  if (!place || !ctx.state.doc.resolve(to).sameParent(place.$pos)) return refuse(REFUSALS.notYet);
  const count = itemCount(content);
  const a = index(place, from);
  const b = index(place, to);
  if (b <= a) {
    if (!count) return null;
  } else if (!count) return planRemove(ctx, from, to, -1);
  const { block } = place;
  const inline = block.inline!;
  const over = inline.slice(a, b);
  // Not over someone else's suggestion, nor in the middle of one.
  const left = inline[a - 1]?.suggest;
  const inside = b <= a && !!left && left.id === inline[a]?.suggest?.id && !ctx.mine(left.id);
  const deletion = ownDeletion(ctx, block);
  if ((!deletion && closedBlock(ctx, block)) || foreign(ctx, over) || inside) return refuse(REFUSALS.peer);
  const id =
    deletion ??
    ownBlock(ctx, block) ??
    over.map(item => ownOf(ctx, item.suggest)).find(Boolean) ??
    ownOf(ctx, inline[a - 1]?.suggest) ??
    ownOf(ctx, inline[b]?.suggest) ??
    ctx.fresh();
  const ids = ctx.take(count);
  const source = { as: 'inline', from: { kind: 'inline', content } };
  const made = { ids: { from: ids[0], count }, with: source, suggest: id };
  let op: Json;
  if (b > a) op = { op: 'replace', target: chars(inline[a]!.id, inline[b - 1]!.id), ...made };
  else if (a > 0) op = { op: 'insert', target: chars(inline[a - 1]!.id), side: 'after', ...made };
  else if (inline.length) op = { op: 'insert', target: chars(inline[0]!.id), side: 'before', ...made };
  else op = { op: 'insert', target: blocks(block.id), side: 'start', ...made };
  return { kind: 'write', ops: [op], id, caret: { bid: block.id, after: ids[count - 1]! } };
}

/**
 * Words `from`..`to` struck (the person's own added ones go outright); `dir` says where the caret goes. Over several
 * paragraphs, the breaks between them are struck too: each later one is proposed to join the one before.
 */
export function planRemove(ctx: PlanContext, from: number, to: number, dir: -1 | 1): Plan | null {
  const place = textPlace(ctx, from);
  if (place && ctx.state.doc.resolve(to).sameParent(place.$pos)) return strike(ctx, place, index(place, from), index(place, to), dir);
  return strikeAcross(ctx, from, to, dir);
}

/** A text block a range runs over, with the items of it inside the range. */
interface TextSpan {
  place: TextPlace;
  a: number;
  b: number;
}

/** The text blocks `from`..`to` runs over, and whether anything else (a picture, a rule) is in it too. */
function textSpans(ctx: PlanContext, from: number, to: number): { spans: TextSpan[]; other: boolean } {
  const spans: TextSpan[] = [];
  let other = false;
  ctx.state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.isTextblock) {
      const place = textPlace(ctx, pos + 1);
      if (!place) other = true;
      else spans.push({ place, a: index(place, Math.max(from, place.start)), b: index(place, Math.min(to, place.start + node.content.size)) });
      return false;
    }
    if (node.isBlock && node.isLeaf) other = true;
    return true;
  });
  return { spans, other };
}

function strikeAcross(ctx: PlanContext, from: number, to: number, dir: -1 | 1): Plan | null {
  const { spans, other } = textSpans(ctx, from, to);
  if (other || spans.length < 2) return refuse(REFUSALS.notYet);
  const words = spans.flatMap(({ place, a, b }) => place.block.inline!.slice(a, b));
  if (spans.some(({ place }) => closedBlock(ctx, place.block)) || foreign(ctx, words)) return refuse(REFUSALS.peer);
  const first = spans[0]!;
  const last = spans[spans.length - 1]!;
  const id =
    words.map(item => ownOf(ctx, item.suggest)).find(Boolean) ??
    spans.map(({ place }) => ownBlock(ctx, place.block)).find(Boolean) ??
    ownOf(ctx, first.place.block.inline![first.a - 1]?.suggest) ??
    ctx.fresh();
  const ops: Json[] = [];
  for (const { place, a, b } of spans) {
    const struck = place.block.inline!.slice(a, b);
    if (struck.some(item => item.suggest?.op !== 'del')) ops.push({ op: 'delete', target: chars(struck[0]!.id, struck[struck.length - 1]!.id), suggest: id });
  }
  // The last break first: a block the person added goes back into the one before at once, which the next join names.
  for (let k = spans.length - 1; k > 0; k--) ops.push({ op: 'join', target: blocks(spans[k - 1]!.place.block.id, spans[k]!.place.block.id), suggest: id });
  const caret: Caret =
    dir < 0
      ? { bid: first.place.block.id, after: first.place.block.inline![first.a - 1]?.id ?? null }
      : { bid: last.place.block.id, after: last.place.block.inline![last.b - 1]?.id ?? null };
  return { kind: 'write', ops, id, caret };
}

function strike(ctx: PlanContext, place: TextPlace, a: number, b: number, dir: -1 | 1): Plan | null {
  if (b <= a) return null;
  const { block } = place;
  const inline = block.inline!;
  const items = inline.slice(a, b);
  const before = a > 0 ? inline[a - 1]!.id : null;
  if (items.every(item => item.suggest?.op === 'del')) return { kind: 'move', caret: { bid: block.id, after: dir < 0 ? before : items[items.length - 1]!.id } };
  const deletion = ownDeletion(ctx, block);
  if ((!deletion && closedBlock(ctx, block)) || foreign(ctx, items)) return refuse(REFUSALS.peer);
  const id =
    deletion ??
    items.map(item => ownOf(ctx, item.suggest)).find(Boolean) ??
    ownOf(ctx, inline[a - 1]?.suggest) ??
    ownOf(ctx, inline[b]?.suggest) ??
    ownBlock(ctx, block) ??
    ctx.fresh();
  // The person's own added words go; the rest stay, struck.
  const left = items.filter(item => item.suggest?.op !== 'ins');
  const after = dir < 0 ? before : (left[left.length - 1]?.id ?? before);
  return { kind: 'write', ops: [{ op: 'delete', target: chars(items[0]!.id, items[items.length - 1]!.id), suggest: id }], id, caret: { bid: block.id, after } };
}

/** Backspace (`dir` -1) or Delete (1) at a caret: the character beside it, over struck words, which are passed by. */
export function planDeleteChar(ctx: PlanContext, pos: number, dir: -1 | 1): Plan | null {
  const place = textPlace(ctx, pos);
  if (!place) return refuse(REFUSALS.notYet);
  const inline = place.block.inline!;
  const at = index(place, pos);
  let k = dir < 0 ? at - 1 : at;
  while (k >= 0 && k < inline.length && inline[k]!.suggest?.op === 'del') k += dir;
  if (k < 0 || k >= inline.length) {
    // Only struck words between the caret and the block's edge: the caret goes past them.
    if (k !== (dir < 0 ? at - 1 : at)) return { kind: 'move', caret: { bid: place.block.id, after: dir < 0 ? null : (inline[inline.length - 1]?.id ?? null) } };
    return planEdge(ctx, place, dir);
  }
  return strike(ctx, place, k, k + 1, dir);
}

/**
 * Backspace at a text block's start, or Delete at the end of the one before: an empty block the person suggested goes;
 * else the break between the two is suggested to go (planJoin).
 */
function planEdge(ctx: PlanContext, place: TextPlace, dir: -1 | 1): Plan | null {
  const doc = ctx.state.doc;
  let target = place;
  if (dir > 0) {
    // The text block after this one.
    const next = nextTextblock(doc, place.start + place.node.content.size + 1);
    if (next === null) return null;
    const found = textPlace(ctx, next);
    if (!found) return refuse(REFUSALS.notYet);
    target = found;
  } else if (place.start <= 1 && place.depth === 1) return null;
  const holder = target.$pos.node(target.depth - 1);
  const setting = holder.type === schema.nodes.listItem && typeof holder.attrs.suggestOp === 'string' && holder.attrs.suggestOp.startsWith('set:') ? (holder.attrs.suggestId as string) : null;
  if (setting && !ctx.mine(setting) && !target.block.inline!.length) return refuse(REFUSALS.settingRides);
  const own = ownBlock(ctx, target.block);
  if (!own || target.block.suggest?.op !== 'ins' || target.block.inline!.length > 0) return planJoin(ctx, target.block, dir);
  // Its list item goes with it, when the item holds nothing else and is the person's addition too.
  let id = target.block.id;
  let depth = target.depth;
  const parent = target.$pos.node(target.depth - 1);
  if (parent.type === schema.nodes.listItem && parent.childCount === 1 && parent.attrs.suggestId === own && parent.attrs.suggestOp === 'ins') {
    id = parent.attrs.bid as string;
    depth -= 1;
  }
  const caret: Caret = dir < 0 ? { near: target.$pos.before(depth), bias: -1 } : { bid: place.block.id, after: place.block.inline![place.block.inline!.length - 1]?.id ?? null };
  return { kind: 'write', ops: [{ op: 'delete', target: blocks(id), suggest: own }], id: own, caret };
}

/**
 * The break before `block` suggested to go: accepting joins it to the text block before. A block the person added
 * themselves (a paragraph break, a new paragraph) goes back into the one before at once; one already joining is passed.
 */
function planJoin(ctx: PlanContext, block: Block, dir: -1 | 1): Plan | null {
  const texts = [...walk(ctx.shadow.blocks)].map(each => each.block).filter(isText);
  const before = texts[texts.findIndex(each => each.id === block.id) - 1];
  if (!before) return null;
  const endOfBefore: Caret = { bid: before.id, after: before.inline![before.inline!.length - 1]?.id ?? null };
  const held = block.suggest;
  if (held?.op === 'join' && ctx.mine(held.id)) return { kind: 'move', caret: dir < 0 ? endOfBefore : { bid: block.id, after: null } };
  const live = [before, block].map(each => (each.type === 'codeBlock' ? liveKind(each.attrs?.language as string | null | undefined) : null)).find(Boolean);
  if (live) return refuse(useMenu(live));
  if (closedBlock(ctx, block) || closedBlock(ctx, before)) return refuse(REFUSALS.peer);
  const id = ownBlock(ctx, block) ?? ownOf(ctx, before.inline![before.inline!.length - 1]?.suggest) ?? ownOf(ctx, block.inline![0]?.suggest) ?? ctx.fresh();
  const caret: Caret = held?.op === 'ins' || dir > 0 ? endOfBefore : { bid: block.id, after: null };
  return { kind: 'write', ops: [{ op: 'join', target: blocks(before.id, block.id), suggest: id }], id, caret };
}

function nextTextblock(doc: PMNode, from: number): number | null {
  let found: number | null = null;
  doc.nodesBetween(Math.min(from, doc.content.size), doc.content.size, (node, pos) => {
    if (found !== null) return false;
    if (node.isTextblock && pos >= from - 1) {
      found = pos + 1;
      return false;
    }
    return true;
  });
  return found;
}

/**
 * Enter at a caret: a new empty paragraph (a list item in a list) after the block when the caret is at its end, or
 * before it at its start, added by the suggestion. In a code block it is a new line of code.
 */
export function planEnter(ctx: PlanContext, pos: number): Plan | null {
  const place = textPlace(ctx, pos);
  if (!place) return refuse(REFUSALS.notYet);
  if (place.node.type === schema.nodes.codeBlock) return planInsert(ctx, pos, pos, textContent('\n'));
  const { block, $pos } = place;
  const inline = block.inline!;
  const at = index(place, pos);
  const atEnd = inline.slice(at).every(item => item.suggest?.op === 'del');
  const atStart = at === 0 && !atEnd;
  const parent = $pos.node(place.depth - 1);
  const inItem = parent.type === schema.nodes.listItem;
  if (!atEnd && !atStart) return inItem ? refuse(REFUSALS.itemBreak) : planBreak(ctx, block, at);
  if (inItem && atStart && $pos.index(place.depth - 1) === 0 && parent.childCount > 1) return refuse(REFUSALS.itemLead);
  if (closedBlock(ctx, block)) return refuse(REFUSALS.peer);
  // In a list item, a new item when the caret is at the item's edge; else a paragraph in the item.
  const edge = atEnd ? $pos.index(place.depth - 1) === parent.childCount - 1 : $pos.index(place.depth - 1) === 0;
  const item = inItem && edge && typeof parent.attrs.bid === 'string' ? (parent.attrs.bid as string) : null;
  if (item && parent.attrs.suggestId && !(parent.attrs.suggestOp === 'ins' && ctx.mine(parent.attrs.suggestId as string))) return refuse(REFUSALS.peer);
  const id =
    ownBlock(ctx, block) ??
    (item && parent.attrs.suggestOp === 'ins' ? ownOf(ctx, { id: parent.attrs.suggestId as string, op: 'ins' }) : null) ??
    ownOf(ctx, inline[at - 1]?.suggest) ??
    ctx.fresh();
  // A list item and its paragraph, or a paragraph: the item's id first (the model deals them in document order).
  const ids = ctx.take(item ? 2 : 1);
  const op = {
    op: 'insert',
    target: blocks(item ?? block.id),
    side: atEnd ? 'after' : 'before',
    ids: { from: ids[0], count: ids.length },
    with: { as: 'blocks', from: { kind: 'blocks', content: [{ type: 'paragraph' }] } },
    suggest: id,
  };
  const caret: Caret = atEnd ? { bid: ids[ids.length - 1]!, after: null } : { bid: block.id, after: null };
  return { kind: 'write', ops: [op], id, caret };
}

/** Enter inside a paragraph or heading: the words after the caret go on in a new block, the suggestion's paragraph break. */
function planBreak(ctx: PlanContext, block: Block, at: number): Plan {
  if (closedBlock(ctx, block)) return refuse(REFUSALS.peer);
  const inline = block.inline!;
  const id = ownBlock(ctx, block) ?? ownOf(ctx, inline[at - 1]?.suggest) ?? ctx.fresh();
  const [made] = ctx.take(1);
  const op = { op: 'split', target: chars(inline[at]!.id), side: 'before', ids: { from: made, count: 1 }, suggest: id };
  return { kind: 'write', ops: [op], id, caret: { bid: made!, after: null } };
}

/**
 * Formatting put on (`add`) or taken off (`remove`) over `ranges` (a selection's, or each cell's of a table's): a
 * format change the words carry until it is taken. It joins the person's format change already on those words, else
 * starts a new one. Pictures between the words are passed by; the selection stays.
 */
export function planFormat(ctx: PlanContext, ranges: ReadonlyArray<readonly [number, number]>, add: Json[], remove: Json[]): Plan | null {
  // The words picked in each block, by index: ranges may overlap or come in pieces.
  const picked = new Map<string, { block: Block; at: Set<number> }>();
  for (const [from, to] of ranges)
    for (const { place, a, b } of textSpans(ctx, from, to).spans) {
      const entry = picked.get(place.block.id) ?? { block: place.block, at: new Set<number>() };
      for (let k = a; k < b; k++) entry.at.add(k);
      picked.set(place.block.id, entry);
    }
  const runs: Array<{ block: Block; first: number; last: number }> = [];
  for (const { block, at } of picked.values())
    for (const k of [...at].sort((x, y) => x - y)) {
      const run = runs[runs.length - 1];
      if (run && run.block === block && run.last === k - 1) run.last = k;
      else runs.push({ block, first: k, last: k });
    }
  if (!runs.length) return refuse(REFUSALS.notYet);
  const words = runs.flatMap(({ block, first, last }) => block.inline!.slice(first, last + 1));
  // Someone else's format suggestion on these words gives way: it is rejected in the same write, before this one.
  const theirLook = (item: Inline) => !!item.suggest && item.suggest.op.startsWith('fmt:') && !ctx.mine(item.suggest.id);
  const rejected = [...new Set(words.filter(theirLook).map(item => item.suggest!.id))];
  if (runs.some(({ block }) => closedBlock(ctx, block)) || foreign(ctx, words.filter(item => !theirLook(item)))) return refuse(REFUSALS.peer);
  // The person's format change on these words, else their suggestion the words or blocks are part of (words they
  // added take the look at once), else a new one.
  const id =
    words.map(item => (item.suggest?.op.startsWith('fmt:') ? ownOf(ctx, item.suggest) : null)).find(Boolean) ??
    words.map(item => ownOf(ctx, item.suggest)).find(Boolean) ??
    runs.map(({ block }) => ownBlock(ctx, block)).find(Boolean) ??
    ctx.fresh();
  const ops: Json[] = rejected.map(other => ({ op: 'decide', suggestId: other, verdict: 'reject', asOf: suggestionAsOf(ctx.shadow.blocks, other) }));
  for (const { block, first, last } of runs)
    ops.push({
      op: 'format',
      target: chars(block.inline![first]!.id, block.inline![last]!.id),
      ...(add.length ? { add } : {}),
      ...(remove.length ? { remove } : {}),
      suggest: id,
    });
  return { kind: 'write', ops, id, caret: { stay: true }, ...(rejected.length ? { rejected } : {}) };
}

// ---- what the page pastes, and edits it didn't make itself ------------------------------------------------------

export interface Flattened {
  content: Json[];
  /** Line breaks or blocks were joined into the one line. */
  joined: boolean;
  /** Pictures or files were left out. */
  leftOut: boolean;
}

/** A pasted slice as one line of inline content: blocks and line breaks joined (by a space; in code, a new line). */
export function flattenSlice(slice: Slice, code: boolean, media = false): Flattened {
  const content: Json[] = [];
  let joined = false;
  let leftOut = false;
  let blocksSeen = 0;
  const gap = code ? '\n' : ' ';
  const push = (text: string, marks: Json[] = []) => {
    if (!text) return;
    const last = content[content.length - 1];
    if (last && last.type === 'text' && JSON.stringify(last.marks ?? []) === JSON.stringify(marks)) last.text = `${String(last.text)}${text}`;
    else content.push({ type: 'text', text, ...(marks.length ? { marks } : {}) });
  };
  const inlineOf = (node: PMNode) => {
    node.forEach(child => {
      if (child.isText) push(child.text!, code ? [] : child.marks.filter(mark => !isSuggestionMark(mark)).map(mark => mark.toJSON() as Json));
      else if (child.type === schema.nodes.hardBreak) {
        joined = true;
        push(gap);
      } else if (child.type === schema.nodes.media && !media) leftOut = true;
      else if (!code) content.push({ ...(child.toJSON() as Json), marks: undefined });
    });
  };
  const visit = (node: PMNode) => {
    if (node.isTextblock) {
      if (blocksSeen++ > 0) {
        joined = true;
        push(gap);
      }
      inlineOf(node);
    } else if (node.type === schema.nodes.media && !media) leftOut = true;
    else if (node.isLeaf) {
      if (!node.isInline) return;
      inlineOf({ forEach: (f: (child: PMNode) => void) => f(node) } as unknown as PMNode);
    } else node.forEach(visit);
  };
  slice.content.forEach(visit);
  for (const node of content) if (node.marks === undefined) delete node.marks;
  return { content, joined, leftOut };
}

/**
 * An edit made some other way (cut, a spell check, the keyboard of a phone, a formatting button): what it does, when
 * it is plain text or formatting.
 */
export type Intent =
  | { kind: 'insert'; from: number; to: number; content: Json[] }
  | { kind: 'remove'; from: number; to: number }
  | { kind: 'format'; ranges: Array<[number, number]>; add: Json[]; remove: Json[] }
  | { kind: 'refuse'; why: string };

/** Formatting steps only: the ranges they cover and the marks they put on and take off (each named once). */
function formatIntent(tr: Transaction): Intent | null {
  if (!tr.steps.length || !tr.steps.every(step => step instanceof AddMarkStep || step instanceof RemoveMarkStep)) return null;
  const add = new Map<string, Json>();
  const remove = new Map<string, Json>();
  const ranges = new Map<string, [number, number]>();
  for (const step of tr.steps as Array<AddMarkStep | RemoveMarkStep>) {
    if (isSuggestionMark(step.mark)) return { kind: 'refuse', why: REFUSALS.notYet };
    const json = step.mark.toJSON() as Json;
    (step instanceof AddMarkStep ? add : remove).set(JSON.stringify(json), json);
    ranges.set(`${step.from}:${step.to}`, [step.from, step.to]);
  }
  return { kind: 'format', ranges: [...ranges.values()], add: [...add.values()], remove: [...remove.values()] };
}

/** Marks a transaction that puts in pictures the person uploaded with the file picker: in Suggesting they are suggested. */
export const UPLOADED = 'docSuggestUploaded';

export function intentOf(tr: Transaction): Intent {
  const formatting = formatIntent(tr);
  if (formatting) return formatting;
  const step = tr.steps.length === 1 ? tr.steps[0] : null;
  const uploaded = tr.getMeta(UPLOADED) === true;
  const pictures = !uploaded && tr.steps.some(each => each instanceof ReplaceStep && sliceHas((each as unknown as { slice: Slice }).slice, schema.nodes.media!));
  if (!step || step.constructor !== ReplaceStep) return { kind: 'refuse', why: pictures ? REFUSALS.uploads : REFUSALS.notYet };
  const { from, to, slice } = step as unknown as { from: number; to: number; slice: Slice };
  const $from = tr.before.resolve(from);
  const $to = tr.before.resolve(to);
  // Words taken out over several paragraphs: struck, with the breaks between them.
  if (!slice.content.size && $from.parent.isTextblock && $to.parent.isTextblock) return { kind: 'remove', from, to };
  // Whole blocks taken out (a block's menu, a selected block deleted): planned as blocks that go.
  if (!slice.content.size && !$from.parent.isTextblock && $from.sameParent($to)) return { kind: 'remove', from, to };
  if (!$from.parent.isTextblock || !$from.sameParent($to) || slice.openStart !== slice.openEnd) return { kind: 'refuse', why: REFUSALS.notYet };
  if (pictures) return { kind: 'refuse', why: REFUSALS.uploads };
  if (!slice.content.size) return { kind: 'remove', from, to };
  const flat = flattenSlice(slice, $from.parent.type === schema.nodes.codeBlock, uploaded);
  if (flat.joined) return { kind: 'refuse', why: REFUSALS.notYet };
  return { kind: 'insert', from, to, content: flat.content };
}

function sliceHas(slice: Slice, type: PMNode['type']): boolean {
  let found = false;
  slice.content.descendants(node => {
    if (node.type === type) found = true;
    return !found;
  });
  return found;
}

/**
 * A footnote proposed at `pos`: its number in the text and its empty note, `place` in the doc, as one suggestion; the
 * caret goes into the note.
 */
export function planFootnote(ctx: PlanContext, pos: number, key: number, place: number): Plan | null {
  const inserted = planInsert(ctx, pos, pos, [{ type: 'footnote', footnote: key }]);
  if (!inserted || inserted.kind !== 'write') return inserted;
  const [, noteId] = ctx.take(2);
  const doc = ctx.state.doc;
  const before = place < doc.content.size ? doc.nodeAt(place) : null;
  const anchor = before ?? doc.lastChild;
  const bid = anchor?.attrs.bid;
  if (typeof bid !== 'string' || !bid) return refuse(REFUSALS.notYet);
  const note = {
    op: 'insert',
    target: blocks(bid),
    side: before ? 'before' : 'after',
    ids: { from: noteId, count: 1 },
    with: { as: 'blocks', from: { kind: 'blocks', content: [{ type: 'paragraph', footnote: key }] } },
    suggest: inserted.id,
  };
  return { kind: 'write', ops: [...inserted.ops, note], id: inserted.id, caret: { bid: noteId!, after: null } };
}

// ---- a quote, list or caption put round blocks or taken off them, and a picture's settings ----------------------

const SHAPES = new Set(['blockquote', 'figure', 'list']);
const bidIn = (node: PMNode): string | null => (typeof node.attrs.bid === 'string' && node.attrs.bid ? node.attrs.bid : null);

interface Placed {
  node: PMNode;
  /** The nearest block above with an id (null at the top). */
  parent: string | null;
  /** A block above made by this edit (no id yet). */
  inNew: PMNode | null;
}

/** Every block of a doc with an id, and the new blocks (no id), with where each stands. */
function placesOf(doc: PMNode): { byId: Map<string, Placed>; fresh: Placed[] } {
  const byId = new Map<string, Placed>();
  const fresh: Placed[] = [];
  const visit = (node: PMNode, parent: string | null, inNew: PMNode | null) => {
    node.forEach(child => {
      if (!child.isBlock) return;
      const bid = bidIn(child);
      const placed = { node: child, parent, inNew };
      if (bid) byId.set(bid, placed);
      else fresh.push(placed);
      if (!child.isTextblock) visit(child, bid ?? parent, bid ? inNew : (inNew ?? child));
    });
  };
  visit(doc, null, null);
  return { byId, fresh };
}

/** A text block's words and marks, without its suggestion attrs: what a change of shape leaves alone. */
const wordsOf = (node: PMNode) => JSON.stringify(node.content.toJSON() ?? null);

/**
 * An edit that only puts a quote, list or caption round blocks, or takes one off (the quote and list buttons, Add and
 * Remove caption), as a suggestion: the container carries it, its blocks stay where they are in the doc. Null when the
 * edit is something else.
 */
export function planShape(ctx: PlanContext, tr: Transaction): Plan | null {
  const before = placesOf(tr.before);
  const after = placesOf(tr.doc);
  // Nothing taken out but containers, and no words changed.
  for (const [bid, was] of before.byId) {
    const now = after.byId.get(bid);
    if (!now) {
      if (!SHAPES.has(was.node.type.name) && was.node.type !== schema.nodes.listItem) return null;
      continue;
    }
    if (now.node.type !== was.node.type) return null;
    if (was.node.isTextblock && wordsOf(was.node) !== wordsOf(now.node)) return null;
  }
  const gone = [...before.byId].filter(([bid]) => !after.byId.has(bid)).map(([bid, placed]) => ({ bid, ...placed }));
  const made = after.fresh;
  if (!gone.length && !made.length) return null;
  const wrapping = made.length > 0 && !gone.length;
  const unwrapping = gone.length > 0 && !made.length;
  if (!wrapping && !unwrapping) return refuse(REFUSALS.notYet);
  if (unwrapping) {
    const tops = gone.filter(each => !gone.some(other => other.bid === each.parent));
    const container = tops[0]!;
    if (tops.length !== 1 || !SHAPES.has(container.node.type.name)) return refuse(REFUSALS.notYet);
    const block = findBlock(ctx.shadow, container.bid)?.block;
    if (!block) return refuse(REFUSALS.notYet);
    if (block.suggest && !ctx.mine(block.suggest.id)) return refuse(REFUSALS.peer);
    const id = block.suggest && ctx.mine(block.suggest.id) ? block.suggest.id : ctx.fresh();
    return { kind: 'write', ops: [{ op: 'unwrap', target: blocks(container.bid), suggest: id }], id, caret: { stay: true } };
  }
  // The new container, and an empty caption line or a list's items made with it.
  const tops = made.filter(each => !each.inNew);
  const wrapper = tops[0];
  if (tops.length !== 1 || !wrapper || !SHAPES.has(wrapper.node.type.name)) return refuse(REFUSALS.notYet);
  const extra = made.filter(each => each !== wrapper);
  const isList = wrapper.node.type === schema.nodes.list;
  const lines = extra.filter(each => each.node.isTextblock);
  if (extra.some(each => !each.node.isTextblock && !(isList && each.node.type === schema.nodes.listItem))) return refuse(REFUSALS.notYet);
  if (lines.some(each => each.node.content.size || wrapper.node.type !== schema.nodes.figure)) return refuse(REFUSALS.notYet);
  // The blocks it holds, as they stood: siblings, in order.
  const members: string[] = [];
  wrapper.node.forEach(child => {
    const held = isList && child.type === schema.nodes.listItem && !bidIn(child) ? child.firstChild : child;
    const bid = held ? bidIn(held) : null;
    if (bid) members.push(bid);
  });
  if (!members.length || members.some(bid => before.byId.get(bid)?.parent !== wrapper.parent)) return refuse(REFUSALS.notYet);
  const held = members.map(bid => findBlock(ctx.shadow, bid)?.block);
  if (held.some(block => !block)) return refuse(REFUSALS.notYet);
  if (held.some(block => block!.suggest && !ctx.mine(block!.suggest.id))) return refuse(REFUSALS.peer);
  if (members.some(bid => splitHalf(ctx.shadow, bid))) return refuse(REFUSALS.splitHome);
  const id = held.map(block => (block!.suggest ? ownOf(ctx, block!.suggest) : null)).find(Boolean) ?? ctx.fresh();
  const items = isList ? members.filter(bid => findBlock(ctx.shadow, bid)?.block.type !== 'listItem').length : 0;
  const ids = ctx.take(1 + items + lines.length);
  const into: Json = { type: wrapper.node.type.name };
  if (isList) {
    into.kind = wrapper.node.attrs.kind ?? 'bullet';
    if (wrapper.node.children.every(item => item.attrs.toggle === true)) into.toggle = true;
  }
  const ops: Json[] = [{ op: 'wrap', target: blocks(...members), in: into, ids: { from: ids[0], count: 1 + items }, suggest: id }];
  if (lines.length)
    ops.push({
      op: 'insert',
      target: blocks(ids[0]!),
      side: 'end',
      ids: { from: ids[1 + items], count: lines.length },
      with: { as: 'blocks', from: { kind: 'blocks', content: lines.map(() => ({ type: 'paragraph' })) } },
      suggest: id,
    });
  const caret: Caret = lines.length ? { bid: ids[1 + items]!, after: null } : { stay: true };
  return { kind: 'write', ops, id, caret };
}

/**
 * An edit that only changes pictures' crop, size or alignment (the picture's toolbar, its crop, its handles), as a
 * suggestion: the picture keeps them until it is accepted. Null when the edit is something else.
 */
export function planSettings(ctx: PlanContext, tr: Transaction): Plan | null {
  if (tr.before.content.size !== tr.doc.content.size || tr.before.eq(tr.doc)) return null;
  const changed: Array<{ pos: number; attrs: Json }> = [];
  const replay = new Transform(tr.before);
  tr.before.descendants((node, pos) => {
    if (node.type !== schema.nodes.media) return true;
    const now = tr.doc.nodeAt(pos);
    if (now?.type !== schema.nodes.media || JSON.stringify(now.attrs) === JSON.stringify(node.attrs)) return false;
    const differs = ([key, value]: [string, unknown]) => JSON.stringify(value) !== JSON.stringify(node.attrs[key]);
    changed.push({ pos, attrs: Object.fromEntries(Object.entries(now.attrs).filter(differs)) });
    replay.setNodeMarkup(pos, undefined, now.attrs, node.marks);
    return false;
  });
  if (!changed.length || !replay.doc.eq(tr.doc)) return null;
  const ops: Json[] = [];
  let id: string | null = null;
  for (const { pos, attrs } of changed) {
    const place = textPlace(ctx, pos);
    const item = place ? place.block.inline![index(place, pos)] : undefined;
    if (!place || !item || !('atom' in item) || item.atom !== 'media') return refuse(REFUSALS.notYet);
    if (Object.keys(attrs).some(key => !['align', 'crop', 'dims', 'width'].includes(key))) return refuse(REFUSALS.notYet);
    if (closedBlock(ctx, place.block) || (item.suggest && !ctx.mine(item.suggest.id))) return refuse(REFUSALS.peer);
    id ??= ownOf(ctx, item.suggest) ?? ownBlock(ctx, place.block);
    ops.push({ op: 'set', target: chars(item.id), attrs });
  }
  const suggestion = id ?? ctx.fresh();
  return { kind: 'write', ops: ops.map(op => ({ ...op, suggest: suggestion })), id: suggestion, caret: { stay: true } };
}
