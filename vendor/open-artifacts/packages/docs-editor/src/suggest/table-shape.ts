/**
 * In Suggesting, rows and columns added to a table or taken out of it (the table's menus, its + buttons) go up as one
 * suggestion: new rows and cells wait as added, rows and cells taken out stay, struck, until the suggestion is
 * accepted. A column is its cells, one in each row.
 */
import { type Block, type DocState, findBlock, walk } from '@openartifactsai/docs-core';
import type { Node as PMNode } from 'prosemirror-model';
import type { Transaction } from 'prosemirror-state';
import { blockToJson, type PageNode } from '../sync/page.ts';
import { hasTextInDeletion, REFUSALS, type Plan, type PlanContext } from './typing.ts';

type Json = Record<string, unknown>;

/** Moving a column while columns wait to be added or taken out. */
export const COLUMN_MOVE_WAITS = 'This column can\u2019t be moved until this table\u2019s suggestions to add or delete columns are accepted, rejected, or withdrawn.';
/** Moving or sorting rows while columns wait. */
export const ROWS_WAIT = 'Rows can\u2019t be moved or sorted until this table\u2019s suggestions to add or delete columns are accepted, rejected, or withdrawn.';

const TABLE_PARTS = new Set(['tableRow', 'cell']);

interface Seen {
  node: PMNode;
  /** The bid of the nearest block around it that has one. */
  parent: string | null;
  /** The node's place among its parent's children. */
  index: number;
  /** Its parent node. */
  host: PMNode;
}

function seenIn(doc: PMNode): { byId: Map<string, Seen>; fresh: Seen[] } {
  const byId = new Map<string, Seen>();
  const fresh: Seen[] = [];
  const visit = (host: PMNode, parent: string | null, inFresh: boolean) => {
    host.forEach((child, _offset, index) => {
      if (!child.isBlock) return;
      const bid = typeof child.attrs.bid === 'string' && child.attrs.bid ? (child.attrs.bid as string) : null;
      const seen = { node: child, parent, index, host };
      if (bid) byId.set(bid, seen);
      else if (!inFresh) fresh.push(seen);
      if (!child.isTextblock) visit(child, bid ?? parent, inFresh || !bid);
    });
  };
  visit(doc, null, false);
  return { byId, fresh };
}

/** A new row or cell as the insert op carries it: empty cells, each with its one paragraph. */
function partJson(node: PMNode): Json {
  const header = node.attrs.header === true ? { attrs: { header: true } } : {};
  if (node.type.name === 'cell') return { type: 'cell', ...header, content: [{ type: 'paragraph' }] };
  const cells: Json[] = [];
  node.forEach(cell => cells.push(partJson(cell)));
  return { type: 'tableRow', content: cells };
}

/** How many ids a new row or cell takes: itself, each cell, each paragraph. */
const idsOf = (node: PMNode): number => (node.type.name === 'cell' ? 2 : 1 + node.childCount * 2);

const othersIn = (ctx: PlanContext, block: Block) =>
  [...walk([block])].some(({ block: inner }) => (inner.suggest && !ctx.mine(inner.suggest.id)) || inner.inline?.some(item => item.suggest && !ctx.mine(item.suggest.id)));

/** The suggestion an edit of the table joins: the person's own already open on it, else a new one. */
function suggestionFor(ctx: PlanContext, table: Block): string {
  for (const { block } of walk([table])) if (block.suggest && ctx.mine(block.suggest.id) && block.suggest.op === 'ins') return block.suggest.id;
  return ctx.fresh();
}

/** Moving or sorting rows while a column waits to be taken out. */
export const ROWS_WAIT_EDITING = 'Rows can\u2019t be moved or sorted as a suggestion while a column is suggested for deletion. Switch to Editing to move or sort them.';

/** The columns a suggestion adds or takes out, by index: read off the cells of rows that are not suggestions. */
function waitingColumns(table: Block): Map<number, 'ins' | 'del'> {
  const found = new Map<number, 'ins' | 'del'>();
  for (const row of table.children ?? []) {
    if (row.suggest) continue;
    (row.children ?? []).forEach((cell, at) => {
      const op = cell.suggest?.op;
      if (op === 'ins' || op === 'del') found.set(at, op);
    });
  }
  return found;
}

