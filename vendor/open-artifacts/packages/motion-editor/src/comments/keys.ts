import { isApplePlatform, isTextField } from '@openartifactsai/editor-kit';
import { isComposingKey } from '@openartifactsai/ui';
import type { KeyRegistry, Shortcut } from '../keyboard/registry.ts';
import { shortcuts } from '../keyboard/registry.ts';
import { commentHere, commenting, filmComments, placing, setCommentMode, toggleRangeMark, useComments } from './comments.ts';
import { keptFromTools } from './marking.ts';
import * as words from './words.ts';

export const COMMENT_SHORTCUTS: readonly Shortcut[] = [
  {
    id: 'comments.mode',
    keys: [{ key: 'c' }],
    label: words.TOGGLE_COMMENT_MODE,
    when: () => useComments.getState().available && filmComments.canComment() && useComments.getState().draft === null,
    run: () => setCommentMode(!commenting(), true),
  },
  { id: 'comments.leave', keys: [{ key: 'Escape' }], label: words.LEAVE_COMMENT_MODE, when: placing, run: () => setCommentMode(false) },
  { id: 'comments.mark', keys: [{ key: 'r' }, { key: 'Enter', shift: true }], label: words.MARK_STRETCH, when: placing, run: toggleRangeMark },
  { id: 'comments.here', keys: [{ key: 'Enter' }], label: words.COMMENT_HERE, when: placing, run: commentHere },
];

/** ⌥⌘M (Alt+Ctrl+M elsewhere): comment mode on or off, with single-key shortcuts off too. Told by the key's place, since ⌥ changes the letter. */
export function isCommentChord(event: Pick<KeyboardEvent, 'altKey' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'code' | 'key'>): boolean {
  if (!event.altKey || event.shiftKey || event.metaKey === event.ctrlKey) return false;
  return event.code === 'KeyM' || event.key.toLowerCase() === 'm';
}

/**
 * In comment mode the annotation tools take their keys before the page's: V, P, O, A, T pick a tool, Cmd/Ctrl+Z and
 * Shift+Cmd/Ctrl+Z undo and redo marks, arrows, Delete and Enter work on the selected mark, and Esc drops a press or
 * the selection first. Typing (the comment, a text label), menus and dialogs keep their keys.
 */
function toolKey(event: KeyboardEvent): void {
  const tools = filmComments.annotate;
  if (!tools || event.defaultPrevented || !useComments.getState().on || isComposingKey(event)) return;
  const target = event.composedPath()[0] ?? event.target;
  if (isTextField(target) || (target instanceof Element && target.closest('[role="dialog"],[role="menu"],[role="alertdialog"]'))) return;
  const apple = isApplePlatform();
  const meta = apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!meta && !event.altKey && keptFromTools(event.key, target instanceof Element && target.matches('[data-comment-surface]:focus-visible'))) return;
  const taken = event.key === 'Escape' ? tools.escape() : tools.key({ key: event.key, code: event.code, meta, shift: event.shiftKey, alt: event.altKey, repeat: event.repeat });
  if (!taken) return;
  event.preventDefault();
  event.stopPropagation();
}

/** Adds the comment keys; they are added after playback's, so they win while comment mode is on. */
export function registerCommentShortcuts(registry: KeyRegistry = shortcuts): () => void {
  const stops = COMMENT_SHORTCUTS.map((shortcut) => registry.register(shortcut));
  window.addEventListener('keydown', toolKey, true);
  stops.push(() => window.removeEventListener('keydown', toolKey, true));
  const chord = (event: KeyboardEvent): void => {
    if (!isCommentChord(event) || event.defaultPrevented) return;
    const mode = COMMENT_SHORTCUTS[0]!;
    if (mode.when?.() === false) return;
    event.preventDefault();
    if (!event.repeat) setCommentMode(!commenting(), true);
  };
  window.addEventListener('keydown', chord, true);
  return () => {
    for (const stop of stops) stop();
    window.removeEventListener('keydown', chord, true);
  };
}
