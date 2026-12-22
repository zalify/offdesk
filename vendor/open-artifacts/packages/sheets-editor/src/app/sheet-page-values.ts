import { isComposingKey } from '@openartifactsai/ui/keys';
import { copyKeyEventForHandOver } from '../ui/keyboard-handoff.ts';
export function redispatchKeyToFocused(event: KeyboardEvent, doc: Document) {
  let focused = doc.activeElement;
  if (isComposingKey(event) || event.key === 'Dead' || focused === null) return;
  if (!focused.dispatchEvent(copyKeyEventForHandOver(event)) || (event.key === 'Tab' && doc.activeElement !== focused)) event.preventDefault();
}
