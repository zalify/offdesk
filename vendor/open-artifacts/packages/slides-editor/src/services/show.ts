/**
 * Starting a show: where it plays (see `PresentMode`), whether it has
 * speaker notes, and the window of its own a "New window" show plays in.
 * That window closes when the show ends; the show ends when it is closed
 * (the Presenter watches it).
 */

import { uiText } from '../i18n/locale.ts';
import { SLIDE_HEIGHT, SLIDE_WIDTH } from '@openartifactsai/slides-core';
import { toast } from '@openartifactsai/ui';
import { playMode, showWindowSize, windowBlockedToast, type PresentMode } from '../lib/present-start.ts';
import { useDeck } from '../state/deck.ts';
import { useView } from '../state/view.ts';
import { openPopup } from './popups.ts';
import { playableSlides } from './present.ts';

type DeckState = ReturnType<typeof useDeck.getState>;

let showWindow: Window | null = null;
let watchingEnd = false;

/** Some slide has speaker notes. */
export function deckHasNotes(state: DeckState = useDeck.getState()): boolean {
  return Object.values(state.slides).some((entry) => Boolean(entry.slide.notes.trim()));
}

/** The browser lets the page go full screen. */
export function fullscreenAvailable(): boolean {
  return typeof document !== 'undefined' && document.fullscreenEnabled === true;
}

/** The window the running show plays in, while it is open. */
export function showWindowOpen(): Window | null {
  return showWindow && !showWindow.closed ? showWindow : null;
}

function openShowWindow(): Window | null {
  const size = showWindowSize(SLIDE_WIDTH, SLIDE_HEIGHT);
  return openPopup({
    name: 'open-artifacts-slides-show',
    features: `popup,width=${size.width},height=${size.height}`,
    title: useDeck.getState().title.trim() || uiText('Slide presentation'),
    bodyClass: 'm-0 overflow-hidden bg-black',
  });
}

/** Ending the show closes its window. */
function watchShowEnd(): void {
  if (watchingEnd) return;
  watchingEnd = true;
  useView.subscribe((state) => {
    if (state.presenting || !showWindow) return;
    showWindow.close();
    showWindow = null;
  });
}

/**
 * Starts a show at the current slide (or the first), in `mode`. It has
 * speaker notes when a slide has some and the remembered "Speaker notes"
 * choice is on (`notes` decides instead, as the touch Play button does).
 * A "New window" show that cannot open its window plays in this one.
 */
export function startShow(from: 'current' | 'start', mode: PresentMode, notes?: boolean): void {
  const slides = playableSlides();
  const view = useView.getState();
  if (slides.length === 0 || view.presenting) return;
  const start = from === 'current' && view.current && slides.includes(view.current) ? view.current : slides[0]!;
  const withNotes = deckHasNotes() && (notes ?? view.presentNotes);
  const where = playMode(mode, fullscreenAvailable());
  if (where === 'window') {
    // Opened right here, while the click that asked for it still counts as one.
    const popup = openShowWindow();
    if (!popup) {
      toast.add({ title: windowBlockedToast(withNotes) });
      view.present({ start, speaker: false, mode: 'page' });
      return;
    }
    showWindow = popup;
    watchShowEnd();
  }
  view.present({ start, speaker: withNotes, mode: where });
}
