/**
 * The browser's Edit menu working on the board, where the page usually
 * has no selected words for it: Copy, Cut and Paste stay enabled when the
 * board takes them, and Select all picks every item.
 */

/** A clipboard command of the Edit menu. */
export type EditMenuCommand = 'copy' | 'cut' | 'paste';

/**
 * Tells the browser the Edit menu may run Copy, Cut and Paste whenever
 * `offers` says the board takes that command now (the browser asks with
 * a `before…` event first). Returns a function that stops.
 */
export function offerEditMenuCommands(target: EventTarget, offers: (command: EditMenuCommand, event: Event) => boolean): () => void {
  const listeners = (['copy', 'cut', 'paste'] as const).map((command) => {
    const listener = (event: Event): void => {
      if (offers(command, event)) event.preventDefault();
    };
    target.addEventListener(`before${command}`, listener);
    return [`before${command}`, listener] as const;
  });
  return () => {
    for (const [type, listener] of listeners) target.removeEventListener(type, listener);
  };
}

/** Input that a person gives directly; text selection it starts is theirs. */
const DIRECT_INPUT = ['pointerdown', 'pointermove', 'keydown'] as const;

/**
 * Turns the Edit menu's Select all into the page's own select-all key. A
 * `selectstart` on the page body that no pointer or key started in the
 * same task comes from the menu: `selectAll` gets the focused element and
 * returns whether the page took the key, in which case the browser does
 * not select the page's words. Returns a function that stops.
 */
export function selectAllFromEditMenu(doc: Document, selectAll: (focused: Element) => boolean): () => void {
  let directInput = false;
  const noteInput = (event: Event): void => {
    const hovering = event.type === 'pointermove' && 'buttons' in event && event.buttons === 0;
    if (directInput || hovering) return;
    directInput = true;
    setTimeout(() => {
      directInput = false;
    });
  };
  const onSelectStart = (event: Event): void => {
    if (directInput || event.defaultPrevented || event.target !== doc.body) return;
    if (selectAll(doc.activeElement ?? doc.body)) event.preventDefault();
  };
  for (const type of DIRECT_INPUT) doc.addEventListener(type, noteInput, { capture: true, passive: true });
  doc.addEventListener('selectstart', onSelectStart);
  return () => {
    for (const type of DIRECT_INPUT) doc.removeEventListener(type, noteInput, { capture: true });
    doc.removeEventListener('selectstart', onSelectStart);
  };
}

/** Presses the platform's select-all key on `focused`; whether a handler took it. */
export function pressSelectAll(focused: Element, apple: boolean): boolean {
  const key = new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', metaKey: apple, ctrlKey: !apple, bubbles: true, cancelable: true });
  return !focused.dispatchEvent(key);
}