/** A cell's place in its row, by id; -1 when it is not in the table. */
function cellColumn(table: Block, bid: string): number {
  for (const row of table.children ?? []) {
    const at = (row.children ?? []).findIndex(cell => cell.id === bid);
    if (at >= 0) return at;
  }
  return -1;
}

/** Whether a table has cells waiting to be added or taken out as a column: `del` when any waits to go. */
export function columnsWait(doc: DocState, tableId: string): 'ins' | 'del' | null {
  const table = findBlock(doc, tableId)?.block;
  let found: 'ins' | 'del' | null = null;
  for (const row of table?.children ?? []) {
    if (row.suggest?.op === 'ins' || row.suggest?.op === 'del') continue;
    for (const cell of row.children ?? []) {
      if (cell.suggest?.op === 'del') return 'del';
      if (cell.suggest?.op === 'ins') found = 'ins';
    }
  }
  return found;
}

/** Rows and columns added to or taken out of one table, as a suggestion; null when the edit is something else. */
export function planTableShape(ctx: PlanContext, tr: Transaction): Plan | null {
  const before = seenIn(tr.before);
  const after = seenIn(tr.doc);
  const gone = [...before.byId].filter(([bid]) => !after.byId.has(bid));
  const goneIds = new Set(gone.map(([bid]) => bid));
  const goneTops = gone.filter(([, seen]) => !seen.parent || !goneIds.has(seen.parent));
  const made = after.fresh;
  if (!goneTops.length && !made.length) return planReorder(ctx, tr, before, after);
  if (![...goneTops.map(([, seen]) => seen.node), ...made.map(seen => seen.node)].every(node => TABLE_PARTS.has(node.type.name))) return null;
  if (goneTops.length && made.length) return { kind: 'refuse', why: REFUSALS.notYet };
  // Nothing else changed: the blocks that stay keep their kind, words and settings.
  for (const [bid, was] of before.byId) {
    const now = after.byId.get(bid);
    if (!now) continue;
    if (now.node.type !== was.node.type) return null;
    if (was.node.isTextblock ? !now.node.eq(was.node) : !sameAttrs(was.node, now.node)) return { kind: 'refuse', why: REFUSALS.notYet };
  }
  const tables = new Set([...goneTops.map(([, seen]) => tableOf(ctx.shadow, seen.parent)), ...made.map(seen => tableOf(ctx.shadow, seen.parent))]);
  const [tableId] = [...tables];
  if (tables.size !== 1 || !tableId) return { kind: 'refuse', why: REFUSALS.notYet };
  const table = findBlock(ctx.shadow, tableId)!.block;

  if (goneTops.length) {
    const ids = goneTops.map(([bid]) => bid);
    const parts = ids.map(bid => findBlock(ctx.shadow, bid)?.block);
    if (parts.some(part => !part)) return { kind: 'refuse', why: REFUSALS.notYet };
    if (parts.some(part => othersIn(ctx, part!))) return { kind: 'refuse', why: REFUSALS.peer };
    if (parts.some(part => hasTextInDeletion(part!))) return { kind: 'refuse', why: REFUSALS.typedInDeletion };
    const left = ids.filter((_bid, at) => parts[at]!.suggest?.op !== 'del');
    if (!left.length) return { kind: 'move', caret: { stay: true } };
    const id = suggestionFor(ctx, table);
    return { kind: 'write', ops: [{ op: 'delete', target: { kind: 'blocks', ids: left }, suggest: id }], id, caret: { stay: true } };
  }

  const id = suggestionFor(ctx, table);
  const ids = ctx.take(made.reduce((sum, seen) => sum + idsOf(seen.node), 0));
  let next = 0;
  const ops: Json[] = [];
  for (const seen of made) {
    const beside = neighbour(seen);
    if (!beside) return { kind: 'refuse', why: REFUSALS.notYet };
    const count = idsOf(seen.node);
    ops.push({
      op: 'insert',
      target: { kind: 'blocks', ids: [beside.bid] },
      side: beside.side,
      ids: { from: ids[next], count },
      with: { as: 'blocks', from: { kind: 'blocks', content: [partJson(seen.node)] } },
      suggest: id,
    });
    next += count;
  }
  return { kind: 'write', ops, id, caret: { stay: true } };
}

