import type { Kit } from '../runtime/kit/index.ts';
import { isRecord } from './section/basics.ts';
import type { Rect } from './section/rects.ts';

export type Settings = Record<string, unknown>;

export interface Animation {
  el: HTMLElement;
  end: number;
  render(t: number): void;
}

export function settings(value: unknown): Settings {
  return isRecord(value) ? value : {};
}

export function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function color(value: unknown, fallback: string): string {
  return typeof value === 'string' && CSS.supports('color', value) ? value : fallback;
}

export function mount(kit: Kit, options: Settings): Element {
  return options.layer instanceof Element ? options.layer : kit.stage;
}

export function panel(parent: Element, styles = ''): HTMLDivElement {
  const box = document.createElement('div');
  box.style.cssText = 'position:absolute;' + styles;
  parent.appendChild(box);
  return box;
}

/** Film coordinates also work for scenes mounted in a smaller window. */
export function location(kit: Kit, target: unknown): Rect {
  const { W, H } = kit;
  if (target instanceof Element) return kit.srect(target);
  if (Array.isArray(target)) {
    const [x, y] = target;
    return { x: finite(x, W / 2), y: finite(y, H / 2), w: 0, h: 0 };
  }
  const box = settings(target);
  const w = Math.max(0, finite(box.w, W)), h = Math.max(0, finite(box.h, H));
  return { x: finite(box.x, (W - w) / 2), y: finite(box.y, (H - h) / 2), w, h };
}
