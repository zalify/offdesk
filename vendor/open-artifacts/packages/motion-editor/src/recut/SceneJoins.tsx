import type { ReactElement } from 'react';
import { ArrowLeftToLine, ArrowRightToLine } from 'lucide-react';
import { MenuItem } from '@openartifactsai/ui';
import { useFilm } from '../stores/film.ts';
import { useWorking } from '../stores/working.ts';
import type { SceneMenuContext } from '../timeline/scene-menu.ts';
import { canJoin, joinPart } from './trims.ts';
import * as words from './words.ts';

/** After the joined parts are drawn again, the menu button of the part they became takes the focus. */
function focusSceneMenu(index: number): void {
  setTimeout(() => document.querySelector<HTMLElement>(`[data-scene-menu="${index}"]`)?.focus({ preventScroll: true }), 0);
}

/** Join with the previous or the next part, in the menu of a part cut from the same scene as its neighbour. */
export function JoinItems({ span }: SceneMenuContext): ReactElement | null {
  useFilm((s) => s.revision);
  useFilm((s) => s.records.recut);
  const working = useWorking((s) => s.activity === 'working');
  const sides = (['previous', 'next'] as const).filter((side) => canJoin(span.index, side));
  if (sides.length === 0) return null;
  const join = (side: 'previous' | 'next'): void => {
    if (joinPart(span.index, side)) focusSceneMenu(side === 'previous' ? span.index - 1 : span.index);
  };
  return (
    <>
      {sides.map((side) => (
        <MenuItem
          key={side}
          icon={side === 'previous' ? <ArrowLeftToLine className="size-4" /> : <ArrowRightToLine className="size-4" />}
          disabled={working}
          title={working ? words.JOIN_LATER : undefined}
          onSelect={() => join(side)}
        >
          {side === 'previous' ? words.JOIN_PREVIOUS : words.JOIN_NEXT}
        </MenuItem>
      ))}
    </>
  );
}
