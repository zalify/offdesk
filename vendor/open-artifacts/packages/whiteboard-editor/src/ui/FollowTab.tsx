/**
 * The tab that hangs from the top edge of the board while this page follows
 * someone, the agent, or asks everyone to follow it, and the bars it moves
 * out of the way on a small touch screen.
 */

import { useLayoutEffect, type HTMLAttributes, type ReactNode } from 'react';
import { cn } from '@openartifactsai/ui';
import { useMediaQuery } from './hooks.ts';

/** A phone-sized touch screen, where the bars at the top make room for the tab. */
export const FOLLOW_TAB_NARROW = '(pointer: coarse) and (width < 40rem), (hover: none) and (width < 40rem)';

/** What the board's top bars do while a tab shows: move down under it, or hide. */
export type BarsShift = 'drop' | 'hide';

const shifted: Record<BarsShift, number> = { drop: 0, hide: 0 };

/** Moves the top bars (pill, pages, find) down or hides them while `on`, on a small touch screen only. */
export function useBarsShift(shift: BarsShift, on: boolean): void {
  const narrow = useMediaQuery(FOLLOW_TAB_NARROW);
  const active = narrow && on;
  useLayoutEffect(() => {
    if (!active) return;
    const root = document.documentElement;
    shifted[shift] += 1;
    root.setAttribute(`data-wb-bars-${shift}`, '');
    return () => {
      shifted[shift] -= 1;
      if (shifted[shift] === 0) root.removeAttribute(`data-wb-bars-${shift}`);
    };
  }, [active, shift]);
}

export interface FollowTabProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  words: string;
  /** Background: the color of whoever is followed. */
  fill: string;
  /** Text on `fill`. */
  ink: string;
  /** Darkens `fill`, so white text reads on light colors. */
  shaded: boolean;
  stop: { word: string; onClick: () => void };
  /** Under another tab. */
  second?: boolean;
}

export function FollowTab({ words, fill, ink, shaded, stop, second = false, className, style, ...rest }: FollowTabProps): ReactNode {
  return (
    <div
      {...rest}
      data-wb-chrome=""
      data-notices-below=""
      data-second={second ? '' : undefined}
      className={cn('wb-follow-tab pointer-events-auto flex items-center gap-2 whitespace-nowrap rounded-b-[6px] border border-transparent px-[7px] py-px text-[12px] forced-colors:bg-none', className)}
      style={{ backgroundColor: fill, backgroundImage: shaded ? 'linear-gradient(rgb(0 0 0 / 0.2), rgb(0 0 0 / 0.2))' : undefined, color: ink, ...style }}
    >
      <span className="min-w-0 truncate tabular-nums">{words}</span>
      <button
        type="button"
        className="relative shrink-0 cursor-pointer text-inherit underline decoration-current/40 underline-offset-2 hover:decoration-current after:absolute after:-inset-x-3 after:-top-0.5 after:-bottom-6 pointer-fine:after:hidden"
        aria-label={stop.word}
        onClick={stop.onClick}
      >
        {stop.word}
      </button>
    </div>
  );
}
