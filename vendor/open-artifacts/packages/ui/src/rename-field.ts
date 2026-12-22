/**
 * A name typed over in place (a page's or a tab's): Enter keeps it and
 * Escape puts the old one back (the field's own keys), and around them:
 *
 * - leaving the field keeps the name, but switching to another window does
 *   not: the field still has the page's focus, and typing goes on on return;
 * - if the focus comes back to the window somewhere else (into an embedded
 *   frame), or the field goes away meanwhile, the name is kept then;
 * - leaving the page keeps the name being typed;
 * - when the name is changed elsewhere while the window is in the
 *   background, the typing is dropped and the new name stays.
 */
import { useEffect, useLayoutEffect, useRef, type FocusEvent, type RefObject } from 'react';
import { blurredWithWindow } from './focusables.ts';

/** What happens to a name being typed: it goes on, is kept, or is dropped for the name before. */
export type RenameOutcome = 'typing' | 'keep' | 'drop';

/** Something that may end a name being typed in place. */
export type RenameEvent =
  | { kind: 'blur'; withWindow: boolean }
  | { kind: 'page-hide' }
  | { kind: 'window-focus'; fieldHasFocus: boolean }
  | { kind: 'renamed-elsewhere'; windowHasFocus: boolean }
  | { kind: 'unmount' };

/**
 * What an event does to a name being typed. `waiting` says the field lost
 * the focus with the window and has not had it back.
 */
export function renameOutcome(event: RenameEvent, waiting: boolean): RenameOutcome {
  switch (event.kind) {
    case 'blur':
      return event.withWindow ? 'typing' : 'keep';
    case 'page-hide':
      return 'keep';
    case 'window-focus':
      return waiting && !event.fieldHasFocus ? 'keep' : 'typing';
    case 'renamed-elsewhere':
      return event.windowHasFocus ? 'typing' : 'drop';
    case 'unmount':
      return waiting ? 'keep' : 'typing';
  }
}

/** Handlers {@link useRenameField} gives the name field. */
export interface RenameFieldHandlers {
  onFocus(): void;
  onBlur(event: FocusEvent<HTMLInputElement>): void;
}

/**
 * Ends a name being typed in `field` as the module note says: `end(true)`
 * keeps what is typed, `end(false)` drops it. `name` is the name as the
 * document has it now. `end` may be called more than once; the field's own
 * Enter and Escape call it too, so it should act only the first time.
 */
export function useRenameField(field: RefObject<HTMLInputElement | null>, name: string, end: (keep: boolean) => void): RenameFieldHandlers {
  const ending = useRef(end);
  ending.current = end;
  const waiting = useRef(false);
  const startName = useRef(name);
  const apply = (event: RenameEvent): void => {
    const outcome = renameOutcome(event, waiting.current);
    if (outcome !== 'typing') ending.current(outcome === 'keep');
  };
  const applied = useRef(apply);
  applied.current = apply;

  useEffect(() => {
    const view = field.current?.ownerDocument.defaultView;
    if (!view) return undefined;
    const onHide = (): void => applied.current({ kind: 'page-hide' });
    const onFocus = (): void => applied.current({ kind: 'window-focus', fieldHasFocus: view.document.activeElement === field.current });
    view.addEventListener('pagehide', onHide, true);
    view.addEventListener('focus', onFocus);
    return () => {
      view.removeEventListener('pagehide', onHide, true);
      view.removeEventListener('focus', onFocus);
    };
  }, [field]);

  useEffect(() => {
    if (name === startName.current) return;
    const doc = field.current?.ownerDocument;
    if (doc) applied.current({ kind: 'renamed-elsewhere', windowHasFocus: doc.hasFocus() });
  }, [field, name]);

  useLayoutEffect(() => () => applied.current({ kind: 'unmount' }), []);

  return {
    onFocus: () => {
      waiting.current = false;
    },
    onBlur: (event) => {
      const withWindow = blurredWithWindow(event.currentTarget);
      waiting.current = withWindow;
      apply({ kind: 'blur', withWindow });
    },
  };
}
