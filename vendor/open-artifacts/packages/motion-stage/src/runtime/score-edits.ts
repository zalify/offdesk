import {
  BAND_EFFECTS,
  FX_NAMES,
  assignEffects,
  parseSoundCue,
  playSeconds,
  soundCueId,
  semitoneRate,
  type ClipSoundUse,
  type LaidBand,
  type LaidRecord,
  type ScoreData,
  type SoundCue,
  type SoundEdit,
} from '@openartifactsai/motion-core';
import type { PlayedScore, PlayedScoreEvent } from '../protocol.ts';
import type { NaturalPart } from './recut.ts';

const gesture = /^(?:stop|filter)$/i;

/** Identify an effect before stretching or rearranging the film. Pick-ups on a beat just
 * before a scene starts belong to the scene that wrote them. */
export function scoreCues(score: ScoreData, parts: readonly NaturalPart[]): ScoreData {
  const events = score.events.map((event) => {
    if (event.kind !== 'fx' || (event.track && gesture.test(event.patch))) return event;
    const start = event.sceneAt ?? event.t;
    const at = start > event.t && start - event.t < 3 ? start : event.t;
    const i = Math.max(
      0,
      parts.findLastIndex((p) => p.a0 <= at + 0.000001),
    );
    const part = parts[i];
    const cue = parseSoundCue({
      scene: part?.key ?? '_' + i,
      sound: event.patch.toLowerCase(),
      t: Math.round((event.t - (part?.a0 ?? 0)) * 100) / 100,
      ...(event.midi ? { note: event.midi } : {}),
    });
    return cue ? { ...event, cue } : event;
  });
  return { ...score, events };
}

function adjust(event: PlayedScoreEvent, changes: Map<string, SoundEdit>, end: number): PlayedScoreEvent {
  const edit = event.cue ? changes.get(soundCueId(event.cue)) : undefined;
  if (!edit) return event;
  const { scene, t, sound, note } = edit;
  const cue: SoundCue = { scene, t, sound, ...(note !== undefined ? { note } : {}) };
  const start = playSeconds(Math.max(0, Math.min(end, event.t + (edit.by ?? 0))));
  const next: PlayedScoreEvent = { ...event, t: start, cue };
  if (edit.level !== undefined) next.level = edit.level;
  if (edit.pitch !== undefined) next.shift = edit.pitch;
  if (edit.off) next.off = true;
  if (start !== event.t) next.by = start - event.t;
  if (edit.as) {
    next.patch = edit.as;
    // A recorded file, a short standalone patch or an instrument from the band.
    if (BAND_EFFECTS.some((name) => name === edit.as) && !FX_NAMES.some((name) => name === edit.as)) next.track = 'fx';
    else delete next.track;
  }
  return next;
}

function clipEvent(event: PlayedScoreEvent, band: LaidBand): PlayedScoreEvent | null {
  const offset = band.at ?? 0;
  const from = Math.max(-offset, band.from ?? 0);
  const to = band.to ?? Infinity;
  const hit = event.t;
  if (event.kind === 'fx' && !event.track && /^(?:swell|rise|revswell)$/i.test(event.patch)) {
    if ((band.from && hit - event.dur < band.from - 1e-6) || hit + offset < -1e-6 || hit > to + 1e-6) return null;
    return { ...event, t: playSeconds(Math.max(0, hit + offset)) };
  }
  const start = Math.max(hit, from);
  const dur = Math.min(hit + event.dur, to) - start;
  if (dur <= 1e-6) return null;
  const delta = start - hit;
  if (delta > 1e-6 && !gesture.test(event.patch) && (event.kind === 'drum' || dur < 0.05 || (event.kind === 'fx' && event.dur < 1))) return null;
  return {
    ...event,
    t: playSeconds(start + offset),
    dur,
    ...(event.cue && delta > 0 ? { by: (event.by ?? 0) + delta } : {}),
    ...(event.cue && dur < event.dur - 1e-6 ? { whole: event.dur } : {}),
  };
}