/** A row or cell that has a bid, next to a new one: the one before it, else the one after it. */
function neighbour(seen: Seen): { bid: string; side: 'after' | 'before' } | null {
  for (let index = seen.index - 1; index >= 0; index--) {
    const bid = seen.host.child(index).attrs.bid;
    if (typeof bid === 'string' && bid) return { bid, side: 'after' };
  }
  for (let index = seen.index + 1; index < seen.host.childCount; index++) {
    const bid = seen.host.child(index).attrs.bid;
    if (typeof bid === 'string' && bid) return { bid, side: 'before' };
  }
  return null;
}

function tableOf(doc: DocState, from: string | null): string | null {
  let at = from ? findBlock(doc, from) : null;
  while (at && at.block.type !== 'table') at = at.parent ? findBlock(doc, at.parent.id) : null;
  return at?.block.id ?? null;
}

/** The attributes a person sets on a row or cell (not the suggestion's own marks on it). */
function sameAttrs(a: PMNode, b: PMNode): boolean {
  const own = (node: PMNode) => Object.entries(node.attrs).filter(([key]) => key !== 'suggestId' && key !== 'suggestOp');
  return JSON.stringify(own(a)) === JSON.stringify(own(b));
}

/** Set on the step of a table's Sort command. */
export const ROWS_SORTED = 'docRowsSorted';
/** Meta naming the rows or cells a move took (the menu's Move row / Move column): those, not a guess, moved. */
export const MOVED_PARTS = 'docTableMoved';

/** Rows (or each row's cells, for a column) in a new order: those that moved, as the fewest that can. */
function movedIn(was: readonly string[], now: readonly string[]): Set<string> {
  // The longest run that kept its order stays; the rest moved.
  const order = now.map(bid => was.indexOf(bid));
  const tails: number[] = [];
  const back: number[] = new Array(order.length).fill(-1);
  const ends: number[] = [];
  order.forEach((value, at) => {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tails[mid]! < value) lo = mid + 1;
      else hi = mid;
    }
    tails[lo] = value;
    ends[lo] = at;
    back[at] = lo > 0 ? ends[lo - 1]! : -1;
  });
  const kept = new Set<string>();
  for (let at = tails.length ? ends[tails.length - 1]! : -1; at >= 0; at = back[at]!) kept.add(now[at]!);
  return new Set(now.filter(bid => !kept.has(bid)));
}

const childBids = (node: PMNode) => {
  const bids: string[] = [];
  node.forEach(child => {
    if (typeof child.attrs.bid === 'string' && child.attrs.bid) bids.push(child.attrs.bid);
  });
  return bids;
};

/**
 * Rows moved or sorted, or a column moved: each that moved is struck where it was and a copy of it added where it
 * goes, one suggestion. Null when nothing in a table changed order.
 */
