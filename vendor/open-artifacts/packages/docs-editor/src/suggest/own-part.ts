/**
 * The person's own suggested words, to tell when a change made elsewhere took some of them out while the rest of the
 * suggestion stays open.
 */
import { type DocState, isAtom, walk } from '@openartifactsai/docs-core';

export const OWN_PART_GONE = 'Part of the document was removed, along with some of your suggested text. The rest of your suggestion is still pending.';

export const OWN_WORDS_SAVED =
  'Text you suggested is now part of the document, because the deletion around it is no longer pending. To remove it, suggest deleting it.';

/** The characters each of the person's open suggestions adds, by suggestion. */
export function ownAdded(doc: DocState, mine: (id: string) => boolean): Map<string, Set<string>> {
  const added = new Map<string, Set<string>>();
  for (const { block } of walk(doc.blocks))
    for (const item of block.inline ?? []) {
      const proposal = item.suggest;
      if (!proposal || proposal.op !== 'ins' || isAtom(item) || !mine(proposal.id)) continue;
      let chars = added.get(proposal.id);
      if (!chars) added.set(proposal.id, (chars = new Set()));
      chars.add(item.id);
    }
  return added;
}

/** The suggestions of `before` that lost characters in `after` (gone from the doc) and still add some there. */
export function partlyGone(before: ReadonlyMap<string, ReadonlySet<string>>, after: DocState): string[] {
  const present = new Set<string>();
  const still = new Set<string>();
  for (const { block } of walk(after.blocks))
    for (const item of block.inline ?? []) {
      present.add(item.id);
      if (item.suggest?.op === 'ins') still.add(item.suggest.id);
    }
  const hit: string[] = [];
  for (const [id, chars] of before) if (still.has(id) && [...chars].some(char => !present.has(char))) hit.push(id);
  return hit;
}

/** Characters this page proposed inside a block the same suggestion takes out. */
export function typedInDeletions(doc: DocState, wroteHere: (id: string) => boolean): Set<string> {
  const typed = new Set<string>();
  for (const { block } of walk(doc.blocks)) {
    if (block.suggest?.op !== 'del') continue;
    for (const item of block.inline ?? []) {
      if (!isAtom(item) && item.suggest?.op === 'ins' && item.suggest.id === block.suggest.id && wroteHere(item.id)) typed.add(item.id);
    }
  }
  return typed;
}

/** Those same characters, now plain text. A remote edit replacing them with identical words has different ids. */
export function noLongerProposed(typed: ReadonlySet<string>, doc: DocState): boolean {
  if (!typed.size) return false;
  for (const { block } of walk(doc.blocks)) {
    if (!block.suggest && block.inline?.some(item => !item.suggest && typed.has(item.id))) return true;
  }
  return false;
}
