/**
 * Moves to another view of the film (another version, another ratio) through a view transition: on a touch screen the
 * page cross-fades; elsewhere the picture moves from its old box to its new one. Nothing moves with reduced motion,
 * without view transitions, on a hidden page, or while a panel, a message or the storyboard covers the picture. The old
 * view is held until the stage has drawn the new one (at most {@link SWAP_MAX_MS}); a key or a press lets it go at once.
 */

import { flushSync } from 'react-dom';
import { useFilm } from '../stores/film.ts';

export type SwapKind = 'page' | 'picture';

export const SWAP_MAX_MS = 4000;
/** How long a hold waits on a stage still loading before letting go. */
const SWAP_HOLD_MS = 1500;
const BOX = ['x', 'y', 'w', 'h'] as const;

let swapping = false;

export const canSwapViews = (): boolean => typeof document.startViewTransition === 'function' && !document.hidden;

const reducedMotion = (): boolean => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

const overlaps = (a: DOMRect, b: DOMRect): boolean => b.width > 0 && b.left < a.right && a.left < b.right && b.top < a.bottom && a.top < b.bottom;

/** Something sits over the picture, so moving it would look wrong. */
function pictureCovered(): boolean {
  if (document.querySelector('[data-storyboard]') !== null) return true;
  const stage = document.querySelector('[data-video-stage]')?.getBoundingClientRect();
  if (stage === undefined) return false;
  return [...document.querySelectorAll('[role="complementary"], aside, [data-toast]')].some((element) => overlaps(stage, element.getBoundingClientRect()));
}

/** How a switch of view would move now, or `null` for not at all. */
export function swapKind(): SwapKind | null {
  if (!canSwapViews() || reducedMotion()) return null;
  if (globalThis.matchMedia?.('(pointer: coarse)').matches === true) return 'page';
  return pictureCovered() ? null : 'picture';
}

function markBox(end: 'from' | 'to'): void {
  const box = document.querySelector('[data-video-stage]')?.getBoundingClientRect();
  if (box === undefined) return;
  const px = (value: number): number => Math.round(value * devicePixelRatio) / devicePixelRatio;
  const values = [px(box.left), px(box.top), px(box.right) - px(box.left), px(box.bottom) - px(box.top)];
  BOX.forEach((key, index) => document.documentElement.style.setProperty(`--swap-${end}-${key}`, String(values[index])));
}

/** Runs `change` (which switches the view) inside a transition of `kind`; with `null`, just runs it. */
export function swapView(kind: SwapKind | null, change: () => void): void {
  if (kind === null || swapping || !canSwapViews()) {
    change();
    return;
  }
  const root = document.documentElement;
  swapping = true;
  root.dataset.viewSwap = kind;
  root.dataset.viewSwapAt = 'take';
  if (kind === 'picture') markBox('from');
  let frame = 0;
  const go = (): void => {
    if (root.dataset.viewSwapAt !== 'hold') return;
    if (kind === 'picture') markBox('to');
    root.dataset.viewSwapAt = 'go';
  };
  const letGo = (event: Event): void => {
    if (!(event instanceof KeyboardEvent && event.repeat)) go();
  };
  const transition = document.startViewTransition(() => {
    flushSync(change);
    root.dataset.viewSwapAt = 'hold';
  });
  const timer = setTimeout(go, SWAP_MAX_MS);
  window.addEventListener('keydown', letGo, true);
  window.addEventListener('pointerdown', letGo, true);
  transition.ready.then(
    () => {
      const until = performance.now() + SWAP_HOLD_MS;
      const wait = (frames: number): void => {
        frame = requestAnimationFrame(() => {
          if (useFilm.getState().stage === 'loading' && performance.now() < until) wait(2);
          else if (frames > 1) wait(frames - 1);
          else go();
        });
      };
      wait(2);
    },
    () => undefined,
  );
  transition.updateCallbackDone.catch(() => undefined);
  void transition.finished
    .catch(() => undefined)
    .then(() => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', letGo, true);
      window.removeEventListener('pointerdown', letGo, true);
      swapping = false;
      delete root.dataset.viewSwap;
      delete root.dataset.viewSwapAt;
      for (const key of BOX) {
        root.style.removeProperty(`--swap-from-${key}`);
        root.style.removeProperty(`--swap-to-${key}`);
      }
    });
}
