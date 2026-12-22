import { watchCanvasPinches } from '@openartifactsai/editor-kit';
import { useView } from '../state/view.ts';

/** The one-slide stage and the DOM canvas handle their own wheels. A pinch over
 * the floating controls uses the same view, including the annotation toolbar.
 * The WebGL canvas has its own Safari pinch tracking in the canvas engine. */
export function watchSlideZoom(surface: HTMLElement, view: {
  wheel(event: WheelEvent): void;
  scale(): number;
  zoomTo(scale: number, clientX: number, clientY: number): void;
}): () => void {
  // In canvas edit the corner controls can extend over the neighbouring slide columns.
  const area = surface.closest('main') ?? surface;
  let pinch: { from: number; at: number } | null = null;
  const wheel = (event: WheelEvent): void => {
    // Safari can send wheels with a pinch. A missing gestureend must not block later scrolling.
    if (pinch && event.timeStamp - pinch.at <= 1000) event.preventDefault();
    else view.wheel(event);
  };
  const onSurface = (event: WheelEvent): void => {
    if (!event.defaultPrevented) wheel(event);
  };
  surface.addEventListener('wheel', onSurface, { passive: false });
  const stop = watchCanvasPinches(area, area, {
    enabled: target => !useView.getState().presenting && !(target instanceof Element && target.closest('[data-canvas-neighbours]')),
    wheel,
    gesture(event) {
      if (event.type === 'gesturestart') pinch = { from: view.scale(), at: event.timeStamp };
      else if (event.type === 'gestureend') pinch = null;
      else if (pinch && Number.isFinite(event.scale) && event.scale > 0) {
        pinch.at = event.timeStamp;
        view.zoomTo(pinch.from * event.scale, event.clientX, event.clientY);
      }
    },
  });
  return () => {
    stop();
    surface.removeEventListener('wheel', onSurface);
  };
}
