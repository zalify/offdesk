/**
 * The line of an arrow shape: elbow, straight or curved, or a broken line
 * for arrows of mixed shapes.
 */

import type { ArrowRoute } from '@openartifactsai/whiteboard-core';

const ROUTE_PATHS: Readonly<Record<ArrowRoute, readonly string[]>> = {
  elbow: ['M4 19h4a2 2 0 0 0 2-2V9a2 2 0 0 1 2-2h8', 'm16 3 4 4-4 4'],
  straight: ['M5 19 19 5', 'M10 5h9v9'],
  curved: ['M4 20C4.5 12 10 7 20 7', 'm16 3 4 4-4 4'],
};

const MIXED_PATHS: readonly string[] = ['m5 19 5-5', 'M13 11h.01', 'M16 8h.01', 'M19 5h.01'];

/** An arrow shape's icon (`undefined`: mixed shapes), drawn like a lucide icon. */
export function ArrowRouteIcon({ route }: { route: ArrowRoute | undefined }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {(route === undefined ? MIXED_PATHS : ROUTE_PATHS[route]).map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
