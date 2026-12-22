import { isComposingKey } from '@openartifactsai/ui/keys';
import { GRID_FULL_HIGH, GRID_MIN_ZOOM, clampZoom } from './grid.ts';

export const SCALES = [25, 50, 75, 100, 150, 200];
const steps = [1, 2, 5, 10, ...SCALES, 125, 300, 400].sort((a, b) => a - b);
export type GridAction = 'fit' | 'selection' | 'actual' | 'bigger' | 'smaller';

export function gridAction(
  e: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'isComposing'> &
    Partial<Pick<KeyboardEvent, 'keyCode' | 'target'>>,
): GridAction | null {
  if (e.altKey || isComposingKey(e) || (e.ctrlKey && e.metaKey)) return null;
  if (e.ctrlKey || e.metaKey) {
    if (e.key === '0' || e.code === 'Numpad0') return 'actual';
    if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') return 'bigger';
    if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') return 'smaller';
    return null;
  }
  if (!e.shiftKey) return null;
  return e.code === 'Digit1' ? 'fit' : e.code === 'Digit2' ? 'selection' : null;
}

export function zoomLimits(fit: number) {
  const unit = Math.max(1, fit) / GRID_FULL_HIGH;
  const max = Math.max(1, 4 / unit);
  return {
    min: GRID_MIN_ZOOM,
    max,
    pct: (zoom: number) => Math.round(100 * unit * zoom),
    fromPercent: (percent: number) => clampZoom(percent / (100 * unit), max),
    next(zoom: number, larger: boolean) {
      const current = zoom * unit * 100;
      const pct = larger ? steps.find((p) => p > current + 0.5) : steps.findLast((p) => p < current - 0.5);
      return pct === undefined ? (larger ? max : GRID_MIN_ZOOM) : clampZoom(pct / (100 * unit), max);
    },
  };
}

/** Both a value like 125% and a number like 125 are percentages. */
export function readZoom(value: string): number | null {
  const plain = value.trim().replace(/%$/, '').trim().replace(',', '.');
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(plain)) return null;
  const number = Number(plain);
  return number > 0 && Number.isFinite(number) ? number : null;
}
