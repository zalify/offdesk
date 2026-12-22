/** Whether comment pins show on the slide outside comment mode (kept on this device). */

import { create } from 'zustand';

const KEY = 'open-artifacts.slides.comment-pins';

function stored(): boolean {
  try {
    return localStorage.getItem(KEY) === 'hidden';
  } catch {
    return false;
  }
}

interface CommentPinsState {
  hidden: boolean;
  setHidden(hidden: boolean): void;
}

export const useCommentPins = create<CommentPinsState>()((set) => ({
  hidden: stored(),
  setHidden(hidden) {
    set({ hidden });
    try {
      localStorage.setItem(KEY, hidden ? 'hidden' : 'shown');
    } catch {
      // Kept for this page only.
    }
  },
}));
