/** Which pictures and widgets get the dots beside them. */
import type { Node as PMNode, NodeType } from 'prosemirror-model';
import { schema } from '../editor/schema.ts';

/** A picture inside one of these has no dots: they have handles of their own, or no room left of them. */
const NO_DOTS_INSIDE = (type: NodeType): boolean => type === schema.nodes.blockquote || 'tableRole' in type.spec;

/** A picture gets dots unless it sits in a heading, a table, a quote or a panel, or opens a list item's first line. */
export function pictureHasDots(doc: PMNode, pos: number): boolean {
  const picture = doc.nodeAt(pos);
  if (picture?.type !== schema.nodes.media) return false;
  const $at = doc.resolve(pos);
  const holders: PMNode[] = [];
  for (let depth = 1; depth <= $at.depth; depth++) holders.push($at.node(depth));
  if (holders.some(holder => NO_DOTS_INSIDE(holder.type))) return false;
  const line = holders[holders.length - 1];
  if (line?.attrs.heading != null) return false;
  const item = holders[holders.length - 2];
  if (item?.type !== schema.nodes.listItem) return true;
  return !(item.firstChild === line && $at.parentOffset === 0);
}

/**
 * Where the dots beside the widget (chart, diagram) at `pos` move it from: the widget itself when it is a block of the
 * page's own, its figure when it opens one; null when it sits deeper (in a list, a quote, a table), where it has none.
 */
export function widgetDotsFrom(doc: PMNode, pos: number): number | null {
  if (doc.nodeAt(pos)?.type !== schema.nodes.embed) return null;
  const $at = doc.resolve(pos);
  if ($at.depth === 0) return pos;
  if ($at.depth === 1 && $at.parent.type === schema.nodes.figure) return $at.before(1);
  return null;
}
