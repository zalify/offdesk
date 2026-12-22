/**
 * In Suggesting, whole blocks taken out (a code block, a divider, a table, deleted from its menu or selected and
 * deleted) are proposed to go: the block stays, struck, until the suggestion is accepted. A drawn code block (a diagram,
 * a formula, a table or page drawn from its source) is not taken out by a key: the line says to use its menu.
 */
import { type Block, findBlock, walk } from '@openartifactsai/docs-core';
import type { Node as PMNode } from 'prosemirror-model';
import { liveKind } from '../code/languages.ts';
import { hasTextInDeletion, REFUSALS, type Plan, type PlanContext, splitHalf, useMenu } from './typing.ts';

/** Set on the transaction a block's menu deletes it with. */
export const FROM_BLOCK_MENU = 'docDeleteFromBlockMenu';


/** The blocks that fill `from`..`to` exactly, side by side; null when the range is anything else. */
function wholeBlocksIn(doc: PMNode, from: number, to: number): PMNode[] | null {
  const $from = doc.resolve(from);
  if ($from.depth !== doc.resolve(to).depth || !$from.sameParent(doc.resolve(to))) return null;
  const parent = $from.parent;
  const found: PMNode[] = [];
  let at = $from.index();
  let pos = from;
  while (pos < to) {
    const node = parent.maybeChild(at++);
    if (!node || !node.isBlock) return null;
    found.push(node);
    pos += node.nodeSize;
  }
  return pos === to && found.length ? found : null;
}

const othersIn = (ctx: PlanContext, block: Block) =>
  [...walk([block])].some(({ block: inner }) => (inner.suggest && !ctx.mine(inner.suggest.id)) || inner.inline?.some(item => item.suggest && !ctx.mine(item.suggest.id)));

/** A deletion of whole blocks, as a suggestion they go; null when `from`..`to` is not whole blocks. */
export function planBlockDelete(ctx: PlanContext, from: number, to: number, fromMenu: boolean): Plan | null {
  const nodes = wholeBlocksIn(ctx.state.doc, from, to);
  if (!nodes) return null;
  if (!fromMenu) {
    const live = nodes.map(node => (node.type.name === 'codeBlock' ? liveKind(node.attrs.language as string | null) : null)).find(Boolean);
    if (live) return { kind: 'refuse', why: useMenu(live) };
  }
  const ids: string[] = [];
  let id: string | null = null;
  for (const node of nodes) {
    const bid = node.attrs.bid;
    const place = typeof bid === 'string' ? findBlock(ctx.shadow, bid) : null;
    if (!place) return { kind: 'refuse', why: REFUSALS.notYet };
    if (othersIn(ctx, place.block)) return { kind: 'refuse', why: REFUSALS.peer };
    if (splitHalf(ctx.shadow, place.block.id)) return { kind: 'refuse', why: REFUSALS.splitHome };
    if (hasTextInDeletion(place.block)) return { kind: 'refuse', why: REFUSALS.typedInDeletion };
    if (place.block.suggest?.op === 'del') continue;
    if (place.block.suggest && ctx.mine(place.block.suggest.id) && place.block.suggest.op === 'ins') id ??= place.block.suggest.id;
    ids.push(place.block.id);
  }
  if (!ids.length) return { kind: 'move', caret: { near: from, bias: -1 } };
  const suggestion = id ?? ctx.fresh();
  return { kind: 'write', ops: [{ op: 'delete', target: { kind: 'blocks', ids }, suggest: suggestion }], id: suggestion, caret: { near: from, bias: -1 } };
}
