/**
 * Typing that starts again after a pause becomes an undo step of its own
 * in the browser's text undo: a change to the document outside the text
 * (a comment node added and taken away at once) ends the running step.
 */

/** A pause longer than this starts a new undo step. */
export const TYPING_PAUSE_MS = 1200;

/** Splits the browser's typing undo at pauses in `root`; returns a function that stops. */
export function splitTypingAtPauses(root: HTMLElement): () => void {
  let last = Number.POSITIVE_INFINITY;
  const onStart = (event: Event): void => {
    const doc = root.ownerDocument;
    if (event.timeStamp - last > TYPING_PAUSE_MS) doc.appendChild(doc.createComment('')).remove();
    last = event.timeStamp;
  };
  root.addEventListener('beforeinput', onStart, true);
  root.addEventListener('compositionstart', onStart, true);
  return () => {
    root.removeEventListener('beforeinput', onStart, true);
    root.removeEventListener('compositionstart', onStart, true);
  };
}
