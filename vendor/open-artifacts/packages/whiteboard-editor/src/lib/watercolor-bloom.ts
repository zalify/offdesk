import type { WatercolorArea as WashArea, WetGrid } from '@openartifactsai/whiteboard-core';
export { watercolorBloom, type WatercolorArea as WashArea, type WatercolorWash as Wash } from '@openartifactsai/whiteboard-core';

/** Distance from the start of a new stroke to the preceding wash, in screen pixels. */
export function startsNearWash(area: WashArea, points: readonly number[], zoom: number): boolean {
  const [x, y] = points;
  const gap = 420 / zoom;
  return x > area.x - gap && y > area.y - gap && x < area.x + area.w + gap && y < area.y + area.h + gap;
}

export function washArea(box: readonly [number, number, number, number], grid: WetGrid, canvas: { width: number; height: number }, half: number): WashArea | undefined {
  const margin = Math.ceil(half * 0.35) + 2;
  const x = Math.max(0, box[0] - margin);
  const y = Math.max(0, box[1] - margin);
  const w = Math.min(canvas.width, box[2] + margin) - x;
  const h = Math.min(canvas.height, box[3] + margin) - y;
  if (w <= 0 || h <= 0) return undefined;
  const scale = Math.min(1, 640 / Math.max(w, h), 360 / Math.sqrt(w * h));
  return { x: grid.x + x / grid.scale, y: grid.y + y / grid.scale, w: w / grid.scale, h: h / grid.scale, wide: Math.ceil(w * scale), tall: Math.ceil(h * scale) };
}
