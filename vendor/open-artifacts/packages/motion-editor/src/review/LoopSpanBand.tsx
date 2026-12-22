import type { ReactElement } from 'react';
import { useLoopSpan } from './loop-span.ts';

/** The looped stretch, as a band over the scenes it plays; `top`: where it goes in the room above them. */
export function LoopSpanBand({ total, top }: { total: number; top: number }): ReactElement | null {
  const span = useLoopSpan((s) => s.span);
  if (span === null || total <= 0) return null;
  const at = (t: number): number => (Math.min(Math.max(t, 0), total) / total) * 100;
  return (
    <div
      aria-hidden="true"
      data-loop-span=""
      className="pointer-events-none absolute h-1 rounded-full bg-chrome-accent/35"
      style={{ top, left: `${at(span.from)}%`, width: `${at(span.to) - at(span.from)}%` }}
    />
  );
}
