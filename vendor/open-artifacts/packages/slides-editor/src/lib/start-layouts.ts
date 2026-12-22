/**
 * The start screen's first slides and the "Change layout" strip that follows
 * one. The strip swaps the first slide for another layout while the deck has
 * only that slide, carrying over the text typed into its first text box.
 */

import { makeLayout, nodeText, replaceNodeAt, walkNodes, type LayoutId, type NodePath, type Slide, type TextNode } from '@openartifactsai/slides-core';

/** The first slides the start screen offers, in order. */
export const START_LAYOUTS: readonly LayoutId[] = ['title', 'bullets', 'image-caption', 'blank'];

/** The layouts the strip offers, in order. */
export const CHANGE_LAYOUTS: readonly LayoutId[] = ['title', 'title-body', 'bullets', 'two-col', 'image-caption', 'blank'];

/** The slide a start card made, while the strip may still change it. */
export interface StartedSlide {
  slideId: string;
  layout: LayoutId;
}

function starterText(slide: Slide): { node: TextNode; path: NodePath } | null {
  let found: { node: TextNode; path: NodePath } | null = null;
  walkNodes(slide, (node, path) => {
    if (found) return false;
    if (node.kind === 'text') {
      found = { node, path };
      return false;
    }
  });
  return found;
}

/** The first text box's words, when the person changed them from the layout's. */
export function typedStarterText(slide: Slide, layout: LayoutId): TextNode | null {
  const here = starterText(slide);
  if (!here) return null;
  const fresh = starterText(makeLayout(layout, slide.id));
  return fresh && nodeText(here.node) === nodeText(fresh.node) ? null : here.node;
}

/** Whether the person typed into the first text box (Blank is then no longer offered). */
export function hasTypedStarterText(slide: Slide, layout: LayoutId): boolean {
  const text = typedStarterText(slide, layout);
  return text !== null && nodeText(text).trim() !== '';
}

/** The strip's layouts for the started slide. */
export function changeLayoutChoices(slide: Slide, started: StartedSlide): LayoutId[] {
  const typed = hasTypedStarterText(slide, started.layout);
  return CHANGE_LAYOUTS.filter((layout) => !typed || layout !== 'blank');
}

/** The slide in another layout, with the typed words carried into its first text box. */
export function slideInLayout(slide: Slide, from: LayoutId, to: LayoutId): Slide {
  const next = { ...makeLayout(to, slide.id), hidden: slide.hidden, notes: slide.notes };
  const typed = typedStarterText(slide, from);
  const place = typed ? starterText(next) : null;
  if (!typed || !place) return next;
  return replaceNodeAt(next, place.path, { ...place.node, runs: typed.runs });
}
