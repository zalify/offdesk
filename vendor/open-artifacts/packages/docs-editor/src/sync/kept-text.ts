/**
 * Words the person typed that an agent's write took out: found by comparing the blocks the write named before and
 * after it, and put back where they stood.
 */
import { type Block, type DocState, isAtom, isText, walk } from '@openartifactsai/docs-core';

type Json = Record<string, unknown>;

/** A stretch of the person's own words in a block, and the characters on either side of it. */
export interface OwnRun {
  block: string;
  text: string;
  after: string | null;
  before: string | null;
  /** The words just before and after it in its block, to find its place once a rewrite gave everything new ids. */
  lead: string;
  trail: string;
}

/** How many characters on either side of a run say where it stood. */
const CONTEXT = 40;

/** How putting words back ended: put in place, already in the doc, nowhere left to put them. */
export type PutBack = 'laid' | 'back' | 'failed';

/** The most of the taken words the offer quotes. */
export const QUOTE_MAX = 600;

const blocksNamed = (doc: DocState, ids: readonly string[]): Block[] => {
  const wanted = new Set(ids);
  const found: Block[] = [];
  for (const { block } of walk(doc.blocks)) {
    if (!wanted.has(block.id)) continue;
    for (const { block: inner } of walk([block])) if (isText(inner)) found.push(inner);
  }
  return found;
};

/** The person's stretches of words (the characters `own` says they typed) in the blocks `ids` name. */
export function ownRuns(doc: DocState, ids: readonly string[], own: (id: string) => boolean): OwnRun[] {
  const runs: OwnRun[] = [];
  for (const block of blocksNamed(doc, ids)) {
    const items = block.inline ?? [];
    let start = -1;
    const close = (end: number) => {
      if (start < 0) return;
      const chars = (from: number, to: number) => items.slice(Math.max(0, from), to).map(item => (isAtom(item) ? '' : item.ch)).join('');
      const text = chars(start, end);
      if (text.trim()) {
        runs.push({
          block: block.id,
          text,
          after: start > 0 ? items[start - 1]!.id : null,
          before: end < items.length ? items[end]!.id : null,
          lead: chars(start - CONTEXT, start),
          trail: chars(end, end + CONTEXT),
        });
      }
      start = -1;
    };
    items.forEach((item, index) => {
      const mine = !isAtom(item) && own(item.id);
      if (mine && start < 0) start = index;
      else if (!mine) close(index);
    });
    close(items.length);
  }
  return runs;
}

/** All the words of the doc, one block after another. */
const wordsOf = (doc: DocState): string =>
  [...walk(doc.blocks)]
    .filter(({ block }) => isText(block))
    .map(({ block }) => (block.inline ?? []).map(item => (isAtom(item) ? ' ' : item.ch)).join(''))
    .join('\n');

const squeeze = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The runs whose words the doc no longer holds anywhere. */
export function takenRuns(runs: readonly OwnRun[], doc: DocState): OwnRun[] {
  const now = squeeze(wordsOf(doc));
  return runs.filter(run => !now.includes(squeeze(run.text)));
}

/** The taken words as one quote, cut to {@link QUOTE_MAX} characters. */
export function quoteOf(runs: readonly OwnRun[]): string {
  return Array.from(squeeze(runs.map(run => run.text).join(' '))).slice(0, QUOTE_MAX).join('');
}

/** The id of the character where `words` ends (`end`) or starts, in the first text block that holds them. */
function charAt(doc: DocState, words: string, end: boolean): string | null {
  if (!words.trim()) return null;
  for (const { block } of walk(doc.blocks)) {
    if (!isText(block)) continue;
    const items = block.inline ?? [];
    const joined = items.map(item => (isAtom(item) ? '\uFFFC' : item.ch)).join('');
    const at = joined.indexOf(words);
    if (at >= 0) return items[end ? at + words.length - 1 : at]!.id;
  }
  return null;
}

const has = (doc: DocState, id: string): boolean => {
  for (const { block } of walk(doc.blocks)) if (block.id === id || (block.inline ?? []).some(item => item.id === id)) return true;
  return false;
};

/** The ops that put the runs back next to the characters that stood beside them, or why they can't. */
export function putBackOps(runs: readonly OwnRun[], doc: DocState): { ops: Json[] } | { outcome: Exclude<PutBack, 'laid'> } {
  const missing = takenRuns(runs, doc);
  if (!missing.length) return { outcome: 'back' };
  const ops: Json[] = [];
  for (const run of missing) {
    const with_ = { as: 'inline', from: { kind: 'inline', content: [{ type: 'text', text: run.text }] } };
    if (run.after && has(doc, run.after)) ops.push({ op: 'insert', target: { kind: 'chars', range: [run.after, run.after] }, side: 'after', with: with_ });
    else if (run.before && has(doc, run.before)) ops.push({ op: 'insert', target: { kind: 'chars', range: [run.before, run.before] }, side: 'before', with: with_ });
    else if (has(doc, run.block)) ops.push({ op: 'insert', target: { kind: 'blocks', ids: [run.block] }, side: 'start', with: with_ });
    else {
      const after = charAt(doc, run.lead, true);
      const before = after ? null : charAt(doc, run.trail, false);
      if (after) ops.push({ op: 'insert', target: { kind: 'chars', range: [after, after] }, side: 'after', with: with_ });
      else if (before) ops.push({ op: 'insert', target: { kind: 'chars', range: [before, before] }, side: 'before', with: with_ });
    }
  }
  return ops.length ? { ops } : { outcome: 'failed' };
}
