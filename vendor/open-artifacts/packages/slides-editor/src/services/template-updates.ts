/**
 * "Update on other slides": propagates edits of a repeated template element
 * (such as a footer, header, badge, or logo sitting at the same coordinates
 * or sharing an id across slides) to every matching slide in one undoable step.
 */

import {
  LIMITS,
  nodeAt,
  pinnedRectOf,
  unlockedCopy,
  updateNodeAt,
  walkNodes,
  type NodePath,
  type Rect,
  type Slide,
  type SlideNode,
} from '@openartifactsai/slides-core';
import { announce } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import { uiFormat, uiText } from '../i18n/locale.ts';
import { deckOrder, useDeck } from '../state/deck.ts';
import { useView } from '../state/view.ts';

function rectsClose(a: Rect | null, b: Rect | null): boolean {
  if (!a || !b) return false;
  return (
    Math.abs(a.x - b.x) <= 12 &&
    Math.abs(a.y - b.y) <= 12 &&
    Math.abs(a.w - b.w) <= 24 &&
    Math.abs(a.h - b.h) <= 24
  );
}

/** Finds a matching element on `slide` by id or kind + pinned box proximity. */
export function findMatchingOnSlide(slide: Slide, source: SlideNode): NodePath | null {
  const sourceRect = pinnedRectOf(source);
  let byId: NodePath | null = null;
  let byRect: NodePath | null = null;
  walkNodes(slide, (node, path) => {
    if (byId) return;
    if (source.id && node.id === source.id && node.kind === source.kind) {
      byId = path;
      return;
    }
    if (!byRect && node.kind === source.kind && sourceRect && rectsClose(sourceRect, pinnedRectOf(node))) {
      byRect = path;
    }
  });
  return byId ?? byRect;
}

/** Counts how many other slides in the deck have a matching element for `source`. */
export function countOtherSlideMatches(currentSlideId: string, source: SlideNode): number {
  const deck = useDeck.getState();
  let count = 0;
  for (const id of deckOrder(deck)) {
    if (id === currentSlideId) continue;
    const entry = deck.slides[id];
    if (!entry) continue;
    if (findMatchingOnSlide(entry.slide, source)) count++;
  }
  return count;
}

/** Updates matching elements across all other slides in one undo step. */
export function updateOnOtherSlides(sourcePath: NodePath): boolean {
  const deck = useDeck.getState();
  const currentId = useView.getState().current;
  if (!currentId || deck.readOnly) return false;
  const currentEntry = deck.slides[currentId];
  if (!currentEntry || currentEntry.held || currentEntry.conflict) return false;
  const sourceNode = nodeAt(currentEntry.slide, sourcePath);
  if (!sourceNode) return false;

  const order = deckOrder(deck);
  const updates: Record<string, Slide> = {};

  for (let i = 0; i < order.length; i++) {
    const id = order[i]!;
    if (id === currentId) continue;
    const entry = deck.slides[id];
    if (!entry) continue;
    const matchPath = findMatchingOnSlide(entry.slide, sourceNode);
    if (!matchPath) continue;
    if (entry.held || entry.conflict) {
      toast.add({
        title: uiFormat`Slide ${i + 1} can\u2019t be edited right now, so nothing changed. Open it to see why.`,
      });
      return false;
    }
    const replacement = unlockedCopy(sourceNode);
    const updated = updateNodeAt(entry.slide, matchPath, (existing) => ({
      ...replacement,
      ...(existing.id ? { id: existing.id } : {}),
    }));
    let elementCount = 0;
    walkNodes(updated, () => {
      elementCount++;
    });
    if (elementCount > LIMITS.elements) {
      toast.add({
        title: uiFormat`Slide ${i + 1} is full, so nothing changed. Remove an element from it, then try again.`,
      });
      return false;
    }
    updates[id] = updated;
  }

  const changedCount = Object.keys(updates).length;
  if (changedCount === 0) return false;

  deck.apply(uiText('Update on other slides'), { slides: updates }, { focus: currentId });
  const msg =
    changedCount === 1
      ? uiText('Updated 1 slide.')
      : uiFormat`Updated ${changedCount} slides.`;
  toast.add({ title: msg });
  announce(msg);
  return true;
}
