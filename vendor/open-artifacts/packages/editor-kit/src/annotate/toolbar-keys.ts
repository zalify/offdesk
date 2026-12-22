/**
 * Which keys the annotation toolbar acts on. A key an input method is composing with (a candidate picked with Enter,
 * a letter typed into it, Escape that drops it) is the input method's: it picks no tool, leaves neither the toolbar
 * nor comment mode, deletes no mark and moves no focus.
 */

// The keys module alone, not the package's views: node's test runner (no JSX) loads this file.
import { isComposingKey } from '@openartifactsai/ui/keys';

/** A keydown as the toolbar reads it: the browser's own event (React's has no `isComposing`). */
export interface ToolbarKey {
  key: string;
  code: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  repeat: boolean;
  defaultPrevented?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  target?: unknown;
}

/**
 * What a key pressed with focus on the toolbar does:
 *
 * - `composing`: nothing, the input method has it.
 * - `letter`: a tool's letter, undo or redo (`mod`: the platform's Command or Control is held, and only it).
 * - `leave`: F6, back to where the keyboard came from.
 * - `controls`: the toolbar's own keys (arrows, Home, End), then the keys that act on the selected mark.
 */
export type ToolbarKeyRoute = 'composing' | 'letter' | 'leave' | 'controls';

export function routeToolbarKey(event: ToolbarKey, mod: boolean): ToolbarKeyRoute {
  if (isComposingKey(event)) return 'composing';
  const letter = /^[a-z]$/i.test(event.key) || /^Key[A-Z]$/.test(event.code);
  if (letter && !event.altKey && (mod || !(event.metaKey || event.ctrlKey))) return 'letter';
  if (event.key === 'F6' && !event.altKey && !event.ctrlKey && !event.metaKey) return 'leave';
  return 'controls';
}

/** Whether F6 pressed anywhere on the page (the editor left it alone) puts the keyboard on the toolbar. */
export function f6EntersToolbar(event: ToolbarKey): boolean {
  return event.key === 'F6' && !event.defaultPrevented && !event.altKey && !event.ctrlKey && !event.metaKey && !isComposingKey(event);
}
