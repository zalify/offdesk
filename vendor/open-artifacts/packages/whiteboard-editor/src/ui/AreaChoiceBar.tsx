/**
 * The bar at the top while an area to comment on is being chosen (see
 * `services/commenting.ts`): what to choose, how, and Cancel with Escape.
 * It also gives the board a crosshair. The box itself is drawn where
 * comment mode draws a dragged area.
 */

import { useEffect, type ReactNode } from 'react';
import { commentWords } from '../lib/area-comment.ts';
import { cancelAreaChoice, useAreaChoice } from '../services/commenting.ts';
import { AimBarCard } from './AimBar.tsx';
import { useCoarsePointer } from './hooks.ts';

export function AreaChoiceBar(): ReactNode {
  const choice = useAreaChoice((state) => state.choice);
  const coarse = useCoarsePointer();
  const choosing = choice !== null;

  useEffect(() => {
    const surface = document.querySelector<HTMLElement>('.wb-surface');
    if (!surface || !choosing) return;
    surface.dataset.wbAimCursor = 'crosshair';
    return () => {
      delete surface.dataset.wbAimCursor;
    };
  }, [choosing]);

  if (choice === null) return null;
  const words = commentWords();
  const cornerSet = choice.corners !== null;
  const how = cornerSet ? undefined : choice.box ? words.howBox : coarse ? words.tap : words.how;
  return (
    <div className="pointer-events-none absolute inset-0 z-30" data-wb-area-choice="">
      <AimBarCard title={cornerSet ? words.opposite : words.choose} how={how} onCancel={cancelAreaChoice} />
    </div>
  );
}
