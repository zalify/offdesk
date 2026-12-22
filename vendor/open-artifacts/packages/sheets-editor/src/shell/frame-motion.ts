/** Whether motion is to be reduced comes from the browser's own setting: the root is marked with it and follows its changes. */
import { REDUCED_MOTION_QUERY } from '../kit/platform.ts';

export function followFrameMotion(win: Window, root: HTMLElement): () => void {
  if (typeof win.matchMedia !== 'function') return () => {};
  const motionQuery = win.matchMedia(REDUCED_MOTION_QUERY);
  const markRoot = (): void => {
    if (motionQuery.matches) root.dataset.reduceMotion = 'true';
    else delete root.dataset.reduceMotion;
  };
  markRoot();
  motionQuery.addEventListener('change', markRoot);
  return () => motionQuery.removeEventListener('change', markRoot);
}

/** Whether the element takes typed text: a text area, an editable element, or an input of a text kind. */
export function isTextInputElement(element: Element): boolean {
  return (
    element.tagName === 'TEXTAREA' ||
    (element instanceof HTMLElement && element.isContentEditable) ||
    (element instanceof HTMLInputElement && !NON_TEXT_INPUT_TYPES.test(element.type))
  );
}

export const NON_TEXT_INPUT_TYPES = /^(range|checkbox|radio|button|submit|reset|color|file|image)$/;
