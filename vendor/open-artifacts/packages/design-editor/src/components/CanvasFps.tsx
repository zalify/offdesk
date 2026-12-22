import { useEffect, useState, type RefObject } from 'react';
import { uiText } from '../i18n/locale.ts';
import { CanvasFrames } from '../lib/canvas-fps.ts';
import { engineMotion } from '../services/engine.ts';
import { useView } from '../state/view.ts';

export type CanvasDraw = RefObject<((moving: boolean) => void) | null>;

/** The readout owns its updates so sampling never invalidates the canvas. */
export function CanvasFps({ renderer, draw }: { renderer: 'engine' | 'dom'; draw: CanvasDraw }) {
  const enabled = useView(s => s.canvasFps);
  const [{ fps, gap }, setReading] = useState({ fps: 0, gap: 0 });
  useEffect(() => {
    if (!enabled) return;
    let frames = new CanvasFrames();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let idle: ReturnType<typeof setTimeout> | undefined;
    let pending = 0;
    let cameraChanged = false;
    const sample = () => {
      const reading = frames.sample(performance.now());
      setReading(reading);
      timer = reading.fps ? setTimeout(sample, 250) : undefined;
    };
    const record = (moving: boolean) => {
      if (document.hidden) return;
      frames.draw(performance.now(), moving);
      timer ??= setTimeout(sample, 250);
    };
    // A DOM canvas may commit several updates before the browser paints. Schedule
    // one sample for those commits, with no animation loop while the canvas rests.
    const commit = (moved: boolean) => {
      cameraChanged ||= moved;
      if (pending) return;
      pending = requestAnimationFrame(() => {
        pending = 0;
        record(cameraChanged);
        if (cameraChanged) {
          clearTimeout(idle);
          idle = setTimeout(() => frames.settle(), 150);
          cameraChanged = false;
        }
      });
    };
    const reset = () => {
      cancelAnimationFrame(pending);
      pending = 0;
      cameraChanged = false;
      clearTimeout(timer);
      clearTimeout(idle);
      timer = undefined;
      frames = new CanvasFrames();
      setReading({ fps: 0, gap: 0 });
    };
    draw.current = renderer === 'engine' ? record : commit;
    const stop = renderer === 'engine' ? engineMotion(moving => { if (!moving) frames.settle(); }) : undefined;
    document.addEventListener('visibilitychange', reset);
    return () => {
      document.removeEventListener('visibilitychange', reset);
      draw.current = null;
      stop?.();
      reset();
    };
  }, [enabled, renderer, draw]);

  if (!enabled) return null;
  return (
    <div
      data-canvas-fps=""
      role="group"
      aria-label={uiText('Canvas FPS')}
      className="pointer-events-none absolute left-3 top-14 z-[4] flex h-7 items-center gap-2 rounded-[9px] bg-chrome px-2.5 text-[11px] font-control tabular-nums text-chrome-fg shadow-chrome"
    >
      <span className={fps ? 'size-1.5 rounded-full bg-chrome-accent' : 'size-1.5 rounded-full bg-chrome-muted'} />
      <span className="min-w-[6ch] font-medium">{fps} FPS</span>
      <span className="h-3 w-px bg-chrome-line" />
      <span className="text-chrome-muted">{uiText('Max gap')}</span>
      <span className="min-w-[5ch] text-right font-medium">{gap || '–'} ms</span>
    </div>
  );
}
