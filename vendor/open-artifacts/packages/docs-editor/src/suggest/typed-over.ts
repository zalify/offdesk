/**
 * A letter typed over a selection with one end inside a whole block a pending suggestion adds or moves, in Editing:
 * the selection can't be replaced as it stands (that would pull part of the suggestion into the rest of the doc).
 * The part outside the suggestion is replaced instead; failing that the letter goes in at the edge of the selection
 * outside it; failing that nothing changes. The last two are said.
 */
import type { Node as PMNode, ResolvedPos } from 'prosemirror-model';
import { type EditorState, TextSelection } from 'prosemirror-state';

export const TYPED_OVER_WORDS = {
  typed: 'That selection crossed a pending suggestion, so it wasn\u2019t replaced. Your text goes in at the cursor instead. To replace the whole selection, accept or reject the suggestion first.',
  refused: 'That change would move something into or out of a pending suggestion, so nothing changed; accept or reject that suggestion, then try again.',
} as const;

const PENDING_BLOCK = new Set(['ins', 'move']);

const pendingBlock = (node: PMNode | null | undefined): boolean =>
  !!node && typeof node.attrs.suggestId === 'string' && !!node.attrs.suggestId && PENDING_BLOCK.has(node.attrs.suggestOp as string);

/** The pending block-level suggestion that `pos` is inside, if any. */
export function pendingBlockAt(doc: PMNode, pos: number): string | null {
  const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
  for (let depth = $pos.depth; depth >= 1; depth--) if (pendingBlock($pos.node(depth))) return $pos.node(depth).attrs.suggestId as string;
  return null;
}

/** A block that is only pending suggestion: added, moved or struck whole, or made only of such blocks. */
function onlyPending(node: PMNode): boolean {
  const { suggestId, suggestOp } = node.attrs as { suggestId?: unknown; suggestOp?: unknown };
  if (suggestId && (suggestOp === 'del' || PENDING_BLOCK.has(suggestOp as string))) return true;
  if (node.childCount === 0 || node.isTextblock) return false;
  let all = true;
  node.forEach(child => {
    all &&= onlyPending(child);
  });
  return all;
}

/**
 * The part of the selection `from`\u2013`to` that lies outside the pending blocks at its inner end, as text that can be
 * replaced on its own; `toOutside` says which end is outside.
 */
export function outsidePart(doc: PMNode, from: number, to: number, toOutside: boolean): { from: number; to: number } | null {
  const $inner = doc.resolve(toOutside ? from : to);
  let outer = 0;
  for (let depth = $inner.depth; depth >= 1; depth--) if (pendingBlock($inner.node(depth))) outer = depth;
  if (!outer) return null;
  let edge = toOutside ? $inner.after(outer) : $inner.before(outer);
  for (;;) {
    const $edge = doc.resolve(edge);
    const parent = $edge.parent;
    let index = toOutside ? $edge.index() : $edge.index() - 1;
    while (index >= 0 && index < parent.childCount && onlyPending(parent.child(index))) {
      edge += toOutside ? parent.child(index).nodeSize : -parent.child(index).nodeSize;
      index += toOutside ? 1 : -1;
    }
    if ((index >= 0 && index < parent.childCount) || $edge.depth === 0) break;
    edge = toOutside ? $edge.after() : $edge.before();
  }
  const [start, end] = toOutside ? [edge, to] : [from, edge];
  if (start >= end) return null;
  const range = TextSelection.between(doc.resolve(start), doc.resolve(end));
  if (!(range instanceof TextSelection) || range.empty || range.from < start || range.to > end) return null;
  let plain = true;
  doc.nodesBetween(range.from, range.to, (node, pos) => {
    if (!plain) return false;
    const whole = pos >= range.from && pos + node.nodeSize <= range.to;
    if (whole && node.isBlock && (node.isLeaf || node.type.spec.isolating === true)) plain = false;
    else if (node.isBlock && node.attrs.suggestId && !(pos < range.from && range.to < pos + node.nodeSize)) plain = false;
    return plain;
  });
  return plain ? { from: range.from, to: range.to } : null;
}

const wordSuggestions = (node: PMNode | null | undefined): string[] =>
  (node?.marks ?? []).filter(mark => mark.type.name === 'suggestIns' || mark.type.name === 'suggestDel').map(mark => mark.attrs.suggestId as string);

/** Where a letter can go at the outer end of the selection: outside any run of suggested words it touches. */
export function edgeOutside($outer: ResolvedPos, toOutside: boolean): number | null {
  const holders = Array.from({ length: $outer.depth }, (_, i) => $outer.node(i + 1));
  if (holders.some(node => node.attrs.suggestId) || !$outer.parent.isTextblock) return null;
  const after = wordSuggestions($outer.nodeAfter);
  const shared = wordSuggestions($outer.nodeBefore).filter(id => after.includes(id));
  if (!shared.length) return $outer.pos;
  const inRun = (index: number) => wordSuggestions($outer.parent.child(index)).some(id => shared.includes(id));
  let first = $outer.index();
  let last = $outer.index();
  while (first > 0 && inRun(first - 1)) first--;
  while (last + 1 < $outer.parent.childCount && inRun(last + 1)) last++;
  let offset = 0;
  for (let i = 0; i < (toOutside ? last + 1 : first); i++) offset += $outer.parent.child(i).nodeSize;
  return $outer.start() + offset;
}

/** What typing `text` over the selection does when the selection crosses a pending block; null when it doesn't. */
export type TypedOver = { over: { from: number; to: number } | null; at: number | null };

export function typedOver(state: EditorState, from: number, to: number, text: string): TypedOver | null {
  const ends = [pendingBlockAt(state.doc, from), pendingBlockAt(state.doc, to)];
  if (ends.filter(id => id !== null).length !== 1 || Array.from(text).length !== 1) return null;
  const { selection } = state;
  const same = selection instanceof TextSelection && !selection.empty && from === selection.from && to === selection.to;
  if (!same) return null;
  const toOutside = ends[1] === null;
  return { over: outsidePart(state.doc, from, to, toOutside), at: edgeOutside(state.doc.resolve(toOutside ? to : from), toOutside) };
}
