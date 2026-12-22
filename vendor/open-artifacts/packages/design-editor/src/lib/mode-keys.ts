/** The parts of a key press {@link endsMode} reads. */
export interface ModeKey {
  key: string;
  code?: string;
  isComposing?: boolean;
  keyCode?: number;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}

/**
 * Whether a key press ends cropping or path drawing: Enter or Escape,
 * except when typed in a text field (the panel's own fields take them) or
 * while an input method is composing.
 */
export function endsMode(event: ModeKey, inTextField: boolean): boolean {
  if (event.key !== 'Enter' && event.key !== 'Escape') return false;
  if (event.isComposing || event.keyCode === 229) return false;
  return !inTextField;
}

/**
 * Whether a key press is Undo (⌘Z, or Ctrl+Z) outside a text field: while
 * cropping it ends cropping before it takes anything back.
 */
export function isUndoKey(event: ModeKey, inTextField: boolean): boolean {
  if (inTextField || event.isComposing || event.keyCode === 229) return false;
  if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return false;
  const letter = event.code?.startsWith('Key') ? event.code.slice(3).toLowerCase() : event.key.toLowerCase();
  return letter === 'z';
}
