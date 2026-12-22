import { uiText } from '../i18n/locale.ts';

/**
 * The comment-mode keyboard targets: one for the slide and one for each
 * element on it. Enter comments on keydown; Space, like a button, on keyup,
 * and only when it went down on the same target (a Space held to drag the
 * stage swallows its release, so dragging comments on nothing).
 */

/** Marks a keyboard target of comment mode. */
export const COMMENT_TARGET = 'data-open-artifacts-comment-target';

/** How far in from an element's top-right corner a keyboard comment is placed, at most. */
const POINT_INSET = 16;

/** Where a comment made from the keyboard sits on a box: its top-right corner, a little inside. */
export function targetPoint(box: { x: number; y: number; w: number; h: number }): { x: number; y: number } {
  const inset = Math.max(0, Math.min(POINT_INSET, box.w / 4, box.h / 4));
  return { x: box.x + box.w - inset, y: box.y + inset };
}

/** The fields of a key event on a target that decide what it does. */
export interface TargetKey {
  key: string;
  code?: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  repeat: boolean;
  defaultPrevented: boolean;
  /** An input method is composing (`isComposing`, or the 229 key code). */
  composing: boolean;
  /** The event is the target's own, not one bubbling from inside it. */
  own: boolean;
}

const isSpace = (k: TargetKey): boolean => (k.code ? k.code === 'Space' : k.key === ' ');
const plain = (k: TargetKey): boolean => k.own && !k.altKey && !k.ctrlKey && !k.metaKey && !k.shiftKey && !k.composing && !k.defaultPrevented;

/** A keydown: 'comment' now (Enter), 'space' (Space went down here: comment when it comes up), 'repeat' (a held Space), or null. */
export function targetKeyDown(k: TargetKey): 'comment' | 'space' | 'repeat' | null {
  if (!plain(k)) return null;
  if (k.key === 'Enter') return k.repeat ? 'repeat' : 'comment';
  if (isSpace(k)) return k.repeat ? 'repeat' : 'space';
  return null;
}

/** A keyup: true when it is the Space that went down on this target, released without anything else taking it. */
export function targetKeyUp(k: TargetKey, spaceDownHere: boolean): boolean {
  return spaceDownHere && isSpace(k) && plain(k);
}

/** What a screen reader hears after a target's name: how to comment and where Tab goes. */
export function targetInstructions(kind: 'slide' | 'element', hasElements: boolean): string {
  if (kind === 'element') return uiText('Enter or Space comments on this; Escape leaves comment mode');
  return hasElements
    ? uiText('Enter or Space comments on this slide; Tab moves to the things on it; Escape leaves comment mode')
    : uiText('Enter or Space comments on this slide; Escape leaves comment mode');
}
