import { useEffect, useLayoutEffect, useRef, type HTMLAttributes } from 'react';
import { longEnoughToLoop, type ClockPart } from '@openartifactsai/motion-core';
import { onPlaybackMoved, pause, play, seekTo, setLoopSpan } from '../engine/actions.ts';
import { useLoopSpan } from '../review/loop-span.ts';
import { usePlayback } from '../stores/playback.ts';

function spanOf(part: ClockPart): { from: number; to: number } {
  return { from: part.playStart, to: part.playStart + part.playDur };
}

/** Temporarily loop the scene while tuning it. A user seek or play command always takes over. */
export function useScenePlayback(part: ClockPart): HTMLAttributes<HTMLDivElement> {
  const current = useRef(part);
  const hover = useRef(false);
  const root = useRef<HTMLDivElement | null>(null);
  const held = useRef<number | null>(null);
  const looping = useRef(false);
  const resume = useRef<number | null>(null);

  const release = (): void => {
    if (!looping.current) return;
    looping.current = false;
    setLoopSpan(useLoopSpan.getState().span);
    const offset = resume.current;
    if (offset === null) return;
    resume.current = null;
    pause();
    const { from, to } = spanOf(current.current);
    seekTo(Math.max(from, Math.min(to - 0.001, from + offset)));
  };
  const leave = (): void => {
    if (
      held.current === null &&
      !hover.current &&
      !root.current?.querySelector('[data-control] :focus-visible,[data-controls-asking] :focus-visible')
    )
      release();
  };
  const hold = (animate = false): void => {
    const span = spanOf(current.current);
    looping.current = true;
    setLoopSpan(span);
    const { time, playing } = usePlayback.getState();
    if (animate && !playing && longEnoughToLoop(span) && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      play();
      resume.current = time - span.from;
    }
  };
  useLayoutEffect(() => {
    if (current.current.key !== part.key) {
      resume.current = null;
      release();
    }
    current.current = part;
    if (looping.current) setLoopSpan(spanOf(part));
  }, [part]);
  useEffect(() => {
    const events = new AbortController();
    const options = { capture: true, signal: events.signal };
    const stop = onPlaybackMoved(() => {
      resume.current = null;
    });
    const exit = (): void => {
      hover.current = false;
      held.current = null;
      release();
    };
    const up = (event: PointerEvent): void => {
      if (event.pointerId !== held.current) return;
      held.current = null;
      if (event.pointerType !== 'mouse' || !root.current?.contains(document.elementFromPoint(event.clientX, event.clientY)))
        hover.current = false;
      queueMicrotask(leave);
    };
    window.addEventListener('pointerup', up, options);
    window.addEventListener('pointercancel', up, options);
    window.addEventListener(
      'pointerover',
      (event) => {
        if (!hover.current || event.buttons || event.pointerType !== 'mouse' || !(event.target instanceof Element)) return;
        if (root.current?.contains(event.target) || event.target.closest('[role="menu"],[role="listbox"],[role="tooltip"]')) return;
        hover.current = false;
        leave();
      },
      options,
    );
    // Focus moving between two controls also fires blur during capture.
    window.addEventListener('blur', exit, { signal: events.signal });
    return () => {
      events.abort();
      stop();
      exit();
    };
  }, []);
  return {
    onPointerEnter(e) {
      if (e.pointerType !== 'mouse') return;
      root.current = e.currentTarget;
      hover.current = true;
      hold();
    },
    onPointerLeave(e) {
      if (e.pointerType !== 'mouse') return;
      hover.current = false;
      leave();
    },
    onPointerDownCapture(e) {
      if (e.button || !(e.target instanceof Element)) return;
      root.current = e.currentTarget;
      held.current = e.pointerId;
      const track = e.target.closest('[data-preview-track]');
      if (track || e.pointerType !== 'mouse') hold(!!track);
    },
    onKeyDownCapture(e) {
      if (e.key === 'Escape') release();
      else if (e.key !== 'Tab' && e.target instanceof Element && e.target.closest('[data-control]')) hold();
    },
    onFocus(e) {
      root.current = e.currentTarget;
      if (e.target.matches(':focus-visible') && e.target.closest('[data-control],[data-controls-asking]')) hold();
    },
    onBlur() {
      queueMicrotask(leave);
    },
  };
}
