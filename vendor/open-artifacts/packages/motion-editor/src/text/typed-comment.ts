/**
 * The Comment button (or its keys) pressed while words are typed on the picture comments on those words: the
 * comment's box is round them, and when part of them is highlighted, the comment says which.
 */

import { quotedPart } from '@openartifactsai/motion-core';
import { boxAnchorAt, filmMomentOf } from '../comments/anchor-place.ts';
import { commentPressedOn, draftComment, useComments } from '../comments/comments.ts';
import { filmSizeNow } from '../layers/layer-actions.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { typedJustNow } from './typing.ts';

/** The press on the Comment button ends the typing before the click turns comment mode on. */
const ENDED_MS = 1000;

/** Drafts the comment on the typed words when comment mode is pressed on; returns the stop. */
export function watchTypedComments(): () => void {
  return useComments.subscribe((state, before) => {
    if (!state.on || before.on || state.draft !== null || !commentPressedOn()) return;
    const typed = typedJustNow(ENDED_MS);
    if (typed === null) return;
    const { x, y, w, h } = typed.box;
    const at = filmMomentOf(useFilm.getState().clock, usePlayback.getState().time);
    const part = quotedPart(typed.text, typed.start, typed.end);
    draftComment(boxAnchorAt({ x, y }, { x: x + w, y: y + h }, filmSizeNow(), at), part === null ? null : { text: typed.text, part });
  });
}
