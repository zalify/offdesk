import { toast } from '@openartifactsai/ui';
import { useUi } from '../stores/ui.ts';
import { FULLSCREEN_REFUSED } from './words.ts';
import { FullscreenMoves } from './fullscreen-moves.ts';

let target: HTMLElement | null = null;

/** The element that goes full screen: the whole page, so the open panel stays beside the player. */
export function setFullscreenTarget(element: HTMLElement | null): void {
  target = element;
}

/** Full screen can be asked for here (a frame may not allow it). */
export const fullscreenAvailable = (): boolean => typeof document !== 'undefined' && document.fullscreenEnabled === true;

const fullscreenMode = (): MediaQueryList | null => (typeof matchMedia === 'function' ? matchMedia('(display-mode: fullscreen)') : null);
const exitFullscreen = (): Promise<void> => (document.fullscreenElement === null ? Promise.resolve() : document.exitFullscreen().catch(() => undefined));
const moves = new FullscreenMoves(() => fullscreenMode()?.matches === true, exitFullscreen);

export function toggleFullscreen(): void {
  if (document.fullscreenElement !== null) {
    if (!moves.askExit()) void exitFullscreen();
    return;
  }
  if (target === null || !fullscreenAvailable() || moves.moving) return;
  target.requestFullscreen().catch(() => toast.add({ title: FULLSCREEN_REFUSED }));
}

/** Follows the document's full-screen state into the ui store; returns a stop function. */
export function watchFullscreen(): () => void {
  const sync = (): void => {
    if (document.fullscreenElement === null) moves.reset();
    useUi.setState({ fullscreen: document.fullscreenElement !== null && document.fullscreenElement === target });
  };
  const mode = fullscreenMode();
  const modeChanged = (): void => moves.modeChanged(document.fullscreenElement !== null);
  document.addEventListener('fullscreenchange', sync);
  mode?.addEventListener('change', modeChanged);
  sync();
  return () => {
    document.removeEventListener('fullscreenchange', sync);
    mode?.removeEventListener('change', modeChanged);
    moves.reset();
  };
}
