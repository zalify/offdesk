/**
 * The read-only view another page frames a deck in (at `#view-inline`):
 * which slides it pages through and where it stays when the deck changes.
 */

import { uiFormat } from '../i18n/locale.ts';
import { INLINE_VIEW_FRAGMENT } from '@openartifactsai/protocol';

/** The page is framed by another and was opened at the inline fragment. */
export function isInlineView(win: { parent: unknown; location: { hash: string } }): boolean {
  return win.parent !== win && win.location.hash === INLINE_VIEW_FRAGMENT;
}

export type DeckSurface = 'editor' | 'inline' | 'thumbnail';

/** A plain iframe is a reader. A regular editor is also framed, but has a
 * connection to its Shell. A card can remove rights, never grant them. */
export function deckSurface(framed: boolean, hosted: boolean, hash: string, card: string | null, capture: boolean): DeckSurface {
  if (capture || hash === '#view-thumbnail') return 'thumbnail';
  if (!framed) return 'editor';
  if (card === 'read' || hash === INLINE_VIEW_FRAGMENT || hash === '#view-pieces' || hash === '#watch') return 'inline';
  return hosted ? 'editor' : 'inline';
}

export function editorInCard(): boolean {
  if (typeof window === 'undefined' || window.parent === window) return false;
  return window.parent !== window.top || new URLSearchParams(location.search).get('open_artifacts_card') === 'edit';
}

/** A card's hover/focus treatment is local to its window. */
export function watchCardFocus(): void {
  if (!editorInCard()) return;
  const root = document.documentElement;
  const refresh = () => {
    root.dataset.slideCard = document.hasFocus() || root.matches(':hover') ? 'active' : 'away';
  };
  refresh();
  for (const name of ['focus', 'blur']) window.addEventListener(name, refresh);
  for (const name of ['pointerenter', 'pointerleave']) root.addEventListener(name, refresh);
}


/** The slides to page through: the ones that are not skipped, or all of them when every slide is. */
export function inlineSlides(order: readonly string[], skipped: (id: string) => boolean): string[] {
  const shown = order.filter((id) => !skipped(id));
  return shown.length > 0 ? shown : [...order];
}

/**
 * The slide to show after the list changed: the same one while it is still
 * there, otherwise the one that took its place (the last when the list got shorter).
 */
export function slideAfterChange(slides: readonly string[], current: string | null, index: number): string | null {
  if (current && slides.includes(current)) return current;
  if (slides.length === 0) return null;
  return slides[Math.min(Math.max(index, 0), slides.length - 1)]!;
}

/** What the pager says, and what screen readers hear when the slide changes. */
export function pagerText(index: number, count: number, title: string | undefined): { counter: string; announcement: string } {
  const counter = `${index + 1} / ${count}`;
  const place = uiFormat`Slide ${index + 1} of ${count}`;
  return { counter, announcement: title ? `${place}: ${title}` : place };
}

/** The key event fields {@link pagerStep} reads. */
export interface PagerKeyLike {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

/** The element fields {@link takesTyping} reads. */
export interface TypingTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
}

/** Keys pressed here go into text: an input, a text area, a list box or editable content. */
export function takesTyping(target: TypingTargetLike | null | undefined): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName?.toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/** The slides a key pages by anywhere in the view: −1 for ←, 1 for →, 0 for anything else or with a modifier held. */
export function pagerStep(event: PagerKeyLike, typing: boolean): -1 | 0 | 1 {
  if (typing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return 0;
  if (event.key === 'ArrowLeft') return -1;
  if (event.key === 'ArrowRight') return 1;
  return 0;
}
