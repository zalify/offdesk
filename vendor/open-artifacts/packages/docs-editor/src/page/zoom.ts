/** How big the page is drawn: a step from the zoom menu, or "fit" (the text as wide as the space beside the panels). */
import { create } from 'zustand';
import { watchTrackpadZoom } from '@openartifactsai/editor-kit';

export type Zoom = number | 'fit';

/** The zoom menu's steps, in percent. */
export const ZOOM_STEPS: readonly number[] = [50, 75, 90, 100, 125, 150, 200];

const MIN = 0.5;
const MAX = 2;

interface ZoomState {
  zoom: Zoom;
  /** The factor "fit" works out to for the space the page has now. */
  fit: number;
  /** The browser takes ⌘= ⌘- ⌘0 and trackpad pinches, enlarging everything. Kept in this browser. */
  keysLeft: boolean;
}

const KEYS_LEFT = 'open-artifacts.docs.zoom-keys-left';

function rememberedKeysLeft(): boolean {
  try {
    return globalThis.localStorage?.getItem(KEYS_LEFT) === '1';
  } catch {
    return false;
  }
}

export const useZoom = create<ZoomState>()(() => ({ zoom: 100, fit: 1, keysLeft: rememberedKeysLeft() }));

/** Leaves the zoom keys to the browser (`true`), or has them zoom the page. */
export function setZoomKeysLeft(keysLeft: boolean): void {
  useZoom.setState({ keysLeft });
  try {
    if (keysLeft) globalThis.localStorage?.setItem(KEYS_LEFT, '1');
    else globalThis.localStorage?.removeItem(KEYS_LEFT);
  } catch {
    // Not kept: the choice lasts while the page is open.
  }
}

export function setZoom(zoom: Zoom): void {
  useZoom.setState({ zoom });
}

/** The factor that makes text `natural` pixels wide fill `room` pixels, between 50% and 200%. */
export function fitFactor(room: number, natural: number): number {
  if (!(room > 0) || !(natural > 0)) return 1;
  return Math.round(Math.min(MAX, Math.max(MIN, room / natural)) * 100) / 100;
}

/** The scale the text is drawn at. */
export function zoomFactor(zoom: Zoom, fit: number): number {
  return zoom === 'fit' ? fit : zoom / 100;
}

/** What the zoom control reads: the percent the text is drawn at. */
export function zoomLabel(zoom: Zoom, fit: number): string {
  return `${Math.round(zoomFactor(zoom, fit) * 100)}%`;
}

export const useZoomFactor = (): number => useZoom(state => zoomFactor(state.zoom, state.fit));

/** The cards, foot bar and marks float outside the scrolling text. Leave touch zoom to the device. */
export function watchPagePinches(area: HTMLElement, scroll: HTMLElement): () => void {
  return watchTrackpadZoom(area, area,
    event => Math.exp(-event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scroll.clientHeight : 1) / 100),
    (factor, _x, y) => {
      const { zoom, fit } = useZoom.getState();
      const before = zoomFactor(zoom, fit);
      const after = Math.min(MAX, Math.max(MIN, before * factor));
      if (before === after) return;
      // Keep the same line under the pointer. The cards above the text use the first visible line.
      const text = scroll.querySelector('[data-doc-zoom]');
      if (text) {
        const line = Math.max(y, scroll.getBoundingClientRect().top) - text.getBoundingClientRect().top;
        scroll.scrollTop += line * (after / before - 1);
      }
      setZoom(Math.round(after * 10000) / 100);
    },
    target => !useZoom.getState().keysLeft && !matchMedia('(pointer: coarse)').matches &&
      target instanceof Element && !!target.closest('[data-doc-scroll], [data-doc-page-card], [data-doc-foot], [data-doc-marks], [data-selbar]'),
  );
}

/** Keeps "fit" worked out while the page's scrolling area changes size; the returned function stops it. */
export function watchFit(scroller: HTMLElement, page: HTMLElement): () => void {
  const measure = () => {
    const style = getComputedStyle(page);
    const natural = parseFloat(style.getPropertyValue('--doc-width'));
    const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    const fit = fitFactor(scroller.clientWidth - padding, natural);
    if (fit !== useZoom.getState().fit) useZoom.setState({ fit });
  };
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(scroller);
  observer.observe(page);
  return () => observer.disconnect();
}

/** The step after `percent` going in or out; `undefined` past the last one. Pure. */
export function zoomStep(percent: number, direction: 'in' | 'out'): number | undefined {
  return direction === 'in' ? ZOOM_STEPS.find(step => step > percent) : ZOOM_STEPS.findLast(step => step < percent);
}

export interface ZoomKeyPress {
  key: string;
  code?: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
}

/**
 * What a key press asks of the zoom at `percent`: ⌘= or ⌘+ in, ⌘- out, ⌘0 back to 100% (at 100% it stays the
 * browser's). Ctrl on other systems. Pure.
 */
export function zoomKeyOf(event: ZoomKeyPress, percent: number): 'in' | 'out' | 'reset' | null {
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return null;
  if (event.key === '=' || event.key === '+') return 'in';
  if (event.key === '-') return 'out';
  // A layout whose 0 key types something else still has the digit row's 0.
  const zero = event.key === '0' || (event.code === 'Digit0' && event.key.length === 1 && event.key > '~');
  return zero && percent !== 100 ? 'reset' : null;
}

/** The percent the page is drawn at. */
export const zoomPercent = (zoom: Zoom, fit: number): number => Math.round(zoomFactor(zoom, fit) * 100);

/** Zooms one step in or out, or back to 100%; returns the zoom it ends at, `undefined` at an end. */
export function zoomBy(direction: 'in' | 'out' | 'reset'): number | undefined {
  const { zoom, fit } = useZoom.getState();
  const next = direction === 'reset' ? 100 : zoomStep(zoomPercent(zoom, fit), direction);
  if (next !== undefined) setZoom(next);
  return next;
}