/** Keep the filter setting already reached at a trim. The first retained point of a
 * clipped ramp no longer has the original start at which to set its value. */
function filterSection(events: PlayedScoreEvent[], band: LaidBand): PlayedScoreEvent[] {
  const points: { when: number; gain: number }[] = [];
  const value = (t: number): number => {
    const i = points.findLastIndex((p) => p.when <= t);
    if (i < 0) return 127;
    const a = points[i]!,
      b = points[i + 1];
    return b ? a.gain + ((b.gain - a.gain) * (t - a.when)) / (b.when - a.when) : a.gain;
  };
  for (const e of events.slice(0, 200)) {
    const gain = value(e.t);
    while (points.length && points.at(-1)!.when >= e.t) points.pop();
    points.push({ when: e.t, gain }, { when: e.t + Math.max(0.02, e.dur), gain: Math.max(0, Math.min(127, e.vel)) });
  }
  const at = band.at ?? 0;
  const start = Math.max(-at, band.from ?? 0);
  const end = band.to ?? Infinity;
  if (end <= start) return [];
  const out: PlayedScoreEvent[] = [];
  const add = (x: number, y: number, vel: number): void => {
    out.push({ ...events[0]!, t: playSeconds(x + at), dur: Math.max(0.02, y - x), vel });
  };
  let previous = start;
  const first = value(start);
  if (first !== 127) add(start, start + 0.02, first);
  for (const p of points)
    if (p.when > start && p.when < end) {
      add(previous, p.when, p.gain);
      previous = p.when;
    }
  if (isFinite(end) && previous < end) add(previous, end, value(end));
  return out;
}

export function shapeScore(
  score: PlayedScore,
  record: LaidRecord | null,
  duration: number,
  fileDurations?: ReadonlyMap<string, number>,
): PlayedScore {
  if (record === null) return score;
  const changes = assignEffects(
    score.events.flatMap((e) => (e.cue ? [e.cue] : [])),
    record.fx ?? [],
  );
  const placed = score.events
    .map((e) => {
      const next = adjust(e, changes, duration);
      const seconds = next.patch.startsWith('@') ? fileDurations?.get(next.patch.slice(1) + '.sound.mp4') : undefined;
      if (!seconds) return next;
      return { ...next, dur: Math.max(0, Math.min(duration - next.t, seconds / semitoneRate(next.shift))) };
    })
    .sort((a, b) => a.t - b.t);
  const events: PlayedScoreEvent[] = [];
  const sweeps = new Map<string, { events: PlayedScoreEvent[]; band: LaidBand }>();
  for (const e of placed) {
    const band = e.kind === 'fx' ? record.effects : record.music;
    if (!band || (!band.from && !band.to && !band.at)) {
      events.push(e);
      continue;
    }
    if (e.track && e.patch.toLowerCase() === 'filter') {
      const set = sweeps.get(e.track) ?? { events: [], band };
      set.events.push(e);
      sweeps.set(e.track, set);
      continue;
    }
    const kept = clipEvent(e, band);
    if (kept) events.push(kept);
  }
  for (const sweep of sweeps.values()) events.push(...filterSection(sweep.events, sweep.band));
  return { ...score, events: events.sort((a, b) => a.t - b.t) };
}

/** File sounds use the same decoder as uploaded clips. Generated sounds use the synth. */
export function scoreFiles(score: PlayedScore | null, assets: ReadonlySet<string>, duration: number): ClipSoundUse[] {
  const uses: ClipSoundUse[] = [];
  for (const e of score?.events ?? []) {
    if (e.kind !== 'fx' || !e.patch.startsWith('@') || e.off || e.t >= duration) continue;
    const name = e.patch.slice(1) + '.sound.mp4';
    const level = (e.level ?? 1) * (score?.mix?.effects ?? 1);
    if (!assets.has(name) || level <= 0) continue;
    uses.push({
      name,
      level,
      at: e.t,
      second: 0,
      loop: false,
      rate: semitoneRate(e.shift),
      pitch: e.shift ?? 0,
      dur: Math.min(duration - e.t, e.dur),
    });
  }
  return uses;
}
