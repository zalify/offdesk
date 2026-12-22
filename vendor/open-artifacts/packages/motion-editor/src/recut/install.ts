import { createElement } from 'react';
import { toast } from '@openartifactsai/ui';
import { SCENE_SETTINGS } from '@openartifactsai/motion-core';
import { useFilm } from '../stores/film.ts';
import { agentName } from '../stores/working.ts';
import { setSceneEdge } from '../timeline/lanes.ts';
import { registerSceneMenuItem } from '../timeline/scene-menu.ts';
import { JoinItems } from './SceneJoins.tsx';
import { SceneEdge } from './SceneEdge.tsx';
import { TrimEnds } from './TrimEnds.tsx';
import { isDrawnPart } from './trims.ts';
import { startRecutUpkeep } from './upkeep.ts';
import { overLimit } from './words.ts';

/** The timeline's scene-edge drag, the record's upkeep, and a toast when lengths set by hand would run the film past its cap. */
export function installRecut(): () => void {
  // With trimming on the timeline, a drawn scene shows its two ends there instead of the length grip.
  const stopEdge = setSceneEdge((span, context) =>
    SCENE_SETTINGS.trim === 'edges' && isDrawnPart(span.index) ? createElement(TrimEnds, { span, context }) : createElement(SceneEdge, { span, context }),
  );
  const stopUpkeep = startRecutUpkeep();
  // Right after moving the scene earlier or later.
  const stopJoins = registerSceneMenuItem({ id: 'scene-join', order: 45, writes: true, render: (context) => createElement(JoinItems, context) });
  // The clock is gone while the stage reloads; only a change between two known clocks counts.
  let over = useFilm.getState().clock?.overLimit ?? null;
  const stopLimit = useFilm.subscribe((state) => {
    if (state.clock === null) return;
    if (state.clock.overLimit && over === false) toast.add({ title: overLimit(agentName()) });
    over = state.clock.overLimit;
  });
  return () => {
    stopJoins();
    stopUpkeep();
    stopLimit();
    stopEdge();
  };
}
