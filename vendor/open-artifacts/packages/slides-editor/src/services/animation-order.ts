/**
 * Ordered animation timeline for a slide: reads `data-timing` and
 * `data-build-in` / `data-build-out` entries, groups them into click steps,
 * and provides pure slide transforms for adding, editing, reordering, and
 * removing animations.
 */

import {
  updateNodeAt,
  walkNodes,
  type NodePath,
  type NodeTiming,
  type Slide,
  type SlideNode,
  type TimingEffect,
} from '@openartifactsai/slides-core';

export interface AnimationItem {
  path: NodePath;
  node: SlideNode;
  step: number;
  effect: TimingEffect;
  exit: boolean;
  auto: boolean;
  withPrev: boolean;
  duration: number;
  delay: number;
  timing: NodeTiming;
}

/** Collects every animated object on `slide` in playback order. */
export function slideAnimations(slide: Slide): AnimationItem[] {
  const items: AnimationItem[] = [];
  walkNodes(slide, (node, path) => {
    if (node.timing && node.timing !== 'none') {
      const t = node.timing;
      items.push({
        path,
        node,
        step: t.step ?? 1,
        effect: t.effect ?? 'fade',
        exit: Boolean(t.exit),
        auto: Boolean(t.auto),
        withPrev: Boolean(t.with),
        duration: t.duration ?? 500,
        delay: t.delay ?? 0,
        timing: t,
      });
      return;
    }
    if (node.buildIn) {
      const effect: TimingEffect =
        node.buildIn.effect === 'rise' || node.buildIn.effect === 'scale' ? node.buildIn.effect : 'fade';
      const step = node.buildIn.order ?? 1;
      const timing: NodeTiming = {
        effect,
        step,
      };
      items.push({
        path,
        node,
        step,
        effect,
        exit: false,
        auto: Boolean(node.buildIn.auto),
        withPrev: false,
        duration: 500,
        delay: 0,
        timing,
      });
    }
  });
  items.sort((a, b) => a.step - b.step);
  return items;
}

/** Next click step number for a new animation on `slide`. */
export function nextAnimationStep(slide: Slide): number {
  const list = slideAnimations(slide);
  if (list.length === 0) return 1;
  return Math.max(...list.map((i) => i.step)) + 1;
}

/** Sets or replaces `data-timing` on the node at `path` (clearing legacy build attrs). */
export function setNodeTiming(slide: Slide, path: NodePath, timing: NodeTiming | null): Slide {
  return updateNodeAt(slide, path, (node) => {
    const copy = { ...node };
    delete copy.buildIn;
    delete copy.buildOut;
    if (timing) copy.timing = timing;
    else delete copy.timing;
    return copy;
  });
}

/** Reorders two animations by swapping their `step` numbers. */
export function moveAnimationItem(slide: Slide, index: number, delta: -1 | 1): Slide {
  const list = slideAnimations(slide);
  const target = index + delta;
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) return slide;
  const a = list[index]!;
  const b = list[target]!;
  const stepA = a.step;
  const stepB = b.step === stepA ? Math.max(1, stepA + delta) : b.step;
  let next = setNodeTiming(slide, a.path, { ...a.timing, step: stepB });
  next = setNodeTiming(next, b.path, { ...b.timing, step: stepA });
  return next;
}
