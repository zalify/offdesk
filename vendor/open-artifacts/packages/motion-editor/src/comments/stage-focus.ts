import { formatPlaybackTime, formatTenthsTime } from '../transport/time-format.ts';
import * as words from './words.ts';

/** What the picture says it does while comment mode is on: comment now, at this moment, or on the marked stretch. */
export function stageActionLabel(time: number, playing: boolean, from: number | null): string {
  if (playing) return words.COMMENT_PICTURE_NOW;
  if (from === null) return words.commentPictureAt(formatPlaybackTime(time));
  return words.commentPictureFrom(formatTenthsTime(Math.min(from, time)), formatTenthsTime(Math.max(from, time)));
}

/** The keys the picture answers to, for a screen reader. Escape does nothing in full screen (it leaves full screen). */
export function stageKeyHelp(playing: boolean, marked: boolean, escapeWorks: boolean): string {
  if (marked) return escapeWorks ? words.MARKED_HELP : words.MARKED_HELP_NO_ESCAPE;
  return [words.RETURN_OR_SPACE, ...(playing ? [] : [words.ARROWS_CHANGE_MOMENT, words.R_MARKS_STRETCH, words.P_PICKS_SPOT_OR_AREA])].join('; ');
}

const nothingFocused = (doc: Document): boolean => doc.activeElement === null || doc.activeElement === doc.body || doc.activeElement === doc.documentElement;

/**
 * Moves the focus to `target` two frames from now, if comment mode is still on, the page still has the focus and the
 * focus is still where it was (nowhere, or `from`); a press anywhere first calls it off. Returns a function that calls it off.
 */
export function focusLater(target: () => HTMLElement | null, still: () => boolean, from: Element | null = null, doc: Document = document): () => void {
  let frame = 0;
  const off = (): void => {
    cancelAnimationFrame(frame);
    doc.removeEventListener('pointerdown', off, true);
  };
  doc.addEventListener('pointerdown', off, true);
  frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(() => {
      off();
      if (!still() || !doc.hasFocus()) return;
      if (nothingFocused(doc) || (from !== null && doc.activeElement === from)) target()?.focus();
    });
  });
  return off;
}

/**
 * Where the focus should go from when comment mode comes on: `undefined` to leave it, else the element it may leave
 * (null: none). Comment mode comes on from the Shell's button or C: the focus moves on to the picture only from nowhere.
 */
export function focusFrom(doc: Document): Element | null | undefined {
  if (!doc.hasFocus()) return undefined;
  return nothingFocused(doc) ? null : undefined;
}

/** The stretch marked so far, "0:01\u20130:03" (tenths when both ends fall in one second), or null when it has no length. */
export function stretchText(from: number, to: number): string | null {
  if (Math.abs(to - from) < 0.05) return null;
  const [low, high] = [Math.min(from, to), Math.max(from, to)];
  const format = formatPlaybackTime(low) === formatPlaybackTime(high) ? formatTenthsTime : formatPlaybackTime;
  return `${format(low)}\u2013${format(high)}`;
}
