/**
 * In Suggesting, a block's settings changed with the toolbar, a menu or a key: a heading level, a paragraph turned into
 * a code block or back, a list's kind or numbering, a task's tick, a code block's language, a cell's header, alignment,
 * colour or column width. They go up as a setting
 * suggestion on the block (`set` with `suggest`); the block keeps its own look until the suggestion is accepted.
 */
import { type Block, findBlock, walk } from '@openartifactsai/docs-core';
import type { Node as PMNode } from 'prosemirror-model';
import type { Transaction } from 'prosemirror-state';
import { Transform } from 'prosemirror-transform';
import { REFUSALS, type Plan, type PlanContext } from './typing.ts';

type Json = Record<string, unknown>;

export const PENDING_TYPE = 'This is part of a pending suggestion, so it can\u2019t be turned into or out of a code block until the suggestion is accepted or rejected.';

/** The settings a block of each kind may have proposed, as the page names them. */
const WATCHED: Readonly<Record<string, readonly string[]>> = {
  paragraph: ['heading'],
  codeBlock: ['language'],
  list: ['kind', 'start', 'numbering'],
  listItem: ['checked', 'toggle'],
  cell: ['header', 'align', 'background', 'colwidth'],
};

/** What a cell setting reads as when it has none: a value equal to it changes nothing. */
const CELL_PLAIN: Readonly<Record<string, unknown>> = { header: false, align: 'left' };

const TURNS = new Set(['paragraph', 'codeBlock']);
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

interface Change {
  bid: string;
  attrs: Json;
}

/** What changed on one block between `was` and `now`, over the settings it may have proposed; null when anything else changed. */
function settingsChanged(was: PMNode, now: PMNode): Json | null {
  const retyped = was.type !== now.type;
  if (retyped && !(TURNS.has(was.type.name) && TURNS.has(now.type.name) && was.textContent === now.textContent)) return null;
  const keys = new Set([...Object.keys(was.attrs), ...Object.keys(now.attrs)]);
  const attrs: Json = retyped ? { type: now.type.name } : {};
  for (const key of keys) {
    const plain = key === 'toggle' ? false : now.type.name === 'cell' ? CELL_PLAIN[key] : undefined;
    if (key === 'bid' || key === 'suggestId' || key === 'suggestOp' || same(was.attrs[key] ?? plain, now.attrs[key] ?? plain)) continue;
    if (!WATCHED[now.type.name]?.includes(key)) {
      if (retyped) continue;
      return null;
    }
    attrs[key] = plain !== undefined && same(now.attrs[key], plain) ? null : (now.attrs[key] ?? null);
  }
  return attrs;
}

/** The suggestion an open change to this block joins: the person's own on it or round it; null for a new one. */
function joins(ctx: PlanContext, block: Block): string | null | 'theirs' {
  const held = block.suggest;
  if (!held) return null;
  return ctx.mine(held.id) && (held.op === 'ins' || held.op.startsWith('set:')) ? held.id : 'theirs';
}

const holdsSuggestions = (block: Block) => [...walk([block])].some(({ block: inner }) => (inner !== block && inner.suggest) || inner.inline?.some(item => item.suggest));

export function planBlockSettings(ctx: PlanContext, tr: Transaction): Plan | null {
  if (tr.before.content.size !== tr.doc.content.size || tr.before.eq(tr.doc)) return null;
  const changes: Change[] = [];
  const replay = new Transform(tr.before);
  let listKinds = new Set<string>();
  tr.before.descendants((node, pos) => {
    const now = tr.doc.nodeAt(pos);
    const bid = node.attrs.bid;
    // A paragraph turned into a code block (or back) is a new node, without the block's id.
    const retyped = now && now.type !== node.type && now.attrs.bid == null && TURNS.has(now.type.name);
    if (!now || typeof bid !== 'string' || (now.attrs.bid !== bid && !retyped) || (now.type === node.type && now.sameMarkup(node))) return true;
    const attrs = settingsChanged(node, now);
    if (!attrs) return false;
    // Changing list kind already sets the ticks and clears toggles. Turning a new bullet into a toggle is a separate change.
    if (node.type.name === 'listItem' && listKinds.has(tr.before.resolve(pos).parent.attrs.bid)) {
      delete attrs.checked;
      if (!attrs.toggle) delete attrs.toggle;
    }
    if (node.type.name === 'list' && 'kind' in attrs) listKinds = new Set([...listKinds, bid]);
    if (node.type !== now.type) replay.replaceWith(pos, pos + node.nodeSize, now);
    else replay.setNodeMarkup(pos, undefined, now.attrs, now.marks);
    if (Object.keys(attrs).length) changes.push({ bid, attrs });
    return node.type === now.type;
  });
  if (!changes.length || !replay.doc.eq(tr.doc)) return null;
  let id: string | null = null;
  for (const change of changes) {
    const place = findBlock(ctx.shadow, change.bid);
    if (!place) return { kind: 'refuse', why: REFUSALS.changed };
    const joined = joins(ctx, place.block);
    if (joined === 'theirs') return { kind: 'refuse', why: REFUSALS.peer };
    if ('type' in change.attrs && (place.block.suggest?.op.startsWith('set:') === false || holdsSuggestions(place.block))) return { kind: 'refuse', why: PENDING_TYPE };
    id ??= joined;
  }
  const suggestion = id ?? ctx.fresh();
  const ops = changes.map(change => ({ op: 'set', target: { kind: 'blocks', ids: [change.bid] }, attrs: change.attrs, suggest: suggestion }));
  return { kind: 'write', ops, id: suggestion, caret: { stay: true } };
}
