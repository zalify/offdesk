/**
 * Tells screen readers when the editor lands on the slide that holds the
 * person's unsent comment (its composer is drawn there), so they know the
 * draft waits on this slide.
 */

import { slideTitle } from '@openartifactsai/slides-core';
import { announce } from '@openartifactsai/editor-kit';
import { draftHereAnnouncement } from '../lib/draft-here.ts';
import { deckOrder, useDeck } from '../state/deck.ts';
import { useView } from '../state/view.ts';
import { useComments } from './comments.ts';

/** Watches slide changes outside a show. Returns the unsubscriber. */
export function watchDraftHere(): () => void {
  return useView.subscribe((state, before) => {
    const id = state.current;
    if (!id || id === before.current || state.presenting) return;
    if (useComments.getState().draft?.slide !== id) return;
    const deck = useDeck.getState();
    const order = deckOrder(deck);
    const slide = deck.slides[id]?.slide;
    announce(draftHereAnnouncement(order.indexOf(id), order.length, slide ? slideTitle(slide) : undefined));
  });
}
