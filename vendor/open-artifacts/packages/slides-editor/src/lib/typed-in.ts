/** The parts of a focused element that say whether it takes typing. */
export interface FieldLike {
  tagName?: string;
  type?: string;
  isContentEditable?: boolean;
}

/** Input types that hold no text: undo there has nothing of its own to take back. */
const UNTYPED_INPUTS = new Set(['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file', 'image']);

/** True for a field a person types text into: a text area, editable text, or a text-like input. */
export function takesTyping(target: FieldLike | null | undefined): boolean {
  if (!target) return false;
  if (target.isContentEditable || target.tagName === 'TEXTAREA') return true;
  return target.tagName === 'INPUT' && !UNTYPED_INPUTS.has((target.type ?? 'text').toLowerCase());
}

/**
 * True when undo and redo pressed in this element belong to it rather than to
 * the deck: fields that take typing, and pop-up selects.
 */
export function keepsOwnUndo(target: FieldLike | null | undefined): boolean {
  return takesTyping(target) || target?.tagName === 'SELECT';
}
