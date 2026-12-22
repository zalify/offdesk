import { type EditorState, NodeSelection } from 'prosemirror-state';
import type { Node as PMNode, ResolvedPos } from 'prosemirror-model';
import { CellSelection } from 'prosemirror-tables';

/** The most block ids a view context lists; past it, `selectedCount` says how many there were. */
export const MAX_SELECTED_BLOCKS = 256;

/**
 * What the person has selected, as the agent addresses it. Offsets count the way the editor does: from 0, end
 * excluded, an emoji 2, a chip or a line break 1.
 */
export interface SelectionContext {
  /** Ids of the blocks the selection touches (the caret's block when nothing is highlighted). */
  selected: string[];
  /** `<block>:<start>-<end>`: the characters highlighted inside one text block. */
  range?: string;
  /** `<block>:<offset>`: where a selection across text blocks starts. */
  from?: string;
  /** `<block>:<offset>`: where it ends. */
  to?: string;
  /** At least this many blocks are selected, when `selected` lists fewer. */
  selectedCount?: number;
}

interface TextPlace {
  bid: string;
  offset: number;
}

function blockIds(state: EditorState): string[] {
  const ids = new Set<string>();
  for (const { $from, $to } of state.selection.ranges) {
    if ($from.pos === $to.pos && $from.parent.attrs.bid) ids.add($from.parent.attrs.bid);
    else state.doc.nodesBetween($from.pos, $to.pos, node => {
      if (node.isBlock && (node.isLeaf || node.isTextblock) && node.attrs.bid) ids.add(node.attrs.bid);
      return !node.isTextblock;
    });
  }
  return [...ids];
}

/** The text block a selection edge sits in, or the first (`start`) or last text block inside [from, to]. */
function edgeOf(doc: PMNode, $pos: ResolvedPos, from: number, to: number, side: 'start' | 'end'): TextPlace | null {
  if ($pos.parent.isTextblock) return typeof $pos.parent.attrs.bid === 'string' ? { bid: $pos.parent.attrs.bid, offset: $pos.parentOffset } : null;
  let found: TextPlace | null = null;
  doc.nodesBetween(from, to, node => {
    if (side === 'start' && found) return false;
    if (node.isTextblock) {
      if (typeof node.attrs.bid === 'string') found = { bid: node.attrs.bid, offset: side === 'start' ? 0 : node.content.size };
      return false;
    }
    return true;
  });
  return found;
}

/** The selection's blocks, and for highlighted text the characters within them. */
export function selectionContext(state: EditorState): SelectionContext {
  const ids = blockIds(state);
  const context: SelectionContext = { selected: ids.slice(0, MAX_SELECTED_BLOCKS) };
  if (ids.length > MAX_SELECTED_BLOCKS) context.selectedCount = ids.length;
  const { selection } = state;
  if (selection.empty || selection instanceof NodeSelection || selection instanceof CellSelection) return context;
  const start = edgeOf(state.doc, selection.$from, selection.from, selection.to, 'start');
  const end = edgeOf(state.doc, selection.$to, selection.from, selection.to, 'end');
  if (!start || !end) return context;
  if (start.bid === end.bid) {
    if (end.offset > start.offset) context.range = `${start.bid}:${start.offset}-${end.offset}`;
  } else {
    context.from = `${start.bid}:${start.offset}`;
    context.to = `${end.bid}:${end.offset}`;
  }
  return context;
}
