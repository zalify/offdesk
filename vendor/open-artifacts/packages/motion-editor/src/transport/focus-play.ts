import { PAUSE, PLAY } from './words.ts';

/** Both toolbar layouts may be mounted at a breakpoint. Use the one that is visible. */
export function playButton(doc: Document = document): HTMLElement | null {
  for (const button of doc.querySelectorAll<HTMLElement>('[data-video-transport] button')) {
    if (button.offsetWidth && (button.ariaLabel === PLAY || button.ariaLabel === PAUSE)) return button;
  }
  return null;
}