function planReorder(ctx: PlanContext, tr: Transaction, before: { byId: Map<string, Seen> }, after: { byId: Map<string, Seen> }): Plan | null {
  const hosts: Array<{ bid: string; was: PMNode; now: PMNode }> = [];
  for (const [bid, seen] of after.byId) {
    const type = seen.node.type.name;
    if (type !== 'table' && type !== 'tableRow') continue;
    const was = before.byId.get(bid)?.node;
    if (was && childBids(was).join() !== childBids(seen.node).join()) hosts.push({ bid, was, now: seen.node });
  }
  if (!hosts.length) return null;
  const tables = new Set(hosts.map(host => (host.now.type.name === 'table' ? host.bid : tableOf(ctx.shadow, host.bid))));
  const [tableId] = [...tables];
  if (tables.size !== 1 || !tableId) return { kind: 'refuse', why: REFUSALS.notYet };
  const table = findBlock(ctx.shadow, tableId)!.block;
  // A sort moves every row whose place changed; the menu's move, the row or cells it took; anything else, the fewest.
  const named = tr.getMeta(MOVED_PARTS) as readonly string[] | undefined;
  const movedOf = (host: (typeof hosts)[number]) => {
    const now = childBids(host.now);
    if (named) return new Set(now.filter(bid => named.includes(bid)));
    if (tr.getMeta(ROWS_SORTED) === true && host.now.type.name === 'table') return new Set(now.filter((bid, at) => childBids(host.was)[at] !== bid));
    return movedIn(childBids(host.was), now);
  };
  const waits = waitingColumns(table);
  if (waits.size) {
    const moving = hosts.flatMap(host => [...movedOf(host)]);
    if (hosts.some(host => host.now.type.name === 'table')) {
      // Rows wait when one that moves holds a cell of a column still proposed (a copy can't carry it).
      const held = moving.some(bid => {
        const row = findBlock(ctx.shadow, bid)?.block;
        return !!row && !row.suggest && (row.children ?? []).some((_cell, at) => waits.has(at));
      });
      if (held) return { kind: 'refuse', why: [...waits.values()].includes('ins') ? ROWS_WAIT : ROWS_WAIT_EDITING };
    } else if (moving.every(bid => waits.get(cellColumn(table, bid)) === 'del')) return { kind: 'refuse', why: COLUMN_MOVE_WAITS };
  }
  const ops: Json[] = [];
  const struck: string[] = [];
  for (const host of hosts) {
    const moved = movedOf(host);
    for (const bid of moved) {
      const block = findBlock(ctx.shadow, bid)?.block;
      if (!block) return { kind: 'refuse', why: REFUSALS.notYet };
      if (block.suggest || othersIn(ctx, block) || [...walk([block])].some(({ block: inner }) => inner.suggest || inner.inline?.some(item => item.suggest)))
        return { kind: 'refuse', why: REFUSALS.peer };
    }
    // Rows that moved and sit together in the new order go in as one run, after the row that stayed before them, or
    // before the one after them, or, when every row moved, before the first row (struck, still there).
    const runs: Array<{ nodes: PMNode[]; after: string | null; before: string | null }> = [];
    let stayed: string | null = null;
    host.now.forEach(child => {
      const bid = child.attrs.bid as string;
      if (!moved.has(bid)) {
        const last = runs.at(-1);
        if (last && last.before === null && last.after === stayed) last.before = bid;
        stayed = bid;
        return;
      }
      struck.push(bid);
      const last = runs.at(-1);
      if (last && last.after === stayed && last.before === null) last.nodes.push(child);
      else runs.push({ nodes: [child], after: stayed, before: null });
    });
    const first = childBids(host.was)[0]!;
    for (const run of runs) ops.push(copyOp(run.nodes, run.after ? { bid: run.after, side: 'after' } : { bid: run.before ?? first, side: 'before' }));
  }
  const id = suggestionFor(ctx, table);
  const all: Json[] = [{ op: 'delete', target: { kind: 'blocks', ids: struck } }, ...ops].map(op => ({ ...op, suggest: id }));
  return { kind: 'write', ops: all, id, caret: { stay: true } };
}

/** An insert of copies of rows or cells beside another. */
function copyOp(nodes: readonly PMNode[], beside: { bid: string; side: 'after' | 'before' }): Json {
  return { op: 'insert', target: { kind: 'blocks', ids: [beside.bid] }, side: beside.side, with: { as: 'blocks', from: { kind: 'blocks', content: nodes.map(node => blockToJson(node.toJSON() as PageNode)) } } };
}

/** Tables by id, in a doc of the page. */
function tablesIn(doc: PMNode): Map<string, PMNode> {
  const out = new Map<string, PMNode>();
  doc.descendants(node => {
    if (node.isTextblock) return false;
    if (node.type.name === 'table' && typeof node.attrs.bid === 'string') out.set(node.attrs.bid, node);
    return true;
  });
  return out;
}

/** Whether a page table has a column still proposed to be added or taken out: a cell of a row that stays, marked. */
const columnsWaitIn = (table: PMNode): boolean =>
  table.children.some(row => !row.attrs.suggestId && row.children.some(cell => !!cell.attrs.suggestId && (cell.attrs.suggestOp === 'ins' || cell.attrs.suggestOp === 'del')));

/**
 * In Editing, rows moved or sorted, or a column moved, in a table where a column is still proposed: what to say, or
 * null when the step moves nothing of that kind.
 */
export function editingMoveWaits(before: PMNode, after: PMNode): string | null {
  const was = tablesIn(before);
  for (const [bid, table] of tablesIn(after)) {
    const old = was.get(bid);
    if (!old || !columnsWaitIn(old)) continue;
    if (childBids(old).join() !== childBids(table).join() && childBids(old).length === childBids(table).length) return ROWS_WAIT;
    const rows = new Map(old.children.map(row => [row.attrs.bid, row] as const));
    for (const row of table.children) {
      const prior = rows.get(row.attrs.bid);
      if (prior && childBids(prior).join() !== childBids(row).join() && childBids(prior).length === childBids(row).length) return COLUMN_MOVE_WAITS;
    }
  }
  return null;
}
