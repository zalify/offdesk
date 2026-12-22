/**
 * The Music and Sound effects rows on the timeline, under the clips' sound: a row for each part the score has, the
 * music's also while the film has more than one variation.
 */

import { createElement } from 'react';
import { scoreTakesPresent } from '@openartifactsai/motion-core';
import { useLaidUi } from '../laid/state.ts';
import { SOUND_TRACK_HEIGHT } from '../laid/LaidRows.tsx';
import { useFilm } from '../stores/film.ts';
import { registerTimelineLane } from '../timeline/lanes.ts';
import { ScoreBands } from './ScoreBands.tsx';
import { moduleNames, useScoreBands, watchScoreBands } from './state.ts';

/** After the clips' sound (33). */
const LANE_ORDER = 34;

/** How many rows show. */
function rowsShown(): number {
  const { parts } = useScoreBands.getState();
  if (parts === null) return 0;
  const takes = scoreTakesPresent(moduleNames(useFilm.getState().film?.modules ?? []));
  return (parts.music || takes.length > 1 ? 1 : 0) + (parts.effects ? 1 : 0);
}

export function installScoreBands(): () => void {
  let unregister: (() => void) | null = null;
  let shown = 0;
  const follow = (): void => {
    const height = rowsShown() * SOUND_TRACK_HEIGHT;
    if (height === shown) return;
    shown = height;
    unregister?.();
    unregister = height > 0 ? registerTimelineLane({ id: 'score-bands', order: LANE_ORDER, height, render: (context) => createElement(ScoreBands, { context }) }) : null;
  };
  const stops = [watchScoreBands(), useScoreBands.subscribe(follow), useFilm.subscribe(follow), useLaidUi.subscribe(follow)];
  follow();
  return () => {
    for (const stop of stops) stop();
    unregister?.();
    useScoreBands.setState({ parts: null, picked: null, card: null, asking: [], waves: { music: null, effects: null } });
  };
}
