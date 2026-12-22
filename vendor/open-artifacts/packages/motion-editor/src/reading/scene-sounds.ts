/**
 * What each scene sounds like, for reading the film as text: whether the music begins, ends or plays through it, and
 * the effects heard in it. Pure.
 */

import { resolveBandPatch, resolvePatch, soundExtent, type ResolvedPatch } from '@openartifactsai/motion-audio';
import { isBandTrack, isEffectsEvent, type ScoreEvent, type ScoreMix } from '@openartifactsai/motion-core';

/** A score's events on any clock (the film's, or as played), with its hand-set mix. */
export interface HeardScore {
  events: readonly (Omit<ScoreEvent, 't'> & { t: number })[];
  mix?: ScoreMix;
}

/** How the music stands in a scene. */
export type SceneMusic = 'begins' | 'ends' | 'begins-ends' | 'plays';

export interface SceneSound {
  music: SceneMusic | null;
  /** Effect names, in the order first heard: the `fx` patch names, with `bed` before an air track's. */
  effects: string[];
}

/** Music that stops for at most this long is one stretch. */
const MUSIC_GAP_S = 4;
/** A sound counts in a scene it shares this much with (or half its own length, when shorter). */
const SHARED_S = 0.5;
/** Music this close to the film's start or end begins or ends with the film, so no scene says so. */
const EDGE_S = 0.25;
const MOST_EFFECTS = 8;

interface Heard {
  from: number;
  to: number;
  music: boolean;
  name: string;
}

function patchOf(event: HeardScore['events'][number]): ResolvedPatch | null {
  if (isBandTrack(event.track)) return resolveBandPatch(event.track, String(event.patch), event.t);
  return resolvePatch(event.kind, event.patch);
}

function heard(score: HeardScore): Heard[] {
  const out: Heard[] = [];
  for (const event of score.events) {
    const silentMove = (event.track !== undefined && event.kind === 'note' && event.midi === 0) || event.patch === 'stop' || event.patch === 'filter';
    if (silentMove) continue;
    const patch = patchOf(event);
    if (patch === null) continue;
    const effect = isEffectsEvent(event) || patch.kind === 'fx';
    const level = score.mix === undefined ? 1 : isEffectsEvent(event) ? score.mix.effects : score.mix.music;
    if (level === 0) continue;
    const [start, end] = soundExtent(patch, event.t, event.dur);
    const span = start < event.t ? { from: start, to: end } : { from: event.t, to: event.t + Math.max(0, event.dur) };
    out.push({ ...span, music: !effect, name: `${event.track === 'air' ? 'bed' : ''}${patch.name}` });
  }
  return out.sort((a, b) => a.from - b.from);
}

/** Whether a sound from `from` to `to` belongs to the scene `[start, end)`: a sliver of a long sound does not. */
function sharedWith(from: number, to: number, start: number, end: number): boolean {
  const shared = Math.min(to, end) - Math.max(from, start);
  if (shared <= 0) return false;
  const small = shared < Math.min(SHARED_S, (end - start) / 2);
  return !(small && to - from - shared > shared);
}

/** The music's stretches: music that comes back within {@link MUSIC_GAP_S} goes on the same stretch. */
function musicStretches(sounds: readonly Heard[]): [number, number][] {
  const stretches: [number, number][] = [];
  for (const sound of sounds) {
    if (!sound.music) continue;
    const open = stretches.at(-1);
    if (open !== undefined && sound.from <= open[1] + MUSIC_GAP_S) open[1] = Math.max(open[1], sound.to);
    else stretches.push([sound.from, sound.to]);
  }
  return stretches;
}

function joined(was: SceneMusic | null, begins: boolean, ends: boolean): SceneMusic {
  const b = begins || was === 'begins' || was === 'begins-ends';
  const e = ends || was === 'ends' || was === 'begins-ends';
  return b && e ? 'begins-ends' : b ? 'begins' : e ? 'ends' : 'plays';
}

/** Each scene's sound. `scenes` are the scenes' starts and lengths as played; `end` is the film's length. */
export function sceneSounds(score: HeardScore, scenes: readonly { from: number; to: number }[], end: number): SceneSound[] {
  const sounds = heard(score);
  const spans = scenes.map((scene, index): [number, number] => [scene.from, index === scenes.length - 1 ? Math.max(end, scene.to) + EDGE_S : scene.to]);
  const music: (SceneMusic | null)[] = spans.map(() => null);
  for (const [from, to] of musicStretches(sounds)) {
    const scenesIn: number[] = [];
    spans.forEach(([start, stop], index) => {
      const played = sounds.some((sound) => sound.music && sound.from >= from && sound.from < stop && sound.to > start);
      if (played && sharedWith(from, to, start, stop)) scenesIn.push(index);
    });
    scenesIn.forEach((index, at) => {
      const begins = at === 0 ? from > EDGE_S : scenesIn[at - 1] !== index - 1;
      const ends = at === scenesIn.length - 1 ? to < end - EDGE_S : scenesIn[at + 1] !== index + 1;
      music[index] = joined(music[index] ?? null, begins, ends);
    });
  }
  return spans.map(([start, stop], index) => {
    const effects: string[] = [];
    for (const sound of sounds) {
      if (sound.music || effects.includes(sound.name) || effects.length >= MOST_EFFECTS) continue;
      const startsHere = sound.from >= start && sound.from < stop;
      const belongsNowhere = !spans.some(([a, b]) => sharedWith(sound.from, sound.to, a, b));
      if (sharedWith(sound.from, sound.to, start, stop) || (startsHere && belongsNowhere)) effects.push(sound.name);
    }
    return { music: music[index] ?? null, effects };
  });
}
