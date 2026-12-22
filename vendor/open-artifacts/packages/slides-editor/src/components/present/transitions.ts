/**
 * Slide transitions while presenting, with the Web Animations API.
 *
 * Supports the 3 classic transitions (`fade`, `push`, `magic`) plus all 12
 * styled transitions (`cover`, `uncover`, `wipe`, `cube`, `split`, `box`,
 * `diamond`, `circle`, `clock`, `blinds`, `zoom`, `black`) with optional
 * direction (`from`), `inward`, and custom duration (`ms`).
 */

import {
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  STYLED_TRANSITIONS,
  TRANSITIONS,
  type Slide,
  type StyledTransition,
  type Transition,
  type TransitionDetails,
} from '@openartifactsai/slides-core';
import { slideEffect } from '../../services/slide-effect.ts';
import { TRANSITION_MS } from '../../services/present.ts';

const EASE = 'cubic-bezier(0.33, 0.01, 0.2, 1)';

/** True when the person asked the system for less motion. */
export function prefersReducedMotion(): boolean {
  return typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export type TransitionSpec =
  | { kind: Transition; details?: TransitionDetails }
  | { kind: StyledTransition; details: TransitionDetails };

/** The transition to play between two slides of the show (none: a cut). */
export function transitionBetween(from: Slide, to: Slide, direction: 1 | -1): TransitionSpec | null {
  const source = direction > 0 ? from : to;
  if (source.transitionStyle?.as && (STYLED_TRANSITIONS as readonly string[]).includes(source.transitionStyle.as)) {
    return { kind: source.transitionStyle.as, details: source.transitionStyle };
  }
  const kind = source.transition;
  return kind && (TRANSITIONS as readonly string[]).includes(kind) ? { kind, ...(source.transitionStyle ? { details: source.transitionStyle } : {}) } : null;
}

/** One layer of the show: the slide's root element (at canvas dimensions, CSS-scaled). */
export interface TransitionLayer {
  slide: Slide;
  root: HTMLElement;
}

function framesById(layer: TransitionLayer): Map<string, HTMLElement> {
  const out = new Map<string, HTMLElement>();
  layer.slide.children.forEach((child, i) => {
    if (!child.id) return;
    const el = layer.root.querySelector<HTMLElement>(`[data-open-artifacts-path="${i}"]`);
    if (el) out.set(child.id, el);
  });
  return out;
}

const center = (r: DOMRect): { x: number; y: number } => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

/**
 * Runs a transition from `from` to `to` (both mounted, `to` above).
 * Resolves when it is over; the returned `finish` jumps to the end.
 */
export function runTransition(
  spec: TransitionSpec,
  from: TransitionLayer,
  to: TransitionLayer,
  direction: 1 | -1,
  scale: number,
): { done: Promise<void>; finish: () => void } {
  const animations: Animation[] = [];
  const ms = spec.details?.ms ?? (spec.kind in TRANSITION_MS ? TRANSITION_MS[spec.kind as Transition] : 520);

  if (spec.kind === 'magic') {
    const olds = framesById(from);
    for (const [id, el] of framesById(to)) {
      const old = olds.get(id);
      if (!old) continue;
      const a = old.getBoundingClientRect();
      const b = el.getBoundingClientRect();
      if (!a.width || !a.height || !b.width || !b.height) continue;
      const ca = center(a);
      const cb = center(b);
      const dx = (ca.x - cb.x) / scale;
      const dy = (ca.y - cb.y) / scale;
      const sx = a.width / b.width;
      const sy = a.height / b.height;
      animations.push(
        el.animate(
          [
            { translate: `${dx}px ${dy}px`, scale: `${sx} ${sy}` },
            { translate: '0px 0px', scale: '1 1' },
          ],
          { duration: ms, easing: EASE },
        ),
        old.animate(
          [
            { translate: '0px 0px', scale: '1 1' },
            { translate: `${-dx}px ${-dy}px`, scale: `${1 / sx} ${1 / sy}` },
          ],
          { duration: ms, easing: EASE, fill: 'forwards' },
        ),
      );
    }
    animations.push(to.root.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing: 'ease' }));
  } else {
    animations.push(...slideEffect(spec.kind, spec.details, from.root, to.root, direction, SLIDE_WIDTH, SLIDE_HEIGHT, ms));
  }

  const finish = (): void => {
    for (const animation of animations) {
      try {
        animation.finish();
      } catch {
        // An animation with fill:forwards and no end time cannot finish; it is cancelled below.
      }
    }
  };
  const done = Promise.all(animations.map((a) => a.finished.catch(() => undefined))).then(() => {
    for (const animation of animations) animation.cancel();
  });
  return { done, finish };
}
