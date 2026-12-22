/**
 * A brief notice saying what a touch gesture just did (“Last change
 * undone”), in the board's notice corner. Screen readers already hear the
 * change from the history's own announcement, so it is hidden from them, and
 * it never catches a pointer.
 */

import { useEffect } from 'react';
import { create } from 'zustand';
import { Notice, NoticeBanner } from '@openartifactsai/editor-kit/react';

/** How long a notice stays, ms. */
export const GESTURE_NOTICE_MS = 2500;

interface GestureNoticeState {
  /** The line shown, or `null`. */
  text: string | null;
  /** Bumped by every notice, so the same line shown again restarts its timer. */
  serial: number;
}

export const useGestureNotice = create<GestureNoticeState>()(() => ({ text: null, serial: 0 }));

/** Shows `text` as a notice for {@link GESTURE_NOTICE_MS}. */
export function showGestureNotice(text: string): void {
  useGestureNotice.setState((state) => ({ text, serial: state.serial + 1 }));
}

/** The notice line, when one is showing. */
export function GestureNotice() {
  const text = useGestureNotice((state) => state.text);
  const serial = useGestureNotice((state) => state.serial);
  useEffect(() => {
    if (text === null) return;
    const timer = setTimeout(() => useGestureNotice.setState({ text: null }), GESTURE_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [text, serial]);
  if (text === null) return null;
  return (
    <Notice brief aria-hidden="true" data-wb-gesture-notice="">
      <NoticeBanner>{text}</NoticeBanner>
    </Notice>
  );
}
