/** One path for viewport input, whether it comes through an artboard or over the surrounding surface. */
import { wheelZooms } from '@openartifactsai/editor-kit';
import { useView, type Camera } from '../state/view.ts';
import type { BoardGestures } from './board-gestures.ts';
import { activeEngine, WHEEL_ZOOM_MAX, WHEEL_ZOOM_SPEED } from './engine.ts';
import { zoomAt } from './viewport.ts';

interface Preview {
  read(): Camera;
  write(camera: Camera): void;
}

/** Client coordinates are in the editor's window. A separate preview never drives the canvas behind it. */
export function viewportInput(surface: { current: HTMLElement | null }, preview?: Preview): BoardGestures {
  const read = () => preview ? preview.read() : useView.getState().camera;
  const write = (camera: Camera) => preview ? preview.write(camera) : useView.getState().setCamera(camera);
  const engine = () => preview ? null : activeEngine();
  let pinch: { from: number; at: number } | null = null;

  function pan(dx: number, dy: number): void {
    const canvas = engine();
    if (canvas) return canvas.panBy(-dx, -dy);
    const camera = read();
    write({ ...camera, x: camera.x + dx, y: camera.y + dy });
  }

  return {
    pan,
    wheel(event, clientX, clientY) {
      if (!surface.current) return;
      const rect = surface.current.getBoundingClientRect();
      const x = clientX - rect.left, y = clientY - rect.top;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
      const dx = event.deltaX * unit, dy = event.deltaY * unit;
      const canvas = engine();
      if (canvas) {
        canvas.input.wheel({ x, y, dx, dy, ctrl: event.ctrlKey, meta: event.metaKey, shift: event.shiftKey });
        return;
      }
      if (pinch && performance.now() - pinch.at < 1000) return;
      if (event.ctrlKey || event.metaKey || wheelZooms()) {
        const factor = Math.min(WHEEL_ZOOM_MAX, Math.max(1 / WHEEL_ZOOM_MAX, Math.exp(-dy * WHEEL_ZOOM_SPEED)));
        const camera = read();
        write(zoomAt(camera, camera.zoom * factor, x, y));
      } else if (event.shiftKey && !dx) pan(-dy, 0);
      else pan(-dx, -dy);
    },
    gesture(phase, scale, clientX, clientY) {
      if (!surface.current) return;
      const rect = surface.current.getBoundingClientRect();
      const x = clientX - rect.left, y = clientY - rect.top;
      const canvas = engine();
      if (canvas) {
        canvas.input.gesture({ phase, scale, x, y });
        return;
      }
      if (phase === 'start') pinch = { from: read().zoom, at: performance.now() };
      else if (phase === 'end') pinch = null;
      else if (pinch && Number.isFinite(scale) && scale > 0) {
        pinch.at = performance.now();
        write(zoomAt(read(), pinch.from * scale, x, y));
      }
    },
  };
}
