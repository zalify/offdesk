/**
 * A row label dragged sideways changes its number: one step for each pixel moved, ten with Shift, held between the
 * row's bounds. Nothing is reported until the pointer has really moved and the value has left where it started; a
 * press that changes nothing leaves the label a plain label (a click on it focuses the field).
 */

import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';

export interface LabelScrubOptions {
  /** Where a scrub starts (the value, else the number the empty field shows). */
  from: number;
  step: number;
  min: number;
  max: number;
  /** Told each new value while the label is dragged. */
  onValue(value: number): void;
}

/** One drag of a label: `move` takes the pointer's x and returns the value to report, or null when there is none yet. */
export interface LabelScrub {
  move(x: number, fast: boolean): number | null;
  /** Whether the drag changed the value. */
  changed(): boolean;
}

/** Starts a drag at `startX` from `options.from`. */
export function startLabelScrub(options: Omit<LabelScrubOptions, 'onValue'>, startX: number): LabelScrub {
  const { from, step, min, max } = options;
  const clamp = (value: number): number => Math.min(max, Math.max(min, value));
  let lastX = startX;
  let raw = from;
  let reported = from;
  let changed = false;
  return {
    move(x, fast) {
      const delta = x - lastX;
      lastX = x;
      if (delta === 0) return null;
      raw = clamp(raw + delta * step * (fast ? 10 : 1));
      const next = raw === min || raw === max ? raw : clamp(Math.round(raw / step) * step);
      if (!changed && (Math.abs(x - startX) <= 0.5 || next === from)) return null;
      changed = true;
      if (next === reported) return null;
      reported = next;
      return next;
    },
    changed: () => changed,
  };
}

export interface LabelScrubProps {
  onPointerDown(event: ReactPointerEvent<HTMLElement>): void;
  onClick(): void;
  className: string;
}

/**
 * Pointer handlers that make a label scrub `options`; `field` is the input a plain click on the label focuses.
 * Undefined while the row is held.
 */
export function useLabelScrub(options: LabelScrubOptions, field: () => HTMLElement | null, held: boolean): LabelScrubProps | undefined {
  const latest = useRef(options);
  latest.current = options;
  const scrubbed = useRef(false);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  if (held) return undefined;
  return {
    className: 'cursor-ew-resize select-none',
    onPointerDown(event) {
      if (event.button !== 0 || event.pointerType === 'touch') return;
      event.preventDefault();
      stop.current?.();
      const active = document.activeElement;
      if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) active.blur();
      const label = event.currentTarget;
      const pointerId = event.pointerId;
      try {
        label.setPointerCapture(pointerId);
      } catch {
        // The drag goes on without capture.
      }
      const scrub = startLabelScrub(latest.current, event.clientX);
      scrubbed.current = false;
      const controller = new AbortController();
      const end = (): void => {
        controller.abort();
        stop.current = null;
        scrubbed.current = scrub.changed();
        // The click that follows a drag is the drag's; the flag only lasts until then.
        setTimeout(() => {
          scrubbed.current = false;
        });
      };
      stop.current = end;
      const options = { signal: controller.signal };
      window.addEventListener(
        'pointermove',
        (move) => {
          if (move.pointerId !== pointerId) return;
          if (move.buttons === 0) return end();
          const value = scrub.move(move.clientX, move.shiftKey);
          if (value !== null) latest.current.onValue(value);
        },
        options,
      );
      window.addEventListener('pointerup', (up) => up.pointerId === pointerId && end(), options);
      window.addEventListener('pointercancel', (cancel) => cancel.pointerId === pointerId && end(), options);
      window.addEventListener(
        'keydown',
        (key) => {
          if (key.key !== 'Escape') return;
          if (scrub.changed()) key.preventDefault();
          end();
        },
        { ...options, capture: true },
      );
    },
    onClick() {
      if (!scrubbed.current) field()?.focus();
    },
  };
}
