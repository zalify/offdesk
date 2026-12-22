import { videoFlags } from '../host/flags.ts';
import type { ReactElement } from 'react';
import { ENTER_CHOICES } from '@openartifactsai/motion-core';
import { Menu, MenuCheckboxItem } from '@openartifactsai/ui';
import { sceneEntrance, setSceneEnter } from '../recut/actions.ts';
import * as recutWords from '../recut/words.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import { registerTimelineLane, type LaneContext } from './lanes.ts';
import { playedEntrance, sceneDone, timeToX } from './timeline-math.ts';
import * as words from './words.ts';

export const TRANSITION_ROW_HEIGHT = 12;

/** One entrance on the row: as wide as it plays, starting at the cut; it opens a pick of entrances. */
function Entrance({ index, name, kind, dur, left, width }: { index: number; name: string; kind: 'fade' | 'push' | 'wipe' | 'iris'; dur: number; left: number; width: number }): ReactElement {
  const playing = usePlayback((s) => s.playing);
  const writable = useWorking((s) => editingShown(s) && s.activity !== 'working');
  const agent = useWorking((s) => s.name);
  const label = recutWords.enterSays(name, kind, dur);
  const entrance = sceneEntrance(index);
  const button = (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={!writable || playing || entrance === null}
      data-transition={kind}
      className="absolute top-0.5 h-2 min-w-2 rounded-full bg-chrome-accent/70 outline-none hover:bg-chrome-accent focus-visible:ring-2 focus-visible:ring-chrome-accent disabled:cursor-default disabled:opacity-60"
      style={{ left, width: Math.max(8, width) }}
    />
  );
  if (entrance === null) return button;
  return (
    <Menu trigger={button} side="top">
      {ENTER_CHOICES.map((choice) => (
        <MenuCheckboxItem key={choice} closeOnClick checked={entrance.now === choice} onCheckedChange={() => setSceneEnter(index, choice === entrance.own ? null : choice)}>
          {recutWords.ENTER_NAMES[choice]}
          {choice === entrance.own ? <span className="ml-2 text-[11px] text-chrome-muted">{recutWords.agentsPick(agent)}</span> : null}
        </MenuCheckboxItem>
      ))}
    </Menu>
  );
}

/**
 * The entrances under the scene cards, each where its scene comes on and as long as it plays (an entrance in a scene
 * played slower or faster takes longer or shorter). Only between two scenes that are done.
 */
function TransitionRow({ context }: { context: LaneContext }): ReactElement | null {
  const entrances = useFilm((s) => s.meta?.entrances ?? null);
  const builds = useFilm((s) => s.meta?.scenes ?? null);
  const parts = useFilm((s) => s.clock?.parts ?? null);
  useFilm((s) => s.records.recut);
  if (entrances === null || entrances.length === 0) return null;
  return (
    <div role="group" aria-label={words.TRANSITIONS} className="absolute inset-0">
      {entrances.map((entrance) => {
        const span = context.spans.find((each) => each.key === entrance.to);
        if (span === undefined || !sceneDone(builds, span.key) || !sceneDone(builds, context.spans[span.index - 1]?.key ?? null)) return null;
        const part = parts?.[span.index];
        const dur = part === undefined ? entrance.dur : playedEntrance(entrance.dur, part.filmDur, part.playDur);
        const left = timeToX(span.start, context.total, context.width);
        const width = timeToX(span.start + dur, context.total, context.width) - left;
        return <Entrance key={entrance.to} index={span.index} name={span.label} kind={entrance.kind} dur={Math.round(dur * 10) / 10} left={left} width={width} />;
      })}
    </div>
  );
}

/** Adds the entrances row to the timeline, when the timeline has rows. */
export function installTransitionRow(): () => void {
  if (!videoFlags().timelineRows || !videoFlags().transitions) return () => undefined;
  return registerTimelineLane({ id: 'transitions', order: 10, height: TRANSITION_ROW_HEIGHT, render: (context) => <TransitionRow context={context} /> });
}
