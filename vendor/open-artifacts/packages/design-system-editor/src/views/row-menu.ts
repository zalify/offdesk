/** Consistent context actions on a token, an asset, or a file tree row. */
import { isTextField } from '@openartifactsai/editor-kit';
import type { KeyboardEvent, MouseEvent, PointerEvent as ReactPointer } from 'react';

export interface Point { x: number; y: number }

type Show = (point: Point, target: Element) => void;

function available(event: { defaultPrevented: boolean; target: EventTarget; currentTarget: Element }): event is typeof event & { target: Element } {
  const { target, currentTarget } = event;
  // A portal can bubble events to the row that opened it.
  return !event.defaultPrevented && target instanceof Element && currentTarget.contains(target) && !isTextField(target);
}

/** Some touch devices never send a contextmenu. Cancel the fallback if a native menu or a gesture takes over. */
function waitForHold(event: ReactPointer, show: Show) {
  if (event.pointerType !== 'touch' || !event.isPrimary || !available(event)) return;
  const { currentTarget: row, target, pointerId, clientX: x, clientY: y } = event;
  const start = row.getBoundingClientRect();
  const moved = (dx: number, dy: number) => Math.abs(dx) + Math.abs(dy) >= 9;
  const watch = new AbortController();
  const capture = { capture: true, signal: watch.signal };
  const finish = () => watch.abort();
  const timer = window.setTimeout(() => {
    finish();
    if (!row.isConnected || !row.contains(target) || !row.getClientRects().length) return;
    // Scroll events can be delivered after the next press. Check the actual displacement.
    const end = row.getBoundingClientRect();
    if (moved(end.x - start.x, end.y - start.y)) return;
    // Lifting the finger can generate a tap, which would immediately open a file or replace the selection.
    const release = new AbortController();
    const options = { capture: true, signal: release.signal };
    const done = () => release.abort();
    const suppress = (next: Event) => {
      if (next.target instanceof Node && row.contains(next.target)) {
        next.preventDefault();
        next.stopPropagation();
      }
    };
    window.addEventListener('click', suppress, options);
    window.addEventListener('contextmenu', suppress, options);
    window.addEventListener('pointerdown', done, options);
    window.addEventListener('pointercancel', done, options);
    window.addEventListener('pointerup', () => setTimeout(done, 400), options);
    window.addEventListener('blur', done, { signal: release.signal });
    show({ x, y }, target);
  }, 450);
  watch.signal.addEventListener('abort', () => clearTimeout(timer));
  // Pressing the row normally blurs the previous input. Only a window blur cancels the hold.
  window.addEventListener('blur', finish, { signal: watch.signal });
  for (const type of ['pointerup', 'pointercancel', 'pointerdown', 'contextmenu', 'dragstart']) {
    window.addEventListener(type, finish, capture);
  }
  window.addEventListener('pointermove', (move) => {
    if (move.pointerId === pointerId && moved(x - move.clientX, y - move.clientY)) finish();
  }, capture);
}

function nearFocus(item: Element): Point {
  const rect = item.getBoundingClientRect();
  const inset = (start: number, size: number, limit: number, edge: number) =>
    Math.max(8, Math.min(edge - 8, start + Math.min(size / 2, limit)));
  return { x: inset(rect.x, rect.width, 40, innerWidth), y: inset(rect.y, rect.height, 24, innerHeight) };
}

/** A menu key can also generate a native menu event on the newly focused element. */
function guardMenuKey(): void {
  const guard = new AbortController();
  const options = { capture: true, signal: guard.signal };
  const release = () => guard.abort();
  window.addEventListener('contextmenu', (event) => {
    if (!isTextField(event.target)) event.preventDefault();
  }, options);
  window.addEventListener('pointerdown', release, options);
  window.addEventListener('keydown', release, options);
  window.setTimeout(release, 500);
}

export function rowMenu(show: Show, handleKey?: (event: KeyboardEvent<HTMLElement>) => void) {
  return {
    onPointerDown: (event: ReactPointer) => waitForHold(event, show),
    onContextMenu(event: MouseEvent) {
      if (!available(event)) return;
      event.preventDefault();
      const { clientX: x, clientY: y } = event;
      show(event.button === 2 || x || y ? { x, y } : nearFocus(event.target), event.target);
    },
    onKeyDown(event: KeyboardEvent<HTMLElement>) {
      if (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey)) return handleKey?.(event);
      if (!available(event)) return;
      event.preventDefault();
      guardMenuKey();
      if (!event.repeat) show(nearFocus(event.target), event.target);
    },
  };
}
