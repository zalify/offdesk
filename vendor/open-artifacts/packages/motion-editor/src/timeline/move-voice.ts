/**
 * What a scene move does to the voiceover: a line inside the scenes that shift goes with them (a line timed by a
 * number gets the number moved; one timed from a scene's start goes with that scene), and a move that would pull a
 * line apart from the pictures it plays over is refused.
 */

import { sceneAtParts, shiftNarrationAt, type NarrationAt, type NarrationAtChange } from '../voiceover/narration-code.ts';

/** A scene as the film plays it, in the film's own seconds. */
export interface MovedScene {
  id: string;
  dur: number;
}

/** The lines go along (`changes`: the `at` codes to rewrite), or the move is refused: `voice` a line would play across a changed cut, `unread` the narration code is not in a form the page can rewrite. */
export type VoiceAlong = { changes: NarrationAtChange[] } | { why: 'voice' | 'unread' };

const NEAR = 1e-3;
const END = 'END';

function startsOf(scenes: readonly MovedScene[]): Map<string, number> {
  const starts = new Map<string, number>();
  let at = 0;
  for (const scene of scenes) {
    starts.set(scene.id, at);
    at += scene.dur;
  }
  return starts;
}

/**
 * The scenes `before` and in their new `order` (ids), and the narration's lines as its code has them (`null`: code
 * the page cannot read). With no narration, nothing to carry.
 */
export function voiceAlongMove(
  before: readonly MovedScene[],
  order: readonly string[],
  lines: readonly NarrationAt[] | null,
  hasNarration: boolean,
): VoiceAlong {
  if (lines === null) return hasNarration ? { why: 'unread' } : { changes: [] };
  const byId = new Map(before.map((scene) => [scene.id, scene]));
  const after = order.flatMap((id) => {
    const scene = byId.get(id);
    return scene === undefined ? [] : [scene];
  });
  const was = startsOf(before);
  const now = startsOf(after);
  const total = before.reduce((sum, scene) => sum + scene.dur, 0);
  const shiftOf = (id: string): number => (now.get(id) ?? 0) - (was.get(id) ?? 0);
  const sceneAt = (t: number): MovedScene | undefined =>
    before.find((scene) => t >= was.get(scene.id)! - NEAR && t < was.get(scene.id)! + scene.dur - NEAR);
  // Every scene the line plays over shifts by as much as the line does.
  const keeps = (from: number, dur: number, shift: number): boolean =>
    before.every((scene) => {
      const start = was.get(scene.id)!;
      const over = Math.min(from + dur, start + scene.dur) - Math.max(from, start);
      return over <= NEAR || Math.abs(shiftOf(scene.id) - shift) < NEAR;
    });
  const changes: NarrationAtChange[] = [];
  for (const line of lines) {
    if (line.at === undefined) continue;
    const named = sceneAtParts(line.at);
    if (named === null) {
      const at = Number(line.at);
      if (!/^\d+(\.\d+)?$/.test(line.at)) return { why: 'unread' };
      const scene = sceneAt(at);
      const shift = scene === undefined ? 0 : shiftOf(scene.id);
      if (!keeps(at, line.dur, shift)) return { why: 'voice' };
      if (Math.abs(shift) < NEAR) continue;
      const moved = shiftNarrationAt(line.at, shift);
      // The code is rewritten by a line's take: one with no recording, timed by a number, is the agent's to move.
      if (moved === null || line.audio === null) return { why: 'unread' };
      changes.push({ audio: line.audio, was: line.at, now: moved });
      continue;
    }
    const start = named.scene === END ? total : was.get(named.scene);
    if (start === undefined) return { why: 'unread' };
    if (!keeps(start + named.by, line.dur, named.scene === END ? 0 : shiftOf(named.scene))) return { why: 'voice' };
  }
  return { changes };
}

/** An edit that only changes playback order keeps authored timestamps. Every pair
 * of pictures under one spoken line must still be neighbors, in that order. */
export function canPlaceWithVoice(
  parts: readonly { key: string | null; filmStart: number; filmDur: number; playStart: number; playDur: number }[],
  next: readonly string[],
  scenes: readonly MovedScene[],
  lines: readonly NarrationAt[] | null,
  hasNarration: boolean,
): 'voice' | 'unread' | null {
  if (!lines) return hasNarration ? 'unread' : null;
  const starts = startsOf(scenes);
  if (!starts.has(END))
    starts.set(
      END,
      scenes.reduce((t, row) => t + row.dur, 0),
    );
  for (const line of lines) {
    if (line.at === undefined) continue;
    const ref = sceneAtParts(line.at);
    const base = ref ? starts.get(ref.scene) : undefined;
    const position = ref && base !== undefined ? base + ref.by : /^\d+(?:\.\d+)?$/.test(line.at) ? Number(line.at) : NaN;
    if (!Number.isFinite(position)) return 'unread';
    const owner = parts.find((part) => position >= part.filmStart - NEAR && position < part.filmStart + part.filmDur - 1e-9);
    if (!owner) continue;
    const t = owner.playStart + ((position - owner.filmStart) * owner.playDur) / owner.filmDur;
    const coverage = parts.filter((part) => Math.min(t + line.dur, part.playStart + part.playDur) - Math.max(t, part.playStart) > NEAR);
    const indices = coverage.map((part) => next.indexOf(part.key ?? ''));
    if (indices.some((value, i) => value < 0 || (i > 0 && value !== indices[i - 1]! + 1))) return 'voice';
  }
  return null;
}
