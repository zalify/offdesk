export type CanvasZoom = 'fit' | 'actual' | 'selection' | 1 | -1;

const request = 'slides:canvas-zoom';

export function zoomBoard(action: CanvasZoom): void {
  window.dispatchEvent(new CustomEvent(request, { detail: action }));
}

export function watchCanvasZoom(zoom: (action: CanvasZoom) => void): () => void {
  const run = (event: Event): void => zoom((event as CustomEvent<CanvasZoom>).detail);
  window.addEventListener(request, run);
  return () => window.removeEventListener(request, run);
}
