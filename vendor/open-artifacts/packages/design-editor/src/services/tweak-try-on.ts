/**
 * Resting the mouse on an offered tweak shows it on the element for a look:
 * the artboard draws it without writing it, until the pointer leaves, a key
 * is pressed, the tweak is taken or anything is edited.
 */

import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { endTryOn } from '../state/try-on.ts';
import type { Recipe } from '../lib/tweaks/recipe.ts';
import { tryOnRecipe, type ToolTarget } from './tweaks.ts';

/** How long the mouse rests on a tweak before it shows. */
export const TRY_ON_DELAY = 200;

/** Pointer handlers for a button: none while `off`, or for a tweak the element already has. */
export type TryOnHandlers = { onPointerMove?(event: ReactPointerEvent<HTMLElement>): void; onPointerLeave?(): void };

/** A mouse gliding over the button: it moved, and no button is down (a touch or a drag tries nothing on). */
function gliding(event: ReactPointerEvent<HTMLElement>): boolean {
  if (event.pointerType !== 'mouse' || event.buttons !== 0) return false;
  return event.movementX !== 0 || event.movementY !== 0;
}

/**
 * Hands out the pointer handlers that try tweaks on. `off`: nothing is
 * tried (the element is moving, or being typed in), and what shows ends.
 */
export function useTryOnHover(target: ToolTarget, applied: readonly string[], off: boolean): (recipe: Recipe) => TryOnHandlers {
  const resting = useRef<{ on: Element } | null>(null);
  const end = useCallback(() => {
    resting.current = null;
    endTryOn();
  }, []);
  // A button that is gone, or a pause, ends what it showed.
  useEffect(() => {
    if (resting.current && (off || !resting.current.on.isConnected)) end();
  });
  useEffect(() => {
    const key = () => {
      if (resting.current) end();
    };
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      end();
    };
  }, [end]);
  return (recipe) => {
    if (off || applied.includes(recipe.name)) return {};
    return {
      onPointerMove: (event) => {
        const button = event.currentTarget;
        if (!gliding(event) || button === resting.current?.on) return;
        const now = { on: button };
        resting.current = now;
        setTimeout(() => {
          if (resting.current === now) tryOnRecipe(target, recipe);
        }, TRY_ON_DELAY);
      },
      onPointerLeave: end,
    };
  };
}
