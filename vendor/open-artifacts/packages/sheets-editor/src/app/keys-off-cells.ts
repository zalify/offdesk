import { create } from 'zustand';

/** What the guard asks of the page around it. */
export interface KeysOffCellsPage {
  isOfCells(target: EventTarget | null): boolean;
  /** The chat box is awaited (or no longer), and whether the keyboard left the page meanwhile. */
  boxIsAwaited(isBoxAwaited: boolean, hasKeyboardLeft: boolean): void;
  hasKeyboard(): boolean;
}

/** An element found by `closest` that may be a label pointing at its field. */
type LabelOrTextInput = Element & Partial<Pick<HTMLLabelElement, 'control'>>;
export function closestTextField(element: Element): Element | null {
  let field = element.closest(
    'input:not([type=button],[type=checkbox],[type=radio],[type=range],[type=submit],[type=reset],[type=color],[type=file],[type=image],[type=hidden],[readonly]), textarea:not([readonly]), [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]',
  );
  if (field !== null) return field;
  let labelOrInput = element.closest<LabelOrTextInput>('[data-ui="TextInput"], label');
  let control = labelOrInput?.control ?? null;
  return control?.matches(
    'input:not([type=button],[type=checkbox],[type=radio],[type=range],[type=submit],[type=reset],[type=color],[type=file],[type=image],[type=hidden],[readonly]), textarea:not([readonly]), [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]',
  ) === true
    ? control
    : (labelOrInput?.querySelector(
        'input:not([type=button],[type=checkbox],[type=radio],[type=range],[type=submit],[type=reset],[type=color],[type=file],[type=image],[type=hidden],[readonly]), textarea:not([readonly]), [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]',
      ) ?? null);
}
export function keepSheetFieldTapsInside(doc: Document) {
  doc.addEventListener(
    'pointerdown',
    (event) => {
      let { target } = event;
      if (!(target instanceof Element) || !isSheetPresentationField(target)) return;
      let stopOwnPointerdown = (sameEvent: Event) => {
        if (sameEvent === event) sameEvent.stopPropagation();
      };
      target.addEventListener('pointerdown', stopOwnPointerdown, {
        once: true,
      });
    },
    {
      capture: true,
    },
  );
}

export function setKeysOffCellsState(isBoxAwaited: boolean, hasKeyboardLeft: boolean): void {
  useKeysOffCellsStore.setState({ isBoxAwaited, hasKeyboardLeft }, true);
}
export const isSheetPresentationField = (element: Element) =>
  element.closest('[data-presentation="sheet"]') !== null && closestTextField(element) !== null;
export interface KeysOffCellsState {
  /** The chat box is awaited, so the next keys are meant for it rather than the cells. */
  isBoxAwaited: boolean;
  hasKeyboardLeft: boolean;
}
export const KEYS_OFF_CELLS_IDLE: KeysOffCellsState = {
  isBoxAwaited: false,
  hasKeyboardLeft: false,
};
export const useKeysOffCellsStore = create<KeysOffCellsState>()(() => KEYS_OFF_CELLS_IDLE);
export const doCellsTakeNoText = (): boolean => useKeysOffCellsStore.getState().isBoxAwaited;
export const subscribeKeysOffCells = (listener: () => void): (() => void) => useKeysOffCellsStore.subscribe(() => listener());

/** Awaits the chat box, and once it is no longer awaited runs `onBack` unless the keyboard left the page. */
export const awaitBoxThenKeys =
  (awaitBox: () => () => boolean) =>
  (onBack: () => void): (() => void) => {
    let release = awaitBox();
    let stopWaiting = subscribeKeysOffCells(() => {
      let { isBoxAwaited, hasKeyboardLeft } = useKeysOffCellsStore.getState();
      if (isBoxAwaited) return;
      stopWaiting();
      if (!hasKeyboardLeft) onBack();
    });
    return () => {
      stopWaiting();
      release();
    };
  };
export const useKeysOffCells = (): KeysOffCellsState => useKeysOffCellsStore();

/** Awaits the chat box for a while; the release it returns says whether the box was still awaited. */
export type KeysOffCellsGuard = (isForAMoveNow?: boolean, letsMovesThroughNow?: boolean) => (isDone?: boolean) => boolean;
