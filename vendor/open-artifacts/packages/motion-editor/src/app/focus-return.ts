/**
 * A screen picker, the browser's own Stop sharing bar or a save dialog can leave the page without a focused element.
 * Once the page has the focus again, the focus goes to the recording's words field when it shows, or else to
 * `fallback()`; it gives up after {@link FOCUS_BACK_MS}, on any click, or once something else holds the focus.
 */

export const FOCUS_BACK_MS = 10_000;
const WORDS_FIELD = '[data-add-recording] [data-record-words]';

let cancel: () => void = () => undefined;

export function stopFocusBack(): void {
  cancel();
}

export function focusBackWhenReturned(fallback: () => HTMLElement | null, visible: boolean): void {
  cancel();
  const deadline = Date.now() + FOCUS_BACK_MS;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let placed: HTMLElement | null = null;
  const finish = (): void => {
    clearTimeout(retry);
    window.removeEventListener('focus', attempt);
    document.removeEventListener('pointerdown', finish, true);
    document.removeEventListener('keydown', keyDown, true);
    cancel = () => undefined;
  };
  // A key pressed right after the focus came back shows the focus ring on the field it landed on.
  function keyDown(event: KeyboardEvent): void {
    if (placed === null) return finish();
    if (event.repeat) return;
    if (document.hasFocus() && document.activeElement === placed) placed.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
    finish();
  }
  // Where the focus goes now: `undefined` while the page has none yet, `null` when there is nothing left to do.
  const destination = (): HTMLElement | null | undefined => {
    if (!document.hasFocus()) return undefined;
    const holder = document.activeElement;
    if (holder !== null && holder !== document.body) return null;
    return document.querySelector<HTMLElement>(WORDS_FIELD) ?? fallback();
  };
  function attempt(): void {
    clearTimeout(retry);
    const field = Date.now() > deadline ? null : destination();
    if (field === null) return finish();
    if (field !== undefined) {
      field.focus({ preventScroll: true, focusVisible: visible } as FocusOptions);
      if (document.activeElement === field) {
        placed = field;
        window.removeEventListener('focus', attempt);
        return;
      }
    }
    retry = setTimeout(attempt, 100);
  }
  cancel = finish;
  window.addEventListener('focus', attempt);
  document.addEventListener('pointerdown', finish, true);
  document.addEventListener('keydown', keyDown, true);
  attempt();
}

const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock']);

/**
 * For work that may open a dialog of the browser's (a download): call it as the work starts and the returned function
 * once it is over. The focus is brought back as above unless the person clicked or pressed a key meanwhile.
 */
export function focusBackAfter(fallback: () => HTMLElement | null, visible: boolean): () => void {
  const listening = new AbortController();
  let moved = false;
  const stirred = (): void => void (moved = true);
  document.addEventListener('pointerdown', stirred, { capture: true, signal: listening.signal });
  document.addEventListener('keydown', (event) => void (MODIFIERS.has(event.key) || stirred()), { capture: true, signal: listening.signal });
  return () => {
    listening.abort();
    if (!moved) focusBackWhenReturned(fallback, visible);
  };
}
