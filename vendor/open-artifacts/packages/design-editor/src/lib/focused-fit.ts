/**
 * Fill or Fit in the focused view. The last choice is kept as a preference:
 * every artboard opens in it, on later visits too. Until one is made, an
 * artboard marked `expand: "fill"` opens in Fill and others in Fit.
 */

const KEY = 'mc-focused/fit';

/** Whether an artboard shows in Fit: the kept choice, else what its `expand` says. */
export function focusedFit(preferred: boolean | null, expand: 'fill' | undefined): boolean {
  return preferred ?? expand !== 'fill';
}

/** The kept choice: true for Fit, false for Fill, null when none was made or storage is unavailable. */
export function storedFit(storage: () => Storage | undefined = () => globalThis.localStorage): boolean | null {
  try {
    const value = storage()?.getItem(KEY);
    return value === '1' ? true : value === '0' ? false : null;
  } catch {
    return null;
  }
}

/** Keeps the choice for later artboards and visits. */
export function storeFit(fit: boolean, storage: () => Storage | undefined = () => globalThis.localStorage): void {
  try {
    storage()?.setItem(KEY, fit ? '1' : '0');
  } catch {
    /* storage may be unavailable */
  }
}

/** Fit is the home position. While inspecting, keep a strip of the artboard within reach. */
const PAD = 48;

interface Size { width: number; height: number }
interface Placement { x: number; y: number; zoom: number }

export function fittedBoard(board: Size, viewport: Size, minZoom: number): Placement {
  const zoom = Math.max(minZoom, Math.min(1, (viewport.width - PAD * 2) / board.width, (viewport.height - PAD * 2) / board.height));
  return { zoom, x: (viewport.width - board.width * zoom) / 2, y: (viewport.height - board.height * zoom) / 2 };
}

export function inspectBoard(board: Size, viewport: Size, fit: Placement, camera: Placement): Placement {
  if (camera.zoom <= fit.zoom) return fit;
  const keep = (position: number, side: number, screen: number) => {
    const visible = Math.min(PAD, side, screen / 2);
    return Math.max(visible - side, Math.min(position, screen - visible));
  };
  return { zoom: camera.zoom, x: keep(camera.x, board.width * camera.zoom, viewport.width), y: keep(camera.y, board.height * camera.zoom, viewport.height) };
}
