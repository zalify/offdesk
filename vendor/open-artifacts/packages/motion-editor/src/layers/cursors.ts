/** Pointers over a layer frame's handles that follow the layer's turn. */

import type { Handle } from './place.ts';

type Corner = 'nw' | 'ne' | 'se' | 'sw';

/** Which way each handle points, in degrees clockwise from straight up. */
const POINTS: Record<Handle, number> = { n: 0, ne: 45, e: 90, se: 135, s: 180, sw: 225, w: 270, nw: 315 };
/** The two-way arrows, every 45 degrees from straight up and down. */
const RESIZE = ['ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize'] as const;

/** The two-way arrow nearest to the way a handle points once the layer is turned `turn` degrees. */
export function resizeCursor(handle: Handle, turn: number): string {
  const way = (((POINTS[handle] + turn) % 180) + 180) % 180;
  return RESIZE[Math.round(way / 45) % 4] ?? 'ns-resize';
}

/** A curved arrow round the corner it sits by, drawn for the corner turned `turn` degrees. */
export function turnCursor(corner: Corner, turn: number): string {
  const angle = Math.round(POINTS[corner] - 45 + turn);
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24'><g transform='rotate(${angle} 12 12)'>` +
    `<path d='M7 6.5h1.5a8 8 0 0 1 8 8V16H18l-3 3.5-3-3.5h1.5v-1.5a5 5 0 0 0-5-5H7V11L3.5 8 7 5z' fill='black' stroke='white' stroke-width='1.25' stroke-linejoin='round'/>` +
    `</g></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 12 12, grab`;
}
