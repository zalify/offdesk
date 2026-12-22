/**
 * Per-viewer preferences kept in localStorage: single-key tool shortcuts,
 * the timer chime, whether flowing lines move, whether the page list
 * stays open beside the board, whether the zoom keys use the browser's zoom and whether others' cursors show. Nothing here is shared with others.
 */

import { create } from 'zustand';

const LETTER_KEYS_KEY = 'open-artifacts-whiteboard-letter-keys';
const CHIME_KEY = 'open-artifacts-whiteboard-timer-chime';
const ANIMATE_LINES_KEY = 'open-artifacts-whiteboard-animate-lines';
const PAGES_OPEN_KEY = 'open-artifacts-whiteboard-pages-open';
const PAGE_ZOOM_KEY = 'open-artifacts-whiteboard-page-zoom';
const OTHERS_CURSORS_KEY = 'open-artifacts-whiteboard-others-cursors';

function readFlag(key: string, fallback: boolean): boolean {
  try {
    const stored = localStorage.getItem(key);
    return stored === null ? fallback : stored === '1';
  } catch {
    return fallback;
  }
}

/** A stored flag, or `null` when none is stored. */
function readStoredFlag(key: string): boolean | null {
  try {
    const stored = localStorage.getItem(key);
    return stored === null ? null : stored === '1';
  } catch {
    return null;
  }
}

function writeFlag(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? '1' : '0');
  } catch {
    /* storage may be unavailable */
  }
}

export interface PreferencesState {
  /** Single-letter tool shortcuts (V, H, T…). Off by default. */
  letterKeys: boolean;
  /** The shared timer plays a chime when it ends. */
  timerChime: boolean;
  /** Flowing arrows move (off: they stay plain dashed lines). On by default. */
  animateLines: boolean;
  /** Whether the page list stays open beside the board where it docks (`null`: never chosen, so it does). */
  pagesOpen: boolean | null;
  /** The zoom keys and pinching zoom the whole page (the browser's zoom), not the board. Off by default. */
  pageZoom: boolean;
  /** Other people's cursors show on the board (off: only the one followed, and cursor chat lines). On by default. */
  othersCursors: boolean;
  setLetterKeys(on: boolean): void;
  setTimerChime(on: boolean): void;
  setAnimateLines(on: boolean): void;
  setPagesOpen(open: boolean): void;
  setPageZoom(on: boolean): void;
  setOthersCursors(on: boolean): void;
}

export const usePreferences = create<PreferencesState>()((set) => ({
  letterKeys: readFlag(LETTER_KEYS_KEY, false),
  timerChime: readFlag(CHIME_KEY, true),
  animateLines: readFlag(ANIMATE_LINES_KEY, true),
  pagesOpen: readStoredFlag(PAGES_OPEN_KEY),
  pageZoom: readFlag(PAGE_ZOOM_KEY, false),
  othersCursors: readFlag(OTHERS_CURSORS_KEY, true),
  setLetterKeys(on) {
    writeFlag(LETTER_KEYS_KEY, on);
    set({ letterKeys: on });
  },
  setTimerChime(on) {
    writeFlag(CHIME_KEY, on);
    set({ timerChime: on });
  },
  setAnimateLines(on) {
    writeFlag(ANIMATE_LINES_KEY, on);
    set({ animateLines: on });
  },
  setPagesOpen(open) {
    writeFlag(PAGES_OPEN_KEY, open);
    set({ pagesOpen: open });
  },
  setOthersCursors(on) {
    writeFlag(OTHERS_CURSORS_KEY, on);
    set({ othersCursors: on });
  },
  setPageZoom(on) {
    writeFlag(PAGE_ZOOM_KEY, on);
    set({ pageZoom: on });
  },
}));
