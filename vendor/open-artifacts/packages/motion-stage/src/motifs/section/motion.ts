import { clamp01, easeInOut, easeOut, mix, overshoot, within } from './basics.ts';

/** Where a part is this frame, relative to where it was laid: a shift, a scale, a turn and how opaque. */
export interface Pose {
  x: number;
  y: number;
  k: number;
  r: number;
  o: number;
}

export const REST: Pose = { x: 0, y: 0, k: 1, r: 0, o: 1 };

/** Poses added up: shifts and turns add, scales and opacities multiply. */
export function combine(...poses: ReadonlyArray<Partial<Pose>>): Pose {
  const out = { ...REST };
  for (const p of poses) {
    out.x += p.x ?? 0;
    out.y += p.y ?? 0;
    out.r += p.r ?? 0;
    out.k *= p.k ?? 1;
    out.o *= p.o ?? 1;
  }
  return out;
}

export function setPose(el: HTMLElement | SVGElement, p: Pose): void {
  el.style.transform = `translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px) rotate(${p.r.toFixed(2)}deg) scale(${Math.max(0, p.k).toFixed(4)})`;
  el.style.opacity = clamp01(p.o).toFixed(3);
}

export type Landing = 'slam' | 'pop' | 'rise' | 'drop' | 'fade' | 'left' | 'right' | 'up' | 'down';

/** A part coming on at `at` the way `how` says, over `d` seconds; hidden before. */
export function landing(t: number, at: number, d: number, how: Landing, size: number): Partial<Pose> {
  if (t < at) return { o: 0 };
  const u = within(t, at, at + d);
  switch (how) {
    case 'slam':
      return { k: mix(1.35, 1, easeOut(u)), o: within(t, at, at + d * 0.35) };
    case 'pop':
      return { k: overshoot(u), o: within(t, at, at + d * 0.3) };
    case 'rise':
      return { y: (1 - easeOut(u)) * size * 0.4, o: within(t, at, at + d * 0.5) };
    case 'drop': {
      const fall = within(t, at, at + d * 0.6);
      const bounce = within(t, at + d * 0.6, at + d);
      return { y: -(1 - fall ** 2) * size - Math.sin(bounce * Math.PI) * size * 0.06 * (1 - bounce), o: 1 };
    }
    case 'fade':
      return { o: easeInOut(u) };
    case 'left':
    case 'right':
      return { x: (how === 'left' ? -1 : 1) * (1 - easeOut(u)) * size, o: within(t, at, at + d * 0.4) };
    case 'up':
    case 'down':
      return { y: (how === 'up' ? -1 : 1) * (1 - easeOut(u)) * size, o: within(t, at, at + d * 0.4) };
  }
}

/** A part leaving at `at` toward `how` over `d` seconds; gone after. */
export function leaving(t: number, at: number, d: number, how: 'fade' | 'left' | 'right' | 'up' | 'down' | 'shrink', size: number): Partial<Pose> {
  if (t < at) return {};
  const u = easeInOut(within(t, at, at + d));
  if (how === 'shrink') return { k: 1 - u, o: 1 - within(t, at + d * 0.6, at + d) };
  if (how === 'fade') return { o: 1 - u };
  const s = how === 'left' || how === 'up' ? -1 : 1;
  return how === 'left' || how === 'right' ? { x: s * u * size, o: u < 1 ? 1 : 0 } : { y: s * u * size, o: u < 1 ? 1 : 0 };
}

/** A soft drift that never stops, so nothing on the stage stands dead still. */
export const drift = (t: number, phase: number, amount: number): Partial<Pose> => ({ x: Math.sin(t * 0.7 + phase) * amount, y: Math.cos(t * 0.55 + phase * 1.3) * amount * 0.6 });

/** How a part that moves by itself (`data-life`) stands at `t`. */
export function life(how: string, t: number, phase: number): string {
  switch (how) {
    case 'sway':
      return `rotate(${(Math.sin(t * 2 + phase) * 4).toFixed(2)}deg)`;
    case 'spin':
      return `rotate(${((t * 120 + phase * 40) % 360).toFixed(1)}deg)`;
    case 'hang':
      return `rotate(${(Math.sin(t * 1.6 + phase) * 6).toFixed(2)}deg)`;
    case 'rise': {
      const u = (t * 0.6 + phase * 0.13) % 1;
      return `translateY(${(-u * 30).toFixed(1)}px)`;
    }
    case 'bob':
      return `translateY(${(Math.sin(t * 2.2 + phase) * 6).toFixed(1)}px) rotate(${(Math.sin(t * 1.4 + phase) * 2).toFixed(2)}deg)`;
    case 'drift':
      return `translateX(${(Math.sin(t * 0.8 + phase) * 8).toFixed(1)}px)`;
    case 'shine': {
      const u = (t * 0.5 + phase * 0.1) % 1.4;
      return `translateX(${(mix(-120, 120, clamp01(u))).toFixed(1)}px)`;
    }
    default:
      return '';
  }
}
