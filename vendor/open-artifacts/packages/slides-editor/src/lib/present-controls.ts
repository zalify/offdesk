/**
 * The running show's controls: when the pager pill hides, which mouse
 * presses only bring the window forward, what the speaker-notes toggle
 * does and says, and which rows the in-page speaker view has room for.
 */

import { uiText } from '../i18n/locale.ts';
import { NOTES_BLOCKED, NOTES_DOCKED } from './present-start.ts';

/** Time after the last pointer move before the controls hide, ms. */
export const CONTROLS_IDLE_MS = 1800;
/** The controls stay up at least this long after a show starts without full screen, or leaves it, ms. */
export const CONTROLS_LINGER_MS = 6000;
/** A press this soon after the window gains focus only focuses it, ms. */
export const FOCUS_PRESS_MS = 300;

/** When the controls hide: `delay` after `now`, never before a hide time already set (so a linger is a floor). */
export function controlsHideAt(hideAt: number, now: number, delay: number): number {
  return Math.max(hideAt, now + delay);
}

/** A mouse press on the slide, and the window it lands in. */
export interface SlidePress {
  pointerType: string;
  fullscreen: boolean;
  /** The page had focus when the press arrived. */
  hasFocus: boolean;
  /** Time since the window last gained focus, ms. */
  sinceFocus: number;
}

/** A press that only brings the window forward: it shows the controls instead of turning the slide. Never in full screen. */
export function isFocusingPress(press: SlidePress): boolean {
  return press.pointerType === 'mouse' && !press.fullscreen && (!press.hasFocus || press.sinceFocus < FOCUS_PRESS_MS);
}

/** Where the speaker notes are: nowhere, in their pop-up, or docked under the slide. */
export type NotesPlace = 'off' | 'window' | 'panel';

/** The show's state as the speaker-notes toggle sees it. */
export interface NotesState {
  notes: NotesPlace;
  /** The show started full screen (not "This window"). */
  screenStarted: boolean;
  fullscreen: boolean;
  /** Full screen was asked for and has not come yet. */
  enteringFullscreen: boolean;
  coarse: boolean;
}

/** What pressing the speaker-notes toggle does. */
export type NotesToggle = 'close-window' | 'hide-panel' | 'show-panel' | 'open-window' | 'none';

/**
 * The toggle's effect. Touch screens, and a press while full screen is
 * still coming, never open a pop-up: a full-screen show docks the notes,
 * any other does nothing.
 */
export function notesToggle(state: NotesState): NotesToggle {
  if (state.notes === 'window') return 'close-window';
  if (state.notes === 'panel') return 'hide-panel';
  if (state.coarse || (!state.fullscreen && state.enteringFullscreen)) return state.screenStarted ? 'show-panel' : 'none';
  return 'open-window';
}

/** How a show that opens with speaker notes shows them: in a pop-up, except on touch screens. */
export function notesAtStart(screenStarted: boolean, coarse: boolean): NotesToggle {
  if (!coarse) return 'open-window';
  return screenStarted ? 'show-panel' : 'none';
}

/**
 * A notes pop-up that did not open. A full-screen show docks the notes
 * (saying so when the show was starting); any other plays without them and
 * says why.
 */
export function notesBlocked(screenStarted: boolean, atStart: boolean): { notes: NotesPlace; toast: string | null } {
  if (screenStarted) return { notes: 'panel', toast: atStart ? NOTES_DOCKED : null };
  return { notes: 'off', toast: NOTES_BLOCKED };
}

/** The speaker-notes toggle's label. */
export function notesToggleLabel(state: { notes: NotesPlace; fullscreen: boolean; coarse: boolean; blockedBefore: boolean }): string {
  if (state.notes === 'window') return uiText('Close speaker notes window');
  if (state.notes === 'panel') return uiText('Hide speaker notes');
  return state.fullscreen && !state.coarse && !state.blockedBefore ? uiText('Show speaker notes (if full screen ends, click the slide to return)') : uiText('Show speaker notes');
}

/** The full-screen button's label (`denied`: the browser refused full screen). */
export function fullscreenLabel(state: { fullscreen: boolean; denied: boolean }): string {
  if (state.fullscreen) return uiText('Exit full screen (F)');
  return state.denied ? uiText('Full screen isn\u2019t available here') : uiText('Full screen (F)');
}

/** The Exit button's label. */
export const EXIT_LABEL = uiText('Exit (Esc)');

/** Below this height the in-page speaker view drops the slide thumbnails, px. */
export const SPEAKER_THUMBS_MIN_HEIGHT = 440;
/** Below this height it drops the row of neighbouring slides altogether, px. */
export const SPEAKER_NAV_MIN_HEIGHT = 200;

/** The rows the in-page speaker view has room for at a given height of its slide column. */
export function speakerRows(height: number): { thumbs: boolean; nav: boolean } {
  return { thumbs: height >= SPEAKER_THUMBS_MIN_HEIGHT, nav: height >= SPEAKER_NAV_MIN_HEIGHT };
}

/** A show's clock: when it started, and when it was paused (null while running). */
export interface ClockState {
  startedAt: number;
  pausedAt: number | null;
}

/** The clock paused, or running again from where it stopped. */
export function toggleClock(clock: ClockState, now: number): ClockState {
  return clock.pausedAt !== null ? { startedAt: clock.startedAt + (now - clock.pausedAt), pausedAt: null } : { startedAt: clock.startedAt, pausedAt: now };
}

/** The clock back at zero, still paused if it was. */
export function resetClock(clock: ClockState, now: number): ClockState {
  return { startedAt: now, pausedAt: clock.pausedAt !== null ? now : null };
}
