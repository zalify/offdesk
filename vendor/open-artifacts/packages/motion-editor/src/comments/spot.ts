import { describeArea, describeSpotAt } from './words.ts';
/** A keyboard selection on a 20 by 20 grid. The extent is signed while drawing backwards. */
export interface Spot {
  x: number;
  y: number;
  dx: number;
  dy: number;
}
export const centerSpot: Spot = { x: 10, y: 10, dx: 0, dy: 0 };
const clip = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

export function stepSpot(spot: Spot, key: string, draw: boolean): Spot | null {
  const u = Number(key === 'ArrowRight') - Number(key === 'ArrowLeft');
  const v = Number(key === 'ArrowDown') - Number(key === 'ArrowUp');
  if (!u && !v) return null;
  const { x, y, dx, dy } = spot;
  if (draw) {
    const start = dx === 0 && dy === 0;
    const width = clip(dx + (start ? u + v : u), -x, 20 - x);
    const height = clip(dy + (start ? u + v : v), -y, 20 - y);
    return width && height ? { x, y, dx: width, dy: height } : { x, y, dx: 0, dy: 0 };
  }
  return { ...spot, x: clip(x + u, -Math.min(dx, 0), 20 - Math.max(dx, 0)), y: clip(y + v, -Math.min(dy, 0), 20 - Math.max(dy, 0)) };
}

export function spotRect({ x, y, dx, dy }: Spot) {
  return { x: (x + Math.min(dx, 0)) / 20, y: (y + Math.min(dy, 0)) / 20, w: Math.abs(dx) / 20, h: Math.abs(dy) / 20 };
}
export function describeSpot(spot: Spot) {
  const rect = spotRect(spot);
  const pct = (fraction: number) => Math.round(fraction * 100);
  return rect.w ? describeArea(pct(rect.w), pct(rect.h), pct(rect.x), pct(rect.y)) : describeSpotAt(pct(rect.x), pct(rect.y));
}
