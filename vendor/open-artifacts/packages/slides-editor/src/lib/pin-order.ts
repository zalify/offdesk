/**
 * The stacking order of elements pinned out of a flow. The ones dragged go on
 * top; the siblings pinned with them (so nothing else moves) take the place
 * their container had in the slide's stacking order.
 */

import { nodeAt, type NodePath, type Slide } from '@openartifactsai/slides-core';

/**
 * The index among the slide's top-level children, once `paths` are taken out,
 * where the first `pushed` of them go back in; null when they go on top with
 * the rest (an overlay container stacks what it holds, so all of it stays above).
 */
export function pushedPlace(slide: Slide, paths: readonly NodePath[], pushed: number): number | null {
  const first = paths[0];
  if (pushed <= 0 || !first) return null;
  const container = first.slice(0, -1);
  if (container.length === 0) {
    // The slide's own flow: where the first of them was, among the children that stay.
    return first[0]! - paths.filter((p) => p.length === 1 && p[0]! < first[0]!).length;
  }
  const holder = nodeAt(slide, container);
  if (!holder || holder.style.position === 'relative') return null;
  // Right above the top-level element that holds the container.
  return container[0]! + 1;
}
