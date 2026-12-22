/**
 * The agent's pointer on the scene strip while it makes a scene: it sits at the top of that scene's card with the
 * agent's name, glides to the next scene the agent takes up, and stays a moment after the work ends.
 */

import { useEffect, useState, type ReactElement } from 'react';
import { cn } from '@openartifactsai/ui';
import type { PartSpan } from './timeline-math.ts';
import { CURSOR_SIZE, cursorOnCard, keptInView } from './working-cursor.ts';

const GLIDE_MS = 400;
const LINGER_MS = 300;

export function WorkingCursor({ spans, making, working, name, seenFrom, seenTo }: { spans: readonly PartSpan[]; making: number; working: boolean; name: string; seenFrom: number; seenTo: number }): ReactElement | null {
  const [scene, setScene] = useState<number | null>(null);
  if (working && making >= 0 && making !== scene) setScene(making);
  useEffect(() => {
    if (working || scene === null) return;
    const timer = setTimeout(() => setScene(null), LINGER_MS);
    return () => clearTimeout(timer);
  }, [working, scene]);
  const span = scene === null ? undefined : spans[scene];
  if (span === undefined) return null;
  const place = cursorOnCard(span.left, span.width);
  return (
    <div
      aria-hidden="true"
      data-working-cursor={place.bare ? 'bare' : 'tagged'}
      className={cn('pointer-events-none absolute top-0 z-30 transition-[left,opacity] ease-out', !working && 'opacity-0')}
      style={{ left: keptInView(place.left, seenFrom, seenTo), top: -2, transitionDuration: `${GLIDE_MS}ms` }}
    >
      <svg width={CURSOR_SIZE} height={CURSOR_SIZE} viewBox="0 0 18 18" className="drop-shadow">
        <path d="M2 1.5 L15 8.5 L9 10 L6.5 16 Z" className="fill-chrome-accent" stroke="white" strokeWidth="1.2" strokeLinejoin="round" />
      </svg>
      {place.bare ? null : (
        <span className="absolute top-3.5 left-3 whitespace-nowrap rounded-full bg-chrome-accent px-1.5 py-px text-[11px] font-medium text-white">{name}</span>
      )}
    </div>
  );
}
