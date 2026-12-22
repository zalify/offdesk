import type { DocState } from '@openartifactsai/docs-core';
import { create } from 'zustand';
import { docClient } from '../app/doc-client.ts';
import { publication, proposedVisuals, type Publication } from './model.ts';

export async function readVisual(id: string, version?: { tab: string; atRev: number }): Promise<Publication> {
  const answer = await docClient().call({ member: { verb: 'read', ref: { object: 'node', id }, engine: 'widget', ...(version ? { payload: version } : {}) } });
  return publication(id, answer);
}

interface Review {
  ids: string[];
  items: Publication[];
  checking: boolean;
  error: string | null;
  finish: (accept: boolean) => void;
}

export const useReview = create<{ current: Review | null }>(() => ({ current: null }));

export function reviewVisuals(doc: DocState, suggestions: readonly string[]): boolean | Promise<boolean> {
  const ids = proposedVisuals(doc, suggestions);
  if (!ids.length) return true;
  if (useReview.getState().current) return false;
  return new Promise(resolve => {
    const finish = (accept: boolean) => {
      useReview.setState({ current: null });
      resolve(accept);
    };
    const review = { ids, items: [], checking: true, error: null, finish };
    useReview.setState({ current: review });
    void checkReview(review);
  });
}

/** Confirm the exact revision shown. A replacement while the dialog was open requires another review. */
export async function checkReview(review: Review): Promise<void> {
  const checking = { ...review, checking: true };
  useReview.setState({ current: checking });
  try {
    const items = await Promise.all(review.ids.map(id => readVisual(id)));
    if (useReview.getState().current !== checking) return;
    if (items.some(item => !item.code)) throw new Error('Missing source');
    const checked = review.items.length > 0 && !review.error;
    const changed = checked && items.some(({ code, pub, description }, i) => {
      const old = review.items[i]!;
      return old.code !== code || old.pub !== pub || old.description !== description;
    });
    if (checked && !changed) return review.finish(true);
    const error = changed ? 'Its code has changed. Press Accept to load the new version.' : null;
    useReview.setState({ current: { ...review, items: changed ? [] : items, checking: false, error } });
  } catch {
    if (useReview.getState().current !== checking) return;
    useReview.setState({ current: { ...review, items: [], checking: false, error: 'Its code couldn’t be read, so it can’t be accepted yet. Press Accept to try again.' } });
  }
}
