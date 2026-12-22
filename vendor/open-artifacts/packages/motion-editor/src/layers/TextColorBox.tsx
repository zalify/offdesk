import type { ReactElement } from 'react';
import { cn } from '@openartifactsai/ui';
import { inkGround } from './ink-ground.ts';

/** The text colour control's face: an "A" in the colour, dashed when the text has none. */
export function TextColorBox({ ink, colors = [] }: { ink: string | null; colors?: readonly string[] }): ReactElement {
  if (colors.length > 1)
    return (
      <span
        aria-hidden="true"
        className="flex size-4 shrink-0 overflow-hidden rounded-[4px] border border-chrome-line"
        data-text-color-box=""
        data-mixed=""
      >
        {colors.map((color) => (
          <span key={color} className="flex-1" style={{ backgroundColor: color }} />
        ))}
      </span>
    );
  const ground = ink === null ? 'plain' : inkGround(ink);
  return (
    <span
      aria-hidden="true"
      data-text-color-box=""
      data-ground={ground}
      className={cn(
        'inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-chrome-line bg-chrome',
        ink === null && 'border-dashed',
        ground === 'pale' && 'bg-[var(--vid-pale-ink-ground)]',
        ground === 'deep' && 'bg-[var(--vid-deep-ink-ground)]',
      )}
      style={ink === null ? undefined : { color: ink }}
    >
      <svg viewBox="0 0 16 16" className="block size-full" fill="none" stroke="currentColor" strokeWidth={1.25} strokeLinecap="round" strokeLinejoin="round">
        <path d="M4.6 12.2 8 4.2l3.4 8M5.65 9.75h4.7" vectorEffect="non-scaling-stroke" />
      </svg>
    </span>
  );
}
