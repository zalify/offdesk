
/** A short presentation of newly written items. Never touch persisted paint or geometry. */
import type { BoardElement } from '@openartifactsai/whiteboard-core';
import { entrances, type Entrance } from '../lib/entrance.ts';
import { useMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';

export function startEntrances() {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const running = new Map<string, Animation>();
  const requested = new Map<string, Entrance>();
  let frame = 0;
  let closed = false;
  const blocked = (): boolean => closed || reduced.matches || document.hidden ||
    useSelection.getState().editing !== null || !!document.querySelector('.wb-gesturing, [data-wb-lifted], [data-frame-capture]');

  function finish(): void {
    cancelAnimationFrame(frame);
    frame = 0;
    requested.clear();
    for (const motion of running.values()) motion.cancel();
    running.clear();
  }

  function paint(): void {
    frame = 0;
    if (blocked()) return finish();
    const selected = new Set(useSelection.getState().ids);
    let area = 0;
    const ready = Array.from(requested.values()).flatMap(item => {
      if (selected.has(item.id)) return [];
      const target = document.getElementById(`wb-${item.id}`);
      if (!target?.animate) return [];
      const rect = target.getBoundingClientRect();
      if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= innerWidth || rect.top >= innerHeight) return [];
      area += Math.max(0, rect.width * rect.height);
      return area <= 4_000_000 ? [{ item, target }] : [];
    });
    requested.clear();
    for (const { item, target } of ready) {
      const { delay, duration, id, kind } = item;
      const frames = kind === 'writing' || kind === 'line'
        ? [{ opacity: .08, clipPath: 'inset(-16px 96% -16px -16px)' }, { opacity: 1, clipPath: 'inset(-16px -16px -16px -16px)' }]
        : [{ opacity: .06 }, { opacity: 1 }];
      const motion = target.animate(frames, { id: 'board-entrance', delay, duration, fill: 'backwards', easing: 'cubic-bezier(.2,.65,.26,1)' });
      running.set(id, motion);
      const release = () => { if (running.get(id) === motion) running.delete(id); };
      motion.onfinish = release;
      motion.oncancel = release;
    }
  }

  const cancelOn = ['pointerdown', 'keydown', 'wheel', 'visibilitychange'] as const;
  reduced.addEventListener('change', finish);
  for (const type of cancelOn) document.addEventListener(type, finish, true);
  return {
    changed(previous: readonly BoardElement[], next: readonly BoardElement[], wrote: (id: string) => boolean): void {
      if (blocked()) return;
      for (const item of entrances(previous, next, wrote, useMeasures.getState().measures)) {
        // A stream of edits must not keep restarting the animation of the same sentence.
        if (!running.has(item.id)) requested.set(item.id, item);
      }
      if (requested.size && !frame) frame = requestAnimationFrame(paint);
    },
    dispose(): void {
      closed = true;
      finish();
      reduced.removeEventListener('change', finish);
      for (const type of cancelOn) document.removeEventListener(type, finish, true);
    },
  };
}
