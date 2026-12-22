/**
 * Says what the person's own edit took away: a picture, video, file or widget deleted with the keyboard or cut is
 * said by name ("Image removed"), several at once as "3 items removed". Synced writes, undo and redo say nothing.
 */
import { announce } from '@openartifactsai/editor-kit';
import type { Node as PMNode } from 'prosemirror-model';
import { Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import { showsVideo } from './geometry.ts';

const key = new PluginKey<string[]>('removed-said');

/** Meta for a transaction whose removal is said by the command that made it. */
export const REMOVAL_SAID = 'removalSaid';

/** What a removed node is called once it is gone; null: not an object that is said. */
export function removedWords(node: PMNode): string | null {
  if (node.type.name === 'embed') return 'Widget deleted';
  if (node.type.name !== 'media') return null;
  if (showsVideo(node.attrs)) return 'Video removed';
  const mime = typeof node.attrs.mime === 'string' ? node.attrs.mime : '';
  return !mime || mime.startsWith('image/') ? 'Image removed' : 'File removed';
}

const identity = (node: PMNode) => String(node.attrs.id ?? node.attrs.blob ?? node.attrs.src ?? '');

/** The objects a transaction took out of the doc (moved ones, which are still there after it, are not). */
export function removedBy(tr: Transaction): string[] {
  const gone: Array<{ node: PMNode; words: string }> = [];
  tr.steps.forEach((step, index) => {
    const before = tr.docs[index]!;
    step.getMap().forEach((from, to) => {
      if (to <= from) return;
      before.nodesBetween(from, Math.min(to, before.content.size), node => {
        const words = removedWords(node);
        if (words) gone.push({ node, words });
        return !node.isAtom;
      });
    });
  });
  if (!gone.length) return [];
  const left = new Map<string, number>();
  tr.doc.descendants(node => {
    if (removedWords(node)) left.set(`${node.type.name}:${identity(node)}`, (left.get(`${node.type.name}:${identity(node)}`) ?? 0) + 1);
    return !node.isAtom;
  });
  const before = new Map<string, number>();
  tr.before.descendants(node => {
    if (removedWords(node)) before.set(`${node.type.name}:${identity(node)}`, (before.get(`${node.type.name}:${identity(node)}`) ?? 0) + 1);
    return !node.isAtom;
  });
  const said: string[] = [];
  const counted = new Map<string, number>();
  for (const { node, words } of gone) {
    const id = `${node.type.name}:${identity(node)}`;
    const lost = (before.get(id) ?? 0) - (left.get(id) ?? 0) - (counted.get(id) ?? 0);
    if (lost <= 0) continue;
    counted.set(id, (counted.get(id) ?? 0) + 1);
    said.push(words);
  }
  return said;
}

/** "Image removed", or "n items removed". */
export const removedSentence = (said: readonly string[]): string | null => (said.length === 0 ? null : said.length === 1 ? said[0]! : `${said.length} items removed`);

export function removedSaidPlugin(): Plugin<string[]> {
  return new Plugin<string[]>({
    key,
    state: {
      init: () => [],
      apply(tr, said) {
        if (!tr.docChanged || tr.getMeta('addToHistory') === false || tr.getMeta('history$') !== undefined || tr.getMeta(REMOVAL_SAID)) return said.length ? [] : said;
        const now = removedBy(tr);
        return now.length ? now : said.length ? [] : said;
      },
    },
    view: () => ({
      update(view, prev) {
        const said = key.getState(view.state);
        if (!said?.length || said === key.getState(prev)) return;
        const sentence = removedSentence(said);
        if (sentence) announce(sentence);
      },
    }),
  });
}
