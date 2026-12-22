import { identityTimeline, measureSoundLevels, playScore } from '@openartifactsai/motion-audio';
import { filmSeconds } from '@openartifactsai/motion-core';
import { mixFindings, scoreFindings } from './listen.ts';
import type { ScoreData } from '@openartifactsai/motion-core';
import type { PlayedScore, StageMeta } from '../protocol.ts';
import type { SceneLevels } from './types.ts';

/**
 * The band's levels over each part of the film the stage reported (each scene, in a film of scenes). The score is
 * already on the play clock, so it is heard on an identity timeline over the played length. Null for a score with no
 * band, or when the levels cannot be measured.
 */
export async function sceneLevels(
  meta: Pick<StageMeta, 'duration' | 'parts'>,
  score: PlayedScore | null,
  inspect?: { clips: readonly { at: number; dur: number }[]; notes: string[] },
): Promise<SceneLevels[] | null> {
  if (score === null || meta.parts.length === 0) return null;
  const data: ScoreData = { ...score, events: score.events.map((event) => ({ ...event, t: filmSeconds(event.t) })) };
  try {
    const played = playScore(data, identityTimeline(filmSeconds(meta.duration)));
    const levels = await measureSoundLevels(
      played,
      meta.parts.map((part) => ({ at: part.p0, dur: part.dur })),
      inspect ? (power, bright) => inspect.notes.push(...mixFindings(score, power, bright, inspect.clips)) : undefined,
    );
    if (levels === null) return null;
    return meta.parts.map((part, index) => ({
      scene: part.key ?? part.own,
      at: part.p0,
      dur: part.dur,
      all: levels[index].all,
      tracks: levels[index].tracks,
    }));
  } catch {
    return null;
  }
}

export async function sceneSound(meta: StageMeta, score: PlayedScore | null, clips: readonly { at: number; dur: number }[] = []) {
  const notes = score ? scoreFindings(meta, score) : [];
  const levels = meta.duration <= 300 ? await sceneLevels(meta, score, { clips, notes }) : null;
  return { levels, faults: notes.slice(0, 5) };
}
